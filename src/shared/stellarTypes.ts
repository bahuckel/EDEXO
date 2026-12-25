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
 *   window is a dead one, 99.7 % black holes). Of the alive ones, about 52 to 54 % are Wolf-Rayet stars (in boxels flown system by system; elsewhere the
 *   ones explorers flew to on purpose make it look like 61 to 63 %) and the rest
 *   the same star at a later stage (O or B, 70 to 89 % of its mass); what picks which is on no roll found.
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
import { windowKindOfCorner } from "./stellarClass.js";
import { agePathOfRolls, boxelFrame, systemRolls, type AgePath } from "./stellarPlacement.js";
import { FG_CLASS, FG_ODDS, H_ODDS } from "./stellarTypesTable.js";

/** A share of each type a star may be (STAR_CLASSES keys), likeliest first. */
export type StarOdds = { key: string; share: number }[];

/** The Herbig roll: `roll[at] % 100` under this picks the star. */
const HERBIG_PICK_BELOW = 10;
/** Mass code e: a picked star is a Herbig one only from this birth mass (1/256 solar masses; forge_types10). */
export const E_HERBIG_FROM_MASS = 1101;
/**
 * Mass code e, picked, born 1,101 and up: Herbig stars, alive on path A or old (82 to 92 % per birth mass,
 * forge_types9) and young (81.8 %, 80.7-82.7 at every birth mass, forge_types15).
 */
export const E_HERBIG_SHARE = 0.86;
export const E_HERBIG_SHARE_YOUNG = 0.82;

/** Whether the Herbig roll picks the system at `address` (`after`: where its dice stand once placed). */
export function herbigPicked(address: bigint, after: number): boolean {
  if (!Number.isInteger(after) || after < 0) return false;
  return systemRolls(address, after + 2)[after + 1]! % 100 < HERBIG_PICK_BELOW;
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

/** Born this heavy (1/256 solar masses) or more, an alive mass code h star is a Wolf-Rayet star, else an O star. */
export const WOLF_RAYET_FROM_MASS = 10291;
/** Mass code h: the share of young-path system numbers the game leaves out (listed, but no system; §3v). */
export const H_YOUNG_GONE = 0.13;
/** Mass code h: the share of system numbers on the young path (357,430 numbers of 4,835 boxels). */
const H_YOUNG_SHARE = 0.367;

/**
 * How much of an h boxel is logged: the numbers known, of those up to the highest that are systems. The highest is
 * known by definition, so it tells nothing and is left out.
 */
export function hExplored(knownCount: number, highest: number): number {
  const systems = (highest + 1) * (1 - H_YOUNG_SHARE * H_YOUNG_GONE);
  return systems > 1 ? Math.max(0, Math.min(1, (knownCount - 1) / (systems - 1))) : 0;
}

/**
 * How likely an unlogged young-path number is no system at all, in a boxel explored this far. Where hardly anyone has
 * been that is {@link H_YOUNG_GONE}; where nearly all is logged, what is left are the gaps: in the 723 boxels with 99 %
 * of the other numbers known, 85 % of the young ones are, and they never get more.
 */
export function hYoungGone(explored: number): number {
  const there = (1 - H_YOUNG_GONE) * (1 - Math.min(0.99, explored));
  return H_YOUNG_GONE / (H_YOUNG_GONE + there);
}

/** A Wolf-Rayet's likeliest subtype by birth mass (Spansh, forge_types11.json "wrSub"). */
function wolfRayetSub(birthMass: number): string {
  // Born under 60 solar masses a WC star, from 60 a WO (2026-12-02, EDAstro's 30,031 primary Wolf-Rayets in h boxels:
  // the heaviest WC was born at 15,359/256, the lightest WO at 15,362/256; the cut was at 63.75). WN and WNC are about
  // 15 % each at every birth mass (another roll, not found), so this subtype holds for about 70 %.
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
 * The odds of a mass code h system's arrival star from its address and the boxel's window verdict
 * (shared/stellarTypesTable.ts H_ODDS; no verdict: the boxel's window kind, {@link noVerdictKind}). The Herbig roll is
 * not known for sure (h is not placed): path A's star may read it at roll 10 or 11, the others at 11, 12 or 13. In the
 * void cross the star is another one (shared/heavyStarGap.ts); `gapSeen`: what its boxel's other stars say there.
 */
export function hStarOdds(
  address: bigint,
  verdict: WindowVerdict,
  gapSeen: number | null = null,
): { odds: StarOdds; sub?: string; birthMass: number; young: boolean; gap?: StarGap } {
  const v = systemRolls(address, 14);
  const birthMass = TYPED_MASS_BAND.h[0] + (v[0]! % TYPED_MASS_BAND.h[1]);
  const path = agePathOfRolls(v);
  const gap = gapOf("h", address, birthMass);
  if (gap) return { odds: replacedOdds("h", address, gap, path === "young", gapSeen), birthMass, young: path === "young", gap };
  const rolls = path === "a" ? [10, 11] : [11, 12, 13];
  const maybe = rolls.some((i) => v[i]! % 100 < HERBIG_PICK_BELOW) ? "maybe" : "free";
  const heavy = birthMass >= WOLF_RAYET_FROM_MASS;
  const head = `${heavy ? "heavy" : "light"}.${path === "young" ? "young" : "calm"}`;
  const row = rowOf(H_ODDS, [`${head}.${verdict ?? noVerdictKind(address)}.${maybe}`, `${head}.any.${maybe}`]);
  return { odds: toOdds(row), ...(heavy ? { sub: wolfRayetSub(birthMass) } : {}), birthMass, young: path === "young" };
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
