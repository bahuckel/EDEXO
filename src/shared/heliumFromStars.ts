/**
 * What a boxel's gas giants should read in helium where only its arrival stars have been scanned (mass codes b to e;
 * shared/metallicity.ts). The stars' temperature factor and the helium are the same hidden value of the boxel, and
 * closely so: over 9.98 million boxels with both, eight in ten lie within 0.1 % helium of the curve below at 26 %,
 * within 0.3 % at 28 % and within 0.6 % at 31 %. The medians of EDAstro's gas giants (CC BY-NC-SA 3.0, CMDR Orvidius)
 * per factor, by docs/perf/1.4.11/helium-search/curve.mts.
 */

/** [factor, helium % in b, c, d, e]; straight lines between. */
const CURVE: readonly (readonly [number, number, number, number, number])[] = [
  [0.965, 24.1, 24.09, 24.11, 24.13],
  [0.97, 24.22, 24.22, 24.24, 24.26],
  [0.98, 24.49, 24.49, 24.51, 24.51],
  [0.985, 24.65, 24.65, 24.67, 24.68],
  [0.99, 24.86, 24.86, 24.89, 24.9],
  [0.991, 24.9, 24.91, 24.94, 24.96],
  [0.992, 24.96, 24.96, 25.0, 25.01],
  [0.993, 25.02, 25.03, 25.07, 25.07],
  [0.994, 25.09, 25.09, 25.13, 25.16],
  [0.995, 25.17, 25.17, 25.21, 25.22],
  [0.996, 25.26, 25.25, 25.31, 25.32],
  [0.997, 25.35, 25.34, 25.39, 25.43],
  [0.998, 25.46, 25.44, 25.51, 25.53],
  [0.999, 25.59, 25.57, 25.65, 25.67],
  [1.0, 25.72, 25.69, 25.78, 25.83],
  [1.001, 25.88, 25.85, 25.97, 26.0],
  [1.002, 26.08, 26.05, 26.17, 26.2],
  [1.003, 26.27, 26.23, 26.38, 26.45],
  [1.004, 26.52, 26.49, 26.66, 26.71],
  [1.005, 26.77, 26.73, 26.92, 27.04],
  [1.006, 27.1, 27.05, 27.29, 27.37],
  [1.007, 27.52, 27.47, 27.77, 27.82],
  [1.008, 28.0, 27.94, 28.3, 28.38],
  [1.009, 28.49, 28.42, 28.82, 29.06],
  [1.01, 29.18, 29.11, 29.56, 29.73],
  [1.011, 29.85, 29.76, 30.29, 30.71],
  [1.012, 30.8, 30.71, 31.27, 31.55],
  [1.013, 31.88, 31.79, 32.59, 32.83],
  [1.014, 33.18, 32.98, 33.45, 33.7],
  [1.015, 33.9, 33.9, 34.51, 34.6],
];

/**
 * A star is misread now and then, at any factor alike, and so few boxels are truly this rich that past here most of a
 * single star's readings are misreadings; two stars that agree are believed as far as the curve goes.
 */
const ONE_STAR_UP_TO = 1.0145;
const UP_TO = 1.0155;

const columnOf = (code: string): 1 | 2 | 3 | 4 | null => {
  const i = "bcde".indexOf(code);
  return code.length === 1 && i >= 0 ? ((i + 1) as 1 | 2 | 3 | 4) : null;
};

/** Whether a star reading is one to believe (see above). */
export const starReadingHolds = (factor: number, witnesses: number): boolean => factor >= CURVE[0]![0] && factor <= (witnesses >= 2 ? UP_TO : ONE_STAR_UP_TO);

/** The helium share (%) a boxel's star reading goes with, and how far off eight in ten lie; null where it cannot say. */
export function heliumFromFactor(code: string, factor: number, witnesses: number): { pct: number; margin: number } | null {
  const col = columnOf(code);
  if (col == null || !starReadingHolds(factor, witnesses)) return null;
  const last = CURVE[CURVE.length - 1]!;
  let pct = last[col];
  for (let i = 1; i < CURVE.length; i++) {
    const b = CURVE[i]!;
    if (factor > b[0]) continue;
    const a = CURVE[i - 1]!;
    pct = a[col] + ((factor - a[0]) / (b[0] - a[0])) * (b[col] - a[col]);
    break;
  }
  return { pct, margin: Math.round((0.1 + 0.1 * Math.max(0, pct - 26)) * 10) / 10 };
}

/** The star reading a boxel needs for `pct` % helium: what a search passes over the file with. */
export function factorForHelium(code: string, pct: number): number {
  const col = columnOf(code);
  if (col == null) return Infinity;
  if (pct <= CURVE[0]![col]) return CURVE[0]![0];
  for (let i = 1; i < CURVE.length; i++) {
    const b = CURVE[i]!;
    if (pct > b[col]) continue;
    const a = CURVE[i - 1]!;
    return a[0] + ((pct - a[col]) / (b[col] - a[col])) * (b[0] - a[0]);
  }
  return Infinity;
}

/** The Expedition's "Helium" choices: from what share of the gas giants' atmosphere. */
export const HELIUM_FLOORS: readonly { min: number; label: string }[] = [
  { min: 0, label: "Any reading" },
  { min: 27.6, label: "27.6 %, high" },
  { min: 29.5, label: "29.5 %, helium-rich" },
  { min: 32, label: "32 %, very high" },
];
