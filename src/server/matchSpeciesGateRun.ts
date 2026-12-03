/**
 * What every journal gate of speciesMatchesExcludingTempPressure shares (1.4.4 §4: the 770-line function became one
 * function per gate): the species, the body, the match context, and the two lists the gates append to. The gates run
 * in a fixed order, and the order of the lines in those lists is the order the UI shows them in.
 */
import type { PlanetScan, SpeciesEntry, SpeciesMatchContext, MatchReason } from "../shared/types.js";
import { reportsVolcanism } from "../shared/volcanismText.js";

/** One species against one body, as the gates read it and add to it. */
export interface GateRun {
  entry: SpeciesEntry;
  scan: PlanetScan;
  /** The species' criteria (`entry.criteria`). */
  c: SpeciesEntry["criteria"];
  ctx: SpeciesMatchContext | undefined;
  /** The scan's atmosphere as the gates compare it (normalizeScanAtmosphereForMatch). */
  atmoNorm: string;
  /** What failed, in gate order. */
  failures: MatchReason[];
  /** What passed, in gate order. */
  reasons: MatchReason[];
}

/**
 * How much of a gas has to be in the mix before a plant can be said to live in it.
 *
 * Reported from the field: a body whose atmosphere is 99 % CO₂ and 0.99 % SO₂ is not a sulphur
 * dioxide world, and offering the SO₂-only genus there wastes a trip. Five per cent is the owner's
 * line and it is the only number in this file that came from playing the game rather than from
 * measuring the corpus, which is why it is named rather than inlined.
 */
/** Codex list entry `ALL` means any allowed value for that gate (match any scan). */
export function codexListMeansAll(values: string[] | undefined): boolean {
  return !!values?.some((v) => (v ?? "").trim().toUpperCase() === "ALL");
}

export function journalReportsAnyVolcanism(scan: PlanetScan): boolean {
  return reportsVolcanism(scan.Volcanism);
}

/**
 * A Region objection the "logged here" exemption may lift, with the line it becomes when it does. Decided in
 * speciesMatchesCriteria once every gate has spoken (review 2026-11-07 B14): judged where the region gate runs, a
 * soft planet-class miss before it blocked the exemption and a temperature miss after it did not.
 */
export const LOGGED_HERE = new WeakMap<MatchReason, MatchReason>();
