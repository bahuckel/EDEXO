/**
 * The arrival star of a generated system, worked out from the system's address, so a system nobody has visited can
 * say what star to expect (owner, 2026-11-24: "Build step E", then "Yes, build it" for the stages;
 * docs/plan-24112026-star-predictor.md, docs/boxel-star-placement-23112026.md §3g, §3i and §3j).
 *
 * The star is rolled on the system's own dice (shared/stellarPlacement.ts). The first roll is its birth mass, in
 * 1/256 of a solar mass, inside the band of its mass code. Once the system is placed, the next roll but one scales
 * the temperature that goes with that mass by 0.9 to 1.1 (a young system of mass code d and up rolls once more
 * first), and the class is the whole temperature against fixed limits. The temperature per birth mass is measured
 * (shared/stellarBaseTemperature.ts).
 *
 * What the star is by now goes by the system's age against the length of its main sequence,
 * T = 11000 × mass^-2.5 million years ({@link stageAt}): itself up to 0.95 T, then a small star in its place up to
 * T, then a giant, then dead (a white dwarf under 1.44 solar masses, a neutron star from there). The age is
 * ({@link systemAges}):
 * - on the system's own dice for a young system of mass code d or e (a roll modulo the main sequence's length,
 *   shared/stellarYoungModulus.ts), so its stage is told from nothing;
 * - for the others, a roll inside the boxel's age window: a base age and a width, both the boxel's own and found
 *   nowhere in the address. In the disc the window is as wide as half the main sequence of the mass code's
 *   heaviest star (1,270 or 1,271 My for d) with a base of up to as much again; the old boxels high over the plane
 *   have 4,000 My and a base of up to 9,200. Two scanned systems of the boxel show which ({@link ageReading},
 *   {@link boxelAgeWindowFrom}); the base is settled once two of them read 128 My apart. Without the window the
 *   boxel's height still tells which kind it has (under 1,000 ly from the plane the disc's, from there the wide
 *   one), and the stage is the one most of that kind's windows give, with how many do ({@link boxelAgeWindows}); one
 *   scanned system then narrows the base to one or two. Where no kind is known (mass codes b and c) the class is
 *   the one the star has if it is still on the main sequence; {@link STAR_CLASS_SHARE} says how often it is.
 *
 * And one more thing it cannot know from the address: the boxel's own temperature factor. Every star of one boxel
 * is off by the same few parts in a thousand to two in a hundred (a quarter of the boxels far from the galaxy's
 * centre sit 1 to 2.3 % low), which moves a star near a limit into the next class. One scanned arrival star of the
 * boxel shows it ({@link temperatureWitness}, {@link boxelTemperatureFactor}); mass code d misses 95 % without it.
 *
 * And a third: in some boxels every star born heavier than a limit is replaced by a small one at any age. Around
 * Sol that is every star of 1.44 solar masses and more within 500 ly, thinning out to one boxel in seven at
 * 4,000 ly, and half of the lighter mass code d stars within 300 ly; the galaxy's centre has it too
 * ({@link replacedShare}; most such boxels hold a real catalogue star). It is the boxel's, all or none: one
 * scanned system of the boxel tells for the others ({@link replacementWitness}, {@link boxelReplacement}).
 *
 * Not told: T Tauri stars (in mass codes b and c exactly the systems under 212 My, but which young systems are
 * that young is on no roll found so far), black holes (mass code e: about one dead star in nine), Herbig stars.
 * Mass codes b to e. a gets no class, only a "not scoopable" mark ({@link notScoopableShare}); f and g too few stars
 * for a temperature table, h is not placed.
 * Measured on stars the rules were not taken from: docs/perf/ggg-study-23112026/forge_judge.py (class),
 * forge_death_judge.py (stage).
 */
import { MASS_CODE_LETTERS, type MassCode } from "./boxelAdvice.js";
import type { AgePathName } from "./bioByAgePath.js";
import type { Vec3 } from "./boxelOrder.js";
import { BASE_TEMPERATURE, BASE_TEMPERATURE_FIRST_MASS } from "./stellarBaseTemperature.js";
import { systemRolls } from "./stellarPlacement.js";
import { YOUNG_MODULUS_OFFSETS } from "./stellarYoungModulus.js";

/** Main-sequence classes, coolest first, and the whole kelvin each of the hotter ones starts at. */
export const MAIN_SEQUENCE = ["M", "K", "G", "F", "A", "B", "O"] as const;
export type MainSequenceClass = (typeof MAIN_SEQUENCE)[number];
const CLASS_FROM_KELVIN = [3700, 5200, 6000, 7500, 10000, 33000] as const;
/** Under this many kelvin the star is a brown dwarf of class L (mass code b: L up to 1,999 K, M from 2,000). */
const CLASS_M_FROM_KELVIN = 2000;
/** The class a star still itself can have: the main sequence, or L when it is too cool for M. */
export type StarClass = MainSequenceClass | "L";

/** Birth mass per mass code, 1/256 solar masses: first value and how many values. */
export const MASS_BAND: Partial<Record<MassCode, readonly [number, number]>> = {
  b: [51, 64],
  c: [115, 115],
  d: [230, 230],
  e: [460, 1100],
};
/** The roll's factor: 0.9 + (roll % 52429) / 262144, so 0.9 to 1.1 (52429 is 0.8 in 16.16 fixed point). */
const FACTOR_SPAN = 52429;
const FACTOR_UNIT = 262144;
/** A scanned star's real / predicted temperature is taken as the boxel's factor only inside this window. */
const FACTOR_MIN = 0.95;
const FACTOR_MAX = 1.02;

/** The main sequence lasts 11000 × mass^-2.5 My; the star is itself for the first 0.95 of it. */
const LENGTH_MY = 11000;
const LENGTH_POWER = -2.5;
const ITSELF_SHARE = 0.95;
/**
 * The giant phase after it, My: a fit to the gaps between the last giant and the first dead star of 209 birth
 * masses (mass code d; 30 of 82,173 stars on the wrong side, by 5 My at most), not a rule that is understood.
 */
const GIANT_MY = [
  [612.38005, -12.22874],
  [223.57253, -0.93537],
] as const;
/** A dead star of a birth mass under this (1.44 solar masses) is a white dwarf, from it a neutron star. */
const NEUTRON_FROM_MASS = 369;
/**
 * The widths a boxel's age window can have, My, with the highest base each goes with. The wide one is every mass
 * code's (past a base of 9,200 it is cut at 13,200: left out); the others are the disc's for mass code d. Mass
 * code e's disc windows (59 and 60 My) are left out: the stage told from them is right for 55 to 90 % only.
 */
const WINDOWS: Partial<Record<MassCode, readonly (readonly [width: number, topBase: number])[]>> = {
  d: [
    [1270, 1270],
    [1271, 1271],
    [4000, 9200],
  ],
  e: [[4000, 9200]],
};
/** The journal's age is v + v % 256: two ages 128 apart read the same. */
const AGE_FOLD = 256;

/** A boxel's age window as scans have shown it: its width, and the base (or the two bases it may be). */
export interface AgeWindow {
  width: number;
  bases: number[];
}

/**
 * Which kind of window a boxel has goes by its height (docs/boxel-star-placement-23112026.md §3x;
 * docs/perf/ggg-study-23112026/forge_window_width.py): a boxel whose centre is under 1,000 ly from the galaxy's plane
 * has the disc's (0 % of 97 boxels from 800 to 1,000 ly are wide; 95 to 100 % disc at every distance from the
 * centre), past it the wide one (97 % of 329 mass code d boxels centred 1,025 ly below; the rest are wide windows cut
 * short). The edge lies between 1,015 and 1,025 ly: mass code e's boxels centred 1,015 ly above the plane (935 to
 * 1,095 ly) have the disc's (docs/plan-01122026-queue.md item 1: the EDDN year's arrival stars there are scoopable as
 * often as below 1,000 ly, and the app's own check on 3,000 such boxels is right for 89.3 % with the disc's against
 * 79.2 % with the wide one); 1,024 is taken. This is the "wall" of stars that are no longer scoopable some 1,000 ly
 * above and below the plane. The base is the boxel's own: two boxels next to each other differ as much as two
 * anywhere, and no roll of the address gives it.
 */
const WIDE_FROM_HEIGHT_LY = 1024;
export type WindowKind = "disc" | "wide";
/** The kind of window of a boxel whose centre is `centreY` ly above (or below) the galaxy's plane. */
export function windowKindAt(centreY: number): WindowKind {
  return Math.abs(centreY) >= WIDE_FROM_HEIGHT_LY ? "wide" : "disc";
}
/**
 * The windows of each kind, [width, lowest base, highest base] (My): the disc's for mass code d (1,270 and 1,271),
 * the wide one (4,000 with a base from 250 to 9,200; a base spread evenly is as good as the bases EDDN scans show:
 * 87.7 against 87.3 % right). Mass code e's disc windows (59 and 60) tell the stage only where every base agrees:
 * `sureOnly` (§3k: the stage from them is right for 55 to 90 % otherwise).
 */
const WINDOW_KINDS: Partial<
  Record<MassCode, Record<WindowKind, { ranges: readonly (readonly [number, number, number])[]; sureOnly?: true }>>
> = {
  d: {
    disc: { ranges: [[1270, 0, 1270], [1271, 0, 1271]] },
    wide: { ranges: [[4000, 250, 9200]] },
  },
  e: {
    disc: { ranges: [[59, 0, 59], [60, 0, 60]], sureOnly: true },
    wide: { ranges: [[4000, 250, 9200]] },
  },
};

/**
 * The windows a boxel's age can come from when its window is not settled (fewer than two scans tell it, or they
 * fit more than one width): every window of its kind ({@link WINDOW_KINDS}, by the height of the boxel's centre,
 * `centreY` ly), each base counting once, narrowed to the bases every reading ({@link ageReading}) fits.
 * `fromScans`: readings narrowed it. Null for a mass code without windows, or where no window of the kind fits the
 * readings (a window cut short: the age is not told).
 */
export interface AgeWindows {
  kind: WindowKind;
  ranges: (readonly [width: number, low: number, high: number])[];
  fromScans: boolean;
  sureOnly: boolean;
}
export function boxelAgeWindows(code: MassCode, centreY: number, readings: readonly AgeReading[]): AgeWindows | null {
  const kind = windowKindAt(centreY);
  const of = WINDOW_KINDS[code]?.[kind];
  if (!of) return null;
  // Mass code e's disc windows were never seen settled, so an old system's age was never checked against them; there
  // it fits badly (docs/plan-01122026-queue.md item 1: ages of 290 My where 168 is the most such a window gives, and
  // the 128 My twin of the journal's age lets them in): only path-A readings narrow those.
  const usable = of.sureOnly ? readings.filter((r) => !r.old) : readings;
  const ranges: (readonly [number, number, number])[] = [];
  for (const [width, low, high] of of.ranges) {
    if (!usable.length) {
      ranges.push([width, low, high]);
      continue;
    }
    // A reading's age is its upper value or 128 less: the bases that give one of them, for every reading.
    for (const base of readingBases(usable[0]!, width)) {
      if (base < low || base > high) continue;
      if (usable.every((r) => readingBases(r, width).includes(base))) ranges.push([width, base, base]);
    }
  }
  return ranges.length ? { kind, ranges, fromScans: usable.length > 0, sureOnly: of.sureOnly === true } : null;
}

/**
 * As measured on unfitted stars, per mass code. `alive`: arrival stars that are still themselves (Spansh, 380,000
 * systems per code; the rest are dead stars, giants, T Tauri stars, small stars in their place), with the stars a
 * boxel replaces ({@link replacedShare}) taken out: they are counted by the boxel's place. `right`: of
 * those, the share whose class the address gives, 22,000 ly and more from the galaxy's centre (the lower of the
 * EDDN and Spansh figures). `sharpened`: the same with the boxel's factor read off one scanned star (the lower of
 * the two again); null where the factor brings nothing (e: the class is right either way). `young`: what a young
 * system's class keeps of that (about one young system in nine of d and e reads its temperature some rolls later,
 * which is not worked out: the app's own code on the EDDN year's arrival stars, young class right 91.4 % sharpened
 * and 88.6 % without in d, 94 % in e; docs/perf/ggg-study-23112026/forge_miss_judge.ts, §3x). For b and c it goes by
 * the distance from Sol and is in {@link YOUNG_T_TAURI}.
 */
export const STAR_CLASS_SHARE: Partial<
  Record<MassCode, { alive: number; right: number; sharpened: number | null; young: number }>
> = {
  b: { alive: 0.98, right: 0.996, sharpened: 0.998, young: 1 },
  c: { alive: 0.99, right: 0.964, sharpened: 0.985, young: 1 },
  d: { alive: 0.85, right: 0.94, sharpened: 0.978, young: 0.93 },
  e: { alive: 0.62, right: 0.993, sharpened: null, young: 0.947 },
};

/**
 * Mass codes d and e when the star's age is not told (no window and no reading settles it): how often the star is
 * still itself goes by the boxel's height and the system's age path, not the mass code's one share in
 * {@link STAR_CLASS_SHARE} (docs/plan-01122026-queue.md item 1, the "wall"; docs/perf/procgen-sample-01122026/
 * unaged_alive.py). The app's own check on 10,000 EDDN-scanned boxels, systems whose every body was scanned (fewer
 * neutron-route jumps): in the old zone (|centre| from 1,024 ly, {@link windowKindAt}) about a quarter of them are
 * still themselves in d and e alike, against 85 and 62 % shown before; in the disc a path A star nearly always, an
 * old path one a third (e) to a half (d) of the time. Fitted on one half of the boxels, the other half's Brier score
 * fell from 0.41 to 0.19 (d) and 0.27 to 0.15 (e). Re-measured the night of 2026-12-01 with samples whose boxel
 * names were read right (a boxel numbered 0 has no hyphen: "AB-C d23"; an earlier pattern misread 1 in 16 d and 1 in
 * 8 e boxels) and with old-path ages reading the window: d's path A in the disc 0.99 (was 0.73), the old zone 0.19 /
 * 0.10; e within a few points of before. The replaced share is taken out as before. Few young stars are asked with no
 * age told: the values before stand for them.
 */
const UNAGED_ITSELF: Partial<Record<MassCode, Record<WindowKind, Record<AgePathName, number>>>> = {
  d: { disc: { A: 0.99, old: 0.46, young: 0.43 }, wide: { A: 0.19, old: 0.1, young: 0.18 } },
  e: { disc: { A: 0.99, old: 0.29, young: 0.82 }, wide: { A: 0.31, old: 0.27, young: 0.3 } },
};
/** {@link UNAGED_ITSELF} for a system of mass code `code` on age path `path`, its boxel centred `centreY` ly up. */
export function unagedItself(code: MassCode, centreY: number, path: AgePathName): number | null {
  return UNAGED_ITSELF[code]?.[windowKindAt(centreY)][path] ?? null;
}
/** Under this share an answer is shown as likely, not as predicted (owner, 2026-11-24: the plan's 95 %). */
export const STAR_CLASS_SURE = 0.95;

/** What an arrival star is once it is no longer itself on the main sequence. */
export type StarStage = "small" | "giant" | "whiteDwarf" | "neutron" | "collapsed";
/**
 * How often an answer told from the system's age is right, as measured on a quarter of the EDDN year the rules
 * were not found on (forge_death_judge2.py). `base`: the age from the boxel's window; `young`: from the system's
 * own dice. `main`: the share of "still itself" answers that are right, the stars a boxel replaces
 * ({@link replacedShare}) left aside; `stage`, `small`: the share of the other answers (in e the dead star is
 * called "neutron star or black hole", which is what it is). Mass code e's young "small star" is right 5 times in
 * 40 (forge_miss_judge.ts, §3x): under half, it is not told; `itself` is how often such a star is still itself
 * (20 in 40), and the class is shown as likely.
 */
export const STAR_STAGE_SHARE: Partial<
  Record<MassCode, { base: { main: number; stage: number }; young: { main: number; small: number; itself?: number } }>
> = {
  d: { base: { main: 0.99, stage: 0.99 }, young: { main: 0.98, small: 0.89 } },
  e: { base: { main: 0.95, stage: 0.99 }, young: { main: 0.94, small: 0.13, itself: 0.5 } },
};
/**
 * Mass codes b and c: a young system (its age on its own dice, roll 1 % 100 over 50 and roll 2 % 100 under 75) is a T
 * Tauri star when it is under 212 My, and where that age is was found on no roll (docs/plan-01122026-procgen-checks.md
 * §4: no roll 0-39, nor 8 before to 12 after the placement, by any modulus). So the share instead, and it goes by the
 * distance from Sol (docs/plan-01122026-queue.md item 0; not by the galactic centre, little by the height): of the
 * EDDN year's arrival stars on the young path (b 1,307,974, c 1,147,142), within 250 ly of Sol 22 / 24 % are T Tauri
 * stars, 1,000-2,000 ly 12.5 / 11.9 %, 2,000-10,000 ly 3-6 %, beyond 10,000 ly about 1 %; on path A or old 0.4 % even
 * near Sol. The young main-sequence stars' class goes the same way (the app's own check on 3,000 EDDN-scanned boxels
 * of each: c right 89.0 % within 1,000 ly, 92.6 % to 2,000, 97-99.6 % beyond; b 98.1 % within 1,000, 99-100 %
 * beyond; calm ones 99.4-100 % everywhere). Each entry: [up to this many ly from Sol, the T Tauri share, the class
 * share kept]. A young b or c star is shown as likely with its T Tauri share in its odds where that share is 2 % or
 * more (owner 2026-12-01: "build the likely with T Tauri odds change"; "Measure on EDDN, then tune").
 */
export const YOUNG_T_TAURI: Partial<Record<MassCode, readonly (readonly [number, number, number])[]>> = {
  b: [[250, 0.221, 0.981], [500, 0.203, 0.981], [1000, 0.18, 0.981], [2000, 0.125, 1], [3500, 0.059, 1], [5000, 0.044, 1], [7500, 0.058, 1], [10000, 0.04, 1], [Infinity, 0.009, 1]],
  c: [[250, 0.235, 0.89], [500, 0.195, 0.89], [1000, 0.171, 0.89], [2000, 0.119, 0.926], [3500, 0.055, 0.97], [5000, 0.036, 0.97], [7500, 0.038, 0.97], [10000, 0.029, 0.97], [Infinity, 0.006, 1]],
};
/** Under this share a young star is told as usual (the T Tauri chance is too small to change the answer). */
export const YOUNG_T_TAURI_FROM = 0.02;

/** The share of young-path arrival stars that are T Tauri stars, at `fromSolLy`; null for a mass code not measured. */
export function youngTTauriShare(code: MassCode, fromSolLy: number): number | null {
  const t = YOUNG_T_TAURI[code];
  return t ? (t.find(([upTo]) => fromSolLy <= upTo)?.[1] ?? null) : null;
}

/** The share of a young-path main-sequence star's class the address keeps, at `fromSolLy`; 1 where not measured. */
export function youngClassKeep(code: MassCode, fromSolLy: number): number {
  return YOUNG_T_TAURI[code]?.find(([upTo]) => fromSolLy <= upTo)?.[2] ?? 1;
}

/**
 * Mass code e: in the boxels that replace their heavy stars (by his scans, by the boxels round them, by their
 * place) the arrival stars nobody scanned are T Tauri stars for 82 % (127 of 155 with no scan in the boxel, 117 of
 * 143 with the boxel's other scans, 10 of 12 by his own), the small star for the rest (forge_miss_judge.ts, §3x).
 */
export const E_REPLACED_T_TAURI = 0.82;

/** The class of a star this hot that is still itself (the game goes by the whole kelvin). */
export const mainSequenceClassAt = (kelvin: number): StarClass =>
  Math.floor(kelvin) < CLASS_M_FROM_KELVIN
    ? "L"
    : MAIN_SEQUENCE[CLASS_FROM_KELVIN.filter((k) => Math.floor(kelvin) >= k).length]!;

/** Whether the arrival star's class can be worked out for this mass code. */
export const starClassKnown = (code: MassCode): boolean => MASS_BAND[code] != null;

/** Which of the three ways a system's age is made: path A, a young system, an old one (rolls 1 and 2). */
export type AgePath = "a" | "young" | "old";
const agePathOf = (v: readonly number[]): AgePath => (v[1]! % 100 <= 50 ? "a" : v[2]! % 100 < 75 ? "young" : "old");

/** The length of a star's main sequence, My, by its birth mass in 1/256 solar masses. */
const mainSequenceMy = (birthMass: number): number => LENGTH_MY * (birthMass / 256) ** LENGTH_POWER;

/**
 * What a star of this birth mass (1/256 solar masses) is at this age (My, before the journal's "+ v % 256"):
 * "main" while it is itself on the main sequence. Mass codes d and e; lighter stars outlast every age the game
 * gives.
 */
export function stageAt(code: MassCode, birthMass: number, age: number): StarStage | "main" {
  const [itself, small, giant] = lifeLimits(birthMass);
  if (age < itself) return "main";
  if (age < small) return "small";
  if (age < giant) return "giant";
  // Mass code e: one dead star in nine is a black hole, and what makes it one is not found.
  return code === "e" ? "collapsed" : birthMass < NEUTRON_FROM_MASS ? "whiteDwarf" : "neutron";
}

/**
 * The ages (My) at which a star of this birth mass stops being itself, stops being a small star, and stops being a
 * giant: an age under the first is "main", under the second "small", under the third "giant", else dead. Kept per
 * birth mass: a route's predicted neutron stars ask it for every system along the way (plan 1.4.4 §10a). The giant
 * phase is summed in the order the formula always used, so the limit is the same number to the last bit.
 */
const lifeLimitCache = new Map<number, readonly [number, number, number]>();
function lifeLimits(birthMass: number): readonly [number, number, number] {
  let hit = lifeLimitCache.get(birthMass);
  if (!hit) {
    const length = mainSequenceMy(birthMass);
    const mass = birthMass / 256;
    let phase = 0;
    for (const [a, p] of GIANT_MY) phase += a * mass ** p;
    hit = [Math.floor(ITSELF_SHARE * length), Math.floor(length), length + phase];
    lifeLimitCache.set(birthMass, hit);
  }
  return hit;
}

/** The modulus a young system's age is rolled with, by its star's birth mass; null outside mass codes d and e. */
function youngModulus(code: MassCode, birthMass: number): number | null {
  if (code !== "d" && code !== "e") return null;
  const { first, offsets } = YOUNG_MODULUS_OFFSETS[code];
  const length = mainSequenceMy(birthMass);
  const read = offsets[birthMass - first];
  // Where it could not be read: the formula rounded (d) or rounded up (e), which is what the read ones mostly are.
  if (read == null || read === ".") return code === "d" ? Math.round(length) : Math.ceil(length);
  return Math.floor(length) + Number(read) - 2;
}

/**
 * Mass code e stars born over this (1100/256 solar masses) read one roll more before a young system's age
 * (docs/research-edastro-01122026.md, "Option 1"; docs/perf/boxel-props-02122026/young_diag.ts and
 * young_modulus_e.py, every young e system the EDDN year scanned an arrival star in): that roll % 100 under
 * {@link E_NEWBORN_BELOW} makes the system newborn, its age {@link E_NEWBORN_MY} My (the journal's 2: 2,877 of 4,421
 * such systems, the rest placement misses); else the age is the next roll % the young modulus. Exact before: 16 % of
 * these systems; with it 51-53 %, as the lighter ones' placement allows (young e overall 53 → 75 %). That roll is the
 * Herbig roll (stellarTypes.ts herbigPicked: the same roll, % 100 under 10, from the same birth mass): a picked
 * young system is a newborn Herbig star. Kept here as numbers: stellarTypes.ts imports this file.
 */
const E_HEAVY_YOUNG_FROM = 1101;
const E_NEWBORN_BELOW = 10;
const E_NEWBORN_MY = 1;

/**
 * A young star born under this (1/256 solar masses; its young modulus is over about 13,200 My) does not take its age
 * from the young roll (docs/research-edastro-01122026.md, "the replaced star's age"; young_light.ts): mass code d
 * stars born 228-235 match {@link systemAges}' young rule 0 % of the time against 86-87 % from 240 up (24,735 systems
 * of the EDDN year), and so do replaced small stars under it (0 of 23,290). Their ages are mostly 100-1,200 My, by a
 * rule not found. {@link systemAges} still gives them the young rule's age (their stage is "main" either way).
 */
export const YOUNG_RULE_FROM_MASS = 238;

/**
 * The age (My, before the journal's "+ v % 256") of a young-path mass code d system whose arrival star is replaced by
 * a small one (the boxel replaces its stars; {@link replacementWitness}): the small star's own young age, the roll
 * after its mass roll % the small star's young modulus. Measured on the EDDN year's replaced arrival stars
 * (replaced_young2.py): 97.7-99.3 % exact per mass bin for small stars of {@link YOUNG_RULE_FROM_MASS} and up; under
 * it the rule is not known: null. A replaced star of path A or old takes the system's own age from its window
 * (31,000 of 31,000), so only the young path differs. Null for another mass code or path.
 */
export function replacedYoungAge(address: bigint, code: MassCode, after: number): number | null {
  if (code !== "d" || !Number.isInteger(after) || after < 0) return null;
  const v = systemRolls(address, Math.max(after + 3, 4));
  if (agePathOf(v) !== "young") return null;
  const small = SMALL_STAR_MASS[0] + (v[after + 1]! % SMALL_STAR_MASS[1]);
  if (small < YOUNG_RULE_FROM_MASS) return null;
  return v[after + 2]! % youngModulus("d", small)!;
}

/**
 * The age of the system at `address`, My, for each base its boxel's window may have (`window`, from
 * {@link boxelAgeWindowFrom}): one age per base. A young system of mass code d or e has its age on its own dice
 * (`after`: where they stand once it is placed) and needs no window. Empty when the age cannot be told: no window,
 * or a mass code whose stars outlast every age (b, c) so that the age says nothing here.
 */
export function systemAges(address: bigint, code: MassCode, after: number, window?: AgeWindow | null): number[] {
  if (!Number.isInteger(after) || after < 0) return [];
  // At least rolls 0-3: an old system's age reads roll 3 whatever `after` is (callers that only want the stage pass 0).
  return systemAgesFrom(systemRolls(address, rollsNeeded(after)), code, after, window);
}

/** How many of a system's rolls its star and age read once it is placed at `after`. */
const rollsNeeded = (after: number): number => Math.max(after + 3, 4);

/** {@link systemAges} from the system's rolls (at least {@link rollsNeeded}), worked out once by the caller. */
function systemAgesFrom(v: readonly number[], code: MassCode, after: number, window?: AgeWindow | null): number[] {
  const band = MASS_BAND[code];
  if (!band || (code !== "d" && code !== "e") || !Number.isInteger(after) || after < 0) return [];
  const path = agePathOf(v);
  if (path === "young") {
    const birthMass = band[0] + (v[0]! % band[1]);
    const modulus = youngModulus(code, birthMass)!;
    if (code === "e" && birthMass >= E_HEAVY_YOUNG_FROM) {
      return [v[after + 1]! % 100 < E_NEWBORN_BELOW ? E_NEWBORN_MY : v[after + 2]! % modulus];
    }
    return [v[after + 1]! % modulus];
  }
  if (!window) return [];
  // An old system's age is 1.4 times the base plus its roll, as an 11-bit fixed-point multiply.
  return window.bases.map((base) =>
    path === "a" ? base + (v[2]! % window.width) : ((base + (v[3]! % window.width)) * 2867) >> 11,
  );
}

/**
 * A journal age from here on says nothing of the boxel's window: the game holds ages up near 12,800-12,930 My
 * (docs/plan-01122026-queue.md item 1: of the old systems in boxels whose window path-A readings settle, every one
 * whose age disagrees reads 12,810 My or more, 367 of them; none under it).
 */
const AGE_CLAMPED_FROM = 12800;

/**
 * What one scanned system says about its boxel's age window: the higher of the two ages its journal age
 * (`journalAge`, My: Scan's Age_MY of any of its stars) can stand for (the other is 128 less), the roll the age was
 * made with, and `old` for an old-path system. A path-A system's age is the base plus that roll modulo the width; an
 * old one's 1.4 times the base plus its roll (docs/plan-01122026-queue.md item 1: in boxels whose window path-A
 * readings settle, the old systems' ages fit it 4,585 times in 4,585 in the disc and 1,488 in 1,488 in the wide
 * window under the clamp). Null for a young system (its age is on its own dice), an age the rule cannot make, and
 * from {@link AGE_CLAMPED_FROM}.
 */
export interface AgeReading {
  upper: number;
  roll: number;
  old?: true;
}
export function ageReading(address: bigint, journalAge: number): AgeReading | null {
  if (!Number.isInteger(journalAge) || journalAge < 0 || journalAge % 2 || journalAge >= AGE_CLAMPED_FROM) return null;
  const v = systemRolls(address, 4);
  const path = agePathOf(v);
  if (path === "young") return null;
  const upper = Math.floor(journalAge / AGE_FOLD) * AGE_FOLD + (journalAge % AGE_FOLD) / 2;
  return path === "a" ? { upper, roll: v[2]! } : { upper, roll: v[3]!, old: true };
}

/** The x an old system's age is made of, (x * 2867) >> 11 === age; null where that multiply skips the age. */
function unscaledAge(age: number): number | null {
  const x = Math.ceil((age * 2048) / 2867);
  for (const c of [x - 1, x, x + 1]) if (c >= 0 && (c * 2867) >> 11 === age) return c;
  return null;
}

/** The bases of a window `width` wide that make a reading's age, its upper value's first (none, one or two). */
function readingBases(r: AgeReading, width: number): number[] {
  const out: number[] = [];
  for (const age of [r.upper, r.upper - AGE_FOLD / 2]) {
    const x = r.old ? (age >= 0 ? unscaledAge(age) : null) : age;
    if (x != null) out.push(x - (r.roll % width));
  }
  return out;
}

/**
 * A boxel's age window from the readings of its scanned systems ({@link ageReading}), or null when they do not
 * tell: fewer than two (one fits every width), a mass code without a stage rule, readings no width fits (a window
 * cut at 0, a boxel the rule does not cover), or that more than one fits. A width fits when one base (or two, 128
 * apart) makes every reading's age, and the width can have it.
 */
export function boxelAgeWindowFrom(code: MassCode, readings: readonly AgeReading[]): AgeWindow | null {
  if (readings.length < 2) return null;
  const fits: AgeWindow[] = [];
  for (const [width, topBase] of WINDOWS[code] ?? []) {
    let left = readingBases(readings[0]!, width).filter((x) => x >= 0 && x <= topBase);
    for (const r of readings.slice(1)) {
      if (!left.length) break;
      const these = readingBases(r, width);
      left = left.filter((x) => these.includes(x));
    }
    if (left.length) fits.push({ width, bases: left });
  }
  return fits.length === 1 ? fits[0]! : null;
}

export interface PredictedStar {
  /** The class the star has while it is itself. */
  cls: StarClass;
  /** Whole kelvin, while it is itself. */
  temperature: number;
  /** Birth mass, solar masses. */
  solarMasses: number;
  /**
   * How the system's age is known, when it is: "dice" (a young system's own), "base" (the boxel's age window, from
   * scans) or "height" (every window a boxel at its height can have, {@link boxelAgeWindows}); absent when it is
   * not, and the star's stage with it.
   */
  aged?: "dice" | "base" | "height";
  /** With a known age: what the star is by now when it is no longer itself; absent while it is. */
  stage?: StarStage;
  /**
   * The ages left to it give more than one answer: the share of them (each window base counting once) that give
   * this one, the likeliest. Absent when every age left gives the same.
   */
  chance?: number;
  /** The kind of window the answer stands on, when the age came from the boxel's height or a narrowed window. */
  window?: WindowKind;
}

/** A stage by its place in a star's life: itself, a small star in its place, a giant, dead. */
const LIFE_ORDER = ["main", "small", "giant", "dead"] as const;

/**
 * How many bases of each window range give each stage (`LIFE_ORDER`), for a path-A (`old` false) or old system with
 * rolls `rolls` (path A's age reads roll 2, an old one's roll 3). The age only goes up with the base, and the stage
 * with the age, so each stage's share of a range is where the age crosses the birth mass's life limits: worked out
 * directly, not searched (plan 1.4.4 §10a; the same counts as the search it replaces, measured on three routes).
 */
function stageCounts(
  birthMass: number,
  old: boolean,
  rolls: readonly number[],
  ranges: readonly (readonly [number, number, number])[],
): number[] {
  const [itself, small, giant] = lifeLimits(birthMass);
  // Ages are whole numbers: "under the giant phase's end" is "under it rounded up".
  const limits = [itself, small, Math.ceil(giant)] as const;
  const counts = [0, 0, 0, 0];
  for (const [width, low, high] of ranges) {
    if (low > high) continue;
    const size = high - low + 1;
    const roll = (old ? rolls[3]! : rolls[2]!) % width;
    let before = 0;
    for (let rank = 0; rank < 3; rank++) {
      const limit = limits[rank]!;
      /*
        The first base whose age reaches the limit. Path A: the age is base + roll. Old: (base + roll) * 2867 >> 11,
        which reaches a whole limit L once (base + roll) * 2867 >= L * 2048.
      */
      const first = old ? Math.ceil((limit * 2048) / 2867) - roll : limit - roll;
      const under = Math.min(size, Math.max(0, first - low));
      counts[rank]! += under - before;
      before = under;
    }
    counts[3]! += size - before;
  }
  return counts;
}

/** The star's own rolls: birth mass, the temperature before the boxel's factor, and whether its path is a calm one. */
function starDice(
  address: bigint,
  code: MassCode,
  after: number,
): { birthMass: number; temperature: number; calm: boolean } | null {
  if (!MASS_BAND[code] || !Number.isInteger(after) || after < 0) return null;
  return starDiceFrom(systemRolls(address, after + 3), code, after);
}

/** {@link starDice} from the system's rolls (at least `after + 3`), worked out once by the caller. */
function starDiceFrom(
  v: readonly number[],
  code: MassCode,
  after: number,
): { birthMass: number; temperature: number; calm: boolean } | null {
  const band = MASS_BAND[code];
  if (!band || !Number.isInteger(after) || after < 0) return null;
  const birthMass = band[0] + (v[0]! % band[1]);
  const base = BASE_TEMPERATURE[birthMass - BASE_TEMPERATURE_FIRST_MASS];
  if (base == null) return null;
  // A young system of mass code d and up rolls once more first (its age), and about one in ten of any mass code
  // rolls a few more (not worked out), so it makes a poorer witness.
  const young = agePathOf(v) === "young";
  const late = young && MASS_CODE_LETTERS.indexOf(code) >= 3 ? 1 : 0;
  const factor = 0.9 + (v[after + 1 + late]! % FACTOR_SPAN) / FACTOR_UNIT;
  return { birthMass, temperature: base * factor, calm: !young };
}

/**
 * The arrival star of the system at `address`. `after`: where the system's dice stand once it is placed
 * (shared/stellarPlacement.ts `predictBoxelPlacement`). `boxelFactor`: the boxel's temperature factor when a
 * scanned star has shown it. `window`: the boxel's age window, as far as scans have shown it
 * ({@link boxelAgeWindowFrom}). The stage is told when the age is known and every base left gives the same one.
 * `windows`: with no settled window, the windows the boxel's height and any readings leave ({@link boxelAgeWindows}):
 * the stage most of their ages give, with its `chance` when not all do. Null for a mass code without a rule.
 * `rolls`: the system's rolls when the caller already has them (`systemRolls(address, n)` with n at least
 * `max(after + 3, 4)`); they are worked out once here otherwise.
 */
export function predictArrivalStar(
  address: bigint,
  code: MassCode,
  after: number,
  boxelFactor = 1,
  window: AgeWindow | null = null,
  windows: AgeWindows | null = null,
  rolls?: readonly number[],
): PredictedStar | null {
  if (!Number.isInteger(after) || after < 0) return null;
  const v = rolls && rolls.length >= rollsNeeded(after) ? rolls : systemRolls(address, rollsNeeded(after));
  return predictArrivalStarFromRolls(v, code, after, boxelFactor, window, windows);
}

/**
 * {@link predictArrivalStar} from the system's rolls alone (`systemRolls` or `systemRollsParts`, at least
 * `max(after + 3, 4)` of them): for loops over whole boxels that never build the address as a BigInt.
 */
export function predictArrivalStarFromRolls(
  v: readonly number[],
  code: MassCode,
  after: number,
  boxelFactor = 1,
  window: AgeWindow | null = null,
  windows: AgeWindows | null = null,
): PredictedStar | null {
  if (!Number.isInteger(after) || after < 0 || v.length < rollsNeeded(after)) return null;
  const dice = starDiceFrom(v, code, after);
  if (!dice) return null;
  const temperature = Math.floor(dice.temperature * boxelFactor);
  const star: PredictedStar = { cls: mainSequenceClassAt(temperature), temperature, solarMasses: dice.birthMass / 256 };
  const aged = agedStage(v, code, after, dice, window, windows);
  return aged ? { ...star, ...aged } : star;
}

/** What {@link predictArrivalStar} adds when the system's age is known: how, and the stage and its chance. */
export type ArrivalStage = Pick<PredictedStar, "aged" | "window" | "stage" | "chance">;

/**
 * Only the stage part of {@link predictArrivalStarFromRolls} (null where it tells none, or the star has no rule), for
 * loops that ask every system of a boxel for its stage and not its class (server/predictedNeutrons.ts).
 */
export function arrivalStageFromRolls(
  v: readonly number[],
  code: MassCode,
  after: number,
  window: AgeWindow | null = null,
  windows: AgeWindows | null = null,
): ArrivalStage | null {
  if (!Number.isInteger(after) || after < 0 || v.length < rollsNeeded(after)) return null;
  const dice = starDiceFrom(v, code, after);
  return dice ? agedStage(v, code, after, dice, window, windows) : null;
}

function agedStage(
  v: readonly number[],
  code: MassCode,
  after: number,
  dice: { birthMass: number; calm: boolean },
  window: AgeWindow | null,
  windows: AgeWindows | null,
): ArrivalStage | null {
  if (!window && windows && dice.calm && (code === "d" || code === "e")) {
    const counts = stageCounts(dice.birthMass, agePathOf(v) === "old", v, windows.ranges);
    const total = counts[0]! + counts[1]! + counts[2]! + counts[3]!;
    let rank = 0;
    for (let i = 1; i < counts.length; i++) if (counts[i]! > counts[rank]!) rank = i;
    const chance = total ? counts[rank]! / total : 0;
    if (!total || (chance < 1 && windows.sureOnly)) return null;
    const life = LIFE_ORDER[rank]!;
    const stage: StarStage | "main" =
      life === "dead"
        ? code === "e"
          ? "collapsed"
          : dice.birthMass < NEUTRON_FROM_MASS
            ? "whiteDwarf"
            : "neutron"
        : life;
    return {
      aged: windows.fromScans ? "base" : "height",
      window: windows.kind,
      ...(stage !== "main" ? { stage } : {}),
      ...(chance < 1 ? { chance } : {}),
    };
  }
  const stages = new Set(systemAgesFrom(v, code, after, window).map((age) => stageAt(code, dice.birthMass, age)));
  if (stages.size !== 1) return null;
  const [stage] = stages;
  return { aged: dice.calm ? "base" : "dice", ...(stage !== "main" ? { stage } : {}) };
}

/**
 * Mass code a's arrival star is a brown dwarf (L, T, Y) or a T Tauri star, and an M dwarf for only about one system
 * in twenty: none of them scoopable but the M. Which class it is the address does not tell: the boxel has a mass
 * budget, spent in system order, that cuts the birth mass of its later systems (docs/boxel-star-placement-23112026.md
 * §3n "W found"). But a star born under 41/256 solar masses is never cut to an M one, so the mark below says "not
 * scoopable" (owner, 2026-11-29: "only the not scoopable mark"). The shares: the lower of Spansh's 3.3 million mass
 * code a main stars and the EDDN year's 499,000 arrival stars (docs/perf/ggg-study-23112026/forge_bd14.py). Born
 * 46 and over, a quarter to two fifths are M dwarfs: no mark.
 */
const NO_SCOOP_BELOW = 41;
const NO_SCOOP_LIKELY_BELOW = 46;
export const NO_SCOOP_SHARE = { sure: 0.997, likely: 0.87 } as const;

/** The birth mass of a mass code a system's arrival star, 1/256 solar masses: its dice sit one roll later. */
export const massCodeABirthMass = (address: bigint): number => 2 + (systemRolls(address, 2)[1]! % 49);

/**
 * How often "not scoopable" is right for the arrival star of the system at `address`: 0.997 for a birth mass under
 * 41/256, 0.87 (shown as likely) from 41 to 45; null where no mark is given (born 46 and over, or not mass code a).
 */
export function notScoopableShare(code: MassCode, address: bigint): number | null {
  if (code !== "a") return null;
  const mass = massCodeABirthMass(address);
  return mass < NO_SCOOP_BELOW ? NO_SCOOP_SHARE.sure : mass < NO_SCOOP_LIKELY_BELOW ? NO_SCOOP_SHARE.likely : null;
}

/** Whether a journal StarType can be scooped: O, B, A, F, G, K and M, their giants and super giants included. */
export const scoopableStarType = (starType: string): boolean => /^[OBAFGKM](_|$)/.test(starType);

/** The arrival star as the commander scanned it (journal Scan: StarType, StellarMass, SurfaceTemperature, Age_MY). */
export interface ArrivalStarScan {
  starType: string;
  stellarMass: number;
  temperature: number;
  /** The system's age, My, when the scan gave one. */
  age?: number;
}

/**
 * What a scanned arrival star says about its boxel's temperature factor: its real temperature over the predicted
 * one. Null when the star tells nothing: a mass code where the factor brings nothing, a star that is not on the
 * main sequence or no longer has the mass it was born with (dead, replaced), or a ratio outside 0.95 to 1.02 (its
 * dice were read at the wrong place).
 */
export function temperatureWitness(
  address: bigint,
  code: MassCode,
  after: number,
  scan: ArrivalStarScan,
): { ratio: number; calm: boolean } | null {
  if (STAR_CLASS_SHARE[code]?.sharpened == null) return null;
  if (!(MAIN_SEQUENCE as readonly string[]).includes(scan.starType)) return null;
  const dice = starDice(address, code, after);
  if (!dice || Math.round(scan.stellarMass * 256) !== dice.birthMass) return null;
  const ratio = scan.temperature / dice.temperature;
  return ratio >= FACTOR_MIN && ratio <= FACTOR_MAX ? { ratio, calm: dice.calm } : null;
}

/**
 * A boxel's temperature factor from its witnesses: the middle one. Stars on a calm path are asked first (inside a
 * boxel they agree to 0.07 %); young ones only when there is no other. Null with no witness.
 */
export function boxelTemperatureFactor(witnesses: readonly { ratio: number; calm: boolean }[]): number | null {
  const calm = witnesses.filter((w) => w.calm);
  const asked = (calm.length ? calm : witnesses).map((w) => w.ratio).sort((a, b) => a - b);
  if (!asked.length) return null;
  const mid = asked.length >> 1;
  return asked.length % 2 ? asked[mid]! : (asked[mid - 1]! + asked[mid]!) / 2;
}

/** A small star in another's place has 25 to 280 in 1/256 solar masses, on the roll after the placement but one. */
const SMALL_STAR_MASS = [25, 256] as const;
const DWARF_CLASSES: readonly string[] = ["K", "G", "M", "L", "T", "Y", "F", "A"];
/** The galaxy's centre (Sagittarius A*), light years from Sol. */
const CENTRE: Vec3 = [25.21875, -20.90625, 25899.96875];
/**
 * The share of arrival stars that are replaced by a small one, by the boxel's distance from Sol (up to the first
 * figure of each pair, ly), as measured on one year of EDDN scans (docs/perf/ggg-study-23112026/
 * forge_small_judge.py; the fit part and the judged quarter agree to a point). `heavy`: born with 1.44 solar
 * masses and more, mass code d; `e`: mass code e (all of it is that heavy); `light`: the rest of mass code d;
 * `c`: mass code c. The small stars every boxel has for the last twentieth of a main sequence are taken out.
 */
const REPLACED_FROM_SOL: Record<"heavy" | "e" | "light" | "c", readonly (readonly [number, number])[]> = {
  heavy: [[500, 1], [750, 0.92], [1000, 0.68], [1500, 0.5], [2000, 0.36], [3000, 0.23], [4000, 0.17], [6000, 0.1], [Infinity, 0.06]],
  e: [[750, 0.99], [1000, 0.8], [1500, 0.46], [2000, 0.18], [3000, 0.1], [6000, 0.06], [Infinity, 0.03]],
  light: [[300, 0.47], [500, 0.22], [750, 0.08], [1000, 0.03], [2000, 0.01], [Infinity, 0]],
  c: [[300, 0.15], [500, 0.02], [Infinity, 0]],
};
/** The same by the distance from the galaxy's centre, where it is more than Sol's table gives. */
const REPLACED_FROM_CENTRE: Record<"heavy" | "e", readonly (readonly [number, number])[]> = {
  heavy: [[300, 1], [600, 0.82], [1000, 0.4], [2000, 0.33], [3000, 0.2], [5000, 0.14], [Infinity, 0]],
  e: [[300, 1], [600, 0.78], [Infinity, 0]],
};

/**
 * How likely the arrival star of a system at `at` (light years; the boxel's centre will do) is replaced by a small
 * one, going by the place alone, for a star of this mass code and birth mass (1/256 solar masses). Mass code b:
 * not measured, 0.
 */
export function replacedShare(code: MassCode, birthMass: number, at: Vec3): number {
  const key = code === "e" ? "e" : code === "c" ? "c" : code === "d" ? (birthMass >= NEUTRON_FROM_MASS ? "heavy" : "light") : null;
  if (!key) return 0;
  const read = (table: readonly (readonly [number, number])[], d: number) => table.find(([upTo]) => d < upTo)![1];
  const sol = read(REPLACED_FROM_SOL[key], Math.hypot(...at));
  if (key !== "heavy" && key !== "e") return sol;
  return Math.max(sol, read(REPLACED_FROM_CENTRE[key], Math.hypot(at[0] - CENTRE[0], at[1] - CENTRE[1], at[2] - CENTRE[2])));
}

/**
 * What a scanned arrival star says about its boxel replacing stars: "kept" when it is the star the system was born
 * with (its birth mass, a class a star still itself has), "replaced" when it is the small star the dice put in its
 * place; `heavy`: the system's star was born with 1.44 solar masses and more. Null when the scan tells neither (a
 * dead star, a giant, a T Tauri star).
 */
export function replacementWitness(
  address: bigint,
  code: MassCode,
  after: number,
  scan: ArrivalStarScan,
): { heavy: boolean; replaced: boolean } | null {
  const dice = starDice(address, code, after);
  if (!dice) return null;
  const mass = Math.round(scan.stellarMass * 256);
  const heavy = dice.birthMass >= NEUTRON_FROM_MASS;
  if (mass === dice.birthMass && (scan.starType === "L" || (MAIN_SEQUENCE as readonly string[]).includes(scan.starType)))
    return { heavy, replaced: false };
  const small = SMALL_STAR_MASS[0] + (systemRolls(address, after + 2)[after + 1]! % SMALL_STAR_MASS[1]);
  return mass === small && DWARF_CLASSES.includes(scan.starType) ? { heavy, replaced: true } : null;
}

/** How often a boxel's kind read off witnesses holds for its other stars (forge_small_judge.py, quarter 1). */
const REPLACED_BY_WITNESSES = 0.97;
const REPLACED_BY_ONE_WITNESS = 0.86;
const KEPT_BY_WITNESS = 0.02;

/**
 * Whether a boxel replaces its stars, from its witnesses ({@link replacementWitness}): the share of its other heavy
 * stars, and of its other lighter ones, that are then replaced; null where the witnesses do not tell. A replaced
 * light star says the heavy ones are replaced too, a heavy star that is itself says the light ones are as well.
 */
export function boxelReplacement(witnesses: readonly { heavy: boolean; replaced: boolean }[]): {
  heavy: number | null;
  light: number | null;
} {
  const count = (heavy: boolean, replaced: boolean) =>
    witnesses.filter((w) => w.heavy === heavy && w.replaced === replaced).length;
  const share = (replaced: number, kept: number) =>
    replaced && !kept
      ? replaced >= 2
        ? REPLACED_BY_WITNESSES
        : REPLACED_BY_ONE_WITNESS
      : kept && !replaced
        ? KEPT_BY_WITNESS
        : null;
  const light = share(count(false, true), count(false, false));
  const heavy = share(count(true, true) + count(false, true), count(true, false));
  return { heavy, light: light ?? (heavy === KEPT_BY_WITNESS ? KEPT_BY_WITNESS : null) };
}
