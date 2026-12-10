/**
 * Where a system's arrival star sits in the galaxy's spread (owner 2026-12-11: "Age and birth mass should be colored
 * based on how low and high they are in the galactic range"; plan-1.4.6 §106). Percentiles 0..100, measured once:
 * - age: 11,217,169 arrival stars with an age, EDDN year 2025-10-08..2026-10-28 (allscan.duckdb, one per system,
 *   the star at 0 ls), My;
 * - birth mass: 1,998,567 systems sampled from Spansh's galaxy, each one's dice as the System card reads them
 *   (docs/perf/1.4.6/birth_mass_quantiles.ts), solar masses.
 * The bands follow the metallicity chip's five: the bottom and top tenths, the next two tenths, the middle 40 %.
 */
export const AGE_PERCENTILES_MY: readonly number[] = [
  0, 32, 106, 176, 260, 318, 398, 478, 562, 654, 742, 824, 906, 986, 1062, 1136, 1208, 1280, 1346, 1414, 1480, 1548,
  1622, 1694, 1768, 1848, 1930, 2014, 2104, 2202, 2304, 2422, 2548, 2700, 2846, 2946, 3038, 3122, 3202, 3284, 3372,
  3474, 3586, 3756, 3946, 4130, 4308, 4478, 4642, 4794, 4938, 5074, 5200, 5318, 5430, 5536, 5646, 5756, 5868, 5984,
  6102, 6226, 6354, 6486, 6626, 6852, 7232, 7592, 7930, 8246, 8544, 8824, 9088, 9334, 9564, 9780, 9982, 10168, 10344,
  10508, 10664, 10816, 10966, 11114, 11264, 11420, 11578, 11738, 11904, 12074, 12250, 12434, 12620, 12811, 12845,
  12878, 12912, 12947, 12985, 13025, 13065,
];

export const BIRTH_MASS_PERCENTILES_MSUN: readonly number[] = [
  0.008, 0.039, 0.074, 0.105, 0.141, 0.172, 0.199, 0.207, 0.211, 0.219, 0.227, 0.234, 0.238, 0.246, 0.254, 0.262,
  0.27, 0.273, 0.281, 0.289, 0.297, 0.301, 0.309, 0.316, 0.32, 0.328, 0.336, 0.344, 0.348, 0.355, 0.363, 0.371,
  0.375, 0.383, 0.391, 0.395, 0.402, 0.41, 0.418, 0.422, 0.43, 0.438, 0.441, 0.453, 0.469, 0.488, 0.504, 0.52, 0.535,
  0.551, 0.566, 0.582, 0.598, 0.613, 0.629, 0.645, 0.66, 0.676, 0.691, 0.707, 0.723, 0.738, 0.75, 0.766, 0.781,
  0.797, 0.813, 0.824, 0.84, 0.855, 0.867, 0.883, 0.895, 0.934, 0.973, 1.012, 1.055, 1.09, 1.129, 1.168, 1.207,
  1.242, 1.281, 1.316, 1.355, 1.391, 1.43, 1.465, 1.5, 1.535, 1.57, 1.602, 1.637, 1.672, 1.703, 1.73, 1.758, 1.785,
  3.059, 5.176, 119.973,
];

export type RankBand = "lowest" | "low" | "mid" | "high" | "highest";

/** A value's percentile (0..100) in a table of 101 percentiles, read between them. */
export function percentileOf(v: number, q: readonly number[]): number {
  if (!Number.isFinite(v) || q.length < 2) return NaN;
  if (v <= q[0]!) return 0;
  if (v >= q[q.length - 1]!) return 100;
  let i = 1;
  while (i < q.length - 1 && q[i]! < v) i++;
  const lo = q[i - 1]!;
  const hi = q[i]!;
  const step = 100 / (q.length - 1);
  return (i - 1) * step + (hi > lo ? ((v - lo) / (hi - lo)) * step : 0);
}

export function rankBand(p: number): RankBand {
  return p < 10 ? "lowest" : p < 30 ? "low" : p <= 70 ? "mid" : p <= 90 ? "high" : "highest";
}
