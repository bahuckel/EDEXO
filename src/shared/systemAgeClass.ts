/**
 * How young an unvisited system of mass code d or e is, from its dice and its boxel's age window (owner 2026-12-02:
 * "build both app changes"; research-edastro-01122026, tests 3, candidate 1 and options 1-2). Systems under
 * about 100 My (the dice's age, before the journal's "+ v % 256": a journal age under about 200) are bare: in the EDDN
 * year's fully scanned systems a third of the planets, a third of the biology, few rings, volcanoes or geology.
 *
 * - A young-path system: its age is on its own dice (stellarClass `systemAges`, needs its placement's `after`).
 * - A path-A or old system: its boxel's window, settled by scans (`window`), gives the age; else the windows its
 *   height and readings leave (`windows`, stellarClass `boxelAgeWindows`): the share of their bases that make it
 *   very young. Mass code e's disc windows are 59-60 My wide with bases 0-60, so a path-A system there is 0-120 My
 *   old whatever the base: most of them are told without any scan.
 *
 * - A young-path mass code d system whose star is replaced by a small one (`replaced`: the predicted star is the small
 *   star in its place): the small star's own age (stellarClass `replacedYoungAge`), not the dice's; where that is not
 *   known (small stars under 238/256) "older": such stars are 100-1,200 My old for 98 % (test flight 2026-12-02).
 * - A young-path mass code d star born under 238/256 (stellarClass `YOUNG_RULE_FROM_MASS`): "older", with no age: its
 *   age follows another rule, mostly 100-1,200 My.
 *
 * Null for other mass codes (b and c stars outlast every age; f-h have no age rule) and where nothing tells the age.
 */
import type { MassCode } from "./boxelAdvice.js";
import type { BioOdds } from "./bioByAgePath.js";
import type { PlanetOdds } from "./planetOdds.js";
import type { SystemHolds } from "./systemHolds.js";
import {
  MASS_BAND, replacedYoungAge, systemAges, YOUNG_RULE_FROM_MASS, type AgeWindow, type AgeWindows,
} from "./stellarClass.js";
import { agePathOfRolls, oldAgeOf, systemRolls } from "./stellarPlacement.js";

export type AgeClass = "veryYoung" | "likelyVeryYoung" | "older";
/** The dice's age under which a system counts as very young, My (a journal age under about 200). */
export const VERY_YOUNG_BELOW_MY = 100;

export interface SystemAgeClass {
  cls: AgeClass;
  /** The dice's age when one is told (My, before the journal's "+ v % 256"). */
  age?: number;
  /** With the window open: the share of its possible bases that make the system very young. */
  share?: number;
  /** The age is the small star's that replaces the system's own (a young-path system of a replacing boxel). */
  replaced?: true;
  /** A young star too light for the young rule: its age is not told (mostly 100-1,200 My). */
  light?: true;
}

/** Over every base `windows` allows (each counted once): the share giving an age under {@link VERY_YOUNG_BELOW_MY}. */
function veryYoungShare(old: boolean, v: readonly number[], windows: AgeWindows): number | null {
  let n = 0;
  let young = 0;
  for (const [width, low, high] of windows.ranges) {
    const c = (old ? v[3]! : v[2]!) % width;
    const age = (base: number) => (old ? oldAgeOf(base + c) : base + c);
    // The age rises with the base: the first base that is not very young, by bisection.
    let lo = low;
    let hi = high + 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (age(m) < VERY_YOUNG_BELOW_MY) lo = m + 1;
      else hi = m;
    }
    n += high - low + 1;
    young += lo - low;
  }
  return n ? young / n : null;
}

export function systemAgeClass(
  address: bigint,
  code: MassCode,
  after: number | null,
  window: AgeWindow | null,
  windows: AgeWindows | null,
  replaced = false,
): SystemAgeClass | null {
  if (code !== "d" && code !== "e") return null;
  const v = systemRolls(address, 4);
  const path = agePathOfRolls(v);
  if (path === "young") {
    if (after == null) return null;
    if (code === "d" && replaced) {
      const small = replacedYoungAge(address, code, after);
      return small == null
        ? { cls: "older", replaced: true }
        : { cls: small < VERY_YOUNG_BELOW_MY ? "veryYoung" : "older", age: small, replaced: true };
    }
    if (code === "d" && MASS_BAND.d![0] + (v[0]! % MASS_BAND.d![1]) < YOUNG_RULE_FROM_MASS) return { cls: "older", light: true };
    const [age] = systemAges(address, code, after, null);
    return age == null ? null : { cls: age < VERY_YOUNG_BELOW_MY ? "veryYoung" : "older", age };
  }
  if (window) {
    const ages = systemAges(address, code, after ?? 0, window);
    if (!ages.length) return null;
    const share = ages.filter((a) => a < VERY_YOUNG_BELOW_MY).length / ages.length;
    if (share === 1 || share === 0) return { cls: share ? "veryYoung" : "older", age: ages[0]! };
    return { cls: share >= 0.5 ? "likelyVeryYoung" : "older", share };
  }
  if (!windows) return null;
  const share = veryYoungShare(path === "old", v, windows);
  if (share == null) return null;
  return { cls: share >= 1 ? "veryYoung" : share >= 0.5 ? "likelyVeryYoung" : "older", share };
}

/**
 * What a system of each age class holds against what its dice, main star and boxel say (planetOddsOf with planetMixOf
 * by the main star; server/systemHolds.ts), as a factor: the bodies fitted on one half of the EDDN year's fully scanned
 * d and e systems' boxels and judged on the other; the kinds of world and biology on all of them, by the scan's age
 * (under 200 My, the journal's own figure for a dice age under 100), with "likely" between the two as the bodies have it.
 */
export interface AgeFactors {
  bio: number;
  landAtm: number;
  valuable: number;
  terra: number;
  tectonicas: number;
  planetShare: number;
  withPlanets: number;
  bodies: number;
  gasGiantShare: number;
}
// Fitted on all of them (age_odds_fit2.out, with replaced young d systems classed by the small star's age and light
// young d stars "older"; 10,854 and 21,716 of the d systems). Held out by halves of the boxels, against the odds before
// (main star mix included): d very young systems biology error −44 % (−39 % before the replaced rule), bodies −41 %
// (−37), bodies when there are planets −47 % (−43) (over all d −0.2 %: 15,637 of 2.28 M are that young); e biology −1.2 %, bodies −2.6 %, bodies with planets −3.8 % over all, very
// young ones −5.9 / −12.4 / −19.6 %. Gas giants: no gain (±0.4 %), left at 1. e's older systems hold more than their
// odds (they leave the bare ones to the classes above). Classes under 200 systems stay at 1.
export const AGE_FACTORS: Record<"d" | "e", Record<AgeClass, AgeFactors>> = {
  d: {
    veryYoung: { bio: 0.22, landAtm: 0.24, valuable: 0.49, terra: 0.35, tectonicas: 0.18, planetShare: 0.657, withPlanets: 0.585, bodies: 0.505, gasGiantShare: 1 },
    likelyVeryYoung: { bio: 0.7, landAtm: 0.71, valuable: 0.8, terra: 0.75, tectonicas: 0.7, planetShare: 0.825, withPlanets: 1, bodies: 0.819, gasGiantShare: 1 },
    older: { bio: 1, landAtm: 1, valuable: 1, terra: 1, tectonicas: 1, planetShare: 1.002, withPlanets: 1, bodies: 1.004, gasGiantShare: 1 },
  },
  e: {
    veryYoung: { bio: 0.61, landAtm: 0.65, valuable: 0.89, terra: 0.72, tectonicas: 0.27, planetShare: 0.899, withPlanets: 0.752, bodies: 0.718, gasGiantShare: 1 },
    likelyVeryYoung: { bio: 0.86, landAtm: 0.86, valuable: 0.97, terra: 0.89, tectonicas: 0.86, planetShare: 0.888, withPlanets: 0.964, bodies: 0.883, gasGiantShare: 1 },
    older: { bio: 1.17, landAtm: 1.12, valuable: 1.06, terra: 1.1, tectonicas: 1.17, planetShare: 1.067, withPlanets: 1.126, bodies: 1.144, gasGiantShare: 1 },
  },
};

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const r4 = (x: number) => Math.round(x * 10000) / 10000;

/** `o` for a system of age class `a` (none: `o` as it was). */
export function bioOddsByAge(o: BioOdds, code: MassCode, a: SystemAgeClass | null | undefined): BioOdds & { age?: SystemAgeClass } {
  const f = a && (code === "d" || code === "e") ? AGE_FACTORS[code][a.cls] : null;
  if (!f || !a) return o;
  return { ...o, chance: r4(clamp01(o.chance * f.bio)), age: a };
}

/** `h` for a system of age class `a`; as it was with none, or once honked (the body count tells most of it already). */
export function holdsByAge(h: SystemHolds, code: MassCode, a: SystemAgeClass | null | undefined): SystemHolds {
  const f = a && h.bodies == null && (code === "d" || code === "e") ? AGE_FACTORS[code][a.cls] : null;
  if (!f || !a) return h;
  const by = (x: number, k: number) => r4(clamp01(x * k));
  return {
    ...h,
    bio: by(h.bio, f.bio),
    landAtm: by(h.landAtm, f.landAtm),
    valuable: by(h.valuable, f.valuable),
    elw: by(h.elw, f.valuable),
    ww: by(h.ww, f.valuable),
    aw: by(h.aw, f.valuable),
    terra: by(h.terra, f.terra),
    tectonicas: by(h.tectonicas, f.tectonicas),
    age: a,
  };
}

/** `o` for a system of age class `a` (none: `o` as it was). */
export function planetOddsByAge(o: PlanetOdds, code: MassCode, a: SystemAgeClass | null | undefined): PlanetOdds & { age?: SystemAgeClass } {
  const f = a && (code === "d" || code === "e") ? AGE_FACTORS[code][a.cls] : null;
  if (!f || !a) return o;
  const mix = o.mix
    ? {
        ...o.mix,
        planetShare: r4(clamp01(o.mix.planetShare * f.planetShare)),
        withPlanets: Math.max(1, o.mix.withPlanets * f.withPlanets),
      }
    : undefined;
  return {
    ...o,
    bodies: Math.max(1, o.bodies * f.bodies),
    gasGiantShare: r4(clamp01(o.gasGiantShare * f.gasGiantShare)),
    ...(mix ? { mix } : {}),
    age: a,
  };
}

/** One line for a hover text: how young the system is, and that its odds are moved by it. */
export function ageClassLine(a: SystemAgeClass): string {
  // The dice's age as the scan will show it (the journal adds v % 256).
  const when =
    a.age != null
      ? `about ${a.age + (a.age % 256)} My old by ${a.replaced ? "the dice of the small star in its place" : "its dice"}`
      : a.replaced
        ? "the small star in its place: such stars are about 200-1,500 My old"
        : a.light
          ? "a star this light is about 200-1,500 My old when young"
          : a.share != null
        ? `under about ${VERY_YOUNG_BELOW_MY * 2} My in ${Math.round(a.share * 100)} % of the age windows its boxel can have`
        : "";
  if (a.cls === "veryYoung")
    return `Very young (${when}): systems this young hold far fewer planets, rings and volcanoes, and less biology; these odds are moved by it.`;
  if (a.cls === "likelyVeryYoung")
    return `Likely very young (${when}): such systems hold fewer planets and less biology; these odds are moved by it.`;
  return when ? `Not very young (${when}).` : "";
}
