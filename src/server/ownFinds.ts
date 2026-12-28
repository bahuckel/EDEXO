/**
 * My discoveries' Exobiology list: the foot catalogue's rows, and every species the journals name on a body that the
 * catalogue has no row for. The catalogue is written by `ScanOrganic` alone, so a plant named only by the composition
 * scanner (a `CodexEntry`, no landing) was flagged among the body's candidates and missing from the list.
 *
 * Made for the list and kept out of the catalogue: its rows teach the predictions and go into the export.
 */
import type { GameStateStore } from "./gameState.js";
import type { BodyExoState, OrganicGenusLock, OwnFindEntry, PlanetScan, SpeciesDatabase } from "../shared/types.js";
import { bodyKey } from "../shared/bodyKey.js";
import { getCachedSpeciesDatabase } from "./speciesDb.js";
import { footScannedCatalogSignature, ownFootEntriesNewestFirst, planetScanFromExplorationRecord } from "./footScannedCatalog.js";
import { entryIdFor, resolveSpeciesIdFromLock } from "./footScannedProfile.js";
import { estimatedTemperatureRangeForScan, normalizeScanAtmosphereForMatch } from "./planetTemperature.js";

const finite = (n: number | null | undefined): number | null => (n != null && Number.isFinite(n) ? n : null);

/** This commander's own scan of this body: not a sibling moon's hint, not another commander's log. */
const isOwn = (l: OrganicGenusLock): boolean => !l.fromSibling && l.source !== "spansh";

function howFar(l: OrganicGenusLock): NonNullable<OwnFindEntry["confirmationSource"]> {
  if (l.source === "codex") return "composition";
  return l.analysed ? "analyse" : (l.samples ?? 0) > 1 ? "sample" : "log";
}

/** The body's scan; a sold system's from the sold records. Null for a body never scanned. */
function scanOf(store: GameStateStore, b: BodyExoState): PlanetScan | null {
  if (b.scan?.PlanetClass?.trim()) return b.scan;
  const rec = store.physicsExplorationScan(bodyKey(b.systemAddress, b.bodyId));
  return rec ? planetScanFromExplorationRecord(rec) : null;
}

function rowFor(b: BodyExoState, lock: OrganicGenusLock, scan: PlanetScan | null, speciesEntryId: string | null): OwnFindEntry {
  const est = scan ? estimatedTemperatureRangeForScan(scan) : null;
  const t = finite(scan?.SurfaceTemperature);
  return {
    id: entryIdFor(b.systemAddress, b.bodyId, lock),
    recordedAt: lock.at ?? "",
    confirmationSource: howFar(lock),
    planetClass: scan?.PlanetClass?.trim() ?? "",
    atmosphereNorm: scan ? normalizeScanAtmosphereForMatch(scan) : "",
    surfacePressure: finite(scan?.SurfacePressure),
    surfaceTemperatureK: t,
    tempBandMinK: est?.tMin ?? t,
    tempBandMaxK: est?.tMax ?? t,
    tempMidK: est?.tMid ?? t,
    surfaceGravityMs2: finite(scan?.SurfaceGravity) ?? undefined,
    starSystem: b.starSystem,
    systemAddress: b.systemAddress,
    bodyId: b.bodyId,
    bodyName: b.bodyName,
    genusLocalised: lock.genusLocalised,
    genusSymbol: lock.genusSymbol,
    speciesLocalised: lock.speciesLocalised,
    speciesSymbol: lock.speciesSymbol,
    variantLocalised: lock.variantLocalised,
    speciesEntryId,
    dbProbableSpeciesId: null,
    dbProbableDisagreed: false,
  };
}

const speciesName = (r: { speciesLocalised: string }): string => r.speciesLocalised.trim().toLowerCase();

/** The finds the catalogue has no row for, and those of their bodies without a scan yet (it may still come). */
export function findsNotInCatalogue(
  store: GameStateStore,
  catalogue: readonly OwnFindEntry[],
  db: SpeciesDatabase,
): { rows: OwnFindEntry[]; unscanned: string[] } {
  const known = new Set<string>();
  for (const e of catalogue) {
    const bk = bodyKey(e.systemAddress, e.bodyId);
    known.add(`${bk}|${speciesName(e)}`);
    if (e.speciesEntryId) known.add(`${bk}|${e.speciesEntryId}`);
  }
  const rows: OwnFindEntry[] = [];
  const unscanned: string[] = [];
  for (const b of store.bodies.withLife()) {
    for (const lock of b.organicGenusLocks) {
      // Without a species it is a genus alone, which the body's signals say already.
      if (!isOwn(lock) || !speciesName(lock) || known.has(`${b.key}|${speciesName(lock)}`)) continue;
      const id = resolveSpeciesIdFromLock(lock, db);
      if (id && known.has(`${b.key}|${id}`)) continue;
      const body = store.bodies.get(b.key)!;
      const scan = scanOf(store, body);
      if (!scan) unscanned.push(b.key);
      rows.push(rowFor(body, lock, scan, id));
    }
  }
  return { rows, unscanned };
}

let memo: {
  store: GameStateStore;
  key: string;
  catalogue: readonly OwnFindEntry[];
  /** The bodies without a scan: looked at again when `scans` moves. */
  unscanned: string[];
  scans: number;
  rows: OwnFindEntry[];
} | null = null;

/**
 * The whole list, newest first, in every snapshot: made again only when the catalogue or a species on a body changed
 * (or, while a body has no scan, when one came in). The same array comes back otherwise. Never mutate the result.
 */
export function ownFindsNewestFirst(store: GameStateStore, projectRoot: string): OwnFindEntry[] {
  const catalogue = ownFootEntriesNewestFirst(projectRoot);
  const key = `${footScannedCatalogSignature(projectRoot)}#${store.organicLocksRevision}`;
  const scans = store.explorationScansRevision;
  if (memo?.store === store && memo.key === key && memo.catalogue === catalogue) {
    if (memo.scans === scans) return memo.rows;
    memo.scans = scans;
    const scanned = memo.unscanned.some((k) => {
      const b = store.bodies.get(k);
      return b != null && scanOf(store, b) != null;
    });
    if (!scanned) return memo.rows;
  }
  const { rows: more, unscanned } = findsNotInCatalogue(store, catalogue, getCachedSpeciesDatabase());
  const rows = more.length ? [...catalogue, ...more].sort((a, b) => b.recordedAt.localeCompare(a.recordedAt)) : catalogue;
  memo = { store, key, unscanned, scans, rows, catalogue };
  return rows;
}
