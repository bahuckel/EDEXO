/**
 * A species' exomastery detail for the app: variety hints, distributions and charts, the body's own detail (split
 * out of exomasteryProfile.ts, 1.4.4 §4: moves only).
 *
 * 1.4.4 §4, second pass: the big builders are split by concern into files of their own (variety hints,
 * distributions, the host-star rows, the stat rows, the composition rows, the body-only breakdown). This file
 * keeps the observation lookup, the "always has stats" test and the order {@link buildExomasteryDetail} runs its
 * steps in, and re-exports every name it exported before.
 */
import type {
  ExomasteryDetailDTO,
  ExomasteryStatDetailDTO,
  ExplorationScanRecord,
  JournalHostStarObservation,
  PlanetScan,
} from "../shared/types.js";
import { shouldOmitExomasterySciencePath } from "./exomasteryPathHygiene.js";
import { valueForNumericPath, crustMaterialValue, atmoGasValue, solidValue } from "./exomasteryBodyValues.js";
import { exomasteryPathTailLower } from "./exomasteryFormat.js";
import type { ExomasteryProfileV1 } from "./exomasteryProfileFile.js";
import { buildSupplementalHostMkRows } from "./exomasteryHostMkRows.js";
import { addCategoricalStats, addNumericStats, type ExomasteryDetailContext } from "./exomasteryDetailStats.js";
import { buildCompositionGroups, buildCompositionRows } from "./exomasteryDetailComposition.js";
export { buildExomasteryVarietyHints } from "./exomasteryVarietyHints.js";
export { buildNumericDistributionDto } from "./exomasteryDistribution.js";
export { buildBodyScanExomasteryDetail } from "./exomasteryBodyScanDetail.js";

/** Current observation for a feeder profile display path (numerics + composition %). */
export function exomasteryObservationForProfilePath(
  displayPath: string,
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
): { value: number | null; known: boolean } {
  const low = displayPath.toLowerCase();
  // The composition helpers return { v, known }; this function's contract is { value, known }.
  // Returning them unmapped left `value` undefined, so every composition, atmosphere-gas and
  // material row in the exomastery cards read as "no observation" even when one existed.
  if (low.includes("solidcomposition") || low.includes("solid_composition")) {
    const tail = exomasteryPathTailLower(displayPath);
    const { v, known } = solidValue(scan, rec, tail);
    return { value: v, known };
  }
  if (low.includes("atmospherecomposition") || (low.includes("atmosphere") && low.includes("composition"))) {
    const tail = exomasteryPathTailLower(displayPath);
    const { v, known } = atmoGasValue(scan, rec, tail);
    return { value: v, known };
  }
  if (low.includes("materials")) {
    const tail = exomasteryPathTailLower(displayPath);
    const { v, known } = crustMaterialValue(scan, rec, tail);
    return { value: v, known };
  }
  const v = valueForNumericPath(displayPath, scan, rec);
  return { value: v, known: v != null };
}

/** Per-field breakdown for UI modal (numeric + categorical; composition in {@link ExomasteryDetailDTO.compositionGroups}). */
/**
 * Whether {@link buildExomasteryDetail} gives this profile at least one stat on any body: every numeric fact it
 * does not omit and that is not a composition tail becomes one, whatever the body. Read by the lazy detail
 * (lazyMatchDetail.ts) so the push can say "there is a habitat breakdown" without building it.
 */
export function exomasteryDetailAlwaysHasStats(profile: ExomasteryProfileV1): boolean {
  const comp = new Set([
    ...Object.keys(profile.materials).map((k) => k.toLowerCase()),
    ...Object.keys(profile.atmosphereComposition).map((k) => k.toLowerCase()),
    ...Object.keys(profile.solidComposition ?? {}).map((k) => k.toLowerCase()),
  ]);
  return Object.keys(profile.numerics).some(
    (path) => !shouldOmitExomasterySciencePath(path) && !comp.has(exomasteryPathTailLower(path)),
  );
}

export function buildExomasteryDetail(
  profile: ExomasteryProfileV1,
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
  journalHost?: JournalHostStarObservation | null,
): ExomasteryDetailDTO {
  const stats: ExomasteryStatDetailDTO[] = [];
  let idx = 0;
  const nid = () => `xo-${idx++}`;
  // The steps share the id counter, so a row's id says where it came in the order below.
  const c: ExomasteryDetailContext = { profile, scan, rec, journalHost, nid };

  const atmosphereClimateStats: ExomasteryStatDetailDTO[] = [];
  addNumericStats(c, stats, atmosphereClimateStats);

  const compositionRows = buildCompositionRows(c);

  addCategoricalStats(c, stats);

  const supplementalMk = buildSupplementalHostMkRows(stats, profile, journalHost, nid);
  if (supplementalMk.length > 0) stats.unshift(...supplementalMk);

  const compositionGroups = buildCompositionGroups(compositionRows);

  return {
    stats,
    compositionGroups,
    ...(atmosphereClimateStats.length > 0 ? { atmosphereClimateStats } : {}),
  };
}
