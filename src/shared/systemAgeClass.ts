/**
 * How young an unvisited system of mass code d or e is, from its dice and its boxel's age window. Systems under about
 * 100 My (the dice's age, before the journal's "+ v % 256": a journal age under about 200) are bare: in the EDDN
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
  ageShareUnder, deadWindow, MASS_BAND, replacedYoungAge, systemAges, VERY_YOUNG_BELOW_MY, YOUNG_RULE_FROM_MASS, type AgeWindow,
  type AgeWindows,
} from "./stellarClass.js";
import { agePathOfRolls, systemRolls } from "./stellarPlacement.js";

export type AgeClass = "veryYoung" | "likelyVeryYoung" | "older";

export interface SystemAgeClass {
  cls: AgeClass;
  /** The dice's age when one is told (My, before the journal's "+ v % 256"). */
  age?: number;
  /** With the window open: the share of its possible bases that make the system very young. */
  share?: number;
  /** The age is the small star's that replaces the system's own (a young-path system of a replacing boxel). */
  replaced?: true;
  /** The star's age as a scan gave it (the journal's own figure), where one is known: over the dice's. */
  seen?: number;
  /** A young star too light for the young rule: its age is not told (mostly 100-1,200 My). */
  light?: true;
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
    const [age] = systemAges(address, code, after, null, code === "e" && deadWindow(window, windows));
    return age == null ? null : { cls: age < VERY_YOUNG_BELOW_MY ? "veryYoung" : "older", age };
  }
  if (window) {
    const ages = systemAges(address, code, after ?? 0, window);
    if (!ages.length) return null;
    const share = ages.filter((a) => a < VERY_YOUNG_BELOW_MY).length / ages.length;
    if (share === 1 || share === 0) return { cls: share ? "veryYoung" : "older", age: ages[0]! };
    return { cls: share >= 0.5 ? "likelyVeryYoung" : "older", share };
  }
  const share = ageShareUnder(VERY_YOUNG_BELOW_MY, path === "old", v, null, windows);
  if (share == null) return null;
  return { cls: share >= 1 ? "veryYoung" : share >= 0.5 ? "likelyVeryYoung" : "older", share };
}

/**
 * The worlds and biology of a system of each age class against what its dice, main star and boxel say
 * (server/systemHolds.ts), as a factor: by the scan's age (under 200 My, the journal's own figure for a dice age under
 * 100), with "likely" between the two as the bodies have it. Its planets: {@link BODY_AGE_FACTORS}.
 */
export interface AgeFactors {
  bio: number;
  landAtm: number;
  valuable: number;
  terra: number;
  tectonicas: number;
}
// Fitted on every fully scanned d and e system. Held out by halves of the boxels, the biology chance's error falls 44 %
// for d's very young systems and 5.9 % for e's. e's older systems hold more than their odds (they leave the bare ones to
// the classes above). Classes under 200 systems stay at 1.
export const AGE_FACTORS: Record<"d" | "e", Record<AgeClass, AgeFactors>> = {
  d: {
    veryYoung: { bio: 0.22, landAtm: 0.24, valuable: 0.49, terra: 0.35, tectonicas: 0.18 },
    likelyVeryYoung: { bio: 0.7, landAtm: 0.71, valuable: 0.8, terra: 0.75, tectonicas: 0.7 },
    older: { bio: 1, landAtm: 1, valuable: 1, terra: 1, tectonicas: 1 },
  },
  e: {
    veryYoung: { bio: 0.61, landAtm: 0.65, valuable: 0.89, terra: 0.72, tectonicas: 0.27 },
    likelyVeryYoung: { bio: 0.86, landAtm: 0.86, valuable: 0.97, terra: 0.89, tectonicas: 0.86 },
    older: { bio: 1.17, landAtm: 1.12, valuable: 1.06, terra: 1.1, tectonicas: 1.17 },
  },
};

/** Where the ages the bodies go by change over, in the journal's million years. */
export const BODY_AGE_STEPS_MY = [VERY_YOUNG_BELOW_MY * 2, 500, 1000] as const;
/** Factors on the share with planets, the bodies when there are planets, and the bodies on average. */
export type BodyFactors = readonly [planetShare: number, withPlanets: number, bodies: number];
type BodySteps = readonly [veryYoung: BodyFactors, full: BodyFactors, thinning: BodyFactors, later: BodyFactors];
/**
 * What a system's age does to its bodies: hardly any under 200 My, the most of all at 200 to 500 My, fewer again as
 * the unstable ones go. `seen`: by the age a scan gave; `told`: by the age its dice and its boxel's window give, right
 * within 2 My nine times in ten; `untold`: by the class alone, on top of the dice (planetOdds.ts `born`), which the
 * other two leave out. Fitted on 0.12 million e systems and 0.14 million d ones against the main star and metallicity, on
 * other boxels than they were judged on (planetOdds.ts planetOddsKnowing). More steps, or a curve for each star, gained
 * nothing to speak of. d's "likely" class is too rare to be measured there and stands between the other two.
 */
// prettier-ignore
export const BODY_AGE_FACTORS: Record<"d" | "e", { seen: BodySteps; told: BodySteps; untold: Record<AgeClass, BodyFactors> }> = {
  d: {
    seen: [[0.729, 0.568, 0.41], [1.017, 1.261, 1.393], [1.006, 1.054, 1.162], [1.005, 0.976, 1.009]],
    told: [[0.636, 0.52, 0.446], [1.021, 1.21, 1.356], [1.011, 1.01, 1.149], [0.996, 0.961, 1.078]],
    untold: { veryYoung: [0.636, 0.52, 0.446], likelyVeryYoung: [0.825, 1, 0.819], older: [1.008, 0.994, 1.015] },
  },
  e: {
    seen: [[0.864, 0.678, 0.647], [1.15, 1.434, 1.386], [1.16, 1.179, 1.151], [1.03, 0.936, 1.061]],
    told: [[0.878, 0.739, 0.574], [1.155, 1.395, 1.279], [1.162, 1.16, 1.069], [1.164, 1.076, 0.973]],
    untold: { veryYoung: [0.94, 0.857, 0.7], likelyVeryYoung: [1.006, 0.995, 0.841], older: [1, 1.005, 1.039] },
  },
};

/** The age a scan shows, or will show (the journal adds v % 256 to the dice's); null where no age is told. */
function journalAge(a: SystemAgeClass): number | null {
  return a.seen ?? (a.age != null ? a.age + (a.age % 256) : null);
}
const stepOf = (age: number) => BODY_AGE_STEPS_MY.filter((e) => age >= e).length;

/** The bodies' factors for a system of age `a`. */
export function bodyFactorsByAge(code: "d" | "e", a: SystemAgeClass): BodyFactors {
  const f = BODY_AGE_FACTORS[code];
  const age = journalAge(a);
  return age == null ? f.untold[a.cls] : (a.seen != null ? f.seen : f.told)[stepOf(age)]!;
}

/** The class of a system whose star's age is known from a scan (his or another commander's). */
export function ageClassOfScan(age: number): SystemAgeClass {
  return { cls: age < BODY_AGE_STEPS_MY[0] ? "veryYoung" : "older", seen: Math.round(age) };
}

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
  if (!a || (code !== "d" && code !== "e")) return o;
  const [planetShare, withPlanets, bodies] = bodyFactorsByAge(code, a);
  const mix = o.mix
    ? { ...o.mix, planetShare: r4(clamp01(o.mix.planetShare * planetShare)), withPlanets: Math.max(1, o.mix.withPlanets * withPlanets) }
    : undefined;
  return { ...o, bodies: Math.max(1, o.bodies * bodies), ...(mix ? { mix } : {}), age: a };
}

/** One line for a hover text: how young the system is, and that its odds are moved by it. */
export function ageClassLine(a: SystemAgeClass): string {
  const age = journalAge(a);
  const by = a.seen != null ? "its star's scan" : a.replaced ? "the dice of the small star in its place" : "its dice";
  const when =
    age != null
      ? `about ${age.toLocaleString("en-US")} My old by ${by}`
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
  const full = age != null && stepOf(age) === 1 ? ": systems of 200 to 500 My hold the most bodies, before the unstable ones are lost" : "";
  return when ? `Not very young (${when})${full}.` : "";
}
