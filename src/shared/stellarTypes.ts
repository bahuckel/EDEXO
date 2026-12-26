/**
 * What a system's own dice say of its star beyond the class and stage of shared/stellarClass.ts: every type of the Star
 * type filter as a prediction. Measured in docs/boxel-star-placement-23112026.md §3z (scripts
 * docs/perf/ggg-study-23112026/forge_types*.py) and, for mass code h, docs/perf/1.4.10/wolf-rayet:
 *
 * - **Herbig Ae/Be is a roll**: `roll[after + 1] % 100 < 10` (after: where the dice stand once the system is
 *   placed). Not picked, a star is never a Herbig star; picked, it is one if its system is under 100 My old, its
 *   boxel a living one and, in mass code e, it was born with 1,101/256 solar masses or more ({@link eHerbigShare}).
 * - **Mass code h is told whole** ({@link hStarOdds}): its boxel is a living or a dead one, which the place of any one
 *   known system shows (shared/stellarPlacement.ts), and the system's rolls say the rest: a Wolf-Rayet star, the same
 *   star at a later stage (an O or B supergiant), an O star still itself, a Herbig star or a black hole. Right for
 *   99.9 % of 182,199 systems, each told from the place of one other system.
 * - **The boxel's window** (its known systems on path A or old) decides young ones too in f and g: a picked star is a
 *   Herbig one only in a living boxel (99-100 %; in a dead one never), and a boxel whose known stars are all small
 *   ones (K, M, T Tauri) replaces its stars, T Tauri stars most often (71-99 %). The tables, by path, window and
 *   Herbig roll, are generated in shared/stellarTypesTable.ts (forge_types12.py; judged with the app's own code by
 *   forge_types_judge.ts).
 * - **Carbon and S-type stars** (CN, CJ, S, MS): mass code d giants. Which giant follows the birth mass only.
 * - **Black holes**: mass codes f to h, dead stars (f: one in seventeen a neutron star).
 */
import type { MassCode } from "./boxelAdvice.js";
import { gapStarOdds, starGapOf, type StarGap } from "./heavyStarGap.js";
import { ageShareUnder, MASS_BAND, VERY_YOUNG_BELOW_MY, windowKindOfCorner, type AgeWindow, type AgeWindows } from "./stellarClass.js";
import { agePathOfRolls, boxelFrame, H_DEAD_SHARE, inLivingLayer, systemRolls, type AgePath } from "./stellarPlacement.js";
import { FG_CLASS, FG_ODDS } from "./stellarTypesTable.js";

/** A share of each type a star may be (STAR_CLASSES keys), likeliest first. */
export type StarOdds = { key: string; share: number }[];

/** The Herbig roll: `roll[at] % 100` under this picks the star. */
const HERBIG_PICK_BELOW = 10;
/** Mass code e: a picked star is a Herbig one only from this birth mass (1/256 solar masses; forge_types10). */
export const E_HERBIG_FROM_MASS = 1101;
/**
 * Mass code e, picked, born 1,101 and up: a Herbig star while its system is under 100 My old, in a living boxel
 * (stellarLiving.ts); every young-path one there is newborn. 5,340 of 5,342 calm ones with a known age and 4,054 of
 * 4,057 young ones with the newborn's were; what is left are systems placed wrong.
 */
export const E_HERBIG_SHARE = 0.97;

/** Whether the Herbig roll picks the system at `address` (`after`: where its dice stand once placed). */
export function herbigPicked(address: bigint, after: number): boolean {
  if (!Number.isInteger(after) || after < 0) return false;
  return systemRolls(address, after + 2)[after + 1]! % 100 < HERBIG_PICK_BELOW;
}

/**
 * The chance that the star of the mass code e system at `address` is a Herbig star: 0 where its roll does not pick it or
 * it is born too light. `living`: the chance that its boxel is a living one; `window` and `windows`: the ages it can have.
 */
export function eHerbigShare(
  address: bigint,
  after: number,
  living: number,
  window: AgeWindow | null,
  windows: AgeWindows | null,
): number {
  if (!herbigPicked(address, after)) return 0;
  const v = systemRolls(address, 4);
  if (MASS_BAND.e![0] + (v[0]! % MASS_BAND.e![1]) < E_HERBIG_FROM_MASS) return 0;
  const path = agePathOfRolls(v);
  const under = path === "young" ? 1 : (ageShareUnder(VERY_YOUNG_BELOW_MY, path === "old", v, window, windows) ?? 0);
  return under * living * E_HERBIG_SHARE;
}

/** Which of the three ways a system's age is made (rolls 1 and 2). */
export const agePathOfAddress = (address: bigint): AgePath => agePathOfRolls(systemRolls(address, 3));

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

/** Birth masses in 1/256 solar masses. From 70 solar masses the star's own rolls come one later. */
const H_LATER_FROM = 17920;
/** Past its main sequence a star born under 40 solar masses is a black hole; from there it may be a Wolf-Rayet star. */
export const WOLF_RAYET_FROM_MASS = 10240;
/** How many whole million years a star stays itself: two under 31.25 solar masses, one under 41.24, else none. */
const hLife = (birthMass: number): number => (birthMass < 8000 ? 2 : birthMass < 10557 ? 1 : 0);

/** What an h star's rolls make of it; "late": past its main sequence and no Wolf-Rayet star, an O or B supergiant. */
type HStar = "W" | "late" | "O" | "AeBe" | "H";
/** How often an outcome is right (99.4 to 100 %), as the digits' shares are capped. */
const H_RIGHT = 0.99;
/** Which class a late star is: on no roll found, the same at every birth mass (33,289 systems). */
const H_LATE_CLASS = { B: 0.56, O: 0.39, A: 0.05 };
/**
 * The share of system numbers the game leaves out (listed, but no system): practically none in a living boxel; in a
 * dead one young-path systems only, by the star it would be (gone_h.py, boxels explored to their end).
 */
const H_GONE: Record<HStar, number> = { W: 0.01, late: 0.34, O: 0.47, AeBe: 0, H: 0.06 };
const H_GONE_LIVING = 0.003;
/** The same over all numbers of a dead boxel. */
const H_GONE_DEAD_ALL = 0.069;

/**
 * The star of a mass code h system by its rolls `v`. `living`: its boxel's age; `after`: where its dice stand once it
 * is placed. In a living boxel one star in ten is picked as a Herbig star, and one on a calm path that lives a million
 * years is still itself; in a dead one every star on a calm path is a black hole. A young system's age is its own roll.
 */
function hStarOf(v: readonly number[], young: boolean, birthMass: number, living: boolean, after: number): HStar {
  const life = hLife(birthMass);
  const own = after + (birthMass >= H_LATER_FROM ? 1 : 0);
  if (living && v[own + 1]! % 100 < HERBIG_PICK_BELOW) return "AeBe";
  if (!living && !young) return "H";
  if (living && !young && life > 0) return "O";
  let last = own + 2;
  if (life > 0) {
    const age = own + (living ? 2 : 1);
    if (v[age]! % (life + 1) < life) return "O";
    last = age + 1;
  }
  if (birthMass < WOLF_RAYET_FROM_MASS) return "H";
  return v[last]! % 256 < 128 ? "late" : "W";
}

/** How likely an h boxel is a living one: as its verdict says, else by its height (shared/stellarPlacement.ts). */
function hLiving(address: bigint, verdict: WindowVerdict): number {
  if (verdict === "alive" || verdict === "mixedAlive") return 1;
  if (verdict === "dead" || verdict === "mixedDead") return 0;
  return inLivingLayer(boxelFrame(address)?.origin[1] ?? Infinity) ? 1 : 1 - H_DEAD_SHARE;
}

/**
 * How much of an h boxel is logged: the numbers known, of those up to the highest that are systems. The highest is
 * known by definition, so it tells nothing and is left out.
 */
export function hExplored(knownCount: number, highest: number, verdict: WindowVerdict): number {
  const systems = (highest + 1) * (1 - (verdict === "alive" ? H_GONE_LIVING : H_GONE_DEAD_ALL));
  return systems > 1 ? Math.max(0, Math.min(1, (knownCount - 1) / (systems - 1))) : 0;
}

/**
 * How likely an unlogged number is no system at all, in a boxel explored this far (`gone`: the share the game leaves
 * out of numbers like it, {@link hStarOdds}): where nearly all is logged, what is left are the gaps.
 */
export function hGone(gone: number, explored: number): number {
  const there = (1 - gone) * (1 - Math.min(0.99, explored));
  return gone / (gone + there);
}

/** A Wolf-Rayet's likeliest subtype by birth mass (Spansh, forge_types11.json "wrSub"). */
function wolfRayetSub(birthMass: number): string {
  // Born under 60 solar masses a WC star, from 60 a WO (EDAstro's 30,031 primary Wolf-Rayets in h boxels:
  // the heaviest WC was born at 15,359/256, the lightest WO at 15,362/256). WN and WNC are about 15 % each at every
  // birth mass (another roll, not found), so this subtype holds for about 70 %.
  return birthMass < WOLF_RAYET_WO_FROM ? "WC" : "WO";
}
/** The Wolf-Rayet subtype's cut: 60 solar masses in 1/256 units. */
export const WOLF_RAYET_WO_FROM = 15360;

/**
 * What the boxel's other known systems on path A or old show of its age window: their stars alive (O, B, A,
 * Wolf-Rayet, Herbig), dead (black hole, neutron star), both (60 % or more of them dead: "mixedDead", fewer:
 * "mixedAlive"), or only other stars ("small": K, M, T Tauri …, a boxel that replaces its stars); "none": known
 * systems, but none on those paths; null: nothing known.
 */
export type WindowVerdict = "alive" | "dead" | "mixedDead" | "mixedAlive" | "small" | "none" | null;

/**
 * With no verdict (nothing of the boxel known on path A or old), the row of the boxel's window kind ("disc" or "wide",
 * read at its low corner: shared/stellarClass.ts windowKindOfCorner; plan-1.4.5 §5a, 2026-12-04), else "any". Judged by
 * halves on Spansh boxels known 80 %+ (docs/perf/1.4.5/kind_rows.ts): Brier per system, any → kind, h disc 0.99 → 0.60
 * (likeliest type right 17 → 52 %), h wide 0.40 → 0.35, g wide 0.67 → 0.41 (right 30 → 74 %), g disc 0.33 → 0.16,
 * f wide 0.59 → 0.47, f disc 0.27 → 0.22.
 */
function noVerdictKind(address: bigint): string {
  const frame = boxelFrame(address);
  return frame ? windowKindOfCorner(frame.origin[1]) : "any";
}

/** A table row, else the next one down the list that the tables hold (a row stands on 30 systems or more). */
function rowOf(table: Readonly<Record<string, Readonly<Record<string, number>>>>, keys: string[]): Record<string, number> {
  for (const k of keys) if (table[k]) return { ...table[k] };
  return {};
}

/**
 * Mass codes f, g and h: the arrival star's birth mass band in 1/256 solar masses (first, how many): roll 0 % the
 * width, plus the first.
 */
export const TYPED_MASS_BAND = { f: [1560, 2280], g: [3840, 3840], h: [7680, 23040] } as const;

/** The strip that replaces this system's star (shared/heavyStarGap.ts); null: none. */
function gapOf(code: MassCode, address: bigint, birthMass: number): StarGap | null {
  const frame = boxelFrame(address);
  return frame ? starGapOf(code, frame.origin, birthMass) : null;
}

/** The odds there (`seen`: the share of T Tauri stars among the boxel's other known replaced stars). */
const replacedOdds = (code: "f" | "g" | "h", address: bigint, gap: StarGap, young: boolean, seen: number | null): StarOdds =>
  sortOdds(gapStarOdds(code, gap, young, noVerdictKind(address) === "disc", seen));

/** The same for a mass code f, g or h address, its birth mass read off its dice. */
export function typedStarGap(code: "f" | "g" | "h", address: bigint): StarGap | null {
  return gapOf(code, address, TYPED_MASS_BAND[code][0] + (systemRolls(address, 1)[0]! % TYPED_MASS_BAND[code][1]));
}

/**
 * The odds of a mass code h system's arrival star from its address and what is known of its boxel's age (`verdict`:
 * alive or dead; without one its height says it, {@link hLiving}). `after`: where its dice stand once placed; null: as
 * for a system placed at the first try, which all but one in 130 are. `gone`: how often such a number is no system at all.
 * In the void cross the star is another one (shared/heavyStarGap.ts); `gapSeen`: what its boxel's other stars say there.
 */
export function hStarOdds(
  address: bigint,
  verdict: WindowVerdict,
  gapSeen: number | null = null,
  after: number | null = null,
): { odds: StarOdds; sub?: string; birthMass: number; young: boolean; gone: number; gap?: StarGap } {
  const v = systemRolls(address);
  const birthMass = TYPED_MASS_BAND.h[0] + (v[0]! % TYPED_MASS_BAND.h[1]);
  const path = agePathOfRolls(v);
  const young = path === "young";
  const alive = hLiving(address, verdict);
  const row: Record<string, number> = {};
  let gone = 0;
  for (const [living, weight] of [[true, alive], [false, 1 - alive]] as const) {
    if (!weight) continue;
    const star = hStarOf(v, young, birthMass, living, after ?? (path === "a" ? 9 : 10) + (living ? 0 : 1));
    for (const [key, of] of star === "late" ? Object.entries(H_LATE_CLASS) : [[star, 1] as const])
      row[key] = (row[key] ?? 0) + weight * of * H_RIGHT;
    gone += weight * (living ? H_GONE_LIVING : young ? H_GONE[star] : 0);
  }
  const gap = gapOf("h", address, birthMass);
  if (gap) return { odds: replacedOdds("h", address, gap, young, gapSeen), birthMass, young, gone, gap };
  return { odds: toOdds(row), ...(row.W ? { sub: wolfRayetSub(birthMass) } : {}), birthMass, young, gone };
}

/* --------------------------------------------------------------------------------------------- mass codes f and g */

/**
 * The odds of a mass code f or g system's arrival star (shared/stellarTypesTable.ts FG_ODDS), by path, the boxel's
 * window verdict and the Herbig roll. `after`: where its dice stand once placed, when its position is known or
 * predicted (then the Herbig roll is known: picked in a living boxel, a Herbig star 99-100 %; in a dead one, never);
 * null when not. The class (O, B, A) is split by the birth mass (FG_CLASS).
 */
export function fgStarOdds(
  code: "f" | "g",
  address: bigint,
  after: number | null,
  verdict: WindowVerdict,
  gapSeen: number | null = null,
): { odds: StarOdds; birthMass: number; gap?: StarGap } {
  const v = systemRolls(address, 3);
  const birthMass = TYPED_MASS_BAND[code][0] + (v[0]! % TYPED_MASS_BAND[code][1]);
  const path = agePathOfRolls(v) === "young" ? "young" : "calm";
  const gap = gapOf(code, address, birthMass);
  if (gap) return { odds: replacedOdds(code, address, gap, path === "young", gapSeen), birthMass, gap };
  const pick = after == null ? "unknown" : herbigPicked(address, after) ? "picked" : "free";
  const window = verdict ?? noVerdictKind(address);
  const row = rowOf(FG_ODDS[code], [
    `${path}.${window}.${pick}`,
    `${path}.${window}.unknown`,
    `${path}.any.${pick}`,
    `${path}.any.unknown`,
  ]);
  const lit = (row.O ?? 0) + (row.B ?? 0) + (row.A ?? 0);
  const band = [...FG_CLASS[code]].reverse().find(([from]) => birthMass >= from) ?? FG_CLASS[code][0]!;
  if (lit > 0) {
    row.O = lit * band[1];
    row.A = lit * band[2];
    row.B = lit - row.O - row.A;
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
