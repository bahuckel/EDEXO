/**
 * Every star type a prediction (owner, 2026-11-30: "Select star types, predict not only white dwarf, neutron stars
 * and black holes but carbon stars (all types), AeBe, and most importantly ... Wolf-Rayet ... everything should be a
 * filter for predictions"). What a system's own dice say beyond the class and stage of shared/stellarClass.ts,
 * measured in docs/boxel-star-placement-23112026.md §3z (scripts docs/perf/ggg-study-23112026/forge_types*.py, tables
 * from forge_types11.json):
 *
 * - **Herbig Ae/Be is a roll**: `roll[after + 1] % 100 < 10` (after: where the dice stand once the system is
 *   placed). Not picked, a star is never a Herbig star; picked, it is one if it is alive and, in mass code e, born
 *   at 1,101/256 solar masses or more (f and g: any). Mass code h is not placed, so its `after` is one of a few.
 * - **Wolf-Rayet**: only mass code h, born 40.2 solar masses (10,291/256) or more, alive. Alive on the young path
 *   always; on path A and old as the boxel's age window says, which its other known heavy stars show (one dead: the
 *   window is a dead one, 99.7 % black holes). Of the alive ones, about 61 to 63 % are Wolf-Rayet stars and the rest
 *   the same star at a later stage (O or B, 70 to 89 % of its mass); what picks which is on no roll found.
 * - **Carbon and S-type stars** (CN, CJ, S, MS): mass code d giants. Which giant follows the birth mass only.
 * - **Black holes**: mass codes f to h, dead stars (f: one in seventeen a neutron star).
 */
import type { MassCode } from "./boxelAdvice.js";
import { systemRolls } from "./stellarPlacement.js";

/** A share of each type a star may be (STAR_CLASSES keys), likeliest first. */
export type StarOdds = { key: string; share: number }[];

/** The Herbig roll: `roll[at] % 100` under this picks the star. */
const HERBIG_PICK_BELOW = 10;
/** Mass code e: a picked star is a Herbig one only from this birth mass (1/256 solar masses; forge_types10). */
export const E_HERBIG_FROM_MASS = 1101;
/** Mass code e, picked, born 1,101 and up, alive: Herbig stars (82 to 92 % per birth mass, forge_types9). */
export const E_HERBIG_SHARE = 0.86;
/** Mass codes f and g, picked and alive: Herbig stars, young path / path A and old (forge_types9). */
const FG_HERBIG_SHARE = { young: 0.8, calm: 0.97 } as const;

/** Whether the Herbig roll picks the system at `address` (`after`: where its dice stand once placed). */
export function herbigPicked(address: bigint, after: number): boolean {
  if (!Number.isInteger(after) || after < 0) return false;
  return systemRolls(address, after + 2)[after + 1]! % 100 < HERBIG_PICK_BELOW;
}

/** Which of the three ways a system's age is made (rolls 1 and 2). */
export function agePathOfAddress(address: bigint): "a" | "young" | "old" {
  const v = systemRolls(address, 3);
  return v[1]! % 100 <= 50 ? "a" : v[2]! % 100 < 75 ? "young" : "old";
}

/* --------------------------------------------------------------------------------------------- mass code d giants */

/**
 * A mass code d giant's type by its birth mass (1/256 solar masses, roll 0), EDDN arrival stars that are the birth
 * star (forge_types11.json "giants"). C: carbon and S-type (CN, CJ, S, MS: the Star type filter's "Carbon"); SG: an M
 * or K giant. `sub`: the likeliest single type.
 */
const GIANT_BANDS: readonly { below: number; carbon: number; sub: string; giant: string }[] = [
  // CN 44 %, CJ 14 %, S 9 %, MS 9 %; M giant 24 %
  { below: 246, carbon: 0.764, sub: "CN", giant: "M giant" },
  // CN 31 %, CJ 9 %, S 14 %, MS 11 %; M giant 34 %
  { below: 254, carbon: 0.659, sub: "M giant", giant: "M giant" },
  // M giant 56 %, S 22 %, MS 22 %
  { below: 380, carbon: 0.439, sub: "M giant", giant: "M giant" },
  // K giant 52 %, S 21 %, M giant 19 %, MS 8 %
  { below: 386, carbon: 0.288, sub: "K giant", giant: "K or M giant" },
  // K giant 99.8 %
  { below: Infinity, carbon: 0.001, sub: "K giant", giant: "K giant" },
];

/** What a mass code d giant may be: carbon / S-type or an M or K giant, with the likeliest type's name. */
export function giantOdds(birthMass: number): { odds: StarOdds; sub: string } {
  const band = GIANT_BANDS.find((b) => birthMass < b.below)!;
  const odds = sortOdds([
    { key: "C", share: band.carbon },
    { key: "SG", share: Math.round((1 - band.carbon) * 1000) / 1000 },
  ]);
  return { odds, sub: band.sub };
}

/* --------------------------------------------------------------------------------------------- mass code h */

/** Born this heavy (1/256 solar masses) or more, an alive mass code h star is a Wolf-Rayet star, else an O star. */
export const WOLF_RAYET_FROM_MASS = 10291;
/** Mass code h: the share of young-path system numbers the game leaves out (listed, but no system; §3v). */
export const H_YOUNG_GONE = 0.13;

/**
 * Mass code h by birth mass (heavy: 40.2 solar masses and up), path (young, or path A and old: "calm"), what the
 * boxel's other calm systems show of its age window, and whether the Herbig roll may have picked it ("maybe": one of
 * its possible rolls is under 10). Spansh main stars of every known h system, the window read from the boxel's other
 * known systems (forge_types11.json "h"); "unknown": no other known calm system. A, O, B: the star at a later stage.
 */
const H_TABLE: Record<string, Record<string, number>> = {
  "heavy.young.free": { W: 0.608, B: 0.199, O: 0.149, A: 0.02, TTS: 0.012 },
  "heavy.young.maybe": { W: 0.49, AeBe: 0.186, B: 0.162, O: 0.12, A: 0.018, TTS: 0.012 },
  "heavy.calm.alive.free": { W: 0.63, B: 0.205, O: 0.147, A: 0.016 },
  "heavy.calm.alive.maybe": { AeBe: 0.544, W: 0.287, B: 0.094, O: 0.067 },
  "heavy.calm.dead.free": { H: 0.997 },
  "heavy.calm.dead.maybe": { H: 0.997 },
  "heavy.calm.unknown.free": { H: 0.595, W: 0.239, B: 0.079, O: 0.056, TTS: 0.01 },
  "heavy.calm.unknown.maybe": { H: 0.564, AeBe: 0.225, W: 0.119, B: 0.039, O: 0.028, TTS: 0.01 },
  "light.young.free": { H: 0.614, O: 0.346, TTS: 0.013 },
  "light.young.maybe": { H: 0.484, O: 0.265, AeBe: 0.219, TTS: 0.012 },
  "light.calm.alive.free": { O: 0.997 },
  "light.calm.alive.maybe": { AeBe: 0.656, O: 0.343 },
  "light.calm.dead.free": { H: 0.998 },
  "light.calm.dead.maybe": { H: 0.996 },
  "light.calm.unknown.free": { H: 0.71, O: 0.261, TTS: 0.014 },
  "light.calm.unknown.maybe": { H: 0.617, AeBe: 0.234, O: 0.124, TTS: 0.01 },
};

/** A Wolf-Rayet's likeliest subtype by birth mass (Spansh, forge_types11.json "wrSub"). */
function wolfRayetSub(birthMass: number): string {
  // 40.2-52.5: WC 69 %, WNC 16, WN 15; 52.5-63.75: WC 47, WO 23, WNC 16, WN 15; 63.75+: WO 70, WN 15, WNC 15.
  return birthMass < 16320 ? "WC" : "WO";
}

/** What the boxel's other known calm systems show of its age window: alive, dead, or nothing. */
export type WindowVerdict = "alive" | "dead" | "mixed" | null;

/**
 * The odds of a mass code h system's arrival star from its address and the boxel's window verdict. The Herbig roll
 * is not known for sure (h is not placed): path A's star may read it at roll 10 or 11, the others at 11, 12 or 13.
 */
export function hStarOdds(
  address: bigint,
  verdict: WindowVerdict,
): { odds: StarOdds; sub?: string; birthMass: number; young: boolean } {
  const v = systemRolls(address, 14);
  const birthMass = 7680 + (v[0]! % 23040);
  const path = v[1]! % 100 <= 50 ? "a" : v[2]! % 100 < 75 ? "young" : "old";
  const rolls = path === "a" ? [10, 11] : [11, 12, 13];
  const maybe = rolls.some((i) => v[i]! % 100 < HERBIG_PICK_BELOW);
  const heavy = birthMass >= WOLF_RAYET_FROM_MASS;
  // On h, one dead calm system is enough: a boxel with any is a dead one (99.7 to 99.9 %).
  const window = verdict === "mixed" ? "dead" : (verdict ?? "unknown");
  const key = `${heavy ? "heavy" : "light"}.${path === "young" ? "young" : `calm.${window}`}.${maybe ? "maybe" : "free"}`;
  const odds = toOdds(H_TABLE[key]!);
  return { odds, ...(heavy ? { sub: wolfRayetSub(birthMass) } : {}), birthMass, young: path === "young" };
}

/* --------------------------------------------------------------------------------------------- mass codes f and g */

/**
 * Mass codes f and g by path and the boxel's window verdict (Spansh, forge_types9 / forge_types11.json): the class
 * (O, B, A) is split by birth mass below. "mixed": the boxel's calm systems show alive and dead stars.
 */
const FG_TABLE: Record<"f" | "g", Record<string, Record<string, number>>> = {
  f: {
    young: { B: 0.527, H: 0.267, AeBe: 0.085, O: 0.074, TTS: 0.03, A: 0.015 },
    "calm.alive": { B: 0.67, AeBe: 0.16, O: 0.12, TTS: 0.038, H: 0.01 },
    "calm.dead": { H: 0.915, N: 0.052, B: 0.01 },
    "calm.mixed": { H: 0.744, B: 0.133, N: 0.044, AeBe: 0.041, O: 0.024, TTS: 0.012 },
    "calm.unknown": { H: 0.61, B: 0.232, AeBe: 0.059, O: 0.04, N: 0.036, TTS: 0.021 },
  },
  g: {
    young: { O: 0.536, H: 0.271, B: 0.071, AeBe: 0.065, TTS: 0.047 },
    "calm.alive": { O: 0.693, AeBe: 0.12, B: 0.091, TTS: 0.077, H: 0.016 },
    "calm.dead": { H: 0.974 },
    "calm.mixed": { H: 0.638, O: 0.262, B: 0.051, AeBe: 0.038 },
    "calm.unknown": { H: 0.49, O: 0.346, AeBe: 0.058, B: 0.052, TTS: 0.042 },
  },
};

/** Birth mass where an alive f / g star turns from B to O (share O per band; forge_types11.json fClass / gClass). */
function oShare(code: "f" | "g", birthMass: number): { O: number; A: number } {
  if (code === "f") {
    if (birthMass < 1845) return { O: 0, A: 0.08 };
    if (birthMass < 3555) return { O: 0, A: 0.005 };
    return { O: birthMass < 3697 ? 0.34 : 0.71, A: 0 };
  }
  const bands = [
    [4080, 0.523],
    [4320, 0.643],
    [4560, 0.777],
    [4800, 0.86],
  ] as const;
  return { O: bands.find(([below]) => birthMass < below)?.[1] ?? 0.925, A: 0 };
}

/**
 * The odds of a mass code f or g system's arrival star. `after`: where its dice stand once placed, when its
 * position is known or predicted (then the Herbig roll is known); null when not.
 */
export function fgStarOdds(
  code: "f" | "g",
  address: bigint,
  after: number | null,
  verdict: WindowVerdict,
): { odds: StarOdds; birthMass: number } {
  const v = systemRolls(address, 3);
  const birthMass = code === "f" ? 1560 + (v[0]! % 2280) : 3840 + (v[0]! % 3840);
  const young = v[1]! % 100 > 50 && v[2]! % 100 < 75;
  const row = { ...FG_TABLE[code][young ? "young" : `calm.${verdict ?? "unknown"}`]! };
  // The class by the birth mass: the table's O + B + A split the way this star's mass splits them.
  const lit = (row.O ?? 0) + (row.B ?? 0) + (row.A ?? 0);
  const split = oShare(code, birthMass);
  row.O = lit * split.O;
  row.A = lit * split.A;
  row.B = lit - row.O - row.A;
  if (after != null) {
    // The Herbig roll known: picked, the alive share is a Herbig star (bar the young ones' fifth); not picked, none is.
    const dead = (row.H ?? 0) + (row.N ?? 0);
    const alive = 1 - dead;
    if (herbigPicked(address, after)) {
      const herbig = alive * FG_HERBIG_SHARE[young ? "young" : "calm"];
      const rest = alive - herbig;
      const others = alive - (row.AeBe ?? 0);
      for (const k of ["O", "B", "A", "TTS"]) if (row[k]) row[k] = others > 0 ? (row[k]! / others) * rest : 0;
      row.AeBe = herbig;
    } else {
      const others = alive - (row.AeBe ?? 0);
      for (const k of ["O", "B", "A", "TTS"]) if (row[k] && others > 0) row[k] = (row[k]! / others) * alive;
      delete row.AeBe;
    }
  }
  return { odds: toOdds(row), birthMass };
}

/* --------------------------------------------------------------------------------------------- shared */

function sortOdds(odds: StarOdds): StarOdds {
  return odds.filter((o) => o.share >= 0.01).sort((a, b) => b.share - a.share);
}

function toOdds(row: Record<string, number>): StarOdds {
  return sortOdds(Object.entries(row).map(([key, share]) => ({ key, share: Math.round(share * 1000) / 1000 })));
}

/** The mass codes whose stars this file predicts beyond shared/stellarClass.ts. */
export const typedCode = (code: MassCode | string): code is "f" | "g" | "h" =>
  code === "f" || code === "g" || code === "h";
