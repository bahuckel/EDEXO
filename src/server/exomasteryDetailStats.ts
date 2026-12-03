/**
 * The per-field rows of {@link buildExomasteryDetail}: the numeric facts (with the climate ones set apart) and the
 * categorical ones, each against the profile's typical value (split out of exomasteryDetail.ts, 1.4.4 §4). The
 * context carries the inputs and the id counter the rows share, so ids keep their order across the steps.
 */
import type {
  ExomasteryStatDetailDTO,
  ExplorationScanRecord,
  JournalHostStarObservation,
  PlanetScan,
} from "../shared/types.js";
import { classifyHostMkPath, computeMkAxisStepDistance } from "../shared/stellarProximity.js";
import { shouldOmitExomasterySciencePath } from "./exomasteryPathHygiene.js";
import { valueForNumericPath, valueForCategoricalPath } from "./exomasteryBodyValues.js";
import {
  modeCategoricalLabel,
  formatPathLabel,
  exomasteryPathTailLower,
  formatExomasteryValueForPath,
  relativePercentDisplay,
} from "./exomasteryFormat.js";
import type { ExomasteryProfileV1 } from "./exomasteryProfileFile.js";
import { categoricalSimilarity, normalizeCategoricalValueForCompare } from "./exomasteryHabitat.js";
import { buildNumericDistributionDto, histogramForChart } from "./exomasteryDistribution.js";

/** What every step of {@link buildExomasteryDetail} reads: the profile, the body, and the shared row ids. */
export interface ExomasteryDetailContext {
  profile: ExomasteryProfileV1;
  scan: PlanetScan;
  rec: ExplorationScanRecord | null | undefined;
  journalHost: JournalHostStarObservation | null | undefined;
  nid: () => string;
}

/** One row per numeric fact that is not omitted and not a composition tail; climate ones go to their own list. */
export function addNumericStats(
  c: ExomasteryDetailContext,
  stats: ExomasteryStatDetailDTO[],
  atmosphereClimateStats: ExomasteryStatDetailDTO[],
): void {
  const { profile, scan, rec, nid } = c;
  const materialKeysLower = new Set(Object.keys(profile.materials).map((k) => k.toLowerCase()));
  const atmoKeysLower = new Set(Object.keys(profile.atmosphereComposition).map((k) => k.toLowerCase()));
  const solidKeysLower = new Set(Object.keys(profile.solidComposition ?? {}).map((k) => k.toLowerCase()));

  const CLIMATE_NUMERIC_TAILS = new Set(["surfacegravity", "surfacetemperature", "surfacepressure"]);

  for (const [path, r] of Object.entries(profile.numerics)) {
    if (shouldOmitExomasterySciencePath(path)) continue;
    const tail = exomasteryPathTailLower(path);
    if (materialKeysLower.has(tail) || atmoKeysLower.has(tail) || solidKeysLower.has(tail)) continue;

    const v = valueForNumericPath(path, scan, rec);
    const mode = r.mode ?? r.mean;
    const missing = v == null || !Number.isFinite(v);
    const relDisp =
      !missing && Number.isFinite(mode) ? relativePercentDisplay(v!, mode) : { pct: null, huge: false };
    const curForDist = missing ? null : v!;
    const distribution = buildNumericDistributionDto(path, r, curForDist, histogramForChart(profile, path));
    const stat: ExomasteryStatDetailDTO = {
      id: nid(),
      kind: "numeric",
      chartPath: path,
      label: formatPathLabel(path),
      typicalDisplay: formatExomasteryValueForPath(path, mode),
      currentDisplay: missing ? "—" : formatExomasteryValueForPath(path, v!),
      isMissing: missing,
      diffPoints: null,
      diffRelativePercent: relDisp.pct,
      diffHuge: relDisp.huge,
      chevron: "none",
      compact: false,
      distribution,
    };
    if (CLIMATE_NUMERIC_TAILS.has(tail)) {
      atmosphereClimateStats.push(stat);
      continue;
    }
    stats.push(stat);
  }
}

/** One row per categorical fact with a mode, with the MK step distance where the path is a host-star axis. */
export function addCategoricalStats(c: ExomasteryDetailContext, stats: ExomasteryStatDetailDTO[]): void {
  const { profile, scan, rec, journalHost, nid } = c;
  for (const [path, counts] of Object.entries(profile.categorical ?? {})) {
    if (shouldOmitExomasterySciencePath(path)) continue;
    const modeVal = modeCategoricalLabel(counts);
    if (!modeVal) continue;
    const scanVal = valueForCategoricalPath(path, scan, rec, journalHost);
    const missing = !scanVal;
    const modeDisp = normalizeCategoricalValueForCompare(path, modeVal);
    const curDisp = scanVal ? normalizeCategoricalValueForCompare(path, scanVal) : "—";
    const sim = !missing && scanVal ? categoricalSimilarity(scanVal, modeVal, path) : 0;
    const closeness: "match" | "close" | "different" | undefined =
      !missing && scanVal ? (sim >= 1 ? "match" : sim >= 0.85 ? "close" : "different") : undefined;
    const mkAxis = classifyHostMkPath(path);
    let stellarProximitySteps: number | undefined;
    let stellarProximityAxis: ExomasteryStatDetailDTO["stellarProximityAxis"];
    if (!missing && scanVal && mkAxis) {
      const raw = computeMkAxisStepDistance(mkAxis, modeDisp, curDisp);
      if (raw != null) {
        stellarProximitySteps = Math.min(4, raw);
        stellarProximityAxis = mkAxis;
      }
    }
    stats.push({
      id: nid(),
      kind: "categorical",
      chartPath: path,
      label: formatPathLabel(path),
      typicalDisplay: modeDisp,
      currentDisplay: missing ? "—" : curDisp,
      isMissing: missing,
      diffPoints: null,
      diffRelativePercent: null,
      chevron: "none",
      compact: false,
      categoricalCloseness: closeness,
      ...(stellarProximitySteps != null ? { stellarProximitySteps, stellarProximityAxis } : {}),
    });
  }
}
