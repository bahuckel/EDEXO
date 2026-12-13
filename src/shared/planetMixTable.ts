/**
 * A system's planets are a mixture (docs/research-edastro-01122026.md, "the number of bodies"): none at all for about a
 * quarter of systems (mass codes a-d: 22-28 %), else a bell round 15 bodies; the main star moves both (a T Tauri star:
 * 54-88 % without, 3-10 when some; mass code d's neutron stars 34 % without, ~10 when some). Per mass code and main
 * star (its class letter, or neutron / whiteDwarf / blackHole / tTauri / herbig / wolfRayet / giant; "all": any):
 * [systems, share with planets, bodies with planets, bodies without]. From 2025-10-08..2026-12-12's fully scanned
 * systems (honk count reached), each weighted by honked / fully scanned systems of its mass code and body count, so the
 * shares stand on every honked system's body-count mix, not on the whole scans' (which hold too many lone stars);
 * `systems` is the fully scanned count. Written by docs/perf/1.4.7/boxel/planet_mix_honk.py; do not edit by hand.
 */

export type PlanetMixRow = readonly [n: number, planetShare: number, withPlanets: number, without: number];

// prettier-ignore
export const PLANET_MIX: Readonly<Record<string, Readonly<Record<string, PlanetMixRow>>>> = {
  a: {
    all: [306459, 0.782, 9.7, 1.3],
    L: [71027, 0.753, 11.5, 1.7],
    M: [13913, 0.706, 13.4, 1.9],
    T: [111738, 0.823, 9.1, 1.0],
    Y: [95882, 0.825, 8.8, 1.0],
    tTauri: [13899, 0.217, 7.9, 1.2],
  },
  b: {
    all: [2373742, 0.728, 14.7, 2.0],
    K: [24741, 0.749, 17.3, 2.1],
    L: [31428, 0.748, 12.7, 1.9],
    M: [2241716, 0.737, 14.7, 2.0],
    giant: [8561, 0.735, 13.3, 2.0],
    tTauri: [67294, 0.366, 9.3, 1.9],
  },
  c: {
    all: [2268646, 0.734, 16.3, 2.1],
    G: [335819, 0.745, 16.6, 2.1],
    K: [1688683, 0.738, 16.3, 2.1],
    M: [207277, 0.730, 15.6, 2.1],
    tTauri: [36866, 0.450, 10.1, 2.0],
  },
  d: {
    all: [2640663, 0.720, 15.6, 2.2],
    A: [483974, 0.737, 17.2, 2.2],
    F: [1030267, 0.735, 17.1, 2.2],
    G: [393196, 0.734, 17.0, 2.1],
    K: [75990, 0.722, 17.2, 2.1],
    L: [5921, 0.726, 12.6, 1.7],
    M: [22247, 0.693, 16.2, 2.0],
    T: [201, 0.805, 9.9, 1.0],
    giant: [21222, 0.776, 14.7, 2.2],
    neutron: [544389, 0.662, 9.7, 2.2],
    tTauri: [11985, 0.406, 8.0, 2.0],
    whiteDwarf: [51271, 0.762, 14.5, 2.2],
  },
  e: {
    all: [245573, 0.642, 15.9, 2.2],
    A: [16513, 0.616, 15.8, 2.1],
    B: [115408, 0.628, 16.7, 2.1],
    F: [486, 0.683, 18.2, 2.0],
    G: [610, 0.663, 17.2, 2.1],
    K: [339, 0.753, 26.7, 2.2],
    M: [248, 0.727, 25.4, 2.2],
    blackHole: [9859, 0.724, 16.6, 2.3],
    giant: [5302, 0.756, 19.4, 2.2],
    herbig: [10131, 0.661, 15.3, 2.2],
    neutron: [76874, 0.667, 14.9, 2.2],
    tTauri: [9751, 0.463, 7.6, 1.9],
  },
  f: {
    all: [41819, 0.651, 14.3, 2.3],
    B: [14322, 0.618, 12.0, 2.2],
    O: [1503, 0.634, 11.0, 2.2],
    blackHole: [19632, 0.669, 15.6, 2.5],
    giant: [571, 0.641, 9.4, 2.2],
    herbig: [4165, 0.720, 16.8, 2.2],
    neutron: [1049, 0.635, 15.9, 2.3],
    tTauri: [575, 0.407, 5.9, 1.8],
  },
  g: {
    all: [42798, 0.502, 15.0, 2.3],
    B: [2390, 0.451, 12.0, 2.2],
    O: [14688, 0.287, 9.6, 2.1],
    blackHole: [19843, 0.633, 16.5, 2.7],
    herbig: [4493, 0.691, 17.5, 2.1],
    tTauri: [948, 0.118, 3.2, 1.8],
  },
  h: {
    all: [23350, 0.258, 14.4, 1.9],
    B: [1081, 0.098, 3.3, 2.0],
    O: [2439, 0.092, 3.5, 1.9],
    blackHole: [4911, 0.654, 18.2, 2.6],
    giant: [1714, 0.082, 4.8, 1.8],
    herbig: [899, 0.734, 19.2, 2.6],
    tTauri: [409, 0.128, 3.3, 1.8],
    wolfRayet: [11587, 0.093, 3.2, 1.8],
  },
};
