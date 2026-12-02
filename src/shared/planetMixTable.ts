/**
 * A system's planets are a mixture (docs/research-edastro-01122026.md, "the number of bodies"): none at all for about a
 * third of systems, else a bell round 15 bodies; the main star moves both (a T Tauri star: 59-71 % without, 6-8 when
 * some; mass code d's neutron stars 39 % without, ~8 when some). Per mass code and main star (its class letter, or
 * neutron / whiteDwarf / blackHole / tTauri / herbig / wolfRayet / giant; "all": any): [systems, share with planets,
 * bodies with planets, bodies without], the EDDN year's fully scanned systems (honk count reached). Written by
 * docs/perf/edastro-item4-02122026/planet_mix_table.py; do not edit by hand.
 */

export type PlanetMixRow = readonly [n: number, planetShare: number, withPlanets: number, without: number];

// prettier-ignore
export const PLANET_MIX: Readonly<Record<string, Readonly<Record<string, PlanetMixRow>>>> = {
  a: {
    all: [282479, 0.680, 9.6, 1.2],
    L: [65169, 0.658, 11.3, 1.6],
    M: [12835, 0.614, 13.1, 1.9],
    T: [102876, 0.726, 9.0, 1.0],
    Y: [88592, 0.731, 8.7, 1.0],
    tTauri: [13007, 0.153, 7.2, 1.1],
  },
  b: {
    all: [2191527, 0.625, 14.4, 1.9],
    K: [22717, 0.653, 17.1, 2.0],
    L: [28913, 0.647, 12.5, 1.9],
    M: [2069405, 0.635, 14.5, 2.0],
    giant: [7918, 0.632, 13.1, 1.9],
    tTauri: [62574, 0.287, 8.5, 1.8],
  },
  c: {
    all: [2080686, 0.652, 15.9, 2.0],
    G: [308942, 0.665, 16.3, 2.0],
    K: [1546919, 0.656, 16.0, 2.0],
    M: [190639, 0.647, 15.3, 2.0],
    tTauri: [34186, 0.374, 9.5, 1.9],
  },
  d: {
    all: [2418144, 0.657, 15.4, 2.1],
    A: [443222, 0.675, 17.1, 2.1],
    F: [940887, 0.672, 16.9, 2.0],
    G: [359765, 0.671, 16.9, 2.0],
    K: [69628, 0.657, 17.1, 2.0],
    L: [5432, 0.654, 12.5, 1.7],
    M: [20477, 0.623, 16.1, 1.9],
    giant: [18752, 0.721, 14.6, 2.1],
    neutron: [501053, 0.603, 9.3, 2.1],
    tTauri: [11115, 0.343, 7.7, 1.9],
    whiteDwarf: [47626, 0.706, 14.3, 2.1],
  },
  e: {
    all: [226487, 0.587, 15.4, 2.1],
    A: [15206, 0.558, 15.3, 2.0],
    B: [106821, 0.572, 16.4, 2.1],
    F: [452, 0.628, 17.8, 1.9],
    G: [578, 0.612, 16.9, 2.0],
    K: [318, 0.723, 26.7, 2.1],
    M: [238, 0.668, 25.7, 2.1],
    blackHole: [8886, 0.679, 16.0, 2.2],
    giant: [4698, 0.712, 19.0, 2.1],
    herbig: [9509, 0.606, 15.0, 2.1],
    neutron: [70675, 0.615, 14.2, 2.1],
    tTauri: [9058, 0.410, 7.3, 1.8],
  },
  f: {
    all: [37533, 0.627, 14.0, 2.3],
    B: [12941, 0.590, 11.9, 2.2],
    O: [1268, 0.603, 10.6, 2.2],
    blackHole: [17600, 0.649, 15.3, 2.4],
    giant: [497, 0.618, 9.2, 2.2],
    herbig: [3777, 0.696, 16.6, 2.2],
    neutron: [933, 0.609, 15.4, 2.3],
    tTauri: [515, 0.402, 5.8, 1.8],
  },
  g: {
    all: [36320, 0.482, 14.7, 2.3],
    B: [2134, 0.428, 11.8, 2.1],
    O: [12806, 0.270, 9.4, 2.1],
    blackHole: [15975, 0.624, 16.1, 2.7],
    herbig: [4121, 0.671, 17.3, 2.1],
    tTauri: [861, 0.115, 3.2, 1.7],
  },
  h: {
    all: [22378, 0.233, 13.3, 1.9],
    B: [1036, 0.095, 3.2, 2.0],
    O: [2350, 0.088, 3.3, 1.9],
    blackHole: [4689, 0.618, 17.2, 2.5],
    giant: [1633, 0.077, 4.6, 1.8],
    herbig: [865, 0.695, 18.8, 2.5],
    tTauri: [348, 0.109, 3.5, 1.8],
    wolfRayet: [11155, 0.092, 3.1, 1.7],
  },
};
