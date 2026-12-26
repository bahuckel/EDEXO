/**
 * Where the game puts a boxel's systems, worked out from the system address alone, so a system nobody has visited
 * still has a place for the shortest boxel order (owner, 2026-11-24: "Build step A";
 * plan-24112026-star-predictor).
 *
 * Every system rolls its own dice: the seed is Thomas Wang's 64-to-32-bit hash of its address and the generator is
 * MINSTD (state × 48271 mod 2³¹ − 1). A boxel is a grid of cells; its systems are placed one after the other by
 * number. One roll says whether a system is tied to the one before it (a cell −3 to +2 away on each axis, cut at the
 * boxel's walls) or goes anywhere; a try whose cell is the previous system's, or one an "anywhere" system already
 * took, is rolled again, five tries at most; three more rolls place it inside the cell on the game's 1/32 ly grid.
 *
 * Where the rules come from: the grid, the window and the same-cell rule were measured on Spansh's 203.6 million
 * system positions (boxel-star-placement-23112026). The hash, the generator, which roll does what and the
 * order of the re-rolls were taken, as rules, from the ED-Procgen_ID64-XYZ project
 * (github.com/Intergalactic-Astronomical-Union/ED-Procgen_ID64-XYZ), which worked them out from EDSM and Spansh
 * data. None of its code is here; this file was written from the rules and checked against Spansh.
 *
 * A boxel is of one of two kinds ({@link BoxelKind}; found 2026-11-25, boxel-star-placement-23112026 §3f).
 * In a normal one a system that rolls "tied" is tied. In a scatter one nothing is tied: every system goes anywhere,
 * with the same rolls, and for mass codes a and b the grid has twice the cells per axis. With the right kind the
 * positions are exact for 99.5 to 100 % of systems, mass codes a to h. What makes a boxel scatter is not known, so
 * the kind is read from real positions when there are any ({@link boxelKindFrom}: one is enough for a and b, one
 * that rolled "tied" for the rest). With none, where the boxel is in the galaxy says it for most of space (far
 * from the centre every boxel is normal, close to it every one is scatter), and between it is guessed from how
 * crowded the boxel is ({@link likelyBoxelKind}). A wrong guess puts every system of an a or b boxel, and half of the others', in
 * another cell: right inside the cell, about half the boxel off. A system whose real position is known also puts the chain
 * back on track for the ones after it.
 *
 * Mass code h goes anywhere like g, one roll earlier. Its two kinds are its boxel's age: a **living** one ("normal"
 * here), whose old enough stars are still stars, and a **dead** one ("scatter"), whose are black holes and whose
 * systems spend one roll more before the placement. One real position tells which, and with it the place of every
 * other system of the boxel (99.98 % of 204,700 exact, docs/perf/1.4.10/wolf-rayet/full_h.py).
 */
import { MASS_CODE_LETTERS, type MassCode } from "./boxelAdvice.js";
import type { Vec3 } from "./boxelOrder.js";
import { id64Boxel } from "./id64.js";
import { SECTOR_ORIGIN } from "./sectorName.js";

/**
 * Normal: a system that rolls "tied" is tied. Scatter: none is, and a and b boxels have the finer grid. In mass code h:
 * a living boxel (normal) or a dead one (scatter).
 */
export type BoxelKind = "normal" | "scatter";

/**
 * Share of scatter boxels per mass code, by the boxel's highest listed number (up to and including the first
 * figure of each pair), on Spansh, 100 to 200 boxels per group, 2026-11-25:
 * docs/perf/ggg-study-23112026/forge_kind.py. g goes anywhere by rule, so it has one kind; h's goes by its height
 * ({@link H_LIVING_LAYER_FROM}), not by how crowded it is.
 * Mass code a past 511: 9 boxels only, left out.
 */
const SCATTER_SHARE: Record<MassCode, readonly (readonly [number, number])[] | null> = {
  a: [[15, 0.015], [31, 0.255], [63, 0.585], [127, 0.545], [255, 0.365], [511, 0.37]],
  b: [[15, 0.005], [31, 0.035], [63, 0.27], [127, 0.35], [255, 0.455], [511, 0.33], [1000, 0.46]],
  c: [[15, 0], [31, 0.005], [63, 0.045], [127, 0.17], [255, 0.39], [511, 0.54], [1000, 0.65]],
  d: [[15, 0], [31, 0.025], [63, 0.01], [127, 0.04], [255, 0.045], [511, 0.19], [1000, 0.37]],
  e: [[15, 0.045], [31, 0.045], [63, 0.205], [127, 0.455], [255, 0.57], [511, 0.65], [1000, 0.86]],
  f: [[15, 0.2], [31, 0.795], [63, 0.68], [127, 0.73], [255, 0.93], [511, 0.97], [1000, 0.97]],
  g: [[1000, 0]],
  h: null,
};

/**
 * Mass code h with no position known: the one layer of boxels from 25 ly under the galaxy's plane to 1,255 over it is
 * living without exception (1,830 boxels), the layers above and below are dead for 76 % (3,006 boxels).
 */
const H_LIVING_LAYER_FROM = -25;
const H_BOXEL_LY = 1280;
export const H_DEAD_SHARE = 0.76;
/** Whether an h boxel with its low corner (or any place in it) at this height is in the living layer. */
export const inLivingLayer = (y: number): boolean => y >= H_LIVING_LAYER_FROM && y < H_LIVING_LAYER_FROM + H_BOXEL_LY;

/** Share of exact positions once the boxel's kind is known (measured 99.5 to 100 % in every group, a to h). */
export const PLACEMENT_EXACT_KNOWN_KIND = 0.99;
/** A guessed kind that would be exact for fewer systems than this is not shown: too close to a coin toss. */
export const PLACEMENT_MIN_EXACT = 0.6;

/**
 * Sagittarius A*, light years from Sol, in the galaxy's plane (x, z). The kind goes by the distance from it (one
 * sector in 8, 631,778 boxels with their kind, 2026-11-25: docs/perf/ggg-study-23112026/forge_scatter.py): from
 * 22,000 ly out no boxel is scatter (0 of 285,916; Sol is 25,900 ly out), within 4,000 ly every one is (5,279 of
 * 5,279), mass codes a to f.
 */
const CENTRE_X = 25.21875;
const CENTRE_Z = 25899.96875;
export const NORMAL_FROM_LY = 22_000;
export const SCATTER_WITHIN_LY = 4_000;

/** Mass codes whose systems can be placed at all. */
export const placementKnown = (code: MassCode): boolean => code === "h" || SCATTER_SHARE[code] != null;

/**
 * Between 4,000 and 22,000 ly from the centre the kind goes by the zone far more than by the crowding (2026-11-30,
 * docs/perf/ggg-study-23112026/forge_kind_zone.py on forge_scatter.py's one sector in eight): mass code d boxels 4,000
 * to 10,000 ly out are scatter for 71-97 %, where {@link SCATTER_SHARE} (one figure for the whole band) called them
 * normal. Judged on the other half of the sectors, the kind is right for d 97.1 % (was 95.0), e 87.2 % (72.6), c 92.0 %
 * (90.8); 4,000-7,000 ly d 90.6 % (9.4), c 96.7 % (3.3), b 89.7 % (10.3). Per mass code, one entry per zone below
 * {@link KIND_ZONE_TO}: the share of scatter boxels by the highest listed number (buckets as SCATTER_SHARE's, 30
 * boxels and more), and the zone's share over all of them. The set holds boxels up to number 300; the 1,000 bucket of
 * d and e (and 511 from 10,000 ly) is from the boxels of the route exports (forge_kind_check.ts). A bucket not
 * measured takes the zone's share where most of the zone is scatter, else the crowding figure.
 */
const KIND_ZONE_TO = [7000, 10000, 13000, 16000, 19000, NORMAL_FROM_LY] as const;
type ZoneKind = { pooled: number; by: readonly (readonly [upTo: number, scatter: number])[] };
const ZONE_SCATTER: Partial<Record<MassCode, readonly ZoneKind[]>> = {
  b: [
    { pooled: 0.89, by: [[63, 0.96], [127, 0.97]] },
    { pooled: 0.31, by: [[15, 0.44], [31, 0.26], [63, 0.3], [127, 0.32], [255, 0.31]] },
    { pooled: 0.16, by: [[15, 0.16], [31, 0.17], [63, 0.15], [127, 0.17], [255, 0.17]] },
    { pooled: 0.17, by: [[15, 0.09], [31, 0.14], [63, 0.19], [127, 0.22], [255, 0.17]] },
    { pooled: 0.08, by: [[15, 0.08], [31, 0.07], [63, 0.11], [127, 0.14]] },
    { pooled: 0, by: [[15, 0], [31, 0], [63, 0]] },
  ],
  c: [
    { pooled: 0.97, by: [[15, 0.82], [31, 0.95], [63, 0.97], [127, 0.98], [255, 1]] },
    { pooled: 0.51, by: [[15, 0.75], [31, 0.79], [63, 0.53], [127, 0.48], [255, 0.5]] },
    { pooled: 0.14, by: [[15, 0.1], [31, 0.08], [63, 0.08], [127, 0.12], [255, 0.19]] },
    { pooled: 0.08, by: [[15, 0], [31, 0.02], [63, 0.04], [127, 0.1], [255, 0.2]] },
    { pooled: 0.08, by: [[15, 0.05], [31, 0.06], [63, 0.06], [127, 0.08], [255, 0.31]] },
    { pooled: 0, by: [[15, 0], [31, 0], [63, 0], [127, 0]] },
  ],
  d: [
    { pooled: 0.92, by: [[31, 0.61], [63, 0.9], [127, 0.97], [255, 0.95], [1000, 0.84]] },
    { pooled: 0.8, by: [[15, 0.89], [31, 0.82], [63, 0.83], [127, 0.82], [255, 0.71], [1000, 0.84]] },
    { pooled: 0.09, by: [[15, 0.16], [31, 0.25], [63, 0.09], [127, 0.07], [255, 0.06], [511, 0.06], [1000, 0.37]] },
    { pooled: 0.02, by: [[15, 0.01], [31, 0.01], [63, 0.02], [127, 0.02], [255, 0.03], [511, 0.06], [1000, 0.37]] },
    { pooled: 0.02, by: [[15, 0.01], [31, 0.01], [63, 0.02], [127, 0.02], [255, 0.03], [511, 0.02], [1000, 0.68]] },
    { pooled: 0, by: [[15, 0], [31, 0], [63, 0], [127, 0], [255, 0], [511, 0.02], [1000, 0.68]] },
  ],
  e: [
    { pooled: 0.98, by: [[127, 0.99], [255, 0.98], [1000, 0.95]] },
    { pooled: 0.75, by: [[63, 0.97], [127, 0.72], [255, 0.64], [1000, 0.95]] },
    { pooled: 0.2, by: [[31, 0.35], [63, 0.22], [127, 0.17], [255, 0.17], [511, 0.11], [1000, 0.94]] },
    { pooled: 0.1, by: [[15, 0.04], [31, 0.05], [63, 0.05], [127, 0.1], [255, 0.34], [511, 0.11], [1000, 0.94]] },
    { pooled: 0.07, by: [[15, 0.02], [31, 0.02], [63, 0.05], [127, 0.13], [255, 0.24]] },
    { pooled: 0.01, by: [[15, 0], [31, 0], [63, 0.01], [127, 0]] },
  ],
  f: [
    { pooled: 1, by: [] },
    { pooled: 0.8, by: [] },
    { pooled: 0.51, by: [] },
    { pooled: 0.3, by: [] },
    { pooled: 0.12, by: [] },
    { pooled: 0.06, by: [[15, 0]] },
  ],
};
const KIND_BUCKETS = [15, 31, 63, 127, 255, 511, 1000] as const;

/** The share of scatter boxels for this mass code and crowding at this distance from the centre; null: not measured. */
function zoneScatter(code: MassCode, highest: number, fromCentre: number): number | null {
  const zones = ZONE_SCATTER[code];
  const z = KIND_ZONE_TO.findIndex((to) => fromCentre < to);
  const bucket = KIND_BUCKETS.find((u) => highest <= u);
  if (!zones || z < 0 || bucket == null) return null;
  const zone = zones[z]!;
  const hit = zone.by.find(([u]) => u === bucket);
  if (hit) return hit[1];
  if (bucket <= 255 || zone.pooled > 0.5) return zone.pooled;
  return null;
}

/**
 * With no real position to read the kind from. `at`, a place in the boxel (light years): far from the galaxy's
 * centre the boxel is normal and close to it scatter, whatever its size. Between, or with no place given: the
 * likelier kind of a boxel this crowded, and the share of its systems that would then be exact. A wrong kind leaves
 * no system of an a or b boxel in its cell (another grid), and about half of the others' (the ones that roll
 * "anywhere" either way). Null when the mass code is not predicted, the boxel is listed past the measured sizes,
 * or the share is under {@link PLACEMENT_MIN_EXACT}. Mass code h goes by its height alone, so it needs `at`.
 */
export function likelyBoxelKind(
  code: MassCode,
  highest: number,
  at?: Vec3,
): { kind: BoxelKind; exact: number } | null {
  if (!placementKnown(code) || !(highest >= 0)) return null;
  // g places every system anywhere: its two kinds are one, at any size (owner 2026-11-30: his g boxel listed to 2,608).
  if (code === "g") return { kind: "normal", exact: PLACEMENT_EXACT_KNOWN_KIND };
  if (code === "h") {
    if (!at) return null;
    return inLivingLayer(at[1])
      ? { kind: "normal", exact: PLACEMENT_EXACT_KNOWN_KIND }
      : { kind: "scatter", exact: PLACEMENT_EXACT_KNOWN_KIND * H_DEAD_SHARE };
  }
  let zoned: number | null = null;
  if (at) {
    const fromCentre = Math.hypot(at[0] - CENTRE_X, at[2] - CENTRE_Z);
    if (fromCentre >= NORMAL_FROM_LY) return { kind: "normal", exact: PLACEMENT_EXACT_KNOWN_KIND };
    if (fromCentre < SCATTER_WITHIN_LY) return { kind: "scatter", exact: PLACEMENT_EXACT_KNOWN_KIND };
    // Between: the zone's share at this crowding (ZONE_SCATTER), where it is measured.
    zoned = zoneScatter(code, highest, fromCentre);
  }
  const row = SCATTER_SHARE[code]?.find(([upTo]) => highest <= upTo);
  if (!row && zoned == null) return null;
  const scatter = zoned ?? row![1];
  const likelier = Math.max(scatter, 1 - scatter);
  const fine = code === "a" || code === "b";
  const exact = PLACEMENT_EXACT_KNOWN_KIND * (likelier + (fine ? 0 : (1 - likelier) / 2));
  return exact < PLACEMENT_MIN_EXACT ? null : { kind: scatter > 0.5 ? "scatter" : "normal", exact };
}

const MODULUS = 2147483647;
const MULTIPLIER = 48271;
/** Rolls one system can need: the latest first try starts at roll 7, five tries of three, three for the offsets. */
const ROLLS = 25;
const TRIES = 5;
const STEPS_PER_LY = 32;
/** Two places this close are one: some sources round the grid's 1/32 ly to three or four decimals. */
const HALF_STEP = 1 / 64;
/** Cells per axis, mass code a to h. */
const CELLS = [10, 10, 20, 16, 16, 16, 16, 32] as const;

/** Thomas Wang's 64-bit to 32-bit integer hash. */
export function wang64to32(value: bigint): number {
  let n = BigInt.asUintN(64, value);
  n = BigInt.asUintN(64, ~n + (n << 18n));
  n ^= n >> 31n;
  n = BigInt.asUintN(64, n * 21n);
  n ^= n >> 11n;
  n = BigInt.asUintN(64, n + (n << 6n));
  return Number((n ^ (n >> 22n)) & 0xffffffffn);
}

/**
 * {@link wang64to32} on the address split into its high and low 32 bits (unsigned), in plain numbers: the same hash,
 * without BigInt arithmetic, for loops over whole boxels (a route's predicted neutron stars hash every system along
 * it: plan 1.4.4 §10a). Checked against the BigInt form in tests/wangParts.test.ts.
 */
export function wang64to32Parts(hi: number, lo: number): number {
  // n = ~n + (n << 18)
  let h = ~hi >>> 0;
  let l = ~lo >>> 0;
  let sh = ((hi << 18) | (lo >>> 14)) >>> 0;
  let sl = (lo << 18) >>> 0;
  let sum = l + sl;
  l = sum >>> 0;
  h = (h + sh + (sum > 0xffffffff ? 1 : 0)) >>> 0;
  // n ^= n >> 31
  l = (l ^ ((l >>> 31) | (h << 1))) >>> 0;
  h = (h ^ (h >>> 31)) >>> 0;
  // n *= 21, as n + (n << 2) + (n << 4)
  const h2 = ((h << 2) | (l >>> 30)) >>> 0;
  const l2 = (l << 2) >>> 0;
  const h4 = ((h << 4) | (l >>> 28)) >>> 0;
  const l4 = (l << 4) >>> 0;
  sum = l + l2;
  let carry = sum > 0xffffffff ? 1 : 0;
  let ml = sum >>> 0;
  let mh = (h + h2 + carry) >>> 0;
  sum = ml + l4;
  carry = sum > 0xffffffff ? 1 : 0;
  l = sum >>> 0;
  h = (mh + h4 + carry) >>> 0;
  // n ^= n >> 11
  l = (l ^ ((l >>> 11) | (h << 21))) >>> 0;
  h = (h ^ (h >>> 11)) >>> 0;
  // n += n << 6
  sh = ((h << 6) | (l >>> 26)) >>> 0;
  sl = (l << 6) >>> 0;
  sum = l + sl;
  ml = sum >>> 0;
  mh = (h + sh + (sum > 0xffffffff ? 1 : 0)) >>> 0;
  // (n ^ (n >> 22)) & 0xffffffff
  return (ml ^ ((ml >>> 22) | (mh << 10))) >>> 0;
}

/** {@link systemRolls} for an address given as its high and low 32 bits ({@link wang64to32Parts}). */
export function systemRollsParts(hi: number, lo: number, count = ROLLS): number[] {
  return rollsFrom(wang64to32Parts(hi, lo), count);
}

/** The first rolls of a system's own stream. */
export function systemRolls(address: bigint, count = ROLLS): number[] {
  return rollsFrom(wang64to32(address), count);
}

/** Which of the three ways a system's age is made: path A (from the boxel's window), a young system, an old one. */
export type AgePath = "a" | "young" | "old";

/** The path from a system's rolls: rolls 1 and 2, or 2 and 3 in mass code a (`at` 1), which spends one more first. */
export const agePathOfRolls = (v: readonly number[], at = 0): AgePath =>
  v[1 + at]! % 100 <= 50 ? "a" : v[2 + at]! % 100 < 75 ? "young" : "old";

/** An old system's age is 1.4 times its base plus its roll, as an 11-bit fixed-point multiply. */
export const oldAgeOf = (x: number): number => (x * 2867) >> 11;

function rollsFrom(hash: number, count: number): number[] {
  let state = hash % MODULUS || 1;
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    // Below 2^47: exact in a double.
    state = (state * MULTIPLIER) % MODULUS;
    out[i] = state;
  }
  return out;
}

/** A boxel as the placement sees it. */
export interface BoxelFrame {
  code: MassCode;
  /** The address of the boxel's system 0; system n adds `n << shift`. */
  base: bigint;
  shift: bigint;
  /** The boxel's low corner, light years. */
  origin: Vec3;
  cubeLy: number;
}

/** The boxel of any of its systems' addresses. */
export function boxelFrame(address: bigint | number | string): BoxelFrame | null {
  const b = id64Boxel(address);
  if (!b) return null;
  const mc = MASS_CODE_LETTERS.indexOf(b.code);
  const shift = BigInt(44 - 3 * mc);
  return {
    code: b.code,
    base: BigInt(address) & ((1n << shift) - 1n),
    shift,
    origin: [
      SECTOR_ORIGIN.x + b.grid[0] * b.cubeLy,
      SECTOR_ORIGIN.y + b.grid[1] * b.cubeLy,
      SECTOR_ORIGIN.z + b.grid[2] * b.cubeLy,
    ],
    cubeLy: b.cubeLy,
  };
}

/**
 * The boxel named by its sector's place on the 1,280 ly grid and its own place in the sector (the name's letters:
 * shared/boxelAdvice.ts `boxelPositionOf`). Null when the place does not exist at that mass code.
 */
export function boxelFrameAt(
  code: MassCode,
  sector: readonly [number, number, number],
  position: number,
): BoxelFrame | null {
  const mc = MASS_CODE_LETTERS.indexOf(code);
  const per = 1 << (7 - mc);
  const bx = position % 128;
  const by = Math.floor(position / 128) % 128;
  const bz = Math.floor(position / 16384);
  if (![bx, by, bz].every((v) => Number.isInteger(v) && v >= 0 && v < per)) return null;
  const [sx, sy, sz] = sector;
  if (!(sx >= 0 && sx < 128 && sy >= 0 && sy < 64 && sz >= 0 && sz < 128)) return null;
  // Low to high: mass code, boxel z, sector z, boxel y, sector y, boxel x, sector x (shared/id64.ts).
  const bits = BigInt(7 - mc);
  let v = 0n;
  let at = 0n;
  const put = (value: number, width: bigint) => {
    v |= BigInt(value) << at;
    at += width;
  };
  put(mc, 3n);
  put(bz, bits);
  put(sz, 7n);
  put(by, bits);
  put(sy, 6n);
  put(bx, bits);
  put(sx, 7n);
  return boxelFrame(v);
}

/** A boxel's placement: where each system goes, and where its dice stand once it is placed. */
export interface BoxelPlacement {
  /** System number → predicted position, light years (for the systems with a known position too). */
  positions: Map<number, Vec3>;
  /**
   * System number → the index of its first roll after the placement (the three offsets are the rolls before it):
   * the star's own rolls are counted from there (shared/stellarClass.ts). Of the try the real position shows when
   * one is known and fits, else of the predicted try.
   */
  after: Map<number, number>;
}

/**
 * The predicted position of every system 0 to `upTo` of a boxel, light years; null for a mass code that is not
 * predicted. `known`: real positions (visited, plotted, looked up), which set the chain right for the systems
 * after them. The answer holds a prediction for the known ones too, so a caller can compare. `kind`: the boxel's
 * kind, from {@link boxelKindFrom} or {@link likelyBoxelKind}. `notRolled`: system numbers the dice do not place
 * (catalogue stars, server/boxelCatalogue.ts): with a known position, such a system takes its cell and is the one
 * the next system sees, and it gets no prediction and no dice position (its star is not the dice's either).
 * Measured: boxel-star-placement-23112026 §3m (mass code d misses 1,422 → 133).
 */
export function predictBoxelPositions(
  frame: BoxelFrame,
  upTo: number,
  known?: ReadonlyMap<number, Vec3>,
  kind: BoxelKind = "normal",
  notRolled?: ReadonlySet<number>,
): Map<number, Vec3> | null {
  return predictBoxelPlacement(frame, upTo, known, kind, notRolled)?.positions ?? null;
}

/*
  The walk's rolls and taken cells, reused from call to call: it runs for every number of a boxel, and a commander's
  boxels are thousands. A cell is taken when it holds the number of the walk that took it.
*/
const walkRolls = new Int32Array(ROLLS);
const walkTaken = new Uint32Array(Math.max(...CELLS) ** 3);
let walks = 0;

/** Rolls `from` to `to` (left out) of the stream into {@link walkRolls}; `state` is the roll before them. */
function rollOn(state: number, from: number, to: number): number {
  for (let i = from; i < to; i++) {
    // (state * MULTIPLIER) % MODULUS without a division: 2^31 is 1 to that modulus. Below 2^47, exact in a double.
    const product = state * MULTIPLIER;
    const high = Math.floor(product / 2147483648);
    state = product - high * 2147483648 + high;
    if (state >= MODULUS) state -= MODULUS;
    walkRolls[i] = state;
  }
  return state;
}

/**
 * Systems 0 to `upTo` of a boxel one after the other, as {@link predictBoxelPositions} says: `each` gets a system's
 * number, its predicted position in light years and the index of its first roll after the placement. `each` must not
 * start another walk.
 */
function walkBoxel(
  frame: BoxelFrame,
  upTo: number,
  known: ReadonlyMap<number, Vec3> | undefined,
  scatter: boolean,
  notRolled: ReadonlySet<number> | undefined,
  each: (n: number, x: number, y: number, z: number, after: number) => void,
): void {
  const mc = MASS_CODE_LETTERS.indexOf(frame.code);
  // A scatter boxel of mass code a or b has twice the cells per axis.
  const cells = CELLS[mc]! * (scatter && mc <= 1 ? 2 : 1);
  const stepsPerCell = ((10 << mc) * STEPS_PER_LY) / cells;
  const boxelSteps = cells * stepsPerCell;
  const [ox, oy, oz] = frame.origin;
  if (walks === 0xffffffff) {
    walkTaken.fill(0);
    walks = 0;
  }
  const walk = ++walks;
  const baseHigh = Number((frame.base >> 32n) & 0xffffffffn);
  const baseLow = Number(frame.base & 0xffffffffn);
  const perNumber = 2 ** Number(frame.shift);
  const stepsOf = (p: Vec3 | undefined): readonly [number, number, number] | null => {
    if (!p) return null;
    const a = Math.round((p[0] - ox) * STEPS_PER_LY);
    const b = Math.round((p[1] - oy) * STEPS_PER_LY);
    const c = Math.round((p[2] - oz) * STEPS_PER_LY);
    return a >= 0 && a < boxelSteps && b >= 0 && b < boxelSteps && c >= 0 && c < boxelSteps ? [a, b, c] : null;
  };
  const v = walkRolls;
  // The cell of the system before.
  let px = 0;
  let py = 0;
  let pz = 0;
  for (let n = 0; n <= upTo; n++) {
    // A catalogue star: not placed by the dice, but where it is, it takes its cell and the next system starts from it.
    const fixed = notRolled?.has(n) ? stepsOf(known?.get(n)) : null;
    if (fixed) {
      px = Math.floor(fixed[0] / stepsPerCell);
      py = Math.floor(fixed[1] / stepsPerCell);
      pz = Math.floor(fixed[2] / stepsPerCell);
      walkTaken[px + cells * (py + cells * pz)] = walk;
      continue;
    }
    // The address `base | n << shift`, in two halves of 32 bits.
    const add = n * perNumber;
    const hash = wang64to32Parts((baseHigh | Math.floor(add / 4294967296)) >>> 0, (baseLow | (add >>> 0)) >>> 0);
    let state = rollOn(hash % MODULUS || 1, 0, 14);
    let rolled = 14;
    // As agePathOfRolls: path A or not.
    const phase = v[mc === 0 ? 2 : 1]! % 100 <= 50 ? 7 : 8;
    // g and h go anywhere, always, and so does every system of a scatter boxel; the rest roll for it. The first try's
    // cell rolls start at `start`.
    let tied = mc >= 6 || scatter ? false : v[phase - (mc === 0 ? 2 : 3)]! % 100 <= 49;
    const start = mc === 7 ? phase - (scatter ? 3 : 4) : mc === 6 ? phase - 3 : mc === 0 ? phase - 1 : phase - 2;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let at = start;
    let anywhere = false;
    for (let attempt = 0; attempt < TRIES; attempt++) {
      at = start + attempt * 3;
      if (at + 6 > rolled) {
        state = rollOn(state, rolled, ROLLS);
        rolled = ROLLS;
      }
      if (tied) {
        const lx = Math.max(0, px - 3);
        const ly = Math.max(0, py - 3);
        const lz = Math.max(0, pz - 3);
        cx = lx + (v[at]! % (Math.min(cells - 1, px + 2) - lx + 1));
        cy = ly + (v[at + 1]! % (Math.min(cells - 1, py + 2) - ly + 1));
        cz = lz + (v[at + 2]! % (Math.min(cells - 1, pz + 2) - lz + 1));
      } else {
        cx = v[at]! % cells;
        cy = v[at + 1]! % cells;
        cz = v[at + 2]! % cells;
      }
      const same = tied && cx === px && cy === py && cz === pz;
      const hit = walkTaken[cx + cells * (cy + cells * cz)] === walk;
      if (!(same || hit) || attempt === TRIES - 1) {
        anywhere = !tied;
        break;
      }
      if (tied && hit && !same) tied = false;
    }
    const x = ox + (cx * stepsPerCell + (v[at + 3]! % stepsPerCell)) / STEPS_PER_LY;
    const y = oy + (cy * stepsPerCell + (v[at + 4]! % stepsPerCell)) / STEPS_PER_LY;
    const z = oz + (cz * stepsPerCell + (v[at + 5]! % stepsPerCell)) / STEPS_PER_LY;
    let after = at + 6;
    // The real position, when known, is what the next system sees.
    const steps = stepsOf(known?.get(n));
    if (steps) {
      cx = Math.floor(steps[0] / stepsPerCell);
      cy = Math.floor(steps[1] / stepsPerCell);
      cz = Math.floor(steps[2] / stepsPerCell);
      if (rolled < ROLLS) rollOn(state, rolled, ROLLS);
      // Which try it was says how it was placed: its offsets follow that try's cell rolls.
      anywhere = false;
      for (let attempt = 0; attempt < TRIES; attempt++) {
        const s = start + attempt * 3;
        if (
          v[s + 3]! % stepsPerCell !== steps[0] % stepsPerCell ||
          v[s + 4]! % stepsPerCell !== steps[1] % stepsPerCell ||
          v[s + 5]! % stepsPerCell !== steps[2] % stepsPerCell
        )
          continue;
        anywhere = v[s]! % cells === cx && v[s + 1]! % cells === cy && v[s + 2]! % cells === cz;
        after = s + 6;
        break;
      }
    }
    if (anywhere) walkTaken[cx + cells * (cy + cells * cz)] = walk;
    px = cx;
    py = cy;
    pz = cz;
    each(n, x, y, z, after);
  }
}

/** {@link predictBoxelPositions}, with where each system's dice stand after its placement. */
export function predictBoxelPlacement(
  frame: BoxelFrame,
  upTo: number,
  known?: ReadonlyMap<number, Vec3>,
  kind: BoxelKind = "normal",
  notRolled?: ReadonlySet<number>,
): BoxelPlacement | null {
  if (!placementKnown(frame.code) || !(upTo >= 0)) return null;
  const positions = new Map<number, Vec3>();
  const after = new Map<number, number>();
  walkBoxel(frame, upTo, known, kind === "scatter", notRolled, (n, x, y, z, a) => {
    positions.set(n, [x, y, z]);
    after.set(n, a);
  });
  return { positions, after };
}

/**
 * Which kind of boxel the real positions show, or null when they do not tell (none known, or only systems that
 * roll "anywhere" in a c to f boxel, which land the same either way). Each known system is predicted both ways
 * from the real position of the ones before it; the kind that puts more of them where they are is the answer.
 * `checked`: the known systems looked at, `hits`: how many of them that kind puts right.
 */
export function boxelKindFrom(
  frame: BoxelFrame,
  known: ReadonlyMap<number, Vec3>,
  notRolled?: ReadonlySet<number>,
): { kind: BoxelKind; checked: number; hits: number } | null {
  if (!placementKnown(frame.code) || !known.size) return null;
  let upTo = -1;
  let checked = 0;
  for (const n of known.keys()) {
    if (Number.isInteger(n) && n > upTo) upTo = n;
    if (!notRolled?.has(n)) checked++;
  }
  // A catalogue star tells nothing about the kind: the dice do not place it.
  if (!checked) return null;
  const score = (kind: BoxelKind): number => {
    let hits = 0;
    walkBoxel(frame, upTo, known, kind === "scatter", notRolled, (n, x, y, z) => {
      const real = known.get(n);
      if (real && Math.abs(x - real[0]) < HALF_STEP && Math.abs(y - real[1]) < HALF_STEP && Math.abs(z - real[2]) < HALF_STEP && !notRolled?.has(n)) hits++;
    });
    return hits;
  };
  const normal = score("normal");
  const scatter = score("scatter");
  // g places every system anywhere: its two kinds are one, and the seen positions still say whether the dice fit.
  if (frame.code === "g") return { kind: "normal", checked, hits: normal };
  if (normal === scatter) return null;
  return { kind: scatter > normal ? "scatter" : "normal", checked, hits: Math.max(normal, scatter) };
}
