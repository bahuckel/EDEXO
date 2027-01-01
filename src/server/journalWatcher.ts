import { existsSync, promises as fs, unwatchFile, watchFile } from "node:fs";
import path from "node:path";
import type { JournalLine } from "../shared/types.js";
import { JOURNAL_POLL_DEFAULT_MS, clampJournalPollMs } from "../shared/pollRates.js";
import { activeCommander } from "./activeCommander.js";
import { journalOwners } from "./journalCommanders.js";
import { lastFullLocker, shortJournalLine } from "./shortJournalLine.js";

function isJournalFile(name: string): boolean {
  return name.startsWith("Journal.") && name.endsWith(".log");
}

/** Resolve + compare so Windows casing / equivalent paths do not force endless “new file” resyncs. */
function sameJournalPath(a: string | null, b: string | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  if (process.platform === "win32") {
    return ra.toLowerCase() === rb.toLowerCase();
  }
  return ra === rb;
}

/**
 * When a journal file starts, from its name (epoch ms), or 0 for a name without the stamp.
 *
 * The game stamps the name in the PC's local time — `Journal.2026-09-30T080630.01.log` begins at
 * `2026-09-30T05:06:25Z` on the owner's UTC+3 PC — while every line inside is UTC. Read as UTC, the
 * history window ("the last N days") was cut off by the time zone's offset (plan 2.4, Fable S8).
 */
export function filenameUtcMs(name: string): number {
  const m =
    name.match(/^Journal\.(\d{4})-(\d{2})-(\d{2})T(\d{2})(\d{2})(\d{2})\./) ??
    // The older form: Journal.210514180630.01.log.
    name.match(/^Journal\.(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\./);
  if (!m) return 0;
  const t = new Date(m[1]!.length === 2 ? 2000 + +m[1]! : +m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!).getTime();
  return Number.isFinite(t) ? t : 0;
}

/**
 * The files a session was in before this one, oldest first; none for its first. The game goes on in a new file of the
 * same start and the next part number when one has grown too long, and says there neither who plays nor where he is.
 */
export function earlierParts(file: string): string[] {
  const m = /^(.*\.)(\d\d)(\.log)$/i.exec(file);
  const out: string[] = [];
  for (let n = 1; m && n < Number(m[2]); n++) out.push(`${m[1]}${String(n).padStart(2, "0")}${m[3]}`);
  return out.filter((f) => existsSync(f));
}

/** Best-effort log start time for filtering: parsed filename stamp, else file mtime. */
function journalFileLogicalStartUtcMs(name: string, mtimeMs: number): number {
  const fromName = filenameUtcMs(name);
  return fromName > 0 ? fromName : mtimeMs;
}

export type JournalListFilterOpts = {
  /** When set, omit logs whose logical start is strictly before this instant (UTC). */
  minFileStartUtcMs: number | null;
  /** Every commander's logs, not only this run's (activeCommander.ts): the commander list itself. */
  allCommanders?: boolean;
};

/**
 * All journal logs, oldest → newest (session order).
 * Uses embedded timestamp in the filename; ties / legacy names use mtime then name.
 */
export async function listJournalFilesChronological(
  journalDir: string,
  filter: JournalListFilterOpts = { minFileStartUtcMs: null },
): Promise<string[]> {
  try {
    const names = await fs.readdir(journalDir);
    const journals = names.filter(isJournalFile);
    /*
      The mtime only orders logs whose names give no start time (`filenameUtcMs` 0), and stands in for it. This runs on
      every 2 s poll over every journal (~300 here), so the others are not stat'ed at all. Logs that share a start are
      the parts of one session, in the order of their part number.
    */
    const rows = await Promise.all(
      journals.map(async (name) => {
        const p = path.resolve(path.join(journalDir, name));
        const key = filenameUtcMs(name);
        const mtime = key <= 0 ? (await fs.stat(p)).mtimeMs : 0;
        return { p, name, key, mtime };
      }),
    );
    rows.sort((a, b) => a.key - b.key || a.mtime - b.mtime || a.name.localeCompare(b.name));
    /*
      Only this run's commander's logs (1.3.1), decided on the whole list: a later part belongs to the file before it.
      A session that names nobody (quit at the main menu: Fileheader, Friends, Shutdown) stays in every commander's
      list, as it was in everyone's caches before 1.3.1, so those caches still match.
    */
    const cmdr = filter.allCommanders ? null : activeCommander();
    const owners = cmdr ? journalOwners(rows.map((r) => r.p)) : null;
    const cutoff = filter.minFileStartUtcMs;
    return rows
      .filter((r, i) => {
        if (owners && owners[i] && owners[i]!.fid !== cmdr!.fid) return false;
        if (cutoff == null) return true;
        return journalFileLogicalStartUtcMs(r.name, r.mtime) >= cutoff;
      })
      .map((r) => r.p);
  } catch {
    return [];
  }
}

/**
 * How long a replay may hold the thread before it gives the event loop a turn (plan F, 2026-10-01).
 * The server runs in Electron's main process: a whole journal file applied in one go froze the
 * launcher, the tray and the HTTP server the launcher loads from, for as long as the file took.
 */
const REPLAY_SLICE_MS = 25;
const REPLAY_CHECK_EVERY = 200;

const nextTurn = (): Promise<void> => new Promise((r) => setImmediate(r));

/** Where a live line ends in its journal: the byte just past its newline. */
export type JournalLineAt = { path: string; end: number };

/**
 * The live tail's lines, split on the newline BYTE (0x0A) rather than after decoding: every line's end offset is
 * exact, so a reader that caught up on the same file by itself (Colonize, 2026-10-21) can tell a line it already
 * read from a new one. A newline byte never sits inside a multi-byte UTF-8 character, so splitting first and
 * decoding each whole line keeps "ā" and "ö" intact across reads without a StringDecoder (plan 2.4, O-19).
 * `leftover` holds the bytes after the last newline; `chunkStart` is the file offset of `chunk`'s first byte.
 */
function processLineBytes(
  chunk: Buffer,
  chunkStart: number,
  leftover: { bytes: Buffer },
  filePath: string,
  onLine: (j: JournalLine, at: JournalLineAt) => void,
): void {
  const data = leftover.bytes.length ? Buffer.concat([leftover.bytes, chunk]) : chunk;
  const dataStart = chunkStart - leftover.bytes.length;
  let from = 0;
  for (let nl = data.indexOf(0x0a, from); nl >= 0; nl = data.indexOf(0x0a, from)) {
    const t = data.toString("utf8", from, nl).trim();
    from = nl + 1;
    if (!t.startsWith("{")) continue;
    try {
      onLine(JSON.parse(t) as JournalLine, { path: filePath, end: dataStart + from });
    } catch {
      /* ignore */
    }
  }
  leftover.bytes = Buffer.from(data.subarray(from));
}

export type JournalReadOpts = {
  /** Read no further than this byte: another reader of the file goes on from there. */
  until?: number;
  /** For the store: lines it needs no more than the event of come in short (shortJournalLine.ts). */
  short?: boolean;
};

/** Whole lines of a replay, a turn for everything else every {@link REPLAY_SLICE_MS}. */
async function processLines(chunk: string, onLine: (j: JournalLine) => void, short: boolean): Promise<void> {
  const parts = chunk.split(/\r?\n/);
  const locker = short ? lastFullLocker(parts) : -1;
  let sliceStart = performance.now();
  for (let i = 0; i < parts.length; i++) {
    if (i > 0 && i % REPLAY_CHECK_EVERY === 0 && performance.now() - sliceStart > REPLAY_SLICE_MS) {
      await nextTurn();
      sliceStart = performance.now();
    }
    const brief = short && i !== locker ? shortJournalLine(parts[i]!) : null;
    if (brief) {
      onLine(brief);
      continue;
    }
    const t = parts[i]!.trim();
    if (!t.startsWith("{")) continue;
    try {
      onLine(JSON.parse(t) as JournalLine);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Apply the complete lines in `buf`, which holds the file's bytes from offset `base`, and return the
 * file offset just past what was applied (combined plan 1.1b, 2026-10-01).
 *
 * That offset is what the journal cache records and where the live tail starts, so the two agree on
 * the byte: the cache used to record sizes taken before the replay and the tail started from a size
 * taken after it, so lines written in between were applied twice (next boot) or never. A last line
 * with no newline yet is applied, and counted, only when it is complete JSON; otherwise it is left
 * for the next read, which starts at its first byte.
 */
export async function applyJournalBytes(
  buf: Buffer,
  base: number,
  skipFirstPartial: boolean,
  onLine: (j: JournalLine) => void,
  short = false,
): Promise<number> {
  let start = 0;
  if (skipFirstPartial) {
    const nl = buf.indexOf(0x0a);
    if (nl === -1) return base;
    start = nl + 1;
  }
  const lastNl = buf.lastIndexOf(0x0a);
  let end = lastNl >= start ? lastNl + 1 : start;
  if (end > start) {
    await processLines(buf.toString("utf8", start, end), onLine, short);
  }
  if (end < buf.length) {
    const tail = buf.toString("utf8", end).trim();
    if (tail.startsWith("{")) {
      try {
        onLine(JSON.parse(tail) as JournalLine);
        end = buf.length;
      } catch {
        /* still being written: the next read takes it whole */
      }
    }
  }
  return base + end;
}

/** Apply a whole journal; returns the offset just past the last line applied (see applyJournalBytes). */
export async function readJournalFull(
  filePath: string,
  onLine: (j: JournalLine) => void,
  { until, short }: JournalReadOpts = {},
): Promise<number> {
  return applyJournalBytes((await fs.readFile(filePath)).subarray(0, until), 0, false, onLine, short);
}

/**
 * Apply journal lines appended after `startByte` (merged-cache fast path); returns the offset just past
 * the last line applied. Skips to the next line only when `startByte` is inside one (see below).
 */
export async function readJournalFromOffset(
  filePath: string,
  startByte: number,
  onLine: (j: JournalLine) => void,
  { until = Infinity, short }: JournalReadOpts = {},
): Promise<number> {
  const fh = await fs.open(filePath, "r");
  let buf: Buffer;
  let discardUntilNl: boolean;
  try {
    const size = Math.min((await fh.stat()).size, until);
    if (startByte >= size) return startByte;
    /*
      Skip to the next line only when the offset is inside one. The cache records each file's size and
      the game writes whole lines, so the offset is normally a line start: skipping then threw away the
      first complete new line on every warm start (combined plan 1.1a, 2026-10-01).
    */
    const prev = Buffer.alloc(1);
    discardUntilNl =
      startByte > 0 && !((await fh.read(prev, 0, 1, startByte - 1)).bytesRead === 1 && prev[0] === 0x0a);
    buf = Buffer.alloc(size - startByte);
    const { bytesRead } = await fh.read(buf, 0, buf.length, startByte);
    buf = buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
  return applyJournalBytes(buf, startByte, discardUntilNl, onLine, short);
}

/** Where the live tail starts in the newest journal after a resync (the byte the replay reached). */
export type JournalTailSeed = { path: string; size: number };

export type JournalWatcherHandle = {
  close: () => Promise<void>;
  getPath: () => string | null;
  /**
   * Runs `work` while the watcher stands still: no live line is applied and no resync begins until it is done. It is
   * told the newest journal and the byte up to which its lines have been applied; the lines after that come live once
   * the watcher goes on. False, and nothing run, when the watcher closed or follows no journal.
   */
  hold: (work: (at: JournalTailSeed) => Promise<void>) => Promise<boolean>;
  /**
   * Re-read `getPollMs` and re-arm the interval. Called when the commander changes the rate in the
   * launcher: without it the new number would only take effect on the next journal-pipeline
   * restart, which for most sessions means "never".
   */
  retimePoll: () => void;
  /** The interval currently armed, for tests and for the settings route's reply. */
  currentPollMs: () => number;
};

/**
 * After game restart Elite adds a new log; we must merge **all** journal files in order, then tail only the newest.
 */
export function startJournalWatcher(
  journalDir: string,
  /** Each live line, with where it ends in its file (see {@link JournalLineAt}). */
  onLiveLine: (j: JournalLine, at: JournalLineAt) => void,
  /** Resolves with where the tail must start in the newest journal (see JournalTailSeed). */
  resyncAllJournalFiles: () => Promise<JournalTailSeed | null | void>,
  /** After a full replay, pass latest file path + size so the first poll tails instead of replaying again. */
  seed: { path: string; size: number } | null,
  /** Rolling journal window — recomputed each poll so age cutoffs track real time. */
  getListFilterOpts: () => JournalListFilterOpts,
  /**
   * The poll interval, read every time the timer is armed rather than captured once.
   *
   * Owner's standing preference is a slow log poll, and the `watchFile` below still wakes the tail
   * early, so this is the backstop for rotation and the rolling window — not the delivery path for
   * events. Absent, it is the shipped default.
   */
  getPollMs: () => number = () => JOURNAL_POLL_DEFAULT_MS,
): JournalWatcherHandle {
  let currentPath: string | null = seed?.path != null ? path.resolve(seed.path) : null;
  let position = seed?.size ?? 0;
  /** The tail's bytes after its last newline (see processLineBytes). Emptied wherever the tail restarts. */
  const leftover = { bytes: Buffer.alloc(0) };
  let tailing = false;
  let resyncing = false;
  /** Counts the resyncs: a read that began before one belongs to the file and the place from before it. */
  let resyncs = 0;
  /** Detects when the filtered file set changes while the newest path stays the same (rolling cutoff). */
  let lastListIdentity: string | null = null;

  let poll: ReturnType<typeof setInterval> | null = null;
  /*
    Closed for good (combined plan 1.2). `close()` can land while the first pulse is still awaiting,
    and that pulse's `finally` re-armed the poll and the file watch afterwards: a closed watcher came
    back to life beside its replacement, and every live line was applied once per survivor. A restart
    during the boot replay (a history-window change in the launcher) did it every time.
  */
  let closed = false;
  /** The interval the armed timer was created with, so `retimePoll` can tell a change from a no-op. */
  let armedPollMs = clampJournalPollMs(getPollMs());
  /** Path we passed to watchFile — must match listener identity for unwatchFile. */
  let watchTarget: string | null = null;
  const onWatchEvent = (): void => {
    void tailChunk().catch((e) => console.error("[journalWatcher] tailChunk (watch):", e));
  };

  function stopTailWatch(): void {
    if (!watchTarget) return;
    try {
      unwatchFile(watchTarget, onWatchEvent);
    } catch {
      /* ignore */
    }
    watchTarget = null;
  }

  function refreshTailWatch(): void {
    stopTailWatch();
    if (closed || !currentPath) return;
    watchTarget = currentPath;
    try {
      watchFile(watchTarget, { interval: 1000 }, onWatchEvent);
    } catch {
      watchTarget = null;
    }
  }

  function ensurePoll(): void {
    if (closed || poll != null) return;
    armedPollMs = clampJournalPollMs(getPollMs());
    poll = setInterval(() => {
      void pulse().catch((e) => console.error("[journalWatcher] pulse:", e));
    }, armedPollMs);
  }

  /** Re-arm only when the number actually moved; a needless clear/set drops part of an interval. */
  function retimePoll(): void {
    const next = clampJournalPollMs(getPollMs());
    if (poll != null && next === armedPollMs) return;
    if (poll != null) {
      clearInterval(poll);
      poll = null;
    }
    ensurePoll();
  }

  const tailChunk = async (): Promise<void> => {
    if (closed || !currentPath || tailing || resyncing) return;
    tailing = true;
    const file = currentPath;
    const start = position;
    const began = resyncs;
    try {
      const st = await fs.stat(file);
      if (closed || resyncs !== began) return;
      if (st.size < start) {
        // Shorter than what was read of it (a sync tool, a restored copy): its lines are in the store already, and
        // read again as live ones they counted a sale twice and went out to the uploads. Read everything as history.
        const identity = lastListIdentity ?? path.basename(file);
        lastListIdentity = ""; // one that fails is tried again by the next poll
        await resyncTo(file, identity, "getting shorter");
        return;
      }
      if (st.size === start) return;

      const byteLen = st.size - start;
      const fh = await fs.open(file, "r");
      try {
        const buf = Buffer.allocUnsafe(byteLen);
        const { bytesRead } = await fh.read(buf, 0, byteLen, start);
        // A resync began while this read was waiting, and may be over by now: the replay reads these lines itself, and
        // `position` counts in the file it went to.
        if (closed || resyncs !== began) return;
        position = start + bytesRead;
        processLineBytes(buf.subarray(0, bytesRead), start, leftover, file, onLiveLine);
      } finally {
        await fh.close();
      }
    } catch {
      /* ignore transient read errors (e.g. Elite has the file momentarily locked) */
    } finally {
      tailing = false;
    }
  };

  /** The byte the resync reached in `latest` when it says so (1.1b); else the file's size, as before. */
  const tailStartAfterResync = async (
    seed: JournalTailSeed | null | void,
    latest: string,
  ): Promise<number> =>
    seed && sameJournalPath(seed.path, latest) ? seed.size : (await fs.stat(latest)).size;

  /** Re-read every log and tail the newest from where the replay ended: after a rotation, a new window or a newest log that got shorter. */
  const resyncTo = async (latest: string, identity: string, why: string): Promise<void> => {
    stopTailWatch();
    resyncing = true;
    resyncs++;
    try {
      currentPath = latest;
      position = 0;
      leftover.bytes = Buffer.alloc(0);
      position = await tailStartAfterResync(await resyncAllJournalFiles(), latest);
      lastListIdentity = identity;
    } catch (e) {
      console.error(`[journalWatcher] resync after journal ${why} failed:`, e);
      throw e;
    } finally {
      resyncing = false;
    }
    refreshTailWatch();
  };

  const pulse = async (): Promise<void> => {
    /*
      Never while a resync is running.

      A rotation sends `pulse` into `resyncAllJournalFiles`, which resets the store and re-merges
      every log — about fifteen seconds on a full journal folder. The interval keeps firing the
      whole time, and the later pulses do **not** fall back out: `currentPath` is already the new
      file so they skip the rotation branch, then meet `identity !== lastListIdentity` — which is
      still stale, because that is only updated once the first resync finishes — and start a resync
      of their own. Each one resets the store the others are filling, and whichever finishes last
      saves the remains as a complete cache.

      That is how a 19,000-body merge became 215 bodies with one codex species, recorded as all 271
      files merged. It was always possible; a poll of 500 ms made it likely, because it is the ratio
      of the poll to the resync that decides how many of these pile up.
    */
    if (resyncing || closed) return;
    const listOpts = getListFilterOpts();
    const files = await listJournalFilesChronological(journalDir, listOpts);
    // A resync or a hold that began while the folder was being listed: the next poll looks again.
    if (resyncing || closed) return;
    const latest = files.length ? files[files.length - 1]! : null;
    const identity = files.map((p) => path.basename(p)).join("|");

    if (!latest) {
      stopTailWatch();
      lastListIdentity = null;
      return;
    }

    if (!sameJournalPath(latest, currentPath)) {
      await resyncTo(latest, identity, "rotation");
      return;
    }

    /*
      Only old files aged out of a "last N days" window (the list is the old one's tail): no replay. The store forgets
      them at the next rotation or start; a replay here reset the store and read every journal uncached each time one
      file aged out, mid-session (review 2026-11-10 A10).
    */
    if (lastListIdentity !== null && identity !== lastListIdentity && lastListIdentity.endsWith(`|${identity}`)) {
      lastListIdentity = identity;
    } else if (lastListIdentity !== null && identity !== lastListIdentity) {
      await resyncTo(latest, identity, "window change");
      return;
    }

    if (lastListIdentity === null) lastListIdentity = identity;
    // The folder vanished (a drive unplugged, a sync tool) and came back with the same newest file: the
    // file watch stopped with it, and only this poll was left to notice new lines (Fable 8.4).
    if (!watchTarget) refreshTailWatch();
    await tailChunk();
  };

  void (async () => {
    try {
      await pulse();
    } catch (e) {
      console.error("[journalWatcher] initial pulse failed:", e);
    } finally {
      /** Must always run: if the first pulse rejects, we still need to poll (previous bug = zero live updates). */
      ensurePoll();
      refreshTailWatch();
    }
  })();

  const hold = async (work: (at: JournalTailSeed) => Promise<void>): Promise<boolean> => {
    // What is being read now is applied first. No await between the last look and taking the watcher's place.
    while (!closed && (tailing || resyncing)) await new Promise((r) => setTimeout(r, 10));
    if (closed || !currentPath) return false;
    resyncing = true;
    try {
      await work({ path: currentPath, size: position - leftover.bytes.length });
    } finally {
      resyncing = false;
    }
    return true;
  };

  return {
    getPath: () => currentPath,
    hold,
    retimePoll,
    currentPollMs: () => armedPollMs,
    close: async () => {
      closed = true;
      if (poll) {
        clearInterval(poll);
        poll = null;
      }
      stopTailWatch();
    },
  };
}
