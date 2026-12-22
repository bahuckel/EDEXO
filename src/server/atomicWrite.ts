/**
 * Write a file whole or not at all (code review 2026-10-10, A3): into a temporary file beside it, then
 * renamed over it, so a crash or power cut mid-write leaves the previous file, never half of the new one.
 * Ten user-data files were written in place; a torn settings, notices or prediction file was read back as
 * unreadable and replaced with defaults. Throws like `writeFileSync` does: callers keep their own catch.
 *
 * 1.2.19 review: the temporary file is flushed to disk before the rename (without it a power cut could leave an empty
 * file in place of both), and the rename is tried again for a moment when Windows reports the file busy — antivirus
 * or the search indexer opening the new file for a few milliseconds made a save fail outright.
 */
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, renameSync, rmSync, writeFileSync, type WriteFileOptions } from "node:fs";
import { open, rename, rm } from "node:fs/promises";
import path from "node:path";

const BUSY = new Set(["EPERM", "EBUSY", "EACCES"]);

/** Wait `ms` without an event loop turn: a save is synchronous for its callers. */
function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function renameWithRetry(from: string, to: string, tries = 5): void {
  for (let i = 1; ; i++) {
    try {
      renameSync(from, to);
      return;
    } catch (e) {
      if (i >= tries || !BUSY.has((e as NodeJS.ErrnoException)?.code ?? "")) throw e;
      pause(40 * i);
    }
  }
}

export function writeFileAtomic(file: string, data: string | NodeJS.ArrayBufferView, options: WriteFileOptions = "utf8"): void {
  const tmp = `${file}.tmp-${process.pid}`;
  // A `mode` in the options is the new file's (the temporary file is opened here, so writeFileSync would ignore it).
  const mode = typeof options === "object" && options?.mode != null ? options.mode : undefined;
  try {
    const fd = openSync(tmp, "w", mode);
    try {
      writeFileSync(fd, data, options);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameWithRetry(tmp, file);
  } catch (e) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* nothing left to tidy */
    }
    throw e;
  }
}

let asyncWrites = 0;
/**
 * {@link writeFileAtomic} without holding the server up while the disk works (Colonize's stores, megabytes at a time).
 * The temporary name is unique per call: two saves of one file at once must not rename each other's half.
 */
export async function writeFileAtomicAsync(file: string, data: string): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}-${++asyncWrites}`;
  try {
    const fh = await open(tmp, "w");
    try {
      await fh.writeFile(data, "utf8");
      await fh.sync();
    } finally {
      await fh.close();
    }
    for (let i = 1; ; i++) {
      try {
        await rename(tmp, file);
        return;
      } catch (e) {
        if (i >= 5 || !BUSY.has((e as NodeJS.ErrnoException)?.code ?? "")) throw e;
        await new Promise((r) => setTimeout(r, 40 * i));
      }
    }
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/**
 * A user-data file that no longer reads is moved aside as `<name>.unreadable-<time>`, not left for the next save to
 * replace with what is in memory (review 2026-11-10 C6): bookmarks, saved boxels, gas-giant marks and the foot
 * catalog started empty over a torn or empty file, and the next change wrote that emptiness over his data. The copy
 * is for recovering by hand. Best-effort: the path of the copy, or null when it could not be moved.
 */
export function setAsideUnreadable(file: string): string | null {
  const aside = `${file}.unreadable-${Date.now()}`;
  try {
    renameWithRetry(file, aside);
    return aside;
  } catch {
    return null;
  }
}

/** Copies of `target` moved aside by an earlier replace; one still open somewhere stays for the next time. */
function removeOldCopies(target: string): void {
  const base = `${path.basename(target)}.old-`;
  for (const f of readdirSync(path.dirname(target)))
    if (f.startsWith(base))
      try {
        rmSync(path.join(path.dirname(target), f), { force: true });
      } catch {
        /* still held */
      }
}

/**
 * A finished download put in place of a file the app may still have open (owner 2026-12-18: "Boxel facts - Update
 * available · failed - retry failed too": EPERM renaming boxel-neutron-facts.bin.part over the table the predictions
 * still read). Windows refuses to replace an open file, but lets it be renamed (Node opens files with share-delete): the
 * old one is moved aside as `<name>.old-<time>`, the new one takes its name, and the old one is removed (at once where
 * Windows allows, else when the last handle closes; leftovers from an earlier run are removed first). Readers keep their
 * handle on the old file until they let go, as the deferred closes in neutronIndex.ts and predictedNeutrons.ts expect.
 */
export function replaceOpenFile(part: string, target: string): void {
  // Nothing to replace (a first download): the plain rename with its full retries. A refusal here is the part's own
  // (antivirus still reading it), and moving a missing target aside would only hide it behind ENOENT (review 2026-12-18).
  if (!existsSync(target)) return renameWithRetry(part, target);
  try {
    renameWithRetry(part, target, 2);
    return;
  } catch (e) {
    if (!BUSY.has((e as NodeJS.ErrnoException)?.code ?? "")) throw e;
  }
  removeOldCopies(target);
  const aside = `${target}.old-${Date.now()}`;
  renameWithRetry(target, aside);
  try {
    renameWithRetry(part, target);
  } catch (e) {
    try {
      renameSync(aside, target);
    } catch {
      /* the old file stays aside; the part is the caller's to remove */
    }
    throw e;
  }
  try {
    rmSync(aside, { force: true });
  } catch {
    /* removed by the next replace */
  }
}

/**
 * Finished downloads that belong together, all in place or none: every old file is moved aside first (open or not, as
 * above), and when one new file cannot go in, the old ones get their names back.
 */
export function replaceOpenFilesTogether(files: { part: string; target: string }[]): void {
  const moved: { target: string; aside: string | null; placed: boolean }[] = [];
  try {
    for (const { part, target } of files) {
      const had = existsSync(target);
      if (had) removeOldCopies(target);
      const aside = had ? `${target}.old-${Date.now()}` : null;
      if (aside) renameWithRetry(target, aside);
      const m = { target, aside, placed: false };
      moved.push(m);
      renameWithRetry(part, target);
      m.placed = true;
    }
  } catch (e) {
    for (const m of moved.reverse())
      try {
        if (m.placed) rmSync(m.target, { force: true });
        if (m.aside) renameSync(m.aside, m.target);
      } catch {
        /* the old file stays aside */
      }
    throw e;
  }
  for (const { target } of moved) removeOldCopies(target);
}
