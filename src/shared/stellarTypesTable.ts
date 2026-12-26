/**
 * The odds of a mass code f or g arrival star (shared/stellarTypes.ts), by its path (young, or path A and old:
 * "calm"), what the boxel's other known calm systems show of its age window (alive, dead, mixedDead / mixedAlive:
 * both, 60 % or more of them dead / fewer, small: only other stars such as K, M or T Tauri, none: no calm one known,
 * any: every boxel pooled) and the Herbig roll ("picked" / "free" where the placement gives it, "unknown" where not). Spansh's main stars of every known system (the window from the boxel's other systems) and, for the
 * Herbig roll, the EDDN year's arrival stars with a position (boxel-star-placement-23112026 §3z). "small": a
 * small star (K, G, M, F, L, T, Y) in the star's place. The trailing number is how many systems a row stands on.
 * Written by docs/perf/ggg-study-23112026/forge_types_table.py from forge_types18_full.json (Spansh rows from boxels it
 * knows 80 %+ of: explorers steer to Wolf-Rayets and O stars, which inflates them elsewhere; class split from
 * forge_types16.py). Mass code g's "any" rows (docs/perf/edastro-item4-02122026/cold_rows.ts): from
 * boxels known 80 %+ with up to 400 systems, away from Sol and Colonia, so two huge g boxels near the galactic core that
 * swap their stars (nearly all T Tauri) no longer write them. Mass codes f and g's "disc" and "wide" rows
 * (docs/perf/1.4.5/kind_rows.ts): the same boxels by their age window's kind, read at the boxel's low corner
 * (shared/stellarClass.ts windowKindOfCorner), for a boxel with no known calm system (in place of "any"). Do not edit
 * by hand.
 */

// prettier-ignore
export const FG_ODDS: Readonly<Record<"f" | "g", Readonly<Record<string, Readonly<Record<string, number>>>>>> = {
  f: {
    "calm.alive.free": { B: 0.982, O: 0.017 }, // 4,999
    "calm.alive.picked": { AeBe: 1.0 }, // 2,174
    "calm.alive.unknown": { B: 0.876, AeBe: 0.108, O: 0.015 }, // 4,999
    "calm.any.free": { B: 0.712, H: 0.245, N: 0.018, O: 0.012, TTS: 0.012 }, // 6,718
    "calm.any.picked": { AeBe: 0.578, H: 0.386, N: 0.028 }, // 4,411
    "calm.any.unknown": { B: 0.654, H: 0.225, AeBe: 0.081, N: 0.017, O: 0.011, TTS: 0.011 }, // 6,718
    "calm.dead.free": { H: 0.926, N: 0.072 }, // 1,598
    "calm.dead.picked": { H: 0.931, N: 0.066 }, // 1,770
    "calm.dead.unknown": { H: 0.926, N: 0.072 }, // 1,598
    "calm.disc.free": { B: 0.989, O: 0.011 }, // 187
    "calm.disc.unknown": { B: 0.86, AeBe: 0.11, O: 0.015, TTS: 0.015 }, // 1,993
    "calm.mixedAlive.picked": { AeBe: 1.0 }, // 90
    "calm.mixedDead.free": { H: 0.969, N: 0.031 }, // 32
    "calm.mixedDead.unknown": { H: 0.969, N: 0.031 }, // 32
    "calm.none.picked": { AeBe: 0.827, H: 0.14, N: 0.018, TTS: 0.015 }, // 336
    "calm.small.free": { TTS: 1.0 }, // 74
    "calm.small.picked": { TTS: 1.0 }, // 30
    "calm.small.unknown": { TTS: 1.0 }, // 74
    "calm.wide.free": { H: 0.566, B: 0.289, TTS: 0.112, N: 0.032 }, // 339
    "calm.wide.picked": { H: 0.515, AeBe: 0.333, N: 0.091, TTS: 0.061 }, // 33
    "calm.wide.unknown": { H: 0.598, B: 0.3, N: 0.042, AeBe: 0.033, TTS: 0.022 }, // 2,009
    "young.alive.free": { B: 0.949, H: 0.033, O: 0.014 }, // 2,997
    "young.alive.picked": { AeBe: 1.0 }, // 1,186
    "young.alive.unknown": { B: 0.854, AeBe: 0.1, H: 0.03, O: 0.013 }, // 2,997
    "young.any.free": { B: 0.936, H: 0.032, O: 0.015, TTS: 0.013 }, // 3,907
    "young.any.picked": { AeBe: 0.827, B: 0.132, TTS: 0.019, H: 0.013 }, // 1,721
    "young.any.unknown": { B: 0.865, AeBe: 0.078, H: 0.03, O: 0.014, TTS: 0.012 }, // 3,907
    "young.dead.free": { B: 0.952, H: 0.032, O: 0.014 }, // 843
    "young.dead.picked": { B: 0.841, H: 0.091, O: 0.036, A: 0.02, AeBe: 0.012 }, // 252
    "young.dead.unknown": { B: 0.95, H: 0.032, O: 0.014 }, // 843
    "young.disc.free": { B: 0.952, H: 0.032, O: 0.016 }, // 126
    "young.disc.unknown": { B: 0.859, AeBe: 0.096, H: 0.02, TTS: 0.012, O: 0.011 }, // 1,175
    "young.mixedAlive.picked": { AeBe: 1.0 }, // 54
    "young.none.picked": { AeBe: 0.881, B: 0.083, TTS: 0.031 }, // 193
    "young.small.free": { TTS: 1.0 }, // 46
    "young.small.unknown": { TTS: 1.0 }, // 46
    "young.wide.free": { B: 0.849, TTS: 0.106, H: 0.03, O: 0.01 }, // 199
    "young.wide.unknown": { B: 0.888, AeBe: 0.039, H: 0.03, TTS: 0.028, O: 0.013 }, // 1,124
  },
  g: {
    "calm.alive.free": { O: 0.582, TTS: 0.261, B: 0.146, H: 0.011 }, // 7,817
    "calm.alive.picked": { AeBe: 0.99 }, // 2,433
    "calm.alive.unknown": { O: 0.534, TTS: 0.239, B: 0.134, AeBe: 0.083, H: 0.01 }, // 7,817
    "calm.any.free": { O: 0.447, H: 0.363, B: 0.141, TTS: 0.038 }, // 4,475
    "calm.any.picked": { AeBe: 0.599, H: 0.372, TTS: 0.02 }, // 546
    "calm.any.unknown": { O: 0.399, H: 0.364, B: 0.126, AeBe: 0.069, TTS: 0.036 }, // 5,021
    "calm.dead.free": { H: 0.98, small: 0.016 }, // 5,823
    "calm.dead.picked": { H: 0.981, small: 0.011 }, // 1,183
    "calm.dead.unknown": { H: 0.981, small: 0.016 }, // 5,823
    "calm.disc.free": { O: 0.722, B: 0.236, H: 0.022, TTS: 0.013 }, // 2,463
    "calm.disc.picked": { AeBe: 0.993 }, // 299
    "calm.disc.unknown": { O: 0.644, B: 0.21, AeBe: 0.114, H: 0.02, TTS: 0.013 }, // 2,762
    "calm.mixedAlive.free": { O: 0.686, B: 0.254, H: 0.044, small: 0.015 }, // 1,399
    "calm.mixedAlive.picked": { AeBe: 0.917, B: 0.048, H: 0.024, O: 0.012 }, // 84
    "calm.mixedAlive.unknown": { O: 0.612, B: 0.227, AeBe: 0.108, H: 0.039, small: 0.013 }, // 1,399
    "calm.mixedDead.free": { H: 0.988 }, // 2,808
    "calm.mixedDead.picked": { H: 0.983, AeBe: 0.013 }, // 238
    "calm.mixedDead.unknown": { H: 0.984 }, // 2,808
    "calm.none.picked": { AeBe: 0.737, H: 0.15, TTS: 0.068, O: 0.015, B: 0.015, small: 0.015 }, // 133
    "calm.small.free": { TTS: 0.958, small: 0.029 }, // 1,479
    "calm.small.picked": { TTS: 0.739, small: 0.13, AeBe: 0.109, H: 0.022 }, // 46
    "calm.small.unknown": { TTS: 0.956, small: 0.029 }, // 1,479
    "calm.wide.free": { H: 0.78, O: 0.111, TTS: 0.068, B: 0.025, small: 0.015 }, // 2,012
    "calm.wide.picked": { H: 0.822, AeBe: 0.121, TTS: 0.036, small: 0.012 }, // 247
    "calm.wide.unknown": { H: 0.785, O: 0.1, TTS: 0.064, B: 0.023, small: 0.015, AeBe: 0.014 }, // 2,259
    "young.alive.free": { O: 0.46, TTS: 0.265, B: 0.138, H: 0.137 }, // 4,519
    "young.alive.picked": { AeBe: 0.994 }, // 1,421
    "young.alive.unknown": { O: 0.423, TTS: 0.244, B: 0.127, H: 0.126, AeBe: 0.079 }, // 4,519
    "young.any.free": { O: 0.576, H: 0.2, B: 0.176, TTS: 0.038 }, // 2,461
    "young.any.picked": { AeBe: 0.59, O: 0.263, H: 0.096, B: 0.024, TTS: 0.02 }, // 293
    "young.any.unknown": { O: 0.542, H: 0.188, B: 0.159, AeBe: 0.064, TTS: 0.036 }, // 2,754
    "young.dead.free": { O: 0.656, H: 0.229, B: 0.093, small: 0.021 }, // 3,126
    "young.dead.picked": { O: 0.602, H: 0.299, B: 0.045, small: 0.032, AeBe: 0.021 }, // 374
    "young.dead.unknown": { O: 0.656, H: 0.229, B: 0.093, small: 0.021 }, // 3,126
    "young.disc.free": { O: 0.564, B: 0.225, H: 0.186, TTS: 0.021 }, // 1,446
    "young.disc.picked": { AeBe: 0.994 }, // 156
    "young.disc.unknown": { O: 0.509, B: 0.203, H: 0.168, AeBe: 0.099, TTS: 0.019 }, // 1,602
    "young.mixedAlive.free": { O: 0.549, B: 0.261, H: 0.172, small: 0.017 }, // 824
    "young.mixedAlive.picked": { AeBe: 1.0 }, // 39
    "young.mixedAlive.unknown": { O: 0.489, B: 0.232, H: 0.153, AeBe: 0.11, small: 0.015 }, // 824
    "young.mixedDead.free": { O: 0.693, H: 0.226, B: 0.081 }, // 1,577
    "young.mixedDead.picked": { O: 0.769, H: 0.209, B: 0.022 }, // 91
    "young.mixedDead.unknown": { O: 0.691, H: 0.225, B: 0.081 }, // 1,577
    "young.none.picked": { AeBe: 0.727, TTS: 0.076, O: 0.061, B: 0.061, H: 0.061, small: 0.015 }, // 66
    "young.small.free": { TTS: 0.958, small: 0.033 }, // 886
    "young.small.unknown": { TTS: 0.958, small: 0.033 }, // 886
    "young.wide.free": { O: 0.592, H: 0.219, B: 0.104, TTS: 0.063, small: 0.022 }, // 1,015
    "young.wide.picked": { O: 0.562, H: 0.204, AeBe: 0.131, B: 0.051, TTS: 0.036, small: 0.015 }, // 137
    "young.wide.unknown": { O: 0.589, H: 0.217, B: 0.098, TTS: 0.06, small: 0.021, AeBe: 0.016 }, // 1,152
  },
};

/**
 * An alive f or g birth star that is O, B or A: the share of O and of A from each birth mass (1/256 solar masses) on,
 * in sixteen bands (the EDDN year's arrival stars).
 */
// prettier-ignore
export const FG_CLASS: Readonly<Record<"f" | "g", readonly (readonly [from: number, o: number, a: number])[]>> = {
  f: [[1560, 0.0, 0.002], [1702, 0.0, 0.01], [1845, 0.0, 0.002], [1987, 0.0, 0.0], [2130, 0.0, 0.0], [2272, 0.0, 0.0], [2415, 0.0, 0.0], [2557, 0.0, 0.0], [2700, 0.0, 0.0], [2842, 0.0, 0.0], [2985, 0.0, 0.0], [3127, 0.0, 0.0], [3270, 0.0, 0.0], [3412, 0.0, 0.0], [3555, 0.058, 0.0], [3697, 0.208, 0.0]],
  g: [[3840, 0.319, 0.0], [4080, 0.488, 0.0], [4320, 0.702, 0.0], [4560, 0.781, 0.001], [4800, 0.879, 0.0], [5040, 0.909, 0.0], [5280, 0.882, 0.0], [5520, 0.907, 0.0], [5760, 0.889, 0.0], [6000, 0.907, 0.0], [6240, 0.914, 0.0], [6480, 0.862, 0.0], [6720, 0.875, 0.0], [6960, 0.893, 0.0], [7200, 0.89, 0.001], [7440, 0.893, 0.0]],
};
