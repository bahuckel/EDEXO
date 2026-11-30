/**
 * The odds of a mass code f, g or h arrival star (shared/stellarTypes.ts), by its path (young, or path A and old:
 * "calm"), what the boxel's other known calm systems show of its age window (alive, dead, mixedDead / mixedAlive:
 * both, 60 % or more of them dead / fewer, small: only other stars such as K, M or T Tauri, none: no calm one known,
 * any: every boxel pooled) and the Herbig roll (h: "maybe" when
 * one of its possible rolls picks it, else "free"; f and g: "picked" / "free" where the placement gives it, "unknown"
 * where not). Spansh's main stars of every known system (the window from the boxel's other systems) and, for the
 * Herbig roll, the EDDN year's arrival stars with a position (docs/boxel-star-placement-23112026.md §3z). "small": a
 * small star (K, G, M, F, L, T, Y) in the star's place. The trailing number is how many systems a row stands on.
 * Written by docs/perf/ggg-study-23112026/forge_types_table.py from forge_types12.json; do not edit by hand.
 */

// prettier-ignore
export const H_ODDS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "heavy.calm.alive.free": { W: 0.63, B: 0.205, O: 0.147, A: 0.016 }, // 33,141
  "heavy.calm.alive.maybe": { AeBe: 0.544, W: 0.287, B: 0.094, O: 0.067 }, // 9,847
  "heavy.calm.any.free": { H: 0.595, W: 0.239, B: 0.079, O: 0.056, TTS: 0.01 }, // 88,509
  "heavy.calm.any.maybe": { H: 0.564, AeBe: 0.225, W: 0.119, B: 0.039, O: 0.028, TTS: 0.01 }, // 24,200
  "heavy.calm.dead.free": { H: 0.997 }, // 49,553
  "heavy.calm.dead.maybe": { H: 0.997 }, // 12,870
  "heavy.calm.mixedDead.free": { H: 0.999 }, // 2,752
  "heavy.calm.mixedDead.maybe": { H: 0.994 }, // 686
  "heavy.calm.none.free": { H: 0.437, W: 0.24, B: 0.119, O: 0.089, TTS: 0.072, small: 0.031 }, // 1,281
  "heavy.calm.none.maybe": { H: 0.404, AeBe: 0.235, W: 0.125, B: 0.075, TTS: 0.075, O: 0.066, small: 0.013 }, // 319
  "heavy.calm.small.free": { TTS: 0.47, small: 0.432 }, // 1,782
  "heavy.calm.small.maybe": { TTS: 0.477, small: 0.402 }, // 478
  "heavy.young.alive.free": { W: 0.638, B: 0.202, O: 0.144, A: 0.013 }, // 17,410
  "heavy.young.alive.maybe": { AeBe: 0.42, W: 0.368, B: 0.118, O: 0.084 }, // 7,108
  "heavy.young.any.free": { W: 0.608, B: 0.199, O: 0.149, A: 0.02, TTS: 0.012, small: 0.01 }, // 42,285
  "heavy.young.any.maybe": { W: 0.49, AeBe: 0.186, B: 0.162, O: 0.12, A: 0.018, TTS: 0.012, small: 0.01 }, // 16,406
  "heavy.young.dead.free": { W: 0.609, B: 0.205, O: 0.158, A: 0.026 }, // 22,179
  "heavy.young.dead.maybe": { W: 0.61, B: 0.206, O: 0.153, A: 0.027 }, // 8,262
  "heavy.young.mixedDead.free": { W: 0.645, B: 0.193, O: 0.127, A: 0.035 }, // 1,156
  "heavy.young.mixedDead.maybe": { W: 0.629, B: 0.166, O: 0.153, AeBe: 0.032, A: 0.021 }, // 439
  "heavy.young.none.free": { W: 0.483, B: 0.211, O: 0.18, TTS: 0.069, small: 0.034, A: 0.012 }, // 683
  "heavy.young.none.maybe": { W: 0.4, AeBe: 0.169, B: 0.165, O: 0.158, TTS: 0.081, A: 0.015, small: 0.012 }, // 260
  "heavy.young.small.free": { TTS: 0.519, small: 0.476 }, // 857
  "heavy.young.small.maybe": { TTS: 0.507, small: 0.487 }, // 337
  "light.calm.alive.free": { O: 0.997 }, // 2,446
  "light.calm.alive.maybe": { AeBe: 0.656, O: 0.343 }, // 1,001
  "light.calm.any.free": { H: 0.71, O: 0.261, TTS: 0.014, small: 0.011 }, // 9,567
  "light.calm.any.maybe": { H: 0.617, AeBe: 0.234, O: 0.124, small: 0.011, TTS: 0.01 }, // 2,847
  "light.calm.dead.free": { H: 0.998 }, // 6,385
  "light.calm.dead.maybe": { H: 0.996 }, // 1,646
  "light.calm.mixedDead.free": { H: 1.0 }, // 376
  "light.calm.mixedDead.maybe": { H: 0.989, AeBe: 0.011 }, // 91
  "light.calm.none.free": { O: 0.504, H: 0.345, TTS: 0.092, small: 0.042 }, // 119
  "light.calm.none.maybe": { H: 0.574, O: 0.234, AeBe: 0.106, TTS: 0.043, small: 0.043 }, // 47
  "light.calm.small.free": { TTS: 0.498, small: 0.411 }, // 241
  "light.calm.small.maybe": { small: 0.468, TTS: 0.419 }, // 62
  "light.young.alive.free": { H: 0.657, O: 0.328, W: 0.011 }, // 1,987
  "light.young.alive.maybe": { AeBe: 0.483, H: 0.337, O: 0.171 }, // 840
  "light.young.any.free": { H: 0.614, O: 0.346, TTS: 0.013, small: 0.013 }, // 4,811
  "light.young.any.maybe": { H: 0.484, O: 0.265, AeBe: 0.219, TTS: 0.012 }, // 1,879
  "light.young.dead.free": { H: 0.611, O: 0.375 }, // 2,501
  "light.young.dead.maybe": { H: 0.627, O: 0.357 }, // 934
  "light.young.mixedDead.free": { H: 0.662, O: 0.338 }, // 133
  "light.young.mixedDead.maybe": { H: 0.638, O: 0.293, AeBe: 0.052, W: 0.017 }, // 58
  "light.young.none.free": { H: 0.453, O: 0.4, TTS: 0.093, small: 0.04, B: 0.013 }, // 75
  "light.young.small.free": { small: 0.513, TTS: 0.47 }, // 115
  "light.young.small.maybe": { TTS: 0.571, small: 0.4 }, // 35
};

// prettier-ignore
export const FG_ODDS: Readonly<Record<"f" | "g", Readonly<Record<string, Readonly<Record<string, number>>>>>> = {
  f: {
    "calm.alive.free": { B: 0.903, O: 0.093 }, // 6,403
    "calm.alive.picked": { AeBe: 1.0 }, // 2,174
    "calm.alive.unknown": { B: 0.674, AeBe: 0.188, O: 0.129 }, // 54,743
    "calm.any.free": { H: 0.609, B: 0.298, N: 0.047, O: 0.031, TTS: 0.015 }, // 25,424
    "calm.any.picked": { AeBe: 0.578, H: 0.386, N: 0.028 }, // 4,411
    "calm.any.unknown": { H: 0.61, B: 0.232, AeBe: 0.059, O: 0.04, N: 0.036, TTS: 0.021 }, // 225,522
    "calm.dead.free": { H: 0.929, N: 0.07 }, // 16,088
    "calm.dead.picked": { H: 0.931, N: 0.066 }, // 1,770
    "calm.dead.unknown": { H: 0.943, N: 0.053 }, // 139,244
    "calm.mixedAlive.free": { B: 0.869, O: 0.096, H: 0.035 }, // 594
    "calm.mixedAlive.picked": { AeBe: 1.0 }, // 90
    "calm.mixedAlive.unknown": { B: 0.717, AeBe: 0.147, O: 0.098, H: 0.036 }, // 5,835
    "calm.mixedDead.free": { H: 0.908, N: 0.051, A: 0.031, B: 0.01 }, // 98
    "calm.mixedDead.unknown": { H: 0.956, N: 0.027 }, // 1,418
    "calm.none.free": { B: 0.653, H: 0.199, O: 0.07, TTS: 0.045, N: 0.033 }, // 1,947
    "calm.none.picked": { AeBe: 0.827, H: 0.14, N: 0.018, TTS: 0.015 }, // 336
    "calm.none.unknown": { B: 0.538, H: 0.212, AeBe: 0.1, O: 0.071, TTS: 0.047, N: 0.03 }, // 20,498
    "calm.small.free": { TTS: 0.986, B: 0.014 }, // 294
    "calm.small.picked": { TTS: 1.0 }, // 30
    "calm.small.unknown": { TTS: 0.988 }, // 3,784
    "young.alive.free": { B: 0.645, H: 0.284, O: 0.06, A: 0.012 }, // 5,288
    "young.alive.picked": { AeBe: 1.0 }, // 1,186
    "young.alive.unknown": { B: 0.457, H: 0.327, AeBe: 0.123, O: 0.082 }, // 47,361
    "young.any.free": { B: 0.664, H: 0.239, O: 0.057, TTS: 0.022, A: 0.017 }, // 9,821
    "young.any.picked": { AeBe: 0.827, B: 0.132, TTS: 0.019, H: 0.013 }, // 1,721
    "young.any.unknown": { B: 0.527, H: 0.267, AeBe: 0.085, O: 0.074, TTS: 0.03, A: 0.015 }, // 90,193
    "young.dead.free": { B: 0.794, H: 0.113, O: 0.059, A: 0.034 }, // 2,435
    "young.dead.picked": { B: 0.841, H: 0.091, O: 0.036, A: 0.02, AeBe: 0.012 }, // 252
    "young.dead.unknown": { B: 0.76, H: 0.125, O: 0.078, A: 0.033 }, // 19,819
    "young.mixedAlive.free": { B: 0.617, H: 0.302, O: 0.076 }, // 473
    "young.mixedAlive.picked": { AeBe: 1.0 }, // 54
    "young.mixedAlive.unknown": { B: 0.49, H: 0.316, AeBe: 0.113, O: 0.076 }, // 4,883
    "young.mixedDead.unknown": { B: 0.62, H: 0.24, AeBe: 0.06, A: 0.042, O: 0.039 }, // 334
    "young.none.free": { B: 0.611, H: 0.292, O: 0.044, TTS: 0.037, A: 0.015 }, // 1,437
    "young.none.picked": { AeBe: 0.881, B: 0.083, TTS: 0.031 }, // 193
    "young.none.unknown": { B: 0.526, H: 0.287, AeBe: 0.08, O: 0.056, TTS: 0.036, A: 0.014 }, // 15,645
    "young.small.free": { TTS: 0.994 }, // 168
    "young.small.unknown": { TTS: 0.99 }, // 2,151
  },
  g: {
    "calm.alive.free": { O: 0.821, B: 0.129, TTS: 0.024, H: 0.021 }, // 7,734
    "calm.alive.picked": { AeBe: 0.99 }, // 2,433
    "calm.alive.unknown": { O: 0.722, AeBe: 0.122, B: 0.089, TTS: 0.05, H: 0.014 }, // 59,519
    "calm.any.free": { H: 0.566, O: 0.334, B: 0.062, TTS: 0.025, small: 0.01 }, // 21,921
    "calm.any.picked": { AeBe: 0.631, H: 0.345, TTS: 0.014 }, // 4,117
    "calm.any.unknown": { H: 0.49, O: 0.346, AeBe: 0.058, B: 0.052, TTS: 0.042 }, // 146,827
    "calm.dead.free": { H: 0.982, small: 0.013 }, // 10,224
    "calm.dead.picked": { H: 0.981, small: 0.011 }, // 1,183
    "calm.dead.unknown": { H: 0.977 }, // 57,483
    "calm.mixedAlive.free": { O: 0.662, B: 0.261, H: 0.067 }, // 583
    "calm.mixedAlive.picked": { AeBe: 0.917, B: 0.048, H: 0.024, O: 0.012 }, // 84
    "calm.mixedAlive.unknown": { O: 0.666, B: 0.173, AeBe: 0.099, H: 0.054 }, // 5,140
    "calm.mixedDead.free": { H: 0.988 }, // 2,020
    "calm.mixedDead.picked": { H: 0.983, AeBe: 0.013 }, // 238
    "calm.mixedDead.unknown": { H: 0.983 }, // 13,362
    "calm.none.free": { O: 0.575, H: 0.184, B: 0.157, TTS: 0.072 }, // 953
    "calm.none.picked": { AeBe: 0.737, H: 0.15, TTS: 0.068, O: 0.015, B: 0.015, small: 0.015 }, // 133
    "calm.none.unknown": { O: 0.507, H: 0.194, B: 0.137, AeBe: 0.081, TTS: 0.066 }, // 7,913
    "calm.small.free": { TTS: 0.705, small: 0.189, B: 0.047, O: 0.029, H: 0.02 }, // 407
    "calm.small.picked": { TTS: 0.739, small: 0.13, AeBe: 0.109, H: 0.022 }, // 46
    "calm.small.unknown": { TTS: 0.783, small: 0.111, B: 0.035, O: 0.031, H: 0.018, AeBe: 0.011 }, // 3,410
    "young.alive.free": { O: 0.544, H: 0.314, B: 0.115, TTS: 0.023 }, // 5,076
    "young.alive.picked": { AeBe: 0.994 }, // 1,421
    "young.alive.unknown": { O: 0.482, H: 0.291, AeBe: 0.107, B: 0.074, TTS: 0.043 }, // 40,337
    "young.any.free": { O: 0.556, H: 0.303, B: 0.093, TTS: 0.031, small: 0.016 }, // 10,364
    "young.any.picked": { AeBe: 0.749, O: 0.15, H: 0.067, B: 0.013, TTS: 0.013 }, // 2,013
    "young.any.unknown": { O: 0.536, H: 0.271, B: 0.071, AeBe: 0.065, TTS: 0.047 }, // 77,295
    "young.dead.free": { O: 0.596, H: 0.325, B: 0.051, small: 0.028 }, // 3,180
    "young.dead.picked": { O: 0.602, H: 0.299, B: 0.045, small: 0.032, AeBe: 0.021 }, // 374
    "young.dead.unknown": { O: 0.673, H: 0.262, B: 0.048, small: 0.014 }, // 21,889
    "young.mixedAlive.free": { O: 0.496, H: 0.307, B: 0.19 }, // 411
    "young.mixedAlive.picked": { AeBe: 1.0 }, // 39
    "young.mixedAlive.unknown": { O: 0.501, H: 0.245, B: 0.154, AeBe: 0.09 }, // 3,176
    "young.mixedDead.free": { O: 0.691, H: 0.236, B: 0.074 }, // 870
    "young.mixedDead.picked": { O: 0.769, H: 0.209, B: 0.022 }, // 91
    "young.mixedDead.unknown": { O: 0.65, H: 0.293, B: 0.049 }, // 4,936
    "young.none.free": { O: 0.509, H: 0.299, B: 0.11, TTS: 0.064, small: 0.012 }, // 581
    "young.none.picked": { AeBe: 0.727, TTS: 0.076, O: 0.061, B: 0.061, H: 0.061, small: 0.015 }, // 66
    "young.none.unknown": { O: 0.471, H: 0.249, B: 0.126, AeBe: 0.073, TTS: 0.064, small: 0.01 }, // 4,944
    "young.small.free": { TTS: 0.642, small: 0.272, B: 0.041, O: 0.033, H: 0.012 }, // 246
    "young.small.unknown": { TTS: 0.788, small: 0.113, B: 0.039, O: 0.038, H: 0.012 }, // 2,013
  },
};

/**
 * An alive f or g birth star that is O, B or A: the share of O and of A from each birth mass (1/256 solar masses) on,
 * in sixteen bands (the EDDN year's arrival stars).
 */
// prettier-ignore
export const FG_CLASS: Readonly<Record<"f" | "g", readonly (readonly [from: number, o: number, a: number])[]>> = {
  f: [[1560, 0.0, 0.071], [1702, 0.0, 0.103], [1845, 0.0, 0.014], [1987, 0.0, 0.0], [2130, 0.0, 0.0], [2272, 0.0, 0.0], [2415, 0.0, 0.0], [2557, 0.0, 0.0], [2700, 0.0, 0.0], [2842, 0.0, 0.0], [2985, 0.0, 0.0], [3127, 0.0, 0.0], [3270, 0.0, 0.0], [3412, 0.0, 0.0], [3555, 0.22, 0.0], [3697, 0.596, 0.0]],
  g: [[3840, 0.439, 0.0], [4080, 0.579, 0.002], [4320, 0.729, 0.001], [4560, 0.827, 0.001], [4800, 0.915, 0.0], [5040, 0.919, 0.0], [5280, 0.904, 0.0], [5520, 0.923, 0.001], [5760, 0.927, 0.0], [6000, 0.939, 0.0], [6240, 0.911, 0.0], [6480, 0.905, 0.0], [6720, 0.904, 0.002], [6960, 0.911, 0.001], [7200, 0.931, 0.0], [7440, 0.92, 0.0]],
};
