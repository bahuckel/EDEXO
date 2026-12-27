/**
 * The on-foot catalog file: the parsed cache, batched writes and their flush, loading and saving, rows de-duplicated
 * and confirmations in order (split out of footScannedCatalog.ts, 1.4.4 §4: moves only).
 */
import { constants, copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { FootCatalogConfirmation, FootScannedEntry, FootScannedFile, SpeciesDatabase } from "../shared/types.js";
import { loadSpeciesDatabaseFromTree } from "./speciesTreeLoader.js";
import { setAsideUnreadable, writeFileAtomic } from "./atomicWrite.js";
import { catalogPath } from "./footScannedProfile.js";
import { writeUnlessReplaying } from "./replayWrites.js";

/**
 * Parsed catalog, keyed by file path and validated against the file's mtime + size. The file is
 * ~230 KB and was re-read and re-parsed on every snapshot build; the stat that replaces it costs
 * microseconds and still picks up edits made outside the app.
 */
const footCatalogCache = new Map<string, { mtimeMs: number; size: number; file: FootScannedFile }>();

const EMPTY_FOOT_CATALOG: FootScannedFile = { formatVersion: 1, entries: [] };

/*
  Writes are batched (owner, 2026-09-25 — the launcher froze after a long break).

  `recordFootScanned` runs for every ScanOrganic line, and a journal replay feeds it hundreds in a
  row. Each one used to re-read the 0.5 MB catalog and write it back, pretty-printed, and reload the
  whole species tree on top: most of a full re-merge's 28 s on the owner's journals, all of it on
  the thread the launcher window shares. Now the catalog lives in memory once changed, and reaches
  disk at most once a second — plus on shutdown and on process exit, so nothing is lost by closing.
*/
const FOOT_CATALOG_FLUSH_MS = 1_000;
const pendingCatalogWrites = new Map<string, FootScannedFile>();
let catalogFlushTimer: ReturnType<typeof setTimeout> | null = null;
/** Bumped on every change, so a signature moves the moment the catalog does, not when it is written. */
let catalogGeneration = 0;
let flushOnExitHooked = false;
/** Failed flushes in a row; the retry waits longer each time (plan 2.4, Fable 8.4). */
let failedFlushes = 0;

/**
 * The wait before retrying a flush that failed `n` times in a row: 5 s, doubling to 5 min. A full
 * disk or a locked file used to be retried every 5 s for ever, re-serialising the whole catalog each
 * time.
 */
export function footCatalogRetryMs(n: number): number {
  return Math.min(5 * 60_000, FOOT_CATALOG_FLUSH_MS * 5 * 2 ** Math.max(0, n - 1));
}

/** Write whatever is pending now. Called on shutdown and exit; tests call it to reach the disk. */
export function flushFootScannedCatalog(): void {
  if (catalogFlushTimer) {
    clearTimeout(catalogFlushTimer);
    catalogFlushTimer = null;
  }
  let failed = false;
  for (const [path, file] of [...pendingCatalogWrites]) {
    try {
      mkdirSync(dirname(path), { recursive: true });
      // Temp file and rename: a crash mid-write must not leave half a catalog of his finds.
      writeFileAtomic(path, `${JSON.stringify(file, null, 2)}\n`, "utf8");
      const st = statSync(path);
      footCatalogCache.set(path, { mtimeMs: st.mtimeMs, size: st.size, file });
      pendingCatalogWrites.delete(path);
    } catch {
      /*
        Kept pending, and tried again shortly. Dropping it here — the old behaviour — lost the rows:
        the next read went back to the file on disk, which never got them (code review A14).
      */
      failed = true;
    }
  }
  if (!failed) {
    failedFlushes = 0;
    return;
  }
  failedFlushes += 1;
  if (failedFlushes === 1) {
    console.error("[edexo-compare] Could not save the foot-scan catalog; it stays in memory and is retried.");
  }
  if (!catalogFlushTimer) {
    catalogFlushTimer = setTimeout(() => {
      catalogFlushTimer = null;
      flushFootScannedCatalog();
    }, footCatalogRetryMs(failedFlushes));
    catalogFlushTimer.unref?.();
  }
}

/** Cheap identity of the catalog for cache keys: file mtime + size + in-memory generation. */
/*
  The file's stamp, looked at once a second: every body's cache signature asks for it on every
  snapshot (~0.5 ms a refresh in stat calls, profiled 2026-10-01). The app's own writes move
  `catalogGeneration`, which is in the signature at once; a file changed by hand is seen within the second.
*/
let statMemo: { path: string; at: number; stamp: string } | null = null;

export function footScannedCatalogSignature(projectRoot: string): string {
  const p = catalogPath(projectRoot);
  const now = Date.now();
  if (!statMemo || statMemo.path !== p || now - statMemo.at >= 1000) {
    let stamp: string;
    try {
      const st = statSync(p);
      stamp = `${st.mtimeMs}:${st.size}`;
    } catch {
      stamp = "0:0";
    }
    statMemo = { path: p, at: now, stamp };
  }
  return `${statMemo.stamp}:${catalogGeneration}`;
}

/**
 * Forget what was read from disk. Rows not yet written are not a cache and are kept, with their retry
 * (code review 2026-10-10, A7): "refresh exomastery" flushes first, but when that flush failed the
 * rows waiting for the retry were dropped here, the loss code review A14 fixed coming back by another door.
 */
export function clearFootScannedCatalogCache(): void {
  footCatalogCache.clear();
  statMemo = null;
}

/** Tests only: everything, rows not yet written included. */
export function resetFootScannedCatalogForTests(): void {
  clearFootScannedCatalogCache();
  pendingCatalogWrites.clear();
  if (catalogFlushTimer) {
    clearTimeout(catalogFlushTimer);
    catalogFlushTimer = null;
  }
}

const ROW_TEXTS = [
  "recordedAt",
  "planetClass",
  "atmosphereNorm",
  "starSystem",
  "bodyName",
  "genusLocalised",
  "genusSymbol",
  "speciesLocalised",
  "speciesSymbol",
  "variantLocalised",
] as const satisfies readonly (keyof FootScannedEntry)[];

/**
 * The rows as every reader expects them: one damaged row (a file edited by hand) stopped every snapshot. A text that is
 * missing is empty, as it is for a find the game did not name; a row that names no body or species is left out.
 * An undamaged list comes back as it is.
 */
export function readableFootRows(entries: readonly unknown[]): FootScannedEntry[] {
  let damaged = false;
  const rows: FootScannedEntry[] = [];
  for (const e of entries) {
    const row = e as FootScannedEntry | null;
    if (!row || typeof row.id !== "string" || !Number.isFinite(row.systemAddress) || !Number.isFinite(row.bodyId)) {
      damaged = true;
      continue;
    }
    const missing = ROW_TEXTS.filter((k) => typeof row[k] !== "string");
    const read = missing.length ? { ...row, ...Object.fromEntries(missing.map((k) => [k, ""])) } : row;
    if (missing.length) damaged = true;
    if (![read.genusLocalised, read.genusSymbol, read.speciesLocalised, read.speciesSymbol, read.variantLocalised].some((t) => t.trim())) {
      damaged = true;
      continue;
    }
    rows.push(read);
  }
  return damaged ? rows : (entries as FootScannedEntry[]);
}

/** A copy of a file with damaged rows, once per state of it: the next save writes the readable ones alone. */
function keepDamagedCopy(path: string, mtimeMs: number): void {
  try {
    copyFileSync(path, `${path}.damaged-${Math.round(mtimeMs)}`, constants.COPYFILE_EXCL);
    console.error("[edexo-compare] The foot-scan catalog has damaged rows; a copy of it was kept beside it.");
  } catch {
    /* already kept, or the folder cannot be written */
  }
}

export function loadFootScannedCatalog(projectRoot: string): FootScannedFile {
  const path = catalogPath(projectRoot);
  // A change not yet on disk is still the catalog.
  const pending = pendingCatalogWrites.get(path);
  if (pending) return pending;
  let stat;
  try {
    stat = statSync(path);
  } catch {
    footCatalogCache.delete(path);
    return EMPTY_FOOT_CATALOG;
  }

  const cached = footCatalogCache.get(path);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.file;
  }

  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as FootScannedFile;
    if (!raw || raw.formatVersion !== 1 || !Array.isArray(raw.entries)) throw new Error("not a foot catalog");
    const entries = readableFootRows(raw.entries);
    if (entries !== raw.entries) {
      keepDamagedCopy(path, stat.mtimeMs);
      raw.entries = entries;
    }
    footCatalogCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, file: raw });
    return raw;
  } catch {
    /*
      Moved aside before the empty catalog is used (review 2026-11-10 C6): the next find was written over a torn file
      as a catalog holding that find alone.
    */
    footCatalogCache.delete(path);
    setAsideUnreadable(path);
    return EMPTY_FOOT_CATALOG;
  }
}

export function persistFootScanned(projectRoot: string, file: FootScannedFile): void {
  pendingCatalogWrites.set(catalogPath(projectRoot), file);
  catalogGeneration += 1;
  if (!flushOnExitHooked) {
    flushOnExitHooked = true;
    process.once("exit", flushFootScannedCatalog);
  }
  if (!catalogFlushTimer) {
    catalogFlushTimer = setTimeout(() => {
      catalogFlushTimer = null;
      writeUnlessReplaying("foot-scans", flushFootScannedCatalog);
    }, FOOT_CATALOG_FLUSH_MS);
    catalogFlushTimer.unref?.();
  }
}

/**
 * The species tree, loaded once per project root rather than once per ScanOrganic line. The app
 * drops it with {@link clearFootCatalogSpeciesDb} whenever it reloads its own copy.
 */
const catalogSpeciesDb = new Map<string, SpeciesDatabase>();

export function speciesDbForCatalog(projectRoot: string): SpeciesDatabase {
  let db = catalogSpeciesDb.get(projectRoot);
  if (!db) {
    db = loadSpeciesDatabaseFromTree(projectRoot);
    catalogSpeciesDb.set(projectRoot, db);
  }
  return db;
}

export function clearFootCatalogSpeciesDb(): void {
  catalogSpeciesDb.clear();
}

export function dedupeFootRowsById(rows: FootScannedEntry[]): FootScannedEntry[] {
  const seen = new Set<string>();
  const out: FootScannedEntry[] = [];
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

export function orderedConfirmations(rows: FootScannedEntry[]): FootCatalogConfirmation[] {
  // Strongest first, and every type the rows actually carry — a set that omitted `log` would make
  // logged-only species look like they had no confirmation at all.
  const present = new Set(rows.map((r) => r.confirmationSource ?? "analyse"));
  return (["analyse", "sample", "log"] as FootCatalogConfirmation[]).filter((c) => present.has(c));
}
