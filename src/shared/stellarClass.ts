/**
 * The arrival star of a generated system, worked out from the system's address, so a system nobody has visited can
 * say what star to expect (owner, 2026-11-24: "Build step E", then "Yes, build it" for the stages;
 * plan-24112026-star-predictor, boxel-star-placement-23112026 §3g, §3i and §3j).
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
 *   the one the star has if it is still on the main sequence; {@link STAR_CLASS_ALIVE} says how often it is.
 *
 * And one more thing it cannot know from the address: the boxel's own temperature factor. Every star of one boxel
 * is off by the same few parts in a thousand to two in a hundred (a quarter of the boxels far from the galaxy's
 * centre sit 1 to 2.3 % low), which moves a star near a limit into the next class. One scanned arrival star of the
 * boxel shows it (temperatureWitness (stellarScoop.ts), boxelTemperatureFactor (stellarScoop.ts)); mass code d misses 95 % without it.
 *
 * And a third: in some boxels every star born heavier than a limit is replaced by a small one at any age. Around
 * Sol that is every star of 1.44 solar masses and more within 500 ly, thinning out to one boxel in seven at
 * 4,000 ly, and half of the lighter mass code d stars within 300 ly; the galaxy's centre has it too
 * (replacedShare (stellarReplaced.ts); most such boxels hold a real catalogue star). It is the boxel's, all or none: one
 * scanned system of the boxel tells for the others (replacementWitness (stellarReplaced.ts), boxelReplacement (stellarReplaced.ts)).
 *
 * Not told here (shared/stellarTypes.ts tells black holes, Herbig stars and mass codes f to h): T Tauri stars (in mass codes b and c exactly the systems under 212 My, but which young systems are
 * that young is on no roll found so far), black holes (mass code e: about one dead star in nine), Herbig stars.
 * Mass codes b to e. a gets no class, only a "not scoopable" mark (notScoopableShare (stellarScoop.ts)); f to h too few
 * stars for a temperature table.
 * Measured on stars the rules were not taken from: docs/perf/ggg-study-23112026/forge_judge.py (class),
 * forge_death_judge.py (stage).
 */
import { MASS_CODE_LETTERS, type MassCode } from "./boxelAdvice.js";
import type { AgePathName } from "./bioByAgePath.js";
import { BASE_TEMPERATURE, BASE_TEMPERATURE_FIRST_MASS, E_KELVIN_POWER, E_SOL_KELVIN } from "./stellarBaseTemperature.js";
import { agePathOfRolls, oldAgeOf, systemRolls } from "./stellarPlacement.js";
import { YOUNG_MODULUS_OFFSETS } from "./stellarYoungModulus.js";
// The scan type moved with the witness (shared/stellarScoop.ts); importable from here as before.
export type { ArrivalStarScan } from "./stellarScoop.js";

/** Main-sequence classes, coolest first, and the whole kelvin each of the hotter ones starts at. */
export const MAIN_SEQUENCE = ["M", "K", "G", "F", "A", "B", "O"] as const;
export type MainSequenceClass = (typeof MAIN_SEQUENCE)[number];
export const CLASS_FROM_KELVIN = [3700, 5200, 6000, 7500, 10000, 33000] as const;
/** Under this many kelvin the star is a brown dwarf of class L (mass code b: L up to 1,999 K, M from 2,000). */
export const CLASS_M_FROM_KELVIN = 2000;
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
export const FACTOR_MIN = 0.95;
export const FACTOR_MAX = 1.02;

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
/**
 * The same for mass code e's stars, as a share of the main sequence's length, by birth mass (1/256 solar masses),
 * straight between the points: 59 of 28,834 giants and dead stars near the limit are on the wrong side, against
 * 26,455 with the fit above, which has stars of 5.5 solar masses and more as giants for 45 My where it is 4 or 5.
 */
const E_GIANT_SHARE: readonly (readonly [birthMass: number, share: number])[] = [
  [460, 0.053],
  [520, 0.0555],
  [560, 0.0605],
  [600, 0.064],
  [660, 0.067],
  [740, 0.069],
  [880, 0.0685],
  [960, 0.0635],
  [1040, 0.06],
  [1410, 0.037],
  [1470, 0.0355],
  [1490, 0.0305],
  [1560, 0.0315],
];
/** How long a star is a giant, My: `length` is its main sequence's. */
function giantMy(birthMass: number, length: number): number {
  const i = E_GIANT_SHARE.findIndex(([from]) => birthMass < from);
  if (i > 0) {
    const [[m0, s0], [m1, s1]] = [E_GIANT_SHARE[i - 1]!, E_GIANT_SHARE[i]!];
    return length * (s0 + ((s1 - s0) * (birthMass - m0)) / (m1 - m0));
  }
  const mass = birthMass / 256;
  let phase = 0;
  for (const [a, p] of GIANT_MY) phase += a * mass ** p;
  return phase;
}
/** A dead star of a birth mass under this (1.44 solar masses) is a white dwarf, from it a neutron star. */
export const NEUTRON_FROM_MASS = 369;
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
 * Which kind of window a boxel has goes by its height (boxel-star-placement-23112026 §3x;
 * docs/perf/ggg-study-23112026/forge_window_width.py): a boxel whose centre is under 1,000 ly from the galaxy's plane
 * has the disc's (0 % of 97 boxels from 800 to 1,000 ly are wide; 95 to 100 % disc at every distance from the
 * centre), past it the wide one (97 % of 329 mass code d boxels centred 1,025 ly below; the rest are wide windows cut
 * short). The edge lies between 1,015 and 1,025 ly: mass code e's boxels centred 1,015 ly above the plane (935 to
 * 1,095 ly) have the disc's (plan-01122026-queue item 1: the EDDN year's arrival stars there are scoopable as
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
 * The kind of window by the height of the boxel's LOW corner (its origin, `originY` ly), which is what the game reads
 * (plan-1.4.5 §5a, 2026-12-04, Spansh main stars of f, g and h boxels, docs/perf/1.4.5/window_layer_probe.ts and
 * window_y_probe.py): a boxel's dead share is flat across its own height and steps at its edges (f boxels holding y
 * -1,000 .. -960: 3.9 % dead in the one from -985, 71 % in the one from -1,305), and the disc boxels by this rule show
 * no dead window at all (0 of 1,760 h boxels; by the centre 29 %). For the big cubes it differs from
 * {@link windowKindAt}: h boxels from -1,305 (centred -665) are wide, f boxels from 935 (centred 1,095) disc. For
 * mass codes d and e the two agree on every layer. Mass code g's boxels from -1,305 read wide here but are about
 * half disc, fewer the farther from the galaxy's centre (75 % dead inside 10,000 ly, 19 % at 30,000): not explained.
 */
export const WIDE_FROM_CORNER_LY = 1000;
export function windowKindOfCorner(originY: number): WindowKind {
  return Math.abs(originY) >= WIDE_FROM_CORNER_LY ? "wide" : "disc";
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
  /** The types of the boxel's other main stars narrowed it (shared/stellarNeighbours.ts). */
  fromTypes?: true;
  sureOnly: boolean;
}
export function boxelAgeWindows(
  code: MassCode,
  centreY: number,
  readings: readonly AgeReading[],
  /** Mass code e past 1,024 ly from the plane: what is known of the boxel may say otherwise (stellarLiving.ts). */
  kind: WindowKind = windowKindAt(centreY),
): AgeWindows | null {
  const of = WINDOW_KINDS[code]?.[kind];
  if (!of) return null;
  const ranges: (readonly [number, number, number])[] = [];
  for (const [width, low, high] of of.ranges) {
    if (!readings.length) {
      ranges.push([width, low, high]);
      continue;
    }
    // A reading's age is its upper value or 128 less: the bases that give one of them, for every reading.
    for (const base of readingBases(readings[0]!, width)) {
      if (base < low || base > high) continue;
      if (readings.every((r) => readingBases(r, width).includes(base))) ranges.push([width, base, base]);
    }
  }
  return ranges.length ? { kind, ranges, fromScans: readings.length > 0, sureOnly: of.sureOnly === true } : null;
}

/**
 * The mass codes with a class rule, and the share of their arrival stars that are still themselves (Spansh, 380,000
 * systems per code; the rest are dead stars, giants, T Tauri stars, small stars in their place), with the stars a
 * boxel replaces (replacedShare (stellarReplaced.ts)) taken out: they are counted by the boxel's place. How sure the
 * class is goes by the star (shared/stellarClassOdds.ts).
 */
export const STAR_CLASS_ALIVE: Partial<Record<MassCode, number>> = { b: 0.98, c: 0.99, d: 0.85, e: 0.62 };

/**
 * Mass codes d and e when the star's age is not told (no window and no reading settles it): how often the star is
 * still itself goes by the boxel's height and the system's age path, not the mass code's one share in
 * {@link STAR_CLASS_ALIVE} (plan-01122026-queue item 1, the "wall"; docs/perf/procgen-sample-01122026/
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
/**
 * How often a path-A or old mass code e star of a living boxel is still itself: the share of its possible ages
 * (`windows`) that lie under its life, as far as the boxel is a living one (`living`). Null for a young system. Checked on the stars of 1,579 boxels known nearly whole:
 * told 54, 73, 85 and 95 %, they were for 44, 77, 90 and 100 %, a path A star always. (Scans anyone sends say less,
 * 29 % of the old ones: the neutron stars among them are what travellers fly to.)
 */
export function calmItselfShare(address: bigint, windows: AgeWindows, living = 1): number | null {
  const v = systemRolls(address, 4);
  const path = agePathOfRolls(v);
  if (path === "young") return null;
  const [itself] = lifeLimits(MASS_BAND.e![0] + (v[0]! % MASS_BAND.e![1]));
  const share = ageShareUnder(Math.ceil(itself), path === "old", v, null, windows);
  return share == null ? null : Math.min(0.99, share * living);
}
/** Under this share an answer is shown as likely, not as predicted (owner, 2026-11-24: the plan's 95 %). */
export const STAR_CLASS_SURE = 0.95;

/** What an arrival star is once it is no longer itself on the main sequence. */
export type StarStage = "small" | "giant" | "whiteDwarf" | "neutron" | "collapsed";
/**
 * How often an answer told from the system's age is right, as measured on a quarter of the EDDN year the rules
 * were not found on (forge_death_judge2.py). `base`: the age from the boxel's window; `young`: from the system's
 * own dice. `main`: the share of "still itself" answers that are right, the stars a boxel replaces
 * (replacedShare (stellarReplaced.ts)) left aside; `stage`, `small`: the share of the other answers (in e the dead star is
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
 * Tauri star when it is under 212 My, and where that age is was found on no roll (plan-01122026-procgen-checks
 * §4: no roll 0-39, nor 8 before to 12 after the placement, by any modulus). So the share instead, and it goes by the
 * distance from Sol (plan-01122026-queue item 0; not by the galactic centre, little by the height): of the
 * EDDN year's arrival stars on the young path (b 1,307,974, c 1,147,142), within 250 ly of Sol 22 / 24 % are T Tauri
 * stars, 1,000-2,000 ly 12.5 / 11.9 %, 2,000-10,000 ly 3-6 %, beyond 10,000 ly about 1 %; on path A or old 0.4 % even
 * near Sol. Each entry: [up to this many ly from Sol, the T Tauri share]. A young b or c star is shown as likely with
 * its T Tauri share in its odds where that share is 2 % or more.
 */
export const YOUNG_T_TAURI: Partial<Record<MassCode, readonly (readonly [number, number])[]>> = {
  b: [[250, 0.221], [500, 0.203], [1000, 0.18], [2000, 0.125], [3500, 0.059], [5000, 0.044], [7500, 0.058], [10000, 0.04], [Infinity, 0.009]],
  c: [[250, 0.235], [500, 0.195], [1000, 0.171], [2000, 0.119], [3500, 0.055], [5000, 0.036], [7500, 0.038], [10000, 0.029], [Infinity, 0.006]],
};
/** Under this share a young star is told as usual (the T Tauri chance is too small to change the answer). */
export const YOUNG_T_TAURI_FROM = 0.02;

/** The share of young-path arrival stars that are T Tauri stars, at `fromSolLy`; null for a mass code not measured. */
export function youngTTauriShare(code: MassCode, fromSolLy: number): number | null {
  const t = YOUNG_T_TAURI[code];
  return t ? (t.find(([upTo]) => fromSolLy <= upTo)?.[1] ?? null) : null;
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
export function lifeLimits(birthMass: number): readonly [number, number, number] {
  let hit = lifeLimitCache.get(birthMass);
  if (!hit) {
    const length = mainSequenceMy(birthMass);
    hit = [Math.floor(ITSELF_SHARE * length), Math.floor(length), length + giantMy(birthMass, length)];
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
 * (research-edastro-01122026, "Option 1"; docs/perf/boxel-props-02122026/young_diag.ts and
 * young_modulus_e.py, every young e system the EDDN year scanned an arrival star in): that roll % 100 under
 * {@link E_NEWBORN_BELOW} makes the system newborn, its age {@link E_NEWBORN_MY} My (the journal's 2: 2,877 of 4,421
 * such systems, the rest placement misses); else the age is the next roll % the young modulus. Exact before: 16 % of
 * these systems; with it 51-53 %, as the lighter ones' placement allows (young e overall 53 → 75 %). That roll is the
 * Herbig roll (stellarTypes.ts herbigPicked: the same roll, % 100 under 10, from the same birth mass): a picked
 * young system is a newborn Herbig star. Kept here as numbers: stellarTypes.ts imports this file.
 */
export const E_HEAVY_YOUNG_FROM = 1101;
const E_NEWBORN_BELOW = 10;
const E_NEWBORN_MY = 1;
/**
 * That roll is made only in a system under 100 My old, the journal's 200 (its ages under 256 are twice the real one),
 * and by every young-path one of a living boxel; in a dead one no system makes it (stellarLiving.ts). With this limit 99.8 % of 16,600 calm heavy stars scanned have the temperature told,
 * against 89 % without: at 198 all read the later roll, at 200 all the earlier (docs/perf/1.4.10/metal-e/edge_probe.py).
 */
const E_HEAVY_ROLL_UNDER_JOURNAL_MY = 200;
/** The same limit as the dice have it: a system under it is very young, and bare (systemAgeClass.ts). */
export const VERY_YOUNG_BELOW_MY = 100;

/** Whether a mass code e boxel's age window is a dead boxel's; not when nothing is known of it. */
export const deadWindow = (window: AgeWindow | null | undefined, windows: AgeWindows | null | undefined): boolean =>
  window ? window.width >= 4000 : windows?.kind === "wide";

/**
 * How much of the ages a path-A (`old` false) or old system can have lies under `limit` My: over every base of its
 * boxel's settled `window`, else of the `windows` left, each base counting once. Null with neither.
 */
export function ageShareUnder(
  limit: number,
  old: boolean,
  rolls: readonly number[],
  window: AgeWindow | null,
  windows: AgeWindows | null,
): number | null {
  const ranges = window ? window.bases.map((b) => [window.width, b, b] as const) : (windows?.ranges ?? []);
  let all = 0;
  let under = 0;
  for (const [width, low, high] of ranges) {
    // The first base whose age reaches the limit (as in stageCounts).
    const first = (old ? Math.ceil((limit * 2048) / 2867) : limit) - ((old ? rolls[3]! : rolls[2]!) % width);
    all += high - low + 1;
    under += Math.min(high - low + 1, Math.max(0, first - low));
  }
  return all ? under / all : null;
}

/**
 * A young star born under this (1/256 solar masses; its young modulus is over about 13,200 My) does not take its age
 * from the young roll (research-edastro-01122026, "the replaced star's age"; young_light.ts): mass code d
 * stars born 228-235 match {@link systemAges}' young rule 0 % of the time against 86-87 % from 240 up (24,735 systems
 * of the EDDN year), and so do replaced small stars under it (0 of 23,290). Their ages are mostly 100-1,200 My, by a
 * rule not found. {@link systemAges} still gives them the young rule's age (their stage is "main" either way).
 */
export const YOUNG_RULE_FROM_MASS = 238;

/**
 * The age (My, before the journal's "+ v % 256") of a young-path mass code d system whose arrival star is replaced by
 * a small one (the boxel replaces its stars; replacementWitness (stellarReplaced.ts)): the small star's own young age, the roll
 * after its mass roll % the small star's young modulus. Measured on the EDDN year's replaced arrival stars
 * (replaced_young2.py): 97.7-99.3 % exact per mass bin for small stars of {@link YOUNG_RULE_FROM_MASS} and up; under
 * it the rule is not known: null. A replaced star of path A or old takes the system's own age from its window
 * (31,000 of 31,000), so only the young path differs. Null for another mass code or path.
 */
export function replacedYoungAge(address: bigint, code: MassCode, after: number): number | null {
  if (code !== "d" || !Number.isInteger(after) || after < 0) return null;
  const v = systemRolls(address, rollsNeeded(after));
  if (agePathOfRolls(v) !== "young") return null;
  const small = SMALL_STAR_MASS[0] + (v[after + 1]! % SMALL_STAR_MASS[1]);
  if (small < YOUNG_RULE_FROM_MASS) return null;
  return v[after + 2]! % youngModulus("d", small)!;
}

/**
 * The age of the system at `address`, My, for each base its boxel's window may have (`window`, from
 * {@link boxelAgeWindowFrom}): one age per base. A young system of mass code d or e has its age on its own dice
 * (`after`: where they stand once it is placed) and needs no window. Empty when the age cannot be told: no window,
 * or a mass code whose stars outlast every age (b, c) so that the age says nothing here. `dead`: a mass code e boxel
 * that makes no Herbig roll ({@link deadWindow}).
 */
export function systemAges(address: bigint, code: MassCode, after: number, window?: AgeWindow | null, dead = false): number[] {
  if (!Number.isInteger(after) || after < 0) return [];
  // An old system's age reads roll 3 whatever `after` is (callers that only want the stage pass 0).
  return systemAgesFrom(systemRolls(address, rollsNeeded(after)), code, after, window, dead);
}

/** How many of a system's rolls its star and age read once it is placed at `after`. */
const rollsNeeded = (after: number): number => after + 4;

/** {@link systemAges} from the system's rolls (at least {@link rollsNeeded}), worked out once by the caller. */
function systemAgesFrom(
  v: readonly number[],
  code: MassCode,
  after: number,
  window?: AgeWindow | null,
  dead = false,
): number[] {
  const band = MASS_BAND[code];
  if (!band || (code !== "d" && code !== "e") || !Number.isInteger(after) || after < 0) return [];
  const path = agePathOfRolls(v);
  if (path === "young") {
    const birthMass = band[0] + (v[0]! % band[1]);
    const modulus = youngModulus(code, birthMass)!;
    if (code === "e" && birthMass >= E_HEAVY_YOUNG_FROM && !dead) {
      return [v[after + 1]! % 100 < E_NEWBORN_BELOW ? E_NEWBORN_MY : v[after + 2]! % modulus];
    }
    return [v[after + 1]! % modulus];
  }
  if (!window) return [];
  return window.bases.map((base) =>
    path === "a" ? base + (v[2]! % window.width) : oldAgeOf(base + (v[3]! % window.width)),
  );
}

/**
 * A journal age from here on says nothing of the boxel's window: the game holds ages up near 12,800-12,930 My
 * (plan-01122026-queue item 1: of the old systems in boxels whose window path-A readings settle, every one
 * whose age disagrees reads 12,810 My or more, 367 of them; none under it).
 */
const AGE_CLAMPED_FROM = 12800;

/**
 * What one scanned system says about its boxel's age window: the higher of the two ages its journal age
 * (`journalAge`, My: Scan's Age_MY of any of its stars) can stand for (the other is 128 less), the roll the age was
 * made with, and `old` for an old-path system. A path-A system's age is the base plus that roll modulo the width; an
 * old one's 1.4 times the base plus its roll (plan-01122026-queue item 1: in boxels whose window path-A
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
  const path = agePathOfRolls(v);
  if (path === "young") return null;
  const upper = Math.floor(journalAge / AGE_FOLD) * AGE_FOLD + (journalAge % AGE_FOLD) / 2;
  return path === "a" ? { upper, roll: v[2]! } : { upper, roll: v[3]!, old: true };
}

/** The x an old system's age is made of ({@link oldAgeOf}); null where that multiply skips the age. */
function unscaledAge(age: number): number | null {
  const x = Math.ceil((age * 2048) / 2867);
  for (const c of [x - 1, x, x + 1]) if (c >= 0 && oldAgeOf(c) === age) return c;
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
  /** The dice the class was read off, for how sure it is (shared/stellarClassOdds.ts). */
  dice: StarDice;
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

/**
 * The star's own rolls: birth mass, the temperature before the boxel's factor (and `base`, the one its birth mass has
 * at a roll of 1), and whether its path is a calm one.
 */
export interface StarDice {
  birthMass: number;
  temperature: number;
  base: number;
  calm: boolean;
}
/**
 * `journalAge`: the system's age as the journal gives it, when a scan has; it settles a heavy mass code e star's roll,
 * a calm one's. `dead`: its boxel makes no Herbig roll ({@link deadWindow}), which settles a young one's.
 */
export function starDice(address: bigint, code: MassCode, after: number, journalAge?: number, dead = false): StarDice | null {
  if (!MASS_BAND[code] || !Number.isInteger(after) || after < 0) return null;
  return starDiceFrom(systemRolls(address, rollsNeeded(after)), code, after, journalAge, dead);
}

/** {@link starDice} from the system's rolls (at least {@link rollsNeeded}), worked out once by the caller. */
function starDiceFrom(
  v: readonly number[],
  code: MassCode,
  after: number,
  journalAge?: number,
  dead = false,
): StarDice | null {
  const band = MASS_BAND[code];
  if (!band || !Number.isInteger(after) || after < 0) return null;
  const birthMass = band[0] + (v[0]! % band[1]);
  const base =
    code === "e"
      ? E_SOL_KELVIN * (birthMass / 256) ** E_KELVIN_POWER
      : BASE_TEMPERATURE[birthMass - BASE_TEMPERATURE_FIRST_MASS];
  if (base == null) return null;
  // A young system of mass code d and up rolls once more first (its age), and a mass code e star born heavy enough for
  // a Herbig one rolls for that before either (E_HEAVY_YOUNG_FROM) while its system is young enough. With no age given
  // a calm one is read as that young: 88 % of the scanned ones still themselves are, and such a star is a B star by
  // either roll. Some young-path stars of any mass code read a later roll that is not worked out
  // (shared/stellarClassOdds.ts), so they make poorer witnesses.
  const young = agePathOfRolls(v) === "young";
  const herbigRoll =
    code === "e" &&
    birthMass >= E_HEAVY_YOUNG_FROM &&
    !dead &&
    (young || journalAge == null || journalAge < E_HEAVY_ROLL_UNDER_JOURNAL_MY);
  const late = (young && MASS_CODE_LETTERS.indexOf(code) >= 3 ? 1 : 0) + (herbigRoll ? 1 : 0);
  const factor = 0.9 + (v[after + 1 + late]! % FACTOR_SPAN) / FACTOR_UNIT;
  return { birthMass, temperature: base * factor, base, calm: !young };
}

/**
 * The arrival star of the system at `address`. `after`: where the system's dice stand once it is placed
 * (shared/stellarPlacement.ts `predictBoxelPlacement`). `boxelFactor`: the boxel's temperature factor when a
 * scanned star has shown it. `window`: the boxel's age window, as far as scans have shown it
 * ({@link boxelAgeWindowFrom}). The stage is told when the age is known and every base left gives the same one.
 * `windows`: with no settled window, the windows the boxel's height and any readings leave ({@link boxelAgeWindows}):
 * the stage most of their ages give, with its `chance` when not all do. Null for a mass code without a rule.
 * `rolls`: the system's rolls when the caller already has them (`systemRolls(address, n)` with n at least
 * `after + 4`); they are worked out once here otherwise.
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
 * `after + 4` of them): for loops over whole boxels that never build the address as a BigInt.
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
  // A calm mass code e star past 100 My reads its temperature one roll earlier: by the likelier of its ages.
  const dead = code === "e" && deadWindow(window, windows);
  const path = agePathOfRolls(v);
  const younger = code === "e" && path !== "young" ? ageShareUnder(VERY_YOUNG_BELOW_MY, path === "old", v, window, windows) : null;
  const dice = starDiceFrom(v, code, after, younger != null && younger < 0.5 ? E_HEAVY_ROLL_UNDER_JOURNAL_MY : undefined, dead);
  if (!dice) return null;
  const temperature = Math.floor(dice.temperature * boxelFactor);
  const star: PredictedStar = {
    cls: mainSequenceClassAt(temperature),
    temperature,
    solarMasses: dice.birthMass / 256,
    dice,
  };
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
    const counts = stageCounts(dice.birthMass, agePathOfRolls(v) === "old", v, windows.ranges);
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
  const stages = new Set(systemAgesFrom(v, code, after, window, deadWindow(window, windows)).map((age) => stageAt(code, dice.birthMass, age)));
  if (stages.size !== 1) return null;
  const [stage] = stages;
  return { aged: dice.calm ? "base" : "dice", ...(stage !== "main" ? { stage } : {}) };
}

/** A small star in another's place has 25 to 280 in 1/256 solar masses, on the roll after the placement but one. */
export const SMALL_STAR_MASS = [25, 256] as const;
