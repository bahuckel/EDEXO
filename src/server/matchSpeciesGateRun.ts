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
