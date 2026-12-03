/**
 * The galaxy body scan itself: a region's bodies through the gates and the criteria, spread across its cells,
 * within the time budget (split out of galaxyBodyScan.ts, 1.4.4 §4: moves only).
 */
import { BODY_DSS, loadBioBodies, type BioBodyRow } from "./bioBodies.js";
import { runDemotionPasses } from "./demotionPasses.js";
import { loadBioIndexAsync } from "./bioIndex.js";
import { clearsGravityOdds, gravityBiologyOdds } from "./gravityBiologyOdds.js";
import { speciesMatchesCriteria } from "./matchSpecies.js";
import { estimatedTemperatureRangeForScan } from "./planetTemperature.js";
import { loadSpatialCatalogue } from "./spatialCatalogue.js";
import { getCachedPriceIndex } from "./snapshot.js";
import { lookupPrice } from "./priceList.js";
import { sectorCellFromCoords, sectorCellKey } from "../shared/sectorName.js";
import { getProjectRoot } from "./paths.js";
import type { GalaxyBodyHitDTO, GalaxyBodyMatchDTO, GalaxyBodyScanDTO, SpeciesMatchContext } from "../shared/types.js";
import {
  type GalaxyBodyScanQuery,
  TIME_BUDGET_MS,
  atmosphereMask,
  cheapGateFor,
  dumpBodyHasAtmosphere,
  passesCheapGate,
  planetClassMask,
} from "./galaxyBodyScanGates.js";
import {
  type MatchRow,
  companionClasses,
  distance,
  empty,
  hostStarClassesOf,
  regionName,
  scanFromBody,
  tempBand,
  wantedEntries,
} from "./galaxyBodyScanRows.js";

/**
 * A galaxy-wide-looking sample for the map: one system per sector cell.
 *
 * The same reasoning as `galaxyValueSearch`'s spread — the list answers "which of these is nearest"
 * and the map answers "where does this live", and a nearest-first sample collapses into a dozen
 * pixels around the commander. Within a region the effect is milder, but a region is still 2,000 ly
 * across and the map is what the owner cares about.
 */
const SPREAD_CELLS = 500;

export async function galaxyBodyScan(query: GalaxyBodyScanQuery): Promise<GalaxyBodyScanDTO> {
  const t0 = Date.now();
  const file = loadBioBodies();
  const regionId = Math.trunc(query.regionId);
  if (!file) return empty(regionId, false);
  if (!(regionId > 0)) return empty(regionId, true);

  const wanted = wantedEntries(query);
  if (wanted.length === 0) return empty(regionId, true);
  const wantedIds = new Set(wanted.map((e) => e.id));
  const gate = cheapGateFor(wanted);
  /*
    Asked once per distinct string rather than once per body. The file interns its vocabulary — six
    planet classes and twenty-two atmospheres across 10.3 M bodies — so these cost a few hundred
    matcher calls at setup and save millions in the walk.
  */
  const classAllowed = planetClassMask(wanted, file.planetClasses());
  const atmoAllowed = atmosphereMask(wanted, file.atmospheres());

  /*
    The evidence filter, the owner's design: three independent ticks, and unticking one excludes.
    The first two are a property of the *body* — the dump's `genuses` list is present only when
    somebody probed it. The third is a property of the *system*, and this file knows nothing about
    it: whether anybody has walked a system is exactly what `bio-index.bin` records.
  */
  const wantUnprobed = query.includeUnprobed !== false;
  const wantProbed = query.includeProbed === true;
  const wantWalked = query.includeWalked === true;
  if (!wantUnprobed && !wantProbed) return empty(regionId, true);

  const prices = getCachedPriceIndex();
  const catalogue = loadSpatialCatalogue(getProjectRoot());
  // Read off the server's thread when not held (audit 2026-10-22): the synchronous loader stops every window.
  const index = await loadBioIndexAsync();

  /** Systems already ruled in or out by the codex index, so one lookup serves all of a system's bodies. */
  const systemWalked = new Map<number, boolean>();
  const walkedSystem = (systemIndex: number, id64: bigint): boolean => {
    let walked = systemWalked.get(systemIndex);
    if (walked === undefined) {
      const known = index?.lookup(id64) ?? null;
      // "Walked" means somebody logged a species here. A system with signals and nothing named is
      // still untouched, which is the whole set this feature exists to surface.
      walked = !!(known && known.species.length > 0);
      systemWalked.set(systemIndex, walked);
    }
    return walked;
  };

  /**
   * One body, decided.
   *
   * Inline in the walk rather than over a collected list: the cheap gate can leave a hundred
   * thousand rows on a loose question, and snapshotting all of them first is tens of megabytes held
   * for no reason when nearly all are about to be discarded.
   */
  const decide = (row: BioBodyRow, systemIndex: number): GalaxyBodyMatchDTO | null => {
    const sys = file.system(systemIndex);
    if (!wantWalked && walkedSystem(systemIndex, sys.id64)) return null;

    const bodyName = file.bodyName(systemIndex, row.bodyIndex);
    const scan = scanFromBody(row, sys.name, bodyName, Number(sys.id64));
    const region = regionName(sys.regionId);
    /*
      The host star is the one the body orbits where the file knows it (version 2, the dump's
      `hostStarBodyId`), the system primary otherwise; the primary is the main star the main-judged
      gates read (araneamus, pluma, the Anemones, Amphora), which passed silently while unset (B3).
      The tab's host set follows the brightest star (speciesMatchContext.ts); the dump has no light
      readings, so the orbital host stands in, as review item B2 argues it should everywhere.
    */
    const hostType = row.hostStarType || sys.starType;
    const mainClass = hostStarClassesOf(sys.starType)[0];
    const ctx: SpeciesMatchContext = {
      systemCoords: { x: sys.x, y: sys.y, z: sys.z },
      regionIndex: sys.regionId,
      ...(region ? { regionName: region } : {}),
      ...(hostType ? { parentStarType: hostType } : {}),
      hostStarClasses: hostStarClassesOf(hostType),
      ...(mainClass ? { systemMainStarClass: mainClass } : {}),
      ...(row.arrivalLs != null ? { distanceFromArrivalLs: row.arrivalLs } : {}),
      ...companionClasses(sys, row.subType),
      surfacePressureAtm: row.pressureAtm > 0 ? row.pressureAtm : null,
    };

    /*
      The wanted species only, rather than `matchDatabaseToScan`'s pass over all 108.

      This is the difference between a search and a coffee break: the full run weighs every species
      in the database against every body — measured at 23 s for one region — and 107 of those 108
      verdicts are thrown away a line later. `speciesMatchesCriteria` is the same function the full
      run calls per entry, so the gates are identical; only the ones nobody asked about are skipped.

      What is *not* reproduced is `restoreDemotionsBelowSignalCount`, which hands demotions back when
      the shown list would otherwise hold fewer genera than the FSS counted. It cannot be: that rule
      reasons about the whole candidate list, and there is no whole list here. It only ever adds
      rows, so its absence makes this shortlist narrower, never wider — the safe direction for a
      claim this weak.
    */
    const strict: MatchRow[] = [];
    const unlikely: MatchRow[] = [];
    const band = tempBand(scan);
    const est = estimatedTemperatureRangeForScan(scan);
    for (const entry of wanted) {
      const r = speciesMatchesCriteria(entry, scan, band, est, ctx);
      if (r.ok) strict.push({ entry, reasons: r.reasons });
      else if (r.softOnly) unlikely.push({ entry, reasons: r.reasons, unlikely: true });
    }
    if (strict.length === 0) return null;
    // The matcher's passes, in its order; the restore needs the whole list, which this never has.
    runDemotionPasses(strict, unlikely, {
      planetClass: scan.PlanetClass,
      matchContext: ctx,
      spatialCatalogue: catalogue,
      biologicalSignals: row.bioCount > 0 ? row.bioCount : null,
      signalCountAssumed: false,
      dssNamed: () => false,
      restoreGenera: null,
      restore: false,
    });

    /*
      Un-demoted only. `unlikely` is the matcher saying "this contradicts the body on one axis",
      which is useful on a body the commander is standing next to — where the full list is the
      honest answer — and noise in a shortlist drawn from ten million strangers' worlds.
    */
    const species = strict
      .filter((m) => wantedIds.has(m.entry.id) && !m.unlikely)
      .map((m) => {
        const baseCr = lookupPrice(prices, m.entry.displayName, m.entry.id) ?? 0;
        /*
          The 5× figure is the honest one here, and the only credit number in this feature that is
          not a guess: nobody has walked these bodies, which is the filter's whole premise, so first
          footfall is what a commander who flies out there would actually be paid.
        */
        return {
          speciesId: m.entry.id,
          displayName: m.entry.displayName,
          baseCr,
          firstFootfallCr: baseCr * 5,
        };
      })
      .sort((a, b) => b.baseCr - a.baseCr);
    if (species.length === 0) return null;

    return {
      bodyId: row.bodyId,
      bodyName,
      planetClass: row.subType,
      atmosphere: row.atmosphere,
      volcanism: row.volcanism,
      temperatureK: row.temperatureK,
      gravityG: row.gravityG,
      pressureAtm: row.pressureAtm,
      bioCount: row.bioCount,
      landable: (row.flags & 1) !== 0,
      probed: (row.flags & BODY_DSS) !== 0,
      species,
      gravityOdds: gravityBiologyOdds(row.gravityG, dumpBodyHasAtmosphere(row.atmosphere)),
    };
  };

  let bodiesScanned = 0;
  let bodiesGated = 0;
  /** Dropped by the commander's gravity floor, so the panel can say how many and not just show fewer. */
  let bodiesBelowGravityFloor = 0;
  const minGravityOddsPct = Math.max(0, Math.min(100, Math.round(query.minGravityOddsPct ?? 0)));
  let bodiesMatched = 0;
  let matchedSystems = 0;
  let truncated = false;
  const candidateSystems = new Set<number>();

  const limit = Math.max(1, Math.min(query.limit ?? 200, 2000));
  /*
    Bounded storage, because the counts and the rows are different sizes of answer.

    Stratum in Inner Orion Spur matches 357,089 bodies across 234,807 systems, and holding all of
    them as DTOs measured just under a gigabyte of heap for a list that shows two hundred. The
    counters below stay exact — they are integers — while only the nearest few hundred systems are
    kept, pruned whenever the buffer grows past a few times the limit. Nearest-first is therefore
    still *exact*: the walk covers the whole region and only the losers are discarded.
  */
  const kept: GalaxyBodyHitDTO[] = [];
  const better = query.from
    ? (a: GalaxyBodyHitDTO, b: GalaxyBodyHitDTO) => {
        if (a.distanceLy == null) return b.distanceLy == null ? 0 : 1;
        if (b.distanceLy == null) return -1;
        return a.distanceLy - b.distanceLy;
      }
    : (a: GalaxyBodyHitDTO, b: GalaxyBodyHitDTO) => b.bodies.length - a.bodies.length;
  const prune = () => {
    if (kept.length <= limit * 4) return;
    kept.sort(better);
    kept.length = limit;
  };

  // One system per sector cell for the map. Bounded by the region's own footprint — a region spans
  // a few hundred 1,280 ly cells — so this needs no pruning of its own.
  const best = new Map<string, GalaxyBodyHitDTO>();

  const systems = file.regionSystemIndices(regionId);
  let systemsSearched = 0;
  for (let s = 0; s < systems.length; s++) {
    const systemIndex = systems[s]!;
    systemsSearched++;
    let rows: GalaxyBodyMatchDTO[] | null = null;
    file.forEachBodyOfSystem(systemIndex, (b) => {
      bodiesScanned++;
      const probed = (b.flags & BODY_DSS) !== 0;
      if (probed ? !wantProbed : !wantUnprobed) return;
      if (!classAllowed.has(b.subType)) return;
      if (atmoAllowed && !atmoAllowed.has(b.atmosphere)) return;
      if (!passesCheapGate(b, gate)) return;
      /*
        The commander's gravity floor, when they set one.

        Here rather than after the matcher because it is cheap and skipping the matcher is the
        expensive work saved — and it is counted *out* of `bodiesGated`, so the panel's "gated" and
        "matched" figures keep meaning what they have always meant. Unlike everything else in this
        gate it is not a superset of the matcher: it is the commander deliberately narrowing the
        shortlist, which is why it is off unless asked for.
      */
      if (
        minGravityOddsPct > 0 &&
        !clearsGravityOdds(b.gravityG, dumpBodyHasAtmosphere(b.atmosphere), minGravityOddsPct)
      ) {
        bodiesBelowGravityFloor++;
        return;
      }
      bodiesGated++;
      candidateSystems.add(systemIndex);
      const hit = decide(b.snapshot(), systemIndex);
      if (!hit) return;
      bodiesMatched++;
      if (rows) rows.push(hit);
      else rows = [hit];
      return;
    });

    if (rows) {
      matchedSystems++;
      const sys = file.system(systemIndex);
      const hit: GalaxyBodyHitDTO = {
        systemAddress: Number(sys.id64),
        starSystem: sys.name,
        x: sys.x,
        y: sys.y,
        z: sys.z,
        regionId: sys.regionId,
        starType: sys.starType,
        distanceLy: distance(query.from, sys),
        walked: walkedSystem(systemIndex, sys.id64),
        bioBodyCount: sys.bioBodyCount,
        bodies: (rows as GalaxyBodyMatchDTO[]).sort((a, b) => b.bioCount - a.bioCount || a.bodyId - b.bodyId),
      };
      kept.push(hit);
      prune();
      const key = sectorCellKey(sectorCellFromCoords(hit.x, hit.y, hit.z));
      const held = best.get(key);
      if (!held || hit.bodies.length > held.bodies.length) best.set(key, hit);
    }

    /*
      Give the event loop a turn, and check the clock while we are here.

      Seconds of *uninterrupted* work would stop the journal watcher, the websocket and every other
      request in the process — a commander flying while they search would watch the app go deaf.
      Every 4,096 systems costs a few milliseconds of latency at most.

      The budget is checked at the same boundary because a region is walked in system order, so
      stopping anywhere makes the answer a prefix of the region rather than a sample of it. That is
      only honest if the caller is told, which is what `systemsSearched` is for.
    */
    if ((s & 0x0fff) === 0x0fff) {
      await new Promise<void>((r) => setImmediate(r));
      if (Date.now() - t0 > TIME_BUDGET_MS) {
        truncated = true;
        break;
      }
    }
  }

  kept.sort(better);
  const hits = kept.slice(0, limit);
  const spread = [...best.values()].sort((a, b) => b.bodies.length - a.bodies.length).slice(0, SPREAD_CELLS);

  return {
    available: true,
    regionId,
    regionName: regionName(regionId),
    systemsWithCandidates: candidateSystems.size,
    systemsSearched,
    systemsInRegion: systems.length,
    bodiesScanned,
    bodiesGated,
    bodiesBelowGravityFloor,
    bodiesMatched,
    matchedSystems,
    speciesConsidered: wanted.length,
    truncated,
    elapsedMs: Date.now() - t0,
    hits,
    spread,
    spreadCells: best.size,
  };
}
