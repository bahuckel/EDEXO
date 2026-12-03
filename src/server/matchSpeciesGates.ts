/**
 * The journal gates of one species against one body, all but temperature and pressure (split out of
 * matchSpecies.ts, 1.4.4 §4: moves only). matchSpeciesCriteria.ts adds temperature and pressure on top.
 *
 * Each gate is a function of its own (1.4.4 §4): the body (matchSpeciesGatesBody.ts), the air
 * (matchSpeciesGatesAtmosphere.ts), the stars (matchSpeciesGatesStar.ts) and the place (matchSpeciesGatesPlace.ts).
 * speciesMatchesExcludingTempPressure calls them in the order they always ran, which is the order of the reasons
 * the UI shows.
 */
import type { PlanetScan, SpeciesEntry, SpeciesMatchContext, MatchReason } from "../shared/types.js";
import { normalizeScanAtmosphereForMatch } from "../shared/scanAtmosphereMatch.js";
import type { GateRun } from "./matchSpeciesGateRun.js";
import { gravityGate, landableGate, planetClassGate, volcanismGate } from "./matchSpeciesGatesBody.js";
import {
  atmosphereTypeGate,
  gasShareGate,
  pressureCategoryGate,
  requiredGasGate,
} from "./matchSpeciesGatesAtmosphere.js";
import {
  codexStarListGate,
  colourStarNeverGate,
  colourTableGate,
  hostStarVerdictHere,
  starObservationGate,
  stratumAStarGate,
} from "./matchSpeciesGatesStar.js";
import {
  arrivalGate,
  geologicalSignalGate,
  knownSystemGate,
  measuredExclusionGate,
  orbitGate,
  regionGate,
} from "./matchSpeciesGatesPlace.js";

export { LOGGED_HERE } from "./matchSpeciesGateRun.js";

/**
 * The result of testing one species against one body.
 *
 * `ok` keeps its original meaning - every criterion passed. What is new is that a failure is no
 * longer automatically a rejection: see {@link softOnly}.
 */
export interface CriteriaMatchResult {
  ok: boolean;
  /** Failures when `!ok`, the criteria that passed when `ok`. */
  reasons: MatchReason[];
  /**
   * Every failure is a weighted term rather than a wall, so the candidate belongs in the unlikely
   * tier instead of being removed. Only meaningful when `!ok`.
   */
  softOnly?: boolean;
  /** What did pass, kept so a demoted candidate can still show what fits. Only set when `!ok`. */
  passed?: MatchReason[];
  /** Kept at a lower chance by a soft band (the orbit's `softBelow`); multiplies "Chance here". */
  presenceFactor?: number;
}

/** The lines a passing row ends with: where its data came from, and its codex notes. */
export function sourceAndNotes(entry: SpeciesEntry): MatchReason[] {
  const out: MatchReason[] = [];
  if (entry.dataSourceRelPath) out.push({ field: "Source", detail: entry.dataSourceRelPath });
  for (const n of entry.criteria.matchContextNotes ?? []) {
    if (n?.trim()) out.push({ field: "Note", detail: n.trim() });
  }
  return out;
}

/**
 * All journal gates except temperature and pressure (used to pick fallback candidates).
 */
export function speciesMatchesExcludingTempPressure(
  entry: SpeciesEntry,
  scan: PlanetScan,
  matchContext?: SpeciesMatchContext | null,
): CriteriaMatchResult {
  const failures: MatchReason[] = [];
  const reasons: MatchReason[] = [];
  const c = entry.criteria;
  const ctx = matchContext ?? undefined;
  const run: GateRun = {
    entry,
    scan,
    c,
    ctx,
    // Read before any gate: it only reads the scan.
    atmoNorm: normalizeScanAtmosphereForMatch(scan),
    failures,
    reasons,
  };

  planetClassGate(run);
  atmosphereTypeGate(run);
  gasShareGate(run);
  requiredGasGate(run);
  landableGate(run);
  volcanismGate(run);
  gravityGate(run);

  const starVerdict = hostStarVerdictHere(run);
  codexStarListGate(run, starVerdict);
  colourTableGate(run, starVerdict);
  starObservationGate(run, starVerdict);
  colourStarNeverGate(run, starVerdict);
  stratumAStarGate(run);

  measuredExclusionGate(run);
  const presenceFactor = orbitGate(run);
  knownSystemGate(run);
  arrivalGate(run);
  pressureCategoryGate(run);
  geologicalSignalGate(run);
  regionGate(run);

  if (failures.length > 0) {
    return {
      ok: false,
      reasons: failures,
      softOnly: failures.every((f) => f.soft === true),
      passed: reasons,
      // Kept for a lifted Region objection (LOGGED_HERE); nothing reads it on a failed result otherwise.
      ...(presenceFactor !== undefined ? { presenceFactor } : {}),
    };
  }

  reasons.push(...sourceAndNotes(entry));

  return presenceFactor !== undefined ? { ok: true, reasons, presenceFactor } : { ok: true, reasons };
}

/**
 * Strict match: temp/pressure are hard gates using estimated surface band vs species range.
 */
/**
 * A moon-grower on a planet round a star (owner, 2026-10-09): Concha labiata's star-orbiting share
 * against renibus's in the same climate, 3.4 % / 22 % (a year of EDDN: 926 of its 27,415 bodies).
 */
