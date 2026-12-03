/**
 * The gates on where the body is: measured exclusions, the orbit, the known systems, the arrival distance, the
 * geological signals and the region (split out of speciesMatchesExcludingTempPressure, 1.4.4 §4). Each appends to
 * the run's lists in the order the code always did.
 */
import type { MatchReason } from "../shared/types.js";
import { regionalPresence } from "./regionSpeciesData.js";
import { regionPresenceDetail } from "../shared/regionAbsence.js";
import { tierRegionalPresence } from "./speciesRarityData.js";
import { tierRegionDetail } from "../shared/speciesRarity.js";
import { getProjectRoot } from "./paths.js";
import { describeExclusion, measuredExclusion } from "./measuredExclusions.js";
import { NUMERIC_GATE_TOLERANCE, rangeFit, exclusionValues } from "./matchSpeciesBands.js";
import { DEMOTED_NOTE } from "./demotionPasses.js";
import { LOGGED_HERE, type GateRun } from "./matchSpeciesGateRun.js";

// Where the species never grows although its rate says it should (measuredExclusions.ts, 1.2.18 Part 3b).
export function measuredExclusionGate(run: GateRun): void {
  const { entry, scan, ctx, failures } = run;
  const excluded = measuredExclusion(entry.id, exclusionValues(scan, ctx));
  if (excluded) {
    failures.push({
      field: "Never found here",
      soft: true,
      measured: true,
      detail:
        // `seen`: a few finds the 2026-10-29 cut let stand (fewer than 2 systems, or under 5 % of expected).
        excluded.seen
          ? `${describeExclusion(excluded)}: only ${excluded.seen} of its ${excluded.speciesBodies.toLocaleString("en-US")} ` +
            `bodies in a year of EDDN finds grew here, where about ${Math.round(excluded.expected)} would be expected. ` +
            DEMOTED_NOTE
          : `${describeExclusion(excluded)}: none of its ${excluded.speciesBodies.toLocaleString("en-US")} bodies in a ` +
            `year of EDDN finds, nor any other confirmed find, grew here, where about ${Math.round(excluded.expected)} ` +
            `would be expected. ${DEMOTED_NOTE}`,
    });
  }
}

/**
 * The orbit from the host star against the codex range. Returns the chance a soft band keeps the species at under the
 * codex minimum (the orbit's `softBelow`), undefined otherwise.
 */
export function orbitGate(run: GateRun): number | undefined {
  const { c, ctx, failures, reasons } = run;
  let presenceFactor: number | undefined;
  const orb = c.orbitDistanceFromParentStarLs;
  if (orb && (orb.min !== undefined || orb.max !== undefined) && ctx?.orbitDistanceFromParentStarLs != null) {
    const v = ctx.orbitDistanceFromParentStarLs;
    const fit = rangeFit(v, orb.min, orb.max);
    const step = orb.min !== undefined && v < orb.min ? orb.softBelow?.find((s) => v >= s.fromLs) : undefined;
    if (fit !== "in" && step) {
      /*
        Under the codex minimum, where the species still grows, only less often: kept, at the chance
        the corpus gives it there. Clypeus speculumi, "5 AU" (2,495 ls): 64 of its 5,974 bodies sit at
        2,300–2,495 ls and one was missed at 2,327 (EDDN ScanOrganic set, 2026-10-03).
      */
      presenceFactor = step.factor;
      reasons.push({
        field: "Orbit",
        detail: `${v.toFixed(0)} LS from host — under the codex ${orb.min} LS, where it is rarer: kept at ×${step.factor} chance.`,
      });
    } else if (fit !== "in") {
      // Soft either way: the codex orbit range is one more claim about where a species has been
      // seen, and a body outside it is a candidate to rank low rather than one to hide (§6).
      failures.push({
        field: "Orbit",
        soft: true,
        detail: `Orbit ${v.toFixed(0)} LS from host star — species expects ${orb.min ?? "−∞"}…${orb.max ?? "∞"} LS (semi-major axis → LS).${fit === "near" ? ` Within ${NUMERIC_GATE_TOLERANCE * 100}%. ${DEMOTED_NOTE}` : ""}`,
      });
    } else {
      reasons.push({ field: "Orbit", detail: `${v.toFixed(0)} LS from host` });
    }
  }
  return presenceFactor;
}

/* Known from these systems only (Ingensradices unicus: HIP 87621). A wall, and an unknown system fails. */
export function knownSystemGate(run: GateRun): void {
  const { c, ctx, failures, reasons } = run;
  const known = c.systemAddressAnyOf;
  if (known?.length) {
    const sys = ctx?.systemAddress;
    if (sys == null || !known.includes(sys)) {
      failures.push({ field: "Location", detail: "Known from one system only, and this is not it." });
    } else {
      reasons.push({ field: "Location", detail: "The system it is known from" });
    }
  }
}

/*
 * Distance from the arrival star — a wall, unlike the orbit range. Crystalline Shards, the one species
 * carrying it: all 5,932 Spansh-dump bodies are ≥ 12,004 Ls from arrival, so a body well inside the
 * rule is not a place they grow. Just inside it (the numeric tolerance) demotes; an unknown distance
 * demotes too, since a cold rock anywhere would otherwise list them. (Shards also carry
 * `allConditionsRequired`, so for them either demotion drops the row: dropUnprovenStrictSpecies.)
 */
export function arrivalGate(run: GateRun): void {
  const { c, ctx, failures, reasons } = run;
  const arr = c.distanceFromArrivalLs;
  if (arr && (arr.min !== undefined || arr.max !== undefined)) {
    const v = ctx?.distanceFromArrivalLs;
    if (v == null || !Number.isFinite(v)) {
      failures.push({
        field: "Arrival",
        soft: true,
        detail: `Distance from the arrival star unknown — species needs ${arr.min ?? "−∞"}…${arr.max ?? "∞"} LS. ${DEMOTED_NOTE}`,
      });
    } else {
      const fit = rangeFit(v, arr.min, arr.max);
      if (fit !== "in") {
        failures.push({
          field: "Arrival",
          ...(fit === "near" ? { soft: true } : {}),
          detail: `${v.toFixed(0)} LS from the arrival star — species needs ${arr.min ?? "−∞"}…${arr.max ?? "∞"} LS.${fit === "near" ? ` Within ${NUMERIC_GATE_TOLERANCE * 100}%. ${DEMOTED_NOTE}` : ""}`,
        });
      } else {
        reasons.push({ field: "Arrival", detail: `${v.toFixed(0)} LS from arrival` });
      }
    }
  }
}

/** The FSS / DSS signals must name one of the geological fragments, where the body's signals are known. */
export function geologicalSignalGate(run: GateRun): void {
  const { c, ctx, failures, reasons } = run;
  const geos = c.geologicalSignalIncludes;
  if (geos?.length && ctx?.signalHints?.length) {
    const hints = ctx.signalHints;
    const okGeo = geos.some((frag) => {
      const f = (frag ?? "").trim().toLowerCase();
      return f && hints.some((h) => h.includes(f));
    });
    if (!okGeo) {
      failures.push({
        field: "Signals",
        detail: `FSS/DSS signals must include one of: ${geos.join(" / ")}.`,
      });
    } else {
      reasons.push({ field: "Signals", detail: `Scanner: matched ${geos.join(", ")}` });
    }
  }
}

/**
 * Region: what actually grows here, as opposed to what could.
 *
 * The last gate, and the only one that asks a question about the galaxy rather than about the rock
 * under the ship. Conditions cannot separate two species that share a codex row and live half a
 * galaxy apart — on Blu Thua EM-D d12-25 A 1 a they admitted twenty species for nine signals, and
 * every loser the owner named was a region miss. Tussock caputus has 22,026 records in Inner Orion
 * Spur; Tussock pennatis has five.
 *
 * Soft, and quiet when it does not know: `unknown` covers every region the corpus has barely
 * touched, and somebody has to be the first to record a species somewhere. See
 * `shared/regionAbsence.ts` for the two thresholds and how they were measured.
 */
/*
  The rarity-tier rule (owner, 2026-09-27) first: EDSM's codex, and a region limit that scales with
  how rare the species is (Common 50 systems … Legendary 1) instead of one share for everything.
  The EDAstro share gate below stays as the fallback for anything the tier data does not know.
*/
export function regionGate(run: GateRun): void {
  const { entry, ctx, failures, reasons } = run;
  const tierVerdict = ctx?.regionName
    ? tierRegionalPresence(getProjectRoot(), ctx.regionName, entry.id)
    : null;
  if (tierVerdict && ctx?.regionName) {
    /*
      Logged in the region at all, on a body that meets every other condition: it grows there (owner,
      2026-10-04: "exempt it if logged at least once"). Clypeus speculumi in Aquila's Halo, 4 systems
      against an uncommon species' 10, was hidden on 5 of 606 of its own known-spawn bodies. "Every other
      condition" includes temperature and pressure, so speciesMatchesCriteria lifts it (LOGGED_HERE).
    */
    if (tierVerdict.presence === "absent") {
      const failure: MatchReason = {
        field: "Region",
        soft: true,
        detail: tierRegionDetail(ctx.regionName, tierVerdict, true),
      };
      if (tierVerdict.count >= 1)
        LOGGED_HERE.set(failure, { field: "Region", detail: tierRegionDetail(ctx.regionName, tierVerdict, false) });
      failures.push(failure);
    } else if (tierVerdict.presence === "present") {
      reasons.push({ field: "Region", detail: tierRegionDetail(ctx.regionName, tierVerdict, false) });
    }
  } else if (ctx?.regionIndex) {
    const region = regionalPresence(getProjectRoot(), ctx.regionIndex, entry.id);
    if (region?.presence === "absent") {
      failures.push({
        field: "Region",
        soft: true,
        detail: regionPresenceDetail(region.regionName, region, true),
      });
    } else if (region?.presence === "present") {
      reasons.push({ field: "Region", detail: regionPresenceDetail(region.regionName, region, false) });
    }
  }
}
