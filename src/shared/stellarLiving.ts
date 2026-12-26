/**
 * Mass code e: whether a boxel is a living or a dead one. A living boxel's age window is 59 or 60 My wide with a base of
 * 0 to 60, so its stars are the ones the systems were born with; a dead one's is 4,000 wide from 250 up, so its heavy
 * stars are gone, all but the young systems' own. Under 1,024 ly from the galaxy's plane (stellarClass.ts windowKindAt)
 * every boxel is a living one; past it {@link E_DEAD_SHARE} are dead, at every height alike.
 *
 * The Herbig roll is made in living boxels only, by every young system and by the others under 100 My old: in a dead one
 * a heavy young star reads its age and its temperature one roll earlier and is never a Herbig star.
 *
 * Any calm system with a known age tells its boxel's kind (32,029 of 32,055 systems of boxels known nearly whole), and
 * so do most known main stars. Mass code h has the same two kinds (stellarPlacement.ts).
 */
import { isGiantStar, STAR_CLASSES, starClassIndex } from "./galaxyTraits.js";
import { E_HEAVY_YOUNG_FROM, MASS_BAND, windowKindAt, type AgeReading, type WindowKind } from "./stellarClass.js";
import { agePathOfRolls, systemRolls } from "./stellarPlacement.js";

/** Of the boxels past 1,024 ly from the plane, how many are dead (8,357 heavy young stars there, by which roll their age has). */
export const E_DEAD_SHARE = 0.74;

/** A witness that settles it. */
const SURE = 1000;
/**
 * The highest a living boxel's age reading can be ({@link AgeReading.upper}): path A's ages end at 119 My, an old
 * system's at 166 (or 294, its twin); a dead boxel's start at 250 and 350.
 */
const LIVING_UPPER = { a: 128, old: 320 } as const;

/** How many times likelier a calm system's age is in a living boxel than in a dead one. */
export const livingOddsByAge = (r: AgeReading): number => (r.upper < (r.old ? LIVING_UPPER.old : LIVING_UPPER.a) ? SURE : 1 / SURE);

/**
 * How many times likelier the known main star of the system at `address` is in a living boxel than in a dead one; null
 * where it says nothing (a young system's, a small star that may stand in another's place). Counted in 1,748 boxels
 * known nearly whole: a calm star born with 4.3 solar masses and more is itself in 0.5 % of a dead boxel's systems, a
 * lighter one in 4.9 %; an old heavy one is dead in 2.2 % of a living one's.
 */
export function livingOddsByStar(address: bigint, starType: string): number | null {
  const key = STAR_CLASSES[starClassIndex(starType)]?.key;
  if (key === "AeBe") return SURE;
  if (!key || isGiantStar(starType)) return null;
  const v = systemRolls(address, 3);
  const path = agePathOfRolls(v);
  if (path === "young") return null;
  const heavy = MASS_BAND.e![0] + (v[0]! % MASS_BAND.e![1]) >= E_HEAVY_YOUNG_FROM;
  if (key === "N" || key === "H") return path === "old" && heavy ? 1 / 45 : 1 / SURE;
  if (key === "O" || key === "B" || key === "A") return heavy ? 200 : 20;
  return null;
}

/** The chance that a mass code e boxel centred `centreY` ly from the plane is a living one, by what is known of it. */
export function eLivingShare(centreY: number, odds: readonly number[]): number {
  if (windowKindAt(centreY) === "disc") return 1;
  const alive = odds.reduce((a, b) => a * b, (1 - E_DEAD_SHARE) / E_DEAD_SHARE);
  return alive === Infinity ? 1 : alive / (1 + alive);
}

/** The kind of age window that goes with it. */
export const windowKindOfLiving = (living: number): WindowKind => (living >= 0.5 ? "disc" : "wide");
