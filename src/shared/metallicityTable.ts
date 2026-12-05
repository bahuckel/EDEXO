/**
 * A boxel's metallicity: its arrival stars' temperature factor (real / predicted temperature, one per boxel to 0.07 %,
 * shared/stellarScoop.ts boxelTemperatureFactor) is the same hidden value as its gas giants' helium (rank correlation
 * +0.976 over 261,000 mass code d boxels) and it sets how many bodies its systems hold when they have planets, how
 * often they hold a gas giant and whether those are helium-rich (docs/plan-1.4.5.md §1d; owner 2026-12-05: "start the
 * build"). Per mass code and factor band, from the EDDN year's fully scanned systems in boxels with a factor:
 * [systems, share with planets, bodies when planets, bodies when none, share with a gas giant, share of those with a
 * helium-rich one]; "all" is every such system of the mass code. Written by docs/perf/1.4.5/metal_table_build.py.
 * Judged on held-out boxels, bodies' mean absolute error: b 6.998 -> 6.942, c 7.96 -> 7.808, d 8.585 -> 8.406.
 * Do not edit by hand.
 */

/** The bands' edges, factor. */
export const METAL_EDGES = [0.95, 0.965, 0.972, 0.977, 0.983, 0.988, 0.993, 0.997, 1.0, 1.003, 1.007, 1.011, 1.0205] as const;

export type MetalRow = readonly [number, number, number, number, number, number];

// prettier-ignore
export const METAL_TABLE: Readonly<Record<string, Readonly<Record<string, MetalRow>>>> = {
  b: {
    "all": [2072617, 0.6306, 14.45, 1.95, 0.2274, 0.0012],
    "0": [19719, 0.6094, 10.06, 1.95, 0.0762, 0.0],
    "1": [45632, 0.6246, 10.3, 1.94, 0.0587, 0.0],
    "2": [12387, 0.6193, 11.06, 1.94, 0.0673, 0.0],
    "3": [200624, 0.6282, 11.07, 1.95, 0.0548, 0.0001],
    "4": [128749, 0.6312, 11.25, 1.94, 0.0542, 0.0],
    "5": [96167, 0.6323, 11.33, 1.95, 0.0568, 0.0],
    "6": [206143, 0.6281, 11.52, 1.95, 0.0709, 0.0],
    "7": [328233, 0.6287, 12.55, 1.95, 0.1627, 0.0],
    "8": [482936, 0.6313, 15.03, 1.95, 0.3015, 0.0],
    "9": [489996, 0.6344, 18.69, 1.95, 0.4074, 0.0],
    "10": [56619, 0.6301, 23.43, 1.95, 0.4813, 0.0004],
    "11": [5412, 0.6273, 23.92, 1.96, 0.4313, 0.2326],
  },
  c: {
    "all": [2028598, 0.6534, 15.94, 2.03, 0.3153, 0.0015],
    "0": [16030, 0.6389, 10.11, 2.06, 0.0709, 0.0],
    "1": [43144, 0.6512, 10.49, 2.02, 0.0561, 0.0],
    "2": [11495, 0.6568, 11.23, 2.0, 0.0647, 0.0],
    "3": [191901, 0.657, 11.17, 2.02, 0.0556, 0.0],
    "4": [124165, 0.6536, 11.28, 2.03, 0.0543, 0.0],
    "5": [90797, 0.6547, 11.46, 2.03, 0.0654, 0.0],
    "6": [202698, 0.6555, 12.8, 2.03, 0.1861, 0.0],
    "7": [337158, 0.6546, 15.19, 2.03, 0.3365, 0.0],
    "8": [504074, 0.6529, 17.71, 2.04, 0.4248, 0.0],
    "9": [457405, 0.6511, 20.06, 2.04, 0.4811, 0.0],
    "10": [45181, 0.6507, 23.87, 2.03, 0.5339, 0.0005],
    "11": [4550, 0.6692, 27.54, 2.05, 0.5552, 0.3698],
  },
  d: {
    "all": [1939608, 0.6671, 16.46, 2.05, 0.3272, 0.0257],
    "0": [18834, 0.6767, 10.21, 2.03, 0.0656, 0.0008],
    "1": [35577, 0.6638, 10.67, 2.04, 0.0537, 0.0],
    "2": [10665, 0.6736, 11.24, 2.09, 0.0652, 0.0014],
    "3": [184984, 0.671, 11.16, 2.04, 0.0526, 0.0],
    "4": [103782, 0.669, 11.28, 2.04, 0.0518, 0.0],
    "5": [85340, 0.6682, 11.53, 2.05, 0.0852, 0.0003],
    "6": [200879, 0.6707, 12.75, 2.05, 0.2114, 0.0],
    "7": [316927, 0.6684, 14.72, 2.05, 0.3353, 0.0],
    "8": [448591, 0.6647, 17.5, 2.05, 0.4215, 0.0],
    "9": [399933, 0.6612, 20.96, 2.05, 0.4853, 0.0],
    "10": [97484, 0.6629, 25.31, 2.05, 0.5465, 0.015],
    "11": [36612, 0.7072, 29.76, 2.07, 0.6335, 0.6682],
  },
};
