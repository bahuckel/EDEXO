import path from "node:path";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import * as zlib from "node:zlib";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { deserialize, serialize } from "node:v8";
import { perfTime } from "./perf.js";
import {
  decodeJournalMergeCache,
  encodeJournalMergeCache,
  JOURNAL_MERGE_CACHE_ENCODING,
  isReadableCacheEncoding,
} from "./journalMergeCacheEncoding.js";
import { promises as fsp } from "node:fs";
import type { GameStateStore } from "./gameState.js";

/*
  The compression runs on libuv's thread pool, not the main thread (plan F, 2026-10-01). The server
  runs in Electron's main process, and gzipSync + gunzipSync of the ~14 MB cache froze the launcher
  for up to 0.6 s at every start that had new journal lines to save. Turning the state into bytes
  (and back) still happens on the main thread: it has to see one consistent moment of the store.
*/
const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);
/*
  zstd where this Node has it (1.4.4 §5b): Electron 44's Node 24.22 does, the CLI pack's (pkg, Node 22.10) does not.
  On the owner's 102 MB payload it unpacks in ~95 ms against gzip's 150-240 ms — on the start-up's path, before the
  first page — and packs in ~0.2 s instead of ~1.5 s, to a smaller file (19.3 MB against 21.8). The file is read by
  its first bytes, so a gzip file (an older build, a Node without zstd) still reads; a zstd file where zstd is missing
  reads as a miss, and that start rebuilds from the journals once, then writes gzip.
*/
const zstdCompressAsync = typeof zlib.zstdCompress === "function" ? promisify(zlib.zstdCompress) : null;
const zstdDecompressAsync = typeof zlib.zstdDecompress === "function" ? promisify(zlib.zstdDecompress) : null;
/** A zstd frame's first four bytes, little endian (28 B5 2F FD). */
const ZSTD_MAGIC = 0xfd2fb528;

function packPayload(bytes: Buffer): Promise<Buffer> {
  return zstdCompressAsync
    ? zstdCompressAsync(bytes, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 3 } })
    : gzipAsync(bytes, { level: 6 });
}
import { JOURNAL_MERGE_CACHE_FORMAT, OLDEST_FORMAT_TO_OPEN, type JournalMergeCachePayload } from "./journalMergePayload.js";
import type { JournalHistoryPreset } from "../shared/journalHistoryPreset.js";
import { projectLocalJournalMergeCacheDir, resolveJournalMergeCacheRoot } from "./paths.js";

/**
 * Wrapper version for the JSON file envelope (payload has its own {@link JOURNAL_MERGE_CACHE_FORMAT}).
 * Bumped to 2 when the payload gained the compact on-disk encoding — a v1 meta is ignored, so the
 * cache is simply rebuilt from the journals on first run.
 */
const JOURNAL_CACHE_FILE_VERSION = 2;

export type JournalFileFingerprint = { baseName: string; size: number; mtimeMs: number };

export type JournalMergeMetaFile = {
  version: typeof JOURNAL_CACHE_FILE_VERSION;
  journalDir: string;
  files: JournalFileFingerprint[];
  /** Must match payload embedded `format`. */
  payloadFormat: number;
  /** On-disk encoding of the payload file; see journalMergeCacheEncoding.ts. */
  payloadEncoding?: number;
  /** Rolling journal window; absent on older caches (= treat as "all"). */
  journalHistoryPreset?: JournalHistoryPreset;
};

/** Incremental replay after hydrating a payload (newest log tail and/or brand-new log files). */
export type JournalCacheReplayStep =
  { kind: "tail"; path: string; startByte: number } | { kind: "full"; path: string };

export type JournalCacheLoadResult =
  | { hit: false }
  | {
      hit: true;
      payload: JournalMergeCachePayload;
      steps: JournalCacheReplayStep[];
      /** True when cache was read from `<projectRoot>/.edexo-cache` (migrate to user data on save). */
      loadedFromLegacy: boolean;
      /** Written in an older encoding: saved again in this one, so only one start pays for reading it. */
      older: boolean;
      /** An older version's copy (only when asked for): good to open with, never to save as this version's. */
      outdated: boolean;
    };

type PrepareFromDirResult =
  | { hit: false }
  | { hit: true; payload: JournalMergeCachePayload; steps: JournalCacheReplayStep[]; older: boolean; outdated: boolean };

function journalMergeMetaPathInDir(cacheDir: string): string {
  return path.join(cacheDir, "journal-merge.meta.json");
}

/**
 * Payload container: `v8.serialize` + gzip (zstd since 1.4.4 where Node has it; the name stays `.v8gz` so older
 * builds and the user-data migration find the file — {@link readPayloadBytes} tells the two by their first bytes).
 *
 * The structural encoding (journalMergeCacheEncoding.ts) took the file from 20.8 MB to 15.1 MB;
 * this container takes the same data to ~3 MB at the same load cost, measured on the reference
 * history: JSON 15.15 MB / 77 ms parse vs v8+gzip 3.08 MB / 77 ms read. JSON+gzip is 0.7 MB
 * smaller but 35 ms slower, and plain v8 saves almost nothing without the gzip.
 */
function journalMergePayloadPathInDir(cacheDir: string): string {
  return path.join(cacheDir, "journal-merge.payload.v8gz");
}

/** @deprecated JSON payload written before the v8+gzip container; deleted on the next save. */
function journalMergeJsonPayloadPathInDir(cacheDir: string): string {
  return path.join(cacheDir, "journal-merge.payload.json");
}

/** @deprecated Single-file cache from v1 — removed after first save with split files. */
function journalMergeSingleFilePathInDir(cacheDir: string): string {
  return path.join(cacheDir, "journal-merge.json");
}

export async function buildJournalFileManifest(fullPaths: string[]): Promise<JournalFileFingerprint[]> {
  const out: JournalFileFingerprint[] = [];
  for (const p of fullPaths) {
    const st = await fsp.stat(p);
    out.push({ baseName: path.basename(p), size: st.size, mtimeMs: st.mtimeMs });
  }
  return out;
}

/** What of the journals `m` a copy made of `c` has not read yet; null when it was made of other journals. */
export function buildReplaySteps(
  c: JournalFileFingerprint[],
  m: JournalFileFingerprint[],
  paths: string[],
): JournalCacheReplayStep[] | null {
  const k = c.length;
  const n = m.length;
  if (n < k) return null;
  for (let i = 0; i < k; i++) {
    if (m[i]!.baseName !== c[i]!.baseName) return null;
  }
  for (let i = 0; i < k - 1; i++) {
    if (m[i]!.size !== c[i]!.size) return null;
    // A closed journal rewritten at the same size (a restored backup) is not the one the cache read
    // (combined plan 1.1c). The newest file grows while the game runs, so only the older ones.
    if (Number.isFinite(c[i]!.mtimeMs) && Math.round(m[i]!.mtimeMs) !== Math.round(c[i]!.mtimeMs)) return null;
  }
  if (m[k - 1]!.size < c[k - 1]!.size) return null;

  const lastMatches = m[k - 1]!.size === c[k - 1]!.size;
  const steps: JournalCacheReplayStep[] = [];

  if (lastMatches && n === k) return steps;

  if (!lastMatches && n === k) {
    steps.push({ kind: "tail", path: paths[k - 1]!, startByte: c[k - 1]!.size });
    return steps;
  }

  if (lastMatches && n > k) {
    for (let j = k; j < n; j++) {
      steps.push({ kind: "full", path: paths[j]! });
    }
    return steps;
  }

  if (!lastMatches && n > k) {
    steps.push({ kind: "tail", path: paths[k - 1]!, startByte: c[k - 1]!.size });
    for (let j = k; j < n; j++) {
      steps.push({ kind: "full", path: paths[j]! });
    }
    return steps;
  }

  return null;
}

async function tryPrepareJournalCacheLoadFromDir(
  cacheDir: string,
  journalDirNorm: string,
  orderedFullPaths: string[],
  manifest: JournalFileFingerprint[],
  journalHistoryPreset: JournalHistoryPreset,
  outdatedToo: boolean,
): Promise<PrepareFromDirResult> {
  if (manifest.length === 0 || orderedFullPaths.length !== manifest.length) {
    return { hit: false };
  }

  const metaPath = journalMergeMetaPathInDir(cacheDir);
  const payloadPath = journalMergePayloadPathInDir(cacheDir);
  const legacySinglePath = journalMergeSingleFilePathInDir(cacheDir);

  if (existsSync(metaPath)) {
    let meta: JournalMergeMetaFile;
    try {
      meta = JSON.parse(readFileSync(metaPath, "utf8")) as JournalMergeMetaFile;
    } catch {
      return { hit: false };
    }
    const outdated =
      outdatedToo && meta.payloadFormat >= OLDEST_FORMAT_TO_OPEN && meta.payloadFormat < JOURNAL_MERGE_CACHE_FORMAT;
    if (
      meta.version !== JOURNAL_CACHE_FILE_VERSION ||
      !meta.files?.length ||
      !(meta.payloadFormat === JOURNAL_MERGE_CACHE_FORMAT || outdated) ||
      !isReadableCacheEncoding(meta.payloadEncoding)
    ) {
      return { hit: false };
    }
    if (path.normalize(meta.journalDir) !== path.normalize(journalDirNorm)) return { hit: false };
    const metaPreset = meta.journalHistoryPreset ?? "all";
    if (metaPreset !== journalHistoryPreset) return { hit: false };

    const steps = buildReplaySteps(meta.files, manifest, orderedFullPaths);
    if (steps === null) return { hit: false };

    if (!existsSync(payloadPath)) return { hit: false };
    let payload: JournalMergeCachePayload;
    try {
      const decoded = await unpackPayload(await fsp.readFile(payloadPath));
      if (!decoded) return { hit: false };
      payload = decoded;
    } catch {
      return { hit: false };
    }
    if (payload.format !== meta.payloadFormat) return { hit: false };
    // An already-poisoned cache from a build before the write guard: rebuild instead of restoring it.
    if (payloadIsEmptyHistory(payload)) return { hit: false };
    // The store takes this version's shape alone; what an older one lacks reads as not known.
    payload.format = JOURNAL_MERGE_CACHE_FORMAT;

    return { hit: true, payload, steps, older: meta.payloadEncoding !== JOURNAL_MERGE_CACHE_ENCODING, outdated };
  }

  if (existsSync(legacySinglePath)) {
    try {
      const doc = JSON.parse(readFileSync(legacySinglePath, "utf8")) as {
        version?: number;
        journalDir?: string;
        files?: JournalFileFingerprint[];
        payload?: JournalMergeCachePayload;
      };
      if (
        doc.version !== JOURNAL_CACHE_FILE_VERSION ||
        !doc.files?.length ||
        !doc.payload ||
        doc.payload.format !== JOURNAL_MERGE_CACHE_FORMAT
      ) {
        return { hit: false };
      }
      if (path.normalize(doc.journalDir ?? "") !== path.normalize(journalDirNorm)) {
        return { hit: false };
      }
      const docPreset =
        (doc as { journalHistoryPreset?: JournalHistoryPreset }).journalHistoryPreset ?? "all";
      if (docPreset !== journalHistoryPreset) return { hit: false };
      const steps = buildReplaySteps(doc.files, manifest, orderedFullPaths);
      if (steps === null) return { hit: false };
      return { hit: true, payload: doc.payload, steps, older: true, outdated: false };
    } catch {
      return { hit: false };
    }
  }

  return { hit: false };
}

/**
 * Reads **small** meta first; only loads and parses the large payload when fingerprints allow a fast path.
 * Tries persistent user-data cache first, then `<projectRoot>/.edexo-cache` for one-run migration.
 */
export async function tryPrepareJournalCacheLoad(
  projectRoot: string,
  journalDirNorm: string,
  orderedFullPaths: string[],
  manifest: JournalFileFingerprint[],
  journalHistoryPreset: JournalHistoryPreset,
  /** An older version's copy will do: the caller has the journals read again. */
  outdatedToo = false,
): Promise<JournalCacheLoadResult> {
  // A save under way finishes first: its two files change one after the other.
  await saveChain;
  const persistentDir = resolveJournalMergeCacheRoot();
  const a = await tryPrepareJournalCacheLoadFromDir(
    persistentDir,
    journalDirNorm,
    orderedFullPaths,
    manifest,
    journalHistoryPreset,
    outdatedToo,
  );
  if (a.hit) return { ...a, loadedFromLegacy: false };

  const legacyDir = projectLocalJournalMergeCacheDir(projectRoot);
  const b = await tryPrepareJournalCacheLoadFromDir(
    legacyDir,
    journalDirNorm,
    orderedFullPaths,
    manifest,
    journalHistoryPreset,
    outdatedToo,
  );
  if (b.hit) return { ...b, loadedFromLegacy: true };

  return { hit: false };
}

/** The payload in a file's bytes, unpacked off the main thread (zstd or gzip, by its first bytes); null when unreadable. */
export async function unpackPayload(packed: Buffer): Promise<JournalMergeCachePayload | null> {
  try {
    const zstd = packed.length >= 4 && packed.readUInt32LE(0) === ZSTD_MAGIC;
    if (zstd && !zstdDecompressAsync) return null;
    const bytes = await (zstd ? zstdDecompressAsync! : gunzipAsync)(packed);
    return perfTime("boot.mergeCacheParse", () => decodeJournalMergeCache(deserialize(bytes)));
  } catch {
    return null;
  }
}

function unlinkQuiet(p: string): void {
  try {
    if (existsSync(p)) unlinkSync(p);
  } catch {
    /* ignore */
  }
}

/** Remove split + single-file cache files under one directory (best-effort). */
function clearJournalMergeFilesInDir(cacheDir: string): void {
  for (const p of [
    journalMergeMetaPathInDir(cacheDir),
    journalMergePayloadPathInDir(cacheDir),
    journalMergeJsonPayloadPathInDir(cacheDir),
    journalMergeSingleFilePathInDir(cacheDir),
  ]) {
    unlinkQuiet(p);
  }
}

/**
 * A payload that says the commander has never seen anything.
 *
 * This is not a hypothetical. The owner's `%LOCALAPPDATA%\ED Exo Compare\.edexo-cache` held a
 * **538-byte** payload beside a complete 245-file manifest: every array empty, every system unvisited
 * — while the 7.6 MB cache at the previous user-data location held the real history. An empty payload
 * with a full manifest is self-perpetuating, because the next boot sees the manifest match, restores
 * nothing, replays nothing, and saves the same emptiness back. Nothing in the app could recover from
 * it; the only escape was deleting files by hand.
 *
 * So it is refused on both sides: never written when there were logs to read, and never trusted on
 * load. A commander with a genuinely empty journal folder gets `manifest.length === 0` and no cache
 * at all, which is the same outcome by a shorter road.
 */
function payloadIsEmptyHistory(p: JournalMergeCachePayload): boolean {
  return (
    (p.bodies?.length ?? 0) === 0 &&
    (p.bodiesPacked?.systems.length ?? 0) === 0 &&
    (p.explorationScans?.length ?? 0) === 0 &&
    (p.soldExplorationScans?.length ?? 0) === 0 &&
    (p.soldScansPacked?.systems.length ?? 0) === 0 &&
    (p.visitedSystems?.length ?? 0) === 0
  );
}

/** Saves run one at a time: two would share the temp file names. */
let saveChain: Promise<void> = Promise.resolve();

/** The two files of a journal cache before they are written. */
export type JournalMergeCacheFiles = { meta: JournalMergeMetaFile; packed: Buffer };

/** The store as it is now, not yet compressed; null when there is nothing worth keeping. Throws when it cannot be written out. */
function snapshotForCache(
  journalDirNorm: string,
  manifest: JournalFileFingerprint[],
  store: GameStateStore,
  journalHistoryPreset: JournalHistoryPreset,
): { meta: JournalMergeMetaFile; bytes: Buffer } | null {
  if (manifest.length === 0) return null;
  const payload = store.serializeJournalMergePayload();
  // Writing this would poison every later boot — see `payloadIsEmptyHistory`.
  if (payloadIsEmptyHistory(payload)) return null;
  const meta: JournalMergeMetaFile = {
    version: JOURNAL_CACHE_FILE_VERSION,
    journalDir: path.normalize(journalDirNorm),
    files: [...manifest],
    payloadFormat: JOURNAL_MERGE_CACHE_FORMAT,
    payloadEncoding: JOURNAL_MERGE_CACHE_ENCODING,
    journalHistoryPreset,
  };
  return { meta, bytes: serialize(encodeJournalMergeCache(payload)) };
}

/** The store as a journal cache, for another thread to take over and write ({@link writeJournalMergeCache}). */
export async function packJournalMergeCache(
  journalDirNorm: string,
  manifest: JournalFileFingerprint[],
  store: GameStateStore,
  journalHistoryPreset: JournalHistoryPreset,
): Promise<JournalMergeCacheFiles | null> {
  const s = snapshotForCache(journalDirNorm, manifest, store, journalHistoryPreset);
  return s && { meta: s.meta, packed: await packPayload(s.bytes) };
}

/** Writes a journal cache after the saves before it. Resolves when the files are in place; never rejects. */
export function writeJournalMergeCache(
  files: () => Promise<JournalMergeCacheFiles>,
  projectRoot: string,
): Promise<void> {
  const run = saveChain.then(async () => {
    try {
      await writeJournalMergeCacheFiles(await files(), projectRoot);
    } catch {
      /* non-fatal */
    }
  });
  saveChain = run;
  return run;
}

/**
 * Snapshot the store now (synchronously, so the cache is one consistent moment), then compress and
 * write it without holding the main thread. Resolves when the files are in place; never rejects.
 */
export function saveJournalMergeCache(
  journalDirNorm: string,
  manifest: JournalFileFingerprint[],
  store: GameStateStore,
  projectRoot: string,
  journalHistoryPreset: JournalHistoryPreset,
): Promise<void> {
  let s: ReturnType<typeof snapshotForCache>;
  try {
    s = snapshotForCache(journalDirNorm, manifest, store, journalHistoryPreset);
  } catch {
    return Promise.resolve(); // non-fatal
  }
  if (!s) return Promise.resolve();
  const { meta, bytes } = s;
  return writeJournalMergeCache(async () => ({ meta, packed: await packPayload(bytes) }), projectRoot);
}

/**
 * Writes journal merge cache under user data (survives rebuilds). Clears project-local cache
 * so stale duplicates are not left next to `resources/`.
 */
async function writeJournalMergeCacheFiles({ meta, packed }: JournalMergeCacheFiles, projectRoot: string): Promise<void> {
  try {
    const dir = resolveJournalMergeCacheRoot();
    mkdirSync(dir, { recursive: true });
    const payloadPath = journalMergePayloadPathInDir(dir);
    const metaPath = journalMergeMetaPathInDir(dir);
    const payloadTmp = `${payloadPath}.${process.pid}.tmp`;
    const metaTmp = `${metaPath}.${process.pid}.tmp`;
    try {
      await fsp.writeFile(payloadTmp, packed);
      await fsp.writeFile(metaTmp, JSON.stringify(meta), "utf8");
      /*
        A payload must never sit beside another save's meta: the replay steps come from the meta, and
        old steps over a newer payload apply lines twice. Both files are complete first; then the old
        meta goes before the new payload comes in, so a rename that fails (antivirus or the indexer
        holding a file on Windows) or a crash in between leaves no meta, which reads as a clean miss.
        An old meta that will not go keeps its own payload, and this save is given up.
      */
      unlinkQuiet(metaPath);
      if (existsSync(metaPath)) return;
      renameSync(payloadTmp, payloadPath);
      renameSync(metaTmp, metaPath);
    } finally {
      unlinkQuiet(payloadTmp);
      unlinkQuiet(metaTmp);
    }
    try {
      for (const stale of [journalMergeSingleFilePathInDir(dir), journalMergeJsonPayloadPathInDir(dir)]) {
        if (existsSync(stale)) unlinkSync(stale);
      }
    } catch {
      /* ignore */
    }
    clearJournalMergeFilesInDir(projectLocalJournalMergeCacheDir(projectRoot));
  } catch {
    /* non-fatal */
  }
}

export function removeJournalMergeCache(projectRoot: string): void {
  clearJournalMergeFilesInDir(resolveJournalMergeCacheRoot());
  clearJournalMergeFilesInDir(projectLocalJournalMergeCacheDir(projectRoot));
}
