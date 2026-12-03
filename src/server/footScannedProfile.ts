/**
 * The on-foot catalog's path and its one-time carry-over, and a scan's profile: the planet metrics a journal line
 * carries, a scan merged for Exomastery, an organic lock resolved to a species, a close profile (split out of
 * footScannedCatalog.ts, 1.4.4 §4: moves only).
 */
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { resolveFootScannedPath } from "./paths.js";
import { gameOrderSpeciesName } from "../shared/codexLog.js";
import type {
  ExplorationScanRecord,
  JournalLine,
  FootScannedEntry,
  GenusHint,
  OrganicGenusLock,
  PlanetScan,
  SpeciesDatabase,
  SpeciesEntry,
} from "../shared/types.js";
import { estimatedTemperatureRangeForScan, normalizeScanAtmosphereForMatch } from "./planetTemperature.js";
import { filterByGenusHints } from "./genusMatchUtils.js";
import { REL_TOLERANCE, withinRelative } from "./footScanCompare.js";

/** Where the catalog used to live, relative to the project root. See {@link catalogPath}. */
const LEGACY_REL_PATH = join("data", "foot_scanned.json");

/** Project roots already checked for a legacy file this process — the carry-over runs once each. */
const carriedOver = new Set<string>();

/**
 * Where the catalog lives, carrying the old file across the first time it is asked.
 *
 * It used to be `<projectRoot>/data/foot_scanned.json`, and in a packaged app the project root is
 * the install tree — so the file shipped inside releases and was deleted by the next build. It is
 * beside the user settings now; see {@link resolveFootScannedPath} for the whole argument.
 *
 * The old file is **copied, not moved**: the install tree it sits in is often read-only, and a
 * failed delete must not look like a failed migration. Everything here is best-effort — a catalog
 * that cannot be carried over is an empty one, never an error that stops the app.
 */
export function catalogPath(projectRoot: string): string {
  const live = resolveFootScannedPath();
  if (carriedOver.has(projectRoot)) return live;
  carriedOver.add(projectRoot);
  try {
    const legacy = join(projectRoot, LEGACY_REL_PATH);
    if (!existsSync(live) && existsSync(legacy)) {
      mkdirSync(dirname(live), { recursive: true });
      copyFileSync(legacy, live);
      console.info(`[edexo-compare] carried the on-foot catalog over from ${legacy}`);
    }
  } catch {
    /* an unreadable or unwritable location leaves the catalog empty, which the reader handles */
  }
  return live;
}

/** Forget the carry-over bookkeeping. Tests only, alongside {@link clearFootScannedCatalogCache}. */
export function resetFootScannedCarryOver(): void {
  carriedOver.clear();
}

/**
 * True when a journal line (e.g. `ScanOrganic`) carries planetary fields that should fold into
 * `mergeExplorationScan` so ED Exo merges journal + Spansh/EDSM like a full `Scan`.
 */
export function journalLineCarriesPlanetMetrics(line: JournalLine): boolean {
  const o = line as Record<string, unknown>;
  if (typeof o.PlanetClass === "string" && o.PlanetClass.trim()) return true;
  const numericKeys = [
    o.SurfaceTemperature,
    o.SurfaceGravity,
    o.SurfacePressure,
    o.Radius,
    o.MassEM,
    o.SemiMajorAxis,
    o.Eccentricity,
    o.OrbitalInclination,
    o.Periapsis,
    o.OrbitalPeriod,
    o.AscendingNode,
    o.MeanAnomaly,
    o.RotationPeriod,
    o.AxialTilt,
    (line as Record<string, unknown>).DistanceFromArrivalLS,
  ];
  if (numericKeys.some((x) => typeof x === "number" && Number.isFinite(x as number))) return true;
  if (typeof o.Landable === "boolean") return true;
  for (const s of [o.Atmosphere, o.AtmosphereType, o.TerraformState, o.Volcanism]) {
    if (typeof s === "string" && s.trim()) return true;
  }
  if (Array.isArray(o.Materials) && o.Materials.length > 0) return true;
  if (Array.isArray(o.AtmosphereComposition) && o.AtmosphereComposition.length > 0) return true;
  if (o.Composition && typeof o.Composition === "object" && Object.keys(o.Composition as object).length > 0)
    return true;
  return false;
}

/** Build matcher scan fields from merged journal `Scan` data (any system). */
export function planetScanFromExplorationRecord(r: ExplorationScanRecord): PlanetScan | null {
  if (!r.planetClass?.trim() && !r.atmosphereType?.trim() && !r.atmosphere?.trim()) return null;
  const materials =
    Array.isArray(r.materials) && r.materials.length > 0
      ? (r.materials as PlanetScan["materials"])
      : undefined;
  const atmosphereComposition =
    Array.isArray(r.atmosphereComposition) && r.atmosphereComposition.length > 0
      ? (r.atmosphereComposition as PlanetScan["atmosphereComposition"])
      : undefined;
  const composition = r.composition;
  return {
    BodyName: r.bodyName,
    BodyID: r.bodyId,
    StarSystem: r.starSystem,
    SystemAddress: r.systemAddress,
    PlanetClass: r.planetClass,
    Atmosphere: r.atmosphere,
    AtmosphereType: r.atmosphereType,
    SurfaceGravity: r.surfaceGravity,
    SurfaceTemperature: r.surfaceTemperature,
    SurfacePressure: r.surfacePressure,
    SemiMajorAxis: r.semiMajorAxis,
    TidalLock: r.tidalLock,
    Volcanism: r.volcanism,
    Landable: r.landable,
    TerraformState: r.terraformState,
    materials,
    atmosphereComposition,
    composition,
    radius: r.radius,
    MassEM: r.massEM,
    RotationPeriod: r.rotationPeriod,
    AxialTilt: r.axialTilt,
    OrbitalPeriod: r.orbitalPeriod,
    Eccentricity: r.eccentricity,
    OrbitalInclination: r.orbitalInclination,
    Periapsis: r.periapsis,
    AscendingNode: r.ascendingNode,
    MeanAnomaly: r.meanAnomaly,
    distanceFromArrivalLs: r.distanceFromArrivalLs,
  };
}

function nonemptyMaterials(a: PlanetScan["materials"] | undefined): boolean {
  return Array.isArray(a) && a.length > 0;
}

function nonemptyAtmo(a: PlanetScan["atmosphereComposition"] | undefined): boolean {
  return Array.isArray(a) && a.length > 0;
}

/**
 * Merge {@link BodyExoState.scan} with merged journal exploration data so exomastery sees detailed
 * `Materials` / `AtmosphereComposition` from `Scan` lines even when the body's `PlanetScan` object omits them.
 */
export function mergeScanForExomastery(
  scan: PlanetScan | null | undefined,
  rec: ExplorationScanRecord | null | undefined,
): PlanetScan | null {
  const fromRec = rec ? planetScanFromExplorationRecord(rec) : null;
  const base = scan?.PlanetClass?.trim() ? scan : fromRec;
  if (!base?.PlanetClass?.trim()) return null;
  if (!rec) return base;
  return {
    ...base,
    materials: nonemptyMaterials(base.materials)
      ? base.materials
      : nonemptyMaterials(rec.materials as PlanetScan["materials"])
        ? (rec.materials as PlanetScan["materials"])
        : base.materials,
    atmosphereComposition: nonemptyAtmo(base.atmosphereComposition)
      ? base.atmosphereComposition
      : nonemptyAtmo(rec.atmosphereComposition as PlanetScan["atmosphereComposition"])
        ? (rec.atmosphereComposition as PlanetScan["atmosphereComposition"])
        : base.atmosphereComposition,
    composition: base.composition ?? rec.composition,
    radius: base.radius ?? rec.radius,
    SemiMajorAxis: base.SemiMajorAxis ?? rec.semiMajorAxis,
    SurfacePressure: base.SurfacePressure ?? rec.surfacePressure,
    SurfaceGravity: base.SurfaceGravity ?? rec.surfaceGravity,
    SurfaceTemperature: base.SurfaceTemperature ?? rec.surfaceTemperature,
    Atmosphere: base.Atmosphere ?? rec.atmosphere,
    AtmosphereType: base.AtmosphereType ?? rec.atmosphereType,
    Volcanism: base.Volcanism ?? rec.volcanism,
    TerraformState: base.TerraformState ?? rec.terraformState,
    Landable: base.Landable ?? rec.landable,
    TidalLock: base.TidalLock ?? rec.tidalLock,
    MassEM: base.MassEM ?? rec.massEM,
    RotationPeriod: base.RotationPeriod ?? rec.rotationPeriod,
    AxialTilt: base.AxialTilt ?? rec.axialTilt,
    OrbitalPeriod: base.OrbitalPeriod ?? rec.orbitalPeriod,
    Eccentricity: base.Eccentricity ?? rec.eccentricity,
    OrbitalInclination: base.OrbitalInclination ?? rec.orbitalInclination,
    Periapsis: base.Periapsis ?? rec.periapsis,
    AscendingNode: base.AscendingNode ?? rec.ascendingNode,
    MeanAnomaly: base.MeanAnomaly ?? rec.meanAnomaly,
    distanceFromArrivalLs: base.distanceFromArrivalLs ?? rec.distanceFromArrivalLs,
  };
}

export function genusFold(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function normOrganicLabel(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/\s*\([^)]*\)\s*/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

export function speciesMatchesOrganicLabels(entry: SpeciesEntry, lock: OrganicGenusLock): boolean {
  // The game writes "Aureum Brain Tree" where the tree has "Brain Tree Aureum".
  const nd = normOrganicLabel(gameOrderSpeciesName(entry.displayName));
  const labels = [lock.variantLocalised, lock.speciesLocalised].filter((x): x is string => !!x?.trim());
  for (const lab of labels) {
    const nl = normOrganicLabel(lab);
    if (!nl) continue;
    if (nd === nl) return true;
    if (nd.includes(nl) || nl.includes(nd)) return true;
  }
  return false;
}

function resolveLockToSpeciesId(
  lock: OrganicGenusLock,
  genusDataDir: string,
  db: SpeciesDatabase,
): string | null {
  const cands = db.species.filter((s) => s.genusDataDir === genusDataDir);
  const hits = cands.filter((e) => speciesMatchesOrganicLabels(e, lock));
  if (hits.length === 1) return hits[0]!.id;
  return null;
}

export function resolveSpeciesIdFromLock(lock: OrganicGenusLock, db: SpeciesDatabase): string | null {
  const loc = lock.genusLocalised?.trim() || "";
  const sym = lock.genusSymbol?.trim() || "";
  const hint: GenusHint = { Genus_Localised: loc || sym, Genus: sym || loc };
  if (!hint.Genus_Localised?.trim()) return null;
  const narrowed = filterByGenusHints(db.species, [hint]);
  const dirs = new Set(narrowed.map((s) => s.genusDataDir));
  if (dirs.size !== 1) return null;
  const dir = [...dirs][0]!;
  return resolveLockToSpeciesId(lock, dir, db);
}

export function resolveSpeciesEntryFromOrganicLock(
  lock: OrganicGenusLock,
  db: SpeciesDatabase,
): SpeciesEntry | null {
  const id = resolveSpeciesIdFromLock(lock, db);
  if (!id) return null;
  return db.species.find((s) => s.id === id) ?? null;
}

export function entryIdFor(systemAddress: number, bodyId: number, lock: OrganicGenusLock): string {
  const g = normOrganicLabel(lock.genusSymbol || lock.genusLocalised);
  const s = normOrganicLabel(lock.speciesSymbol || lock.speciesLocalised);
  const v = normOrganicLabel(lock.variantLocalised);
  return `${systemAddress}:${bodyId}:${g}|${s}|${v}`;
}

function bandMid(minK: number, maxK: number): number {
  return (minK + maxK) / 2;
}

export function isCloseFootScanProfile(scan: PlanetScan, entry: FootScannedEntry): boolean {
  const pc = (scan.PlanetClass ?? "").trim();
  if (!pc || pc !== entry.planetClass.trim()) return false;

  const at = normalizeScanAtmosphereForMatch(scan);
  if (at !== entry.atmosphereNorm) return false;

  const est = estimatedTemperatureRangeForScan(scan);
  let curMin: number;
  let curMax: number;
  if (est) {
    curMin = est.tMin;
    curMax = est.tMax;
  } else if (scan.SurfaceTemperature != null && Number.isFinite(scan.SurfaceTemperature)) {
    const t = scan.SurfaceTemperature;
    curMin = t;
    curMax = t;
  } else {
    return false;
  }
  const curMid = bandMid(curMin, curMax);
  if (!withinRelative(curMid, entry.tempMidK, REL_TOLERANCE)) return false;

  const pScan = scan.SurfacePressure;
  const pEntry = entry.surfacePressure;
  if (pScan != null && Number.isFinite(pScan) && pEntry != null && Number.isFinite(pEntry)) {
    if (!withinRelative(pScan, pEntry, REL_TOLERANCE)) return false;
  }

  return true;
}
