/**
 * The one place a tool reads the journal merge cache.
 *
 * Five scripts each had their own copy of "join the path, check it exists, sniff for gzip,
 * deserialize, decode, complain on a version mismatch" — and none of them said **which file** they
 * had read. That was survivable while there was one cache. There were two (§47): the packaged app
 * wrote `%APPDATA%\edexo-compare\.edexo-cache` and every probe read
 * `%LOCALAPPDATA%\ED Exo Compare\.edexo-cache`, so a measurement could silently describe a corpus
 * hours older than the one the commander had just flown.
 *
 * §47 removed the second location. Printing the path and its age stays anyway, because the cheapest
 * defence against measuring the wrong thing is saying out loud what was measured.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import v8 from "node:v8";
import { gunzipSync, zstdDecompressSync } from "node:zlib";
import { decodeJournalMergeCache } from "../src/server/journalMergeCacheEncoding.js";
import { JOURNAL_MERGE_CACHE_FORMAT } from "../src/server/gameState.js";
import type { JournalMergeCachePayload } from "../src/server/gameState.js";
import { PackedBodies } from "../src/server/packedBodies.js";
import { PackedSoldScans } from "../src/server/packedSoldScans.js";
import { SoldScanLists } from "../src/server/soldScanLists.js";
import { resolveJournalMergeCacheRoot } from "../src/server/paths.js";
import { buildSpeciesMatchContextFromRecords } from "../src/server/speciesMatchContext.js";
import type { BodyExoState, ExplorationScanRecord, SpeciesMatchContext } from "../src/shared/types.js";

/**
 * The app keeps one merge per commander since 1.3.1 (`commanders/<fid>/.edexo-cache`), and a tool has no active
 * commander, so the profile root has none. The newest commander's file then.
 */
export function journalMergeCachePath(): string {
  const root = resolveJournalMergeCacheRoot();
  const own = path.join(root, "journal-merge.payload.v8gz");
  if (existsSync(own)) return own;
  const commanders = path.join(path.dirname(root), "commanders");
  let best = own;
  let bestAt = -1;
  for (const fid of existsSync(commanders) ? readdirSync(commanders) : []) {
    const f = path.join(commanders, fid, ".edexo-cache", "journal-merge.payload.v8gz");
    const at = existsSync(f) ? statSync(f).mtimeMs : -1;
    if (at > bestAt) [best, bestAt] = [f, at];
  }
  return best;
}

function ageOf(file: string): string {
  try {
    const { mtime, size } = statSync(file);
    const minutes = Math.max(0, Math.round((Date.now() - mtime.getTime()) / 60000));
    const age =
      minutes < 60
        ? `${minutes} min`
        : minutes < 1440
          ? `${(minutes / 60).toFixed(1)} h`
          : `${(minutes / 1440).toFixed(1)} d`;
    return `${(size / 1e6).toFixed(1)} MB, written ${age} ago`;
  } catch {
    return "size unknown";
  }
}

/**
 * Load the cache every probe measures against, or exit with the reason.
 *
 * Exits rather than throws: these are one-shot CLI tools, and a stack trace over "run the app once"
 * helps nobody.
 */
/**
 * The cache file's bytes as a payload, whatever it was packed with (zstd since 1.4.4, gzip, JSON), with the sold
 * archive unpacked into `soldExplorationScans` and the bodies into `bodies`: the file holds both packed by system
 * (packedBySystem.ts), and a tool that reads those two would silently see no rows.
 * Null when the encoding is not the current one.
 */
export function decodeJournalMergeCacheFileForTool(raw: Buffer): JournalMergeCachePayload | null {
  const doc =
    raw.length >= 4 && raw.readUInt32LE(0) === 0xfd2fb528 // zstd since 1.4.4 (journalMergeCache.ts)
      ? v8.deserialize(zstdDecompressSync(raw))
      : raw[0] === 0x1f && raw[1] === 0x8b
        ? v8.deserialize(gunzipSync(raw))
        : JSON.parse(raw.toString("utf8"));
  const payload = decodeJournalMergeCache(doc);
  if (payload?.soldScansPacked) {
    const sold = new PackedSoldScans();
    sold.holdPacked(payload.soldScansPacked);
    payload.soldExplorationScans = [...sold.entries()];
  }
  if (payload) {
    const rows = new Map([...(payload.soldExplorationScans ?? []), ...payload.explorationScans]);
    const lists = new SoldScanLists((k) => rows.get(k));
    if (payload.bodiesPacked) {
      const bodies = new PackedBodies(lists);
      bodies.holdPacked(payload.bodiesPacked);
      payload.bodies = [...bodies.entries()];
    } else lists.restore(payload.bodies.map(([, b]) => b));
  }
  return payload;
}

export function loadJournalMergeCacheForTool(quiet = false): JournalMergeCachePayload {
  const payloadPath = journalMergeCachePath();
  if (!existsSync(payloadPath)) {
    console.error(`No journal merge cache at ${payloadPath}. Run the app once to build it.`);
    process.exit(1);
  }
  if (!quiet) console.log(`cache  ${payloadPath}  (${ageOf(payloadPath)})`);

  let payload: JournalMergeCachePayload | null;
  try {
    payload = decodeJournalMergeCacheFileForTool(readFileSync(payloadPath));
  } catch (e) {
    // The app's Electron can write a newer V8 format than this Node reads.
    if (process.versions.electron) throw e;
    console.error(`Cannot read ${payloadPath} in plain Node (${(e as Error).message}).
` + `Run it with the app's own Node: node scripts/in-electron.mjs <script>`);
    process.exit(1);
  }
  if (!payload) {
    console.error(
      `Cache at ${payloadPath} is not in the current encoding; delete it and let the app rebuild.`,
    );
    process.exit(1);
  }

  /*
   * Everything below is the app's own admission test, which this loader used to skip.
   *
   * The encoding check above only says the bytes parse. It says nothing about whether the payload is
   * the shape the current code writes, or whether it holds anything — and a probe that measures a
   * stale or truncated cache does not fail, it reports. On 2026-09-09 a build's smoke boot left this
   * cache at 125 kB carrying a complete 247-file manifest; the probes read it without a word and
   * measured 57 truth bodies instead of 453, and a floor sweep run across that change produced a
   * table of differences that were really just the corpus moving underneath it.
   *
   * So: refuse, loudly, rather than measure something nobody asked about.
   */
  if (payload.format !== JOURNAL_MERGE_CACHE_FORMAT) {
    console.error(
      `Cache at ${payloadPath} is format ${payload.format}; this build writes ${JOURNAL_MERGE_CACHE_FORMAT}.
` + `Run the app once so it replays the journals, then re-run this probe.`,
    );
    process.exit(1);
  }
  if (
    (payload.bodies?.length ?? 0) === 0 &&
    (payload.explorationScans?.length ?? 0) === 0 &&
    (payload.visitedSystems?.length ?? 0) === 0
  ) {
    console.error(
      `Cache at ${payloadPath} has a file manifest but no history — it was written by a run that was
` + `killed mid-replay. Delete it and run the app once.`,
    );
    process.exit(1);
  }
  return payload;
}

/**
 * The app's match context for a cached body, from the app's own builder (code review B1, 2026-09-27).
 *
 * Every probe used to build its own, each missing different gates, so each measured a slightly
 * different matcher from the one the app runs. The records index is the app's order (sold, then live
 * on top); the system's position stands in for the commander's, since the body was in the system he
 * was in when he scanned it — so the spatial gates judge it the way they did live.
 */
export function probeMatchContexts(payload: JournalMergeCachePayload): {
  contextFor: (b: BodyExoState) => SpeciesMatchContext | undefined;
  scansBySystem: Map<number, Map<number, ExplorationScanRecord>>;
  systemPositions: Map<number, { x: number; y: number; z: number }>;
} {
  const systemPositions = new Map<number, { x: number; y: number; z: number }>(payload.systemPositions ?? []);
  const scansBySystem = new Map<number, Map<number, ExplorationScanRecord>>();
  for (const [, r] of [...(payload.soldExplorationScans ?? []), ...payload.explorationScans]) {
    const byId = scansBySystem.get(r.systemAddress) ?? new Map<number, ExplorationScanRecord>();
    byId.set(r.bodyId, r);
    scansBySystem.set(r.systemAddress, byId);
  }
  const complete = new Set<number>(payload.fssAllBodiesCompleteSystems ?? []);
  const contextFor = (b: BodyExoState): SpeciesMatchContext | undefined => {
    const byId = scansBySystem.get(b.systemAddress) ?? new Map<number, ExplorationScanRecord>();
    const pos = systemPositions.get(b.systemAddress) ?? null;
    const ctx = buildSpeciesMatchContextFromRecords({
      exo: b,
      rec: byId.get(b.bodyId) ?? null,
      byId,
      regionCoords: pos,
      spatialCoords: pos,
      systemBodyListComplete: complete.has(b.systemAddress),
    });
    return Object.keys(ctx).length ? ctx : undefined;
  };
  return { contextFor, scansBySystem, systemPositions };
}
