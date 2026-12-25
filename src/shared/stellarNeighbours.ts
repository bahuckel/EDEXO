/**
 * What the type of a boxel's other stars says of its age window, where nobody's scan gave their age: a dead star is past
 * its giant phase, a giant past its main sequence, an O, B, A or F star still on it. Each star's birth mass and roll
 * are its own (shared/stellarPlacement.ts), and the older the window's base the later the stage of all of them, so each
 * type cuts the bases the window can have to one stretch.
 *
 * Path A and old systems only (a young one's age is its own). A K, G or M star may be the small star in a dead one's
 * place: it says nothing. Mass code d only: in e the ages of the disc's boxels are told already, and the stars of the old
 * zone gained nothing.
 */
import type { MassCode } from "./boxelAdvice.js";
import { isGiantStar, STAR_CLASSES, starClassIndex } from "./galaxyTraits.js";
import { lifeLimits, MASS_BAND, type AgeWindow, type AgeWindows } from "./stellarClass.js";
import { agePathOfRolls, systemRolls } from "./stellarPlacement.js";

/** A star's place in its life: itself, the small star of its last twentieth, a giant, dead. */
type Life = 0 | 1 | 2 | 3;
/** The life a Star type key (shared/galaxyTraits.ts STAR_CLASSES) stands for; none for the types that do not tell. */
const LIFE_OF_KEY: Partial<Record<string, Life>> = { O: 0, B: 0, A: 0, F: 0, C: 2, D: 3, N: 3, H: 3 };
const lifeOf = (starType: string): Life | undefined =>
  isGiantStar(starType) ? 2 : LIFE_OF_KEY[STAR_CLASSES[starClassIndex(starType)]?.key ?? ""];

export interface TypeReading {
  life: Life;
  birthMass: number;
  roll: number;
  old: boolean;
}

/**
 * What the main star of the system at `address` says by its type (the journal's StarType, Spansh's or the index's
 * words); null where it says nothing.
 */
export function typeReading(address: bigint, code: MassCode, starType: string): TypeReading | null {
  const life = code === "d" ? lifeOf(starType) : undefined;
  if (life == null) return null;
  const v = systemRolls(address, 4);
  const path = agePathOfRolls(v);
  if (path === "young") return null;
  const [first, count] = MASS_BAND.d!;
  const old = path === "old";
  return { life, birthMass: first + (v[0]! % count), roll: old ? v[3]! : v[2]!, old };
}

/** The first base of a window `width` wide from which the star has reached `life`. */
function baseOfLife(r: TypeReading, width: number, life: 1 | 2 | 3): number {
  const limit = Math.ceil(lifeLimits(r.birthMass)[life - 1]!);
  // An old system's age is 1.4 times the base plus its roll (stellarPlacement.ts `oldAgeOf`: × 2867 >> 11).
  return (r.old ? Math.ceil((limit * 2048) / 2867) : limit) - (r.roll % width);
}

/** The bases from `low` to `high` of a window `width` wide that every reading fits: one stretch, empty when none does. */
function basesLeft(readings: readonly TypeReading[], width: number, low: number, high: number): readonly [number, number] {
  let from = low;
  let to = high;
  for (const r of readings) {
    if (r.life > 0) from = Math.max(from, baseOfLife(r, width, r.life as 1 | 2 | 3));
    if (r.life < 3) to = Math.min(to, baseOfLife(r, width, (r.life + 1) as 1 | 2 | 3) - 1);
  }
  return [from, to];
}

/**
 * The windows `readings` leave of `windows`: the same ones where they cut nothing off, and where no base fits them all
 * (a boxel the rule does not cover, a star type noted wrong).
 */
export function windowsByTypes(windows: AgeWindows, readings: readonly TypeReading[]): AgeWindows {
  let cut = false;
  const ranges: (readonly [number, number, number])[] = [];
  for (const [width, low, high] of windows.ranges) {
    const [from, to] = basesLeft(readings, width, low, high);
    if (from !== low || to !== high) cut = true;
    if (from <= to) ranges.push([width, from, to]);
  }
  return cut && ranges.length ? { ...windows, ranges, fromScans: true, fromTypes: true } : windows;
}

/** The same for a settled window that may still have two bases: the one they fit, or both as they were. */
export function windowByTypes(window: AgeWindow, readings: readonly TypeReading[]): AgeWindow {
  if (window.bases.length < 2 || !readings.length) return window;
  const bases = window.bases.filter((b) => {
    const [from, to] = basesLeft(readings, window.width, b, b);
    return from <= to;
  });
  return bases.length ? { ...window, bases } : window;
}
