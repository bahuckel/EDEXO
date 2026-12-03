/**
 * One body of the galaxy body scan: its scan from the dump, companion and host star classes, the species asked,
 * distances and rows, and the region names and list (split out of galaxyBodyScan.ts, 1.4.4 §4: moves only).
 */
import { readBioBodiesSummary, type BioBodyRow, type BioBodySystem } from "./bioBodies.js";
import { type PlanetTemperatureBand } from "./matchSpecies.js";
import { estimatedTemperatureRangeForScan } from "./planetTemperature.js";
import { getCachedSpeciesDatabase } from "./snapshot.js";
import { ATM_TO_PA, EARTH_G_MS2 } from "../shared/journalPhysics.js";
import { hostStarClassKeys } from "../shared/hostStarGates.js";
import { getProjectRoot } from "./paths.js";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { RegionMapData } from "../shared/regionMap.js";
import type {
  GalaxyBodyScanDTO,
  GalaxyRegionOptionDTO,
  GalaxyRegionsDTO,
  PlanetScan,
  SpeciesEntry,
  SpeciesMatch,
  SpeciesMatchContext,
} from "../shared/types.js";
import { type GalaxyBodyScanQuery, atmosphereTypeFromDump, planetClassFromDump } from "./galaxyBodyScanGates.js";

/** A body record turned into the shape the matcher reads. */
export function scanFromBody(
  row: BioBodyRow,
  systemName: string,
  bodyName: string,
  systemAddress: number,
): PlanetScan {
  return {
    BodyName: bodyName,
    BodyID: row.bodyId,
    StarSystem: systemName,
    SystemAddress: systemAddress,
    PlanetClass: planetClassFromDump(row.subType),
    AtmosphereType: atmosphereTypeFromDump(row.atmosphere),
    // The prose form keeps the dump's whole string, `Hot` and all, exactly as the journal's own
    // `Atmosphere` field does — the temperature estimator reads it for "thin" and "thick".
    Atmosphere: row.atmosphere || undefined,
    // The dump's gees back into the journal's m/s², because that is what the matcher converts from.
    SurfaceGravity: row.gravityG > 0 ? row.gravityG * EARTH_G_MS2 : undefined,
    SurfaceTemperature: row.temperatureK > 0 ? row.temperatureK : undefined,
    // The dump's atmospheres back into the journal's pascals; see the note at the top of this file.
    SurfacePressure: row.pressureAtm > 0 ? row.pressureAtm * ATM_TO_PA : undefined,
    Volcanism: row.volcanism || undefined,
    Landable: (row.flags & 1) !== 0,
  };
}

/**
 * The system's other planet classes, for the companion-body gates (Amphora, the Brain Trees, Crystalline
 * Shards). A body's own class counts only when another body holds it too. Nothing on a version-1 file,
 * which leaves those gates unresolved, as before.
 */
export function companionClasses(
  sys: BioBodySystem,
  ownSubType: string,
): Pick<SpeciesMatchContext, "systemBodyClasses" | "systemBodyListComplete"> {
  if (!sys.planetClasses) return {};
  const twice = new Set(sys.planetClassesTwice ?? []);
  const classes = sys.planetClasses.filter((c) => c !== ownSubType || twice.has(c));
  return { ...(classes.length ? { systemBodyClasses: classes } : {}), systemBodyListComplete: sys.bodyListComplete };
}

/**
 * The host star, as far as this file knows it.
 *
 * The dump writes a spectral class (`K3`, `M9`) where the journal writes a `StarType`, so the
 * fragment gates read the raw string — `parentStarTypeIncludesAnyOf: ["K"]` is a substring test and
 * `K3` contains `K`. The class *set* is the app's own key (hostStarClass.ts, as speciesMatchContext
 * builds it from journals): `DA0` is `D` there, `WN0` is `W`. The colour parser this read before named
 * `DA`/`WN`/`AEBE`, which no host gate lists, and turned the dump's 18 long names (`White Dwarf (DA)
 * Star`, `Neutron Star`, `Black Hole`, `Wolf-Rayet N Star`) into `WHI`/`NEU`/`BLA`/`WOL`, so the
 * allow-list gates (Shards, Pluma, the Anemones) refused instead of reading the star (review 2026-11-07
 * §3.2.4, measured on bio-bodies.bin 2026-11-11).
 */
export function hostStarClassesOf(starType: string): string[] {
  return hostStarClassKeys([starType]);
}

/** Which species the commander asked about, resolved against the database. */
export function wantedEntries(query: GalaxyBodyScanQuery): SpeciesEntry[] {
  const db = getCachedSpeciesDatabase();
  const ids = new Set(query.speciesIds ?? []);
  if (ids.size > 0) return db.species.filter((e) => ids.has(e.id));
  const dirs = new Set(query.genusDirs ?? []);
  if (dirs.size > 0) return db.species.filter((e) => dirs.has(e.genusDataDir));
  return [];
}

export function distance(
  a: { x: number; y: number; z: number } | null | undefined,
  b: { x: number; y: number; z: number },
): number | null {
  if (!a) return null;
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** What the demotion helpers mutate — the rows `matchDatabaseToScan` builds, minus the display fields. */
export type MatchRow = Omit<SpeciesMatch, "photoUrl" | "photoNote" | "priceCredits">;

/**
 * The body's temperature band, which for a dump record is a measurement or nothing.
 *
 * `matchDatabaseToScan` resolves this the same way: a measured temperature is a band of zero width,
 * and only a body the dump never measured falls back to the estimator.
 */
export function tempBand(scan: PlanetScan): PlanetTemperatureBand | null {
  const t = scan.SurfaceTemperature;
  if (t != null && !Number.isNaN(t)) return { minK: t, maxK: t };
  const est = estimatedTemperatureRangeForScan(scan);
  return est ? { minK: est.tMin, maxK: est.tMax } : null;
}

export function empty(regionId: number, available: boolean): GalaxyBodyScanDTO {
  return {
    available,
    regionId,
    regionName: regionName(regionId),
    systemsWithCandidates: 0,
    systemsSearched: 0,
    systemsInRegion: 0,
    bodiesScanned: 0,
    bodiesGated: 0,
    bodiesBelowGravityFloor: 0,
    bodiesMatched: 0,
    matchedSystems: 0,
    speciesConsidered: 0,
    truncated: false,
    elapsedMs: 0,
    hits: [],
    spread: [],
  };
}

let regionNamesCache: readonly (string | null)[] | null = null;

/** Refresh exomastery (speciesCacheReload.ts): `data/exomastery/region-map.json` is read again. */
export function clearGalaxyRegionNamesCache(): void {
  regionNamesCache = null;
}

function regionNames(): readonly (string | null)[] {
  if (regionNamesCache) return regionNamesCache;
  try {
    const file = path.join(getProjectRoot(), "data", "exomastery", "region-map.json");
    const data = JSON.parse(readFileSync(file, "utf8")) as RegionMapData;
    return (regionNamesCache = data.regions);
  } catch {
    return (regionNamesCache = []);
  }
}

export function regionName(regionId: number): string | null {
  return regionNames()[regionId] ?? null;
}

/**
 * The regions this file actually holds, with their system counts.
 *
 * The counts are the point: a picker that offers all forty-two identically hides the fact that
 * Inner Orion Spur carries two orders of magnitude more systems than the far arms, which is the
 * difference between a one-second search and a slow one.
 */
let regionsCache: GalaxyRegionsDTO | null = null;

export function galaxyRegions(): GalaxyRegionsDTO {
  if (regionsCache) return regionsCache;
  /*
    A partial read, not `loadBioBodies`.

    The map screen asks for this the moment it opens. Answering it by loading the file would leave
    536 MB resident for the rest of the session on the strength of somebody looking at a map, so the
    summary reads only the region byte of each system record and keeps nothing. The file itself is
    loaded when a scan is actually run.
  */
  const summary = readBioBodiesSummary();
  if (!summary) {
    return (regionsCache = { available: false, regions: [], systemCount: 0, bodyCount: 0, fileBytes: 0 });
  }
  const counts = summary.systemsByRegion;
  const names = regionNames();
  const regions: GalaxyRegionOptionDTO[] = [];
  for (let i = 1; i < counts.length; i++) {
    const systems = counts[i]!;
    if (systems === 0) continue;
    regions.push({ regionId: i, name: names[i] ?? `Region ${i}`, systemCount: systems });
  }
  regions.sort((a, b) => a.name.localeCompare(b.name));
  return (regionsCache = {
    available: true,
    regions,
    systemCount: summary.systemCount,
    bodyCount: summary.bodyCount,
    fileBytes: summary.fileBytes,
  });
}
