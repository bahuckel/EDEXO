import type {
  PlanetScan,
  SpeciesDatabase,
  SpeciesMatch,
  SpeciesMatchContext,
  GenusEvidence,
  EstimatedSurfaceTempBand,
  OrganicGenusLock,
} from "../shared/types.js";
import { type SpatialCatalogue } from "../shared/spatialGates.js";
import { estimatedTemperatureRangeForScan } from "./planetTemperature.js";
import { dssHintsIncludeBacterium } from "../shared/genusHints.js";
import { filteringGenera } from "../shared/genusEvidence.js";
import { filterByGenusHints } from "./genusMatchUtils.js";
import { applyOrganicGenusLocks, ownOrganicLocks, collectOwnOrganicLockSpeciesIds } from "./organicLocks.js";
import { resolvePlanetTemperatureBand } from "./matchSpeciesBands.js";
import { isBacteriumSpeciesEntry } from "../shared/speciesBacterium.js";
import { runDemotionPasses } from "./demotionPasses.js";
export { speciesMatchesExcludingTempPressure, type CriteriaMatchResult } from "./matchSpeciesGates.js";
import { speciesMatchesCriteria } from "./matchSpeciesCriteria.js";
export { speciesMatchesCriteria };
export { REQUIRED_GAS_MIN_SHARE_PCT } from "../shared/atmosphereGasShare.js";
export { PRESENCE_BRANCH_FIELDS } from "../shared/presenceBranches.js";
export { gameGravityLimitG, gameTemperatureCeilingK } from "../shared/gameLimits.js";
export { describeTempBand, NUMERIC_GATE_TOLERANCE, resolvePlanetTemperatureBand } from "./matchSpeciesBands.js";
export type { PlanetTemperatureBand } from "./matchSpeciesBands.js";
export {
  demoteFailedSpatialGates,
  demoteFailedHostStarGates,
  demoteFailedSystemBodyGates,
  weighOutsideStarlight,
  OBSERVED_TEMP_TOLERANCE_K,
  demoteRegionallyRareSiblings,
} from "./demotionPasses.js";

export { isBacteriumSpeciesEntry };

function injectOrganicLockConfirmedSpecies(
  matches: Omit<SpeciesMatch, "photoUrl" | "photoNote" | "priceCredits">[],
  organicGenusLocks: OrganicGenusLock[] | null | undefined,
  db: SpeciesDatabase,
): { matches: Omit<SpeciesMatch, "photoUrl" | "photoNote" | "priceCredits">[]; injected: boolean } {
  // The body's own finds only: a sibling moon's species are a hint (its genus is merged into this
  // body's genus hints), and injected here they said "ScanOrganic on this body" about a moon nobody
  // had landed on (Skaude EX-A d1-228 5 c, 2026-10-03).
  const wantIds = collectOwnOrganicLockSpeciesIds(organicGenusLocks, db);
  if (!wantIds.length) return { matches, injected: false };
  const have = new Set(matches.map((m) => m.entry.id));
  let injected = false;
  const extra: Omit<SpeciesMatch, "photoUrl" | "photoNote" | "priceCredits">[] = [];
  for (const id of wantIds) {
    if (have.has(id)) continue;
    const entry = db.species.find((e) => e.id === id);
    if (!entry) continue;
    have.add(id);
    injected = true;
    extra.push({
      entry,
      reasons: [
        {
          field: "ScanOrganic",
          detail:
            "Journal ScanOrganic on this body identifies this species. Listed even when merged journal scan/DSS fields fail usual codex gates (inherited scan, moon parents, or estimator mismatch).",
        },
      ],
      approximateMatch: true,
    });
  }
  return { matches: [...matches, ...extra], injected };
}

/**
 * The tier the app shows by default.
 *
 * Since planet class and atmosphere stopped being walls, `matches` carries demoted rows too. Any
 * calculation that stands in for "what is on this body" — payout ranges, map value tiers, whether
 * the foot catalog needs to fill a gap — has to use this, or a 19 M Stratum listed at low
 * probability starts setting the expected value of every planet it disagrees with.
 */
export function shownSpeciesMatches<T extends { unlikely?: boolean }>(matches: T[]): T[] {
  return matches.filter((m) => !m.unlikely);
}

export interface MatchDatabaseRun {
  matches: Omit<SpeciesMatch, "photoUrl" | "photoNote" | "priceCredits">[];
  genusFilterActive: boolean;
  dssGenusNarrowing: boolean;
  estimatedSurfaceTempK: EstimatedSurfaceTempBand | null;
  approximateMatchingUsed: boolean;
}

export function matchDatabaseToScan(
  db: SpeciesDatabase,
  scan: PlanetScan,
  /** Who named which genera (shared/genusEvidence.ts): only a body's own DSS, Spansh's, or a sample filters. */
  genusEvidence: GenusEvidence | null,
  organicGenusLocks: OrganicGenusLock[] | null | undefined,
  options?: {
    includeBacterium?: boolean;
    matchContext?: SpeciesMatchContext | null;
    /** Phase 7 point catalogues. Absent means the spatial gates simply do not run. */
    spatialCatalogue?: SpatialCatalogue | null;
    /**
     * `FSSBodySignals` biological count for this body, when the game has reported one.
     *
     * The game places one genus per signal, so the count is a hard fact about the body and the
     * candidate list has to be able to satisfy it. Supplied here so a demotion can be undone when it
     * would leave fewer candidate genera than the game says are present — see
     * {@link restoreDemotionsBelowSignalCount}.
     */
    biologicalSignals?: number | null;
    /** True when `biologicalSignals` is a stand-in (an AutoScan-only body), not the game's count. */
    signalCountAssumed?: boolean;
  },
): MatchDatabaseRun {
  const genusHints = filteringGenera(genusEvidence);
  const includeBacterium = options?.includeBacterium === true;
  const matchContext = options?.matchContext ?? null;
  const species = includeBacterium ? db.species : db.species.filter((e) => !isBacteriumSpeciesEntry(e));

  let narrowed = filterByGenusHints(species, genusHints);
  /**
   * When DSS lists Bacterium (or bacterial codex hints), optionally keep bacterium rows alongside
   * other DSS genera. If DSS does not mention bacterium, do not re-inject it here — genus filter stands.
   */
  if (includeBacterium && dssHintsIncludeBacterium(genusHints)) {
    const bacteriumRows = species.filter(isBacteriumSpeciesEntry);
    const seen = new Set(narrowed.map((e) => e.id));
    for (const e of bacteriumRows) {
      if (!seen.has(e.id)) {
        narrowed.push(e);
        seen.add(e.id);
      }
    }
  }
  /*
    Only this body's own finds narrow a genus to their species (review 2026-11-10 A1). A twin moon's (`fromSibling`)
    are a hint: twins differ by up to 120 K and a genus's species by 5-10 K bands, so the twin's species often fails
    here, and as a filter it left the genus with no row at all.
    No rule drops Bacterium for a sample of another genus (A2): with a DSS list the genus filter above already did
    it; without one (FSS only) it removed the commonest genus from a body whose other signals were unknown.
  */
  narrowed = applyOrganicGenusLocks(narrowed, ownOrganicLocks(organicGenusLocks), db);
  // Species the game leaves out of the signal count are never named by a DSS, so no genus filter
  // or lock may remove them; their own gates (a known system) decide.
  for (const e of species) {
    if (e.criteria?.outsideSignalCount && !narrowed.some((x) => x.id === e.id)) narrowed.push(e);
  }
  const genusFilterActive = !!(genusHints && genusHints.length);
  const dssGenusNarrowing = genusFilterActive;
  /*
    DSS-only rows (the Thargoid entries, owner 2026-10-04): never predicted from the body. Only a DSS
    naming their genus lists them, then without any test of the body; a logged one comes back below
    through the organic locks like any find.
  */
  narrowed = narrowed.filter(
    (e) => !e.dssOnly || (genusFilterActive && filterByGenusHints([e], genusHints).length > 0),
  );

  const est = estimatedTemperatureRangeForScan(scan);
  const estimatedSurfaceTempK: EstimatedSurfaceTempBand | null = est
    ? { minK: est.tMin, maxK: est.tMax, midK: est.tMid }
    : scan.SurfaceTemperature != null
      ? (() => {
          const t = Math.round(scan.SurfaceTemperature!);
          return { minK: t, maxK: t, midK: t };
        })()
      : null;

  const planetTempBand = resolvePlanetTemperatureBand(scan, est);

  const strict: Omit<SpeciesMatch, "photoUrl" | "photoNote" | "priceCredits">[] = [];
  /**
   * Candidates whose only failures are weighted terms rather than walls. They are listed, tagged
   * with what demoted them, and collapsed behind "show unlikely (N)" in the UI - never deleted.
   * See {@link MatchReason.soft}: the planet-class list alone rejected 4.14% of the bodies where
   * the species was actually observed.
   */
  const unlikely: Omit<SpeciesMatch, "photoUrl" | "photoNote" | "priceCredits">[] = [];
  for (const entry of narrowed) {
    if (entry.dssOnly) {
      strict.push({ entry, reasons: [{ field: "Genus", detail: "The DSS named this genus on the body." }] });
      continue;
    }
    const r = speciesMatchesCriteria(entry, scan, planetTempBand, est, matchContext);
    if (r.ok) {
      strict.push(
        r.presenceFactor !== undefined
          ? { entry, reasons: r.reasons, presenceFactor: r.presenceFactor }
          : { entry, reasons: r.reasons },
      );
    } else if (r.softOnly) {
      unlikely.push({
        entry,
        reasons: [...(r.passed ?? []), ...r.reasons],
        unlikely: true,
        unlikelyReasons: r.reasons,
      });
    }
  }

  // The same passes, in the same order, as the galaxy body scan (demotionPasses.ts, B3).
  runDemotionPasses(strict, unlikely, {
    planetClass: scan.PlanetClass,
    matchContext,
    spatialCatalogue: options?.spatialCatalogue ?? null,
    biologicalSignals: options?.biologicalSignals ?? null,
    signalCountAssumed: options?.signalCountAssumed === true,
    dssNamed: (e) => genusFilterActive && filterByGenusHints([e], genusHints).length > 0,
    restoreGenera: genusFilterActive ? new Set(narrowed.map((e) => e.genusDataDir)) : null,
    restore: true,
  });

  if (strict.length > 0 || unlikely.length > 0) {
    const { matches, injected } = injectOrganicLockConfirmedSpecies(
      [...strict, ...unlikely],
      organicGenusLocks,
      db,
    );
    return {
      matches,
      genusFilterActive,
      dssGenusNarrowing,
      estimatedSurfaceTempK,
      // A demoted row is a real candidate with a named reason, not a distance guess, so it does not
      // put the whole panel into "approximate" mode.
      approximateMatchingUsed: injected,
    };
  }

  /**
   * Nothing matched, not even softly.
   *
   * There used to be four fallbacks here — DSS physical slack, nearest-by-temperature, a lone-genus
   * temperature stretch, and a closest-by-distance list capped at 8 — all of them compensation for a
   * strict path that returned nothing too often. Measured across 13,713 scanned bodies at every
   * slack setting, every one of them now fires **zero times**: once planet class and atmosphere
   * demote instead of excluding, something almost always lands in the unlikely tier, and exactly one
   * body in the whole corpus comes back empty.
   *
   * Guessing was the right answer to an empty list. It is the wrong answer to a list that is empty
   * because the body genuinely contradicts every species we know.
   */
  const { matches } = injectOrganicLockConfirmedSpecies([], organicGenusLocks, db);
  return {
    matches,
    genusFilterActive,
    dssGenusNarrowing,
    estimatedSurfaceTempK,
    approximateMatchingUsed: matches.length > 0,
  };
}
