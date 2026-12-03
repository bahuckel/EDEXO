/**
 * The distribution under one exomastery stat row: the species' range, mode and this body's value, with the
 * histogram bins its chart draws (split out of exomasteryDetail.ts, 1.4.4 §4).
 */
import type { ExomasteryStatDistributionDTO } from "../shared/types.js";
import { loadHistogramEdges } from "./likelihoodData.js";
import { getProjectRoot } from "./paths.js";
import { formatExomasteryValueForPath, formatExomasteryNum } from "./exomasteryFormat.js";
import type { ExomasteryNumericRollup, ExomasteryProfileV1 } from "./exomasteryProfileFile.js";

/**
 * Bins for one parameter's chart: this species' own range first, the shared ruler as a fallback.
 *
 * The shared edges are quantiles of the whole corpus, so a species living inside one of them draws a
 * single featureless block — measured, and useless. The display histogram is the same observations
 * cut across the species' own min…max.
 */
export function histogramForChart(
  profile: ExomasteryProfileV1,
  path: string,
): { counts: number[]; edges: number[] } | null {
  const own = profile.displayHistograms?.[path];
  if (own && own.counts.length > 1 && own.max > own.min) {
    const step = (own.max - own.min) / own.counts.length;
    const edges = Array.from({ length: own.counts.length - 1 }, (_, i) => own.min + step * (i + 1));
    return { counts: own.counts, edges };
  }
  const shared = loadHistogramEdges(getProjectRoot())?.edges[path];
  const counts = profile.histograms?.[path];
  return shared && counts && counts.length === shared.length + 1 ? { counts, edges: shared } : null;
}

export function buildNumericDistributionDto(
  displayPath: string,
  rollup: ExomasteryNumericRollup,
  current: number | null,
  histogram?: { counts: number[]; edges: number[] } | null,
): ExomasteryStatDistributionDTO | null {
  const mode = rollup.mode ?? rollup.mean;
  if (!Number.isFinite(rollup.min) || !Number.isFinite(rollup.max) || !Number.isFinite(mode)) return null;
  const lo = rollup.min;
  const hi = rollup.max;
  return {
    min: lo,
    max: hi,
    mode,
    current: current != null && Number.isFinite(current) ? current : null,
    displayPath,
    minLabel: formatExomasteryValueForPath(displayPath, lo),
    maxLabel: formatExomasteryValueForPath(displayPath, hi),
    ...(histogram ? { bins: distributionBins(histogram, lo, hi) } : {}),
  };
}

/**
 * Histogram bins clipped to what this species has actually been seen at (B7).
 *
 * The shipped edges are quantiles of the whole corpus, so the outermost bins are unbounded — a
 * species sitting in the top one would otherwise be drawn running off to infinity. Clipping to the
 * profile's own min and max keeps the picture about the species while the counts stay the measured
 * ones. Empty bins are kept: a gap in the middle *is* the finding.
 */
function distributionBins(
  histogram: { counts: number[]; edges: number[] },
  lo: number,
  hi: number,
): { x0: number; x1: number; count: number }[] {
  const { counts, edges } = histogram;
  const out: { x0: number; x1: number; count: number }[] = [];
  for (let i = 0; i < counts.length; i++) {
    const rawLo = i === 0 ? Number.NEGATIVE_INFINITY : edges[i - 1]!;
    const rawHi = i >= edges.length ? Number.POSITIVE_INFINITY : edges[i]!;
    const x0 = Math.max(lo, rawLo);
    const x1 = Math.min(hi, rawHi);
    if (!(x1 > x0)) continue;
    out.push({ x0, x1, count: counts[i] ?? 0 });
  }
  return out;
}

function compositionChartKeyToDistributionPath(chartKey: string): string {
  const k = chartKey.toLowerCase();
  if (k.startsWith("material:")) {
    const rest = chartKey.slice("material:".length);
    return rest.includes(".") ? rest : `body.materials.${rest}`;
  }
  if (k.startsWith("atmosphere:")) {
    const rest = chartKey.slice("atmosphere:".length);
    return rest.includes(".") ? rest : `body.atmosphereComposition.${rest}`;
  }
  if (k.startsWith("solid:")) {
    const rest = chartKey.slice("solid:".length);
    return rest.includes(".") ? rest : `body.solidComposition.${rest}`;
  }
  return chartKey;
}

export function buildCompositionDistributionDto(
  chartKey: string,
  rollup: ExomasteryNumericRollup,
  cur: number | null,
  known: boolean,
): ExomasteryStatDistributionDTO | null {
  const mode = rollup.mode ?? rollup.mean;
  if (!Number.isFinite(rollup.min) || !Number.isFinite(rollup.max) || !Number.isFinite(mode)) return null;
  const lo = rollup.min;
  const hi = rollup.max;
  const fmt = (n: number) => `${formatExomasteryNum(n)}%`;
  return {
    min: lo,
    max: hi,
    mode,
    current: known && cur != null && Number.isFinite(cur) ? cur : null,
    displayPath: compositionChartKeyToDistributionPath(chartKey),
    minLabel: fmt(lo),
    maxLabel: fmt(hi),
  };
}
