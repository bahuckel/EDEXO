/**
 * A boxel's metallicity for the mass codes whose arrival stars cannot read it (a, f, g, h): its gas giants' helium
 * (EDAstro, CC BY-NC-SA 3.0, CMDR Orvidius; NOTICE.md), the same hidden value in mass code d (rank correlation +0.976
 * with the temperature factor). Owner 2026-12-05: "some data is better than no data". Per mass code and helium band
 * (%), from the EDDN year's fully scanned systems, a system's boxel helium leave-one-out: [systems, share with planets,
 * bodies when planets, bodies when none, share with a gas giant, share of those with a helium-rich one]. Written by
 * docs/perf/1.4.5/metal_helium_build.py; judged on held-out boxels, bodies' mean absolute error:
 * a 4.626 -> 4.65, f 7.728 -> 7.712, g 7.667 -> 7.644, h 4.621 -> 4.616. Do not edit by hand.
 */
import type { MetalRow } from "./metallicityTable.js";

/** The helium bands' edges, %. */
export const METAL_HE_EDGES = [20.0, 24.0, 25.0, 26.0, 27.0, 28.0, 29.5, 31.0, 40.0] as const;

// prettier-ignore
export const METAL_HE_TABLE: Readonly<Record<string, Readonly<Record<string, MetalRow>>>> = {
  a: {
    "all": [19980, 0.6427, 10.39, 1.25, 0.1062, 0.0005],
    "1": [2533, 0.6352, 8.99, 1.22, 0.0363, 0.0],
    "2": [5888, 0.6481, 9.63, 1.25, 0.0513, 0.0],
    "3": [8152, 0.6423, 10.4, 1.26, 0.1103, 0.0],
    "4": [2521, 0.6545, 12.27, 1.27, 0.2253, 0.0],
    "5": [685, 0.5883, 14.89, 1.28, 0.2993, 0.0],
  },
  f: {
    "all": [32819, 0.6382, 14.28, 2.31, 0.4688, 0.012],
    "1": [357, 0.4566, 5.69, 2.14, 0.1204, 0.0],
    "2": [13751, 0.6337, 13.79, 2.33, 0.4308, 0.0],
    "3": [16493, 0.6425, 14.82, 2.3, 0.4932, 0.0],
    "4": [1423, 0.6507, 13.95, 2.22, 0.558, 0.0],
    "5": [351, 0.6781, 14.52, 2.19, 0.5954, 0.0096],
    "6": [205, 0.722, 15.7, 2.12, 0.6732, 0.4855],
    "7": [239, 0.6653, 14.91, 2.54, 0.6025, 0.8056],
  },
  g: {
    "all": [32600, 0.5021, 14.96, 2.3, 0.3344, 0.0164],
    "1": [696, 0.2543, 6.36, 2.18, 0.1351, 0.0],
    "2": [15615, 0.5265, 14.61, 2.36, 0.3232, 0.0],
    "3": [12697, 0.5107, 15.81, 2.33, 0.3617, 0.0],
    "4": [2151, 0.4458, 14.84, 2.11, 0.3487, 0.0],
    "5": [354, 0.3927, 12.87, 1.99, 0.3051, 0.0278],
    "6": [536, 0.3563, 12.38, 1.92, 0.2817, 0.3046],
    "7": [539, 0.3618, 13.92, 1.81, 0.2987, 0.8075],
  },
  h: {
    "all": [21314, 0.2345, 13.36, 1.88, 0.1258, 0.0],
    "1": [383, 0.3029, 10.17, 1.91, 0.1436, 0.0],
    "2": [10838, 0.2496, 13.52, 1.88, 0.1318, 0.0],
    "3": [8356, 0.2214, 13.49, 1.88, 0.12, 0.0],
    "4": [1196, 0.1906, 12.79, 1.85, 0.112, 0.0],
    "5": [512, 0.1855, 11.75, 1.85, 0.1113, 0.0],
  },
};
