/*
  How the colonize store reads the journals (colonizeStore.ts): the one-time history pass, the 7-day window, following
  EDEXO's live lines (journalTap.ts) with the lines held during a read, and the catch-up after a re-read. Moved out of
  ColonizeStore unchanged (1.4.4 class refactor); the class keeps one-line methods that call these.
*/
import { promises as fs } from "node:fs";
import path from "node:path";
import { journalWindowCutoffUtcMs, listJournalFilesChronological, readJournalEvents } from "./journalFs";
import { readJournalFromOffset, type JournalLineAt } from "../journalWatcher.js";
import { onJournalReread, onLiveJournalLine } from "../journalTap.js";
import type { JournalLine } from "../../shared/types.js";
import { errorText } from "../errorText.js";
import type { ColonizeStore } from "./colonizeStore";

/** A journal file as a key for `reached`: one spelling per file whatever the caller passed. */
function fileKey(p: string): string {
  const r = path.resolve(p);
  return process.platform === "win32" ? r.toLowerCase() : r;
}

/** Bump when HISTORY_EVENTS reads more: every journal folder is read once more on the next start. */
/** 3 (2026-10-23): the delivery ledger (credits by week) needs every ColonisationContribution read once. */
const HISTORY_VERSION = 3;

/**
 * What the one-time history pass reads: the two construction events, and the docking and jumps that say which
 * system a site is in. Nothing else: cargo, markets, wings and carriers before the 7-day window are stale.
 */
const HISTORY_EVENTS = [
  // v1: construction sites and where they are
  "ColonisationConstructionDepot",
  "ColonisationContribution",
  "Docked",
  "Location",
  "FSDJump",
  "CarrierJump",
  // v2 (owner, 2026-10-22): markets he docked at and bought from, for Search and the plan; his carrier and its cargo
  "Market",
  "MarketBuy",
  "Undocked",
  "CarrierStats",
  "CarrierBuy",
  "CarrierLocation",
  "CargoTransfer",
];

/**
 * Once per journal folder (owner, 2026-10-21): the construction sites in every journal before the 7-day window,
 * so a site last visited weeks ago is there on the first start instead of after the next dock. Read before the
 * window, whose reset then clears what the old docking left behind (where the ship is docked, the system).
 * True when it ran to the end; the folder is remembered only after the window read succeeds too.
 */
export async function scanJournalHistory(s: ColonizeStore, dir: string, minMs: number, fromMs: number | null = null): Promise<boolean> {
  try {
    const all = await listJournalFilesChronological(dir, fromMs);
    const inWindow = new Set(await listJournalFilesChronological(dir, minMs));
    for (const file of all) {
      if (inWindow.has(file)) continue;
      await readJournalEvents(file, HISTORY_EVENTS, (j) => s.applyLine(j as JournalLine));
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    return true;
  } catch (e) {
    console.error("[colonize] journal history read failed:", e);
    return false;
  }
}

export async function replayJournalWindowInner(s: ColonizeStore): Promise<void> {
  s.lastError = null;
  const historyDir = s.getJournalDir();
  const scanHistory = s.historyScannedDir !== historyDir || s.historyScannedVersion < HISTORY_VERSION;
  // The old docking would otherwise say which carrier the ship is on; the window reset below clears the rest.
  const dockedCarrier = s.journal.dockedCarrierId;
  const historyRead = scanHistory && (await s.scanJournalHistory(historyDir, journalWindowCutoffUtcMs()));
  /*
    History read before: the journals since the last week's read began, now older than this week (review 2026-11-10
    B7: written while the app was closed, more than 7 days ago, they were never read). Read again where the last
    window already had them: the appenders skip what is recorded.
  */
  if (!scanHistory && s.windowReadFromMs != null)
    await s.scanJournalHistory(historyDir, journalWindowCutoffUtcMs(), s.windowReadFromMs);
  s.journal.dockedCarrierId = dockedCarrier;
  s.journal.shipCargoByName.clear();
  s.journal.shipCargoTimestamp = null;
  s.journal.shipCargoCapacity = null;
  s.journal.dockMarket = null;
  /** Replay clears the docked market, so the file must be read again even if it has not changed. */
  s.marketFileSig = null;
  s.journal.liveDocked = null;
  s.journal.lastDockedEconomy = null;
  s.journal.wingRoster = [];
  /*
    The shops (markets visited, purchases) are kept, not cleared: they come from the whole history and the saved
    state, and the week read again below only adds to them (purchases are recorded once; owner, 2026-10-22: Search
    found nothing because they were wiped at every start).
  */
  s.journal.mutationGen++;
  const dir = s.getJournalDir();
  const minMs = journalWindowCutoffUtcMs();
  let files: string[];
  try {
    files = await listJournalFilesChronological(dir, minMs);
  } catch (e) {
    s.lastError = errorText(e);
    s.bump();
    return;
  }
  s.journal.lineCtx = { starSystem: null, systemAddress: null };
  /**
   * Contributions and the two history series are deliberately NOT cleared here.
   * Replay only reads the last 7 days, so wiping them meant a project older than
   * a week lost every contribution and progress sample on each launch. The
   * appenders below skip anything at or before what is already recorded, so
   * re-reading the window is idempotent and the pre-window totals survive.
   */
  s.journal.mutationGen++;
  s.reached.clear();
  try {
    for (const file of files) {
      const end = await readJournalFromOffset(file, 0, (line) => {
        s.applyLine(line);
      });
      s.reached.set(fileKey(file), end);
      s.liveJournalPath = file;
      // Yield between files so the server stays responsive during long replays.
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  } catch (e) {
    s.lastError = errorText(e);
  }
  if (historyRead && !s.lastError) {
    s.historyScannedDir = historyDir;
    s.historyScannedVersion = HISTORY_VERSION;
  }
  if (!s.lastError) s.windowReadFromMs = minMs;
  s.bump();
}

export async function restartTailInner(s: ColonizeStore): Promise<void> {
  s.stopCargoWatch();
  s.stopMarketWatch();
  if (s.cargoResyncTimer) {
    clearTimeout(s.cargoResyncTimer);
    s.cargoResyncTimer = null;
  }
  if (s.marketResyncTimer) {
    clearTimeout(s.marketResyncTimer);
    s.marketResyncTimer = null;
  }
  s.stopFollowing();
  /*
    Follow first, then read: live lines that arrive during the read are held and checked against how far the read
    got, so none falls between the two and none is applied twice.
  */
  s.held = [];
  s.following.push(
    onLiveJournalLine((line, at) => s.offerLive(line, at)),
    onJournalReread(() => void s.catchUp()),
  );
  try {
    await s.replayJournalWindow();
    await s.loadShipCargoFromDisk();
  } finally {
    s.releaseHeld();
  }
  s.startCargoWatch();
  s.startMarketWatch();
  s.bump();
}

/** A live line from EDEXO's tail (journalTap.ts). */
export function offerLive(s: ColonizeStore, line: JournalLine, at: JournalLineAt): void {
  if (s.held) {
    s.held.push({ line, at });
    return;
  }
  s.applyLive(line, at);
}

export function applyLive(s: ColonizeStore, line: JournalLine, at: JournalLineAt): void {
  const key = fileKey(at.path);
  const reached = s.reached.get(key);
  /*
    A file this store has not read yet (the game started during the startup read, or just now): its opening lines
    (LoadGame, Location, Docked) came by EDEXO's re-read, not live, so taking this line would mark the file read past
    them. Read the file from its start instead; the line is in it (review 2026-10-24).
  */
  if (reached === undefined) {
    if (!s.catchUpQueued) {
      s.catchUpQueued = true;
      void s.catchUp().finally(() => {
        s.catchUpQueued = false;
      });
    }
    return;
  }
  if (at.end <= reached) return;
  s.reached.set(key, at.end);
  s.liveJournalPath = at.path;
  // A copy: the line is EDEXO's too, and parts of it are kept in the depot records.
  if (s.applyLine(structuredClone(line))) s.bumpFromJournal();
}

export function releaseHeld(s: ColonizeStore): void {
  const held = s.held ?? [];
  s.held = null;
  for (const { line, at } of held) s.applyLive(line, at);
}

export async function catchUpInner(s: ColonizeStore): Promise<void> {
  if (!s.following.length) return;
  s.held ??= [];
  let changed = false;
  try {
    const files = await listJournalFilesChronological(s.getJournalDir(), journalWindowCutoffUtcMs());
    for (const file of files) {
      const key = fileKey(file);
      const from = s.reached.get(key) ?? 0;
      let size = 0;
      try {
        size = (await fs.stat(file)).size;
      } catch {
        continue;
      }
      if (size <= from) continue;
      const end = await readJournalFromOffset(file, from, (line) => {
        if (s.applyLine(line)) changed = true;
      });
      s.reached.set(key, end);
      s.liveJournalPath = file;
    }
  } catch (e) {
    s.lastError = errorText(e);
  } finally {
    s.releaseHeld();
  }
  if (changed) s.bump();
  else s.bumpVolatile();
}

export function stopFollowing(s: ColonizeStore): void {
  for (const off of s.following) off();
  s.following = [];
  s.held = null;
}
