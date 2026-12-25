/**
 * Which class a star born with these dice has while it is still itself, how sure that is, and its digit ("G2").
 *
 * The dice give a temperature (shared/stellarClass.ts `starDice`); the real one is that times the boxel's own factor.
 * How far the two lie apart was measured on 878,000 arrival stars of the EDDN year (one boxel in twelve, whole
 * boxels): with the factor known, 99 % lie within 0.25 % of it; with it not known the factor itself is spread, and
 * the more so the farther the boxel is from the galaxy's centre. So a star's class is as sure as its temperature is far
 * from a class limit: the class told is the one with the largest share of where the real temperature can lie.
 *
 * And some stars read their temperature off another roll, which is not worked out: hardly any calm one, but of the young
 * ones about half near Sol, falling to one in 250 beyond 10,000 ly. For those the roll tells nothing: any
 * temperature their birth mass can have is as likely ({@link lostRoll}).
 *
 * The digit is the class's kelvin range in ten equal parts, 0 the hottest and 9 the coolest (99 % of the scanned A to M
 * stars). B and O stars do not follow it (most B stars read 0 at every temperature), nor do the A stars of mass code e,
 * and L stars were not measured: no digit for those.
 *
 * Judged on 15 later days of EDDN, on systems the year did not have: docs/perf/1.4.10/star-class/.
 */
import type { MassCode } from "./boxelAdvice.js";
import { CLASS_FROM_KELVIN, CLASS_M_FROM_KELVIN, MAIN_SEQUENCE, type StarClass } from "./stellarClass.js";

/** The shares of stars under each step of the tables below; the first and last step are 0 and 1. */
const SHARES = [0, 0.005, 0.02, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 0.98, 0.995, 1] as const;
/** Real temperature over (dice × the boxel's factor), with the factor known. */
const KNOWN_FACTOR = [
  0.99601, 0.99769, 0.99805, 0.99839, 0.99871, 0.99912, 0.99944, 0.99973, 1, 1.00027, 1.00056, 1.00088, 1.00129,
  1.00161, 1.00195, 1.00232, 1.00395,
] as const;
/** Real temperature over the dice's, the factor not known: [up to this many ly from the galaxy's centre, the steps]. */
const OPEN_FACTOR: readonly (readonly [number, readonly number[]])[] = [
  [10000, [0.9536, 0.9818, 0.9929, 0.9953, 0.9968, 0.9986, 0.9998, 1.0007, 1.0015, 1.0022, 1.0029, 1.0037, 1.0048, 1.0058, 1.0075, 1.011, 1.0213]],
  [15000, [0.9535, 0.9679, 0.9798, 0.9846, 0.9951, 0.9983, 1, 1.0012, 1.0022, 1.0031, 1.004, 1.005, 1.0064, 1.0078, 1.0098, 1.0125, 1.0205]],
  [20000, [0.9512, 0.9645, 0.9698, 0.9796, 0.9828, 0.9944, 0.9977, 0.9996, 1.0011, 1.0023, 1.0034, 1.0045, 1.0059, 1.0072, 1.0089, 1.0115, 1.0209]],
  [30000, [0.9505, 0.9582, 0.9666, 0.9778, 0.9803, 0.985, 0.9933, 0.9969, 0.999, 1.0007, 1.0022, 1.0035, 1.005, 1.0062, 1.0078, 1.0102, 1.0208]],
  [Infinity, [0.9505, 0.9577, 0.9657, 0.9721, 0.9792, 0.9824, 0.987, 0.9936, 0.9968, 0.9989, 1.0008, 1.0024, 1.0041, 1.0052, 1.0067, 1.0092, 1.0182]],
];
/**
 * The share of young stars whose temperature is on another roll: [up to this many ly from Sol, mass codes b and c, d].
 * Read off the ones outside every factor's reach (0.95 to 1.02); a third of the rest fall inside it by chance.
 */
const YOUNG_LOST: readonly (readonly [number, number, number])[] = [
  [1000, 0.5, 0.56],
  [2000, 0.33, 0.39],
  [5000, 0.12, 0.16],
  [10000, 0.1, 0.11],
  [Infinity, 0.004, 0.005],
];
/** The same for the calm ones (path A and old), and for mass code e's young ones, wherever they are. */
const CALM_LOST = 0.003;
const E_YOUNG_LOST = 0.04;

/** Where a star's boxel is, for what is not known of it. */
export interface ClassPlace {
  /** The boxel's temperature factor (its metallicity), null when nothing shows it. */
  factor: number | null;
  fromCentreLy: number;
  fromSolLy: number;
}
/** The dice of a star, as `starDice` reads them: its temperature and the one its birth mass has at roll 1. */
export interface ClassDice {
  temperature: number;
  base: number;
  calm: boolean;
}
export interface ClassOdds {
  cls: StarClass;
  /** How often that class is right, of the stars still themselves. */
  right: number;
  /** The likeliest digit of that class and how often class and digit are both right; absent where no digit is told. */
  digit?: number;
  digitRight?: number;
}

function lostRoll(code: MassCode, calm: boolean, fromSolLy: number): number {
  if (calm) return CALM_LOST;
  if (code === "e") return E_YOUNG_LOST;
  const row = YOUNG_LOST.find(([upTo]) => fromSolLy <= upTo)!;
  return code === "d" ? row[2] : row[1];
}

/** The share of `steps` (one ratio per {@link SHARES}) under `ratio`. */
function shareUnder(steps: readonly number[], ratio: number): number {
  if (ratio <= steps[0]!) return 0;
  for (let i = 1; i < steps.length; i++) {
    const hi = steps[i]!;
    if (ratio >= hi) continue;
    const lo = steps[i - 1]!;
    return SHARES[i - 1]! + ((SHARES[i]! - SHARES[i - 1]!) * (ratio - lo)) / (hi - lo);
  }
  return 1;
}

/** The kelvin each class starts at, L first, and the end of the last. */
const LIMITS = [0, CLASS_M_FROM_KELVIN, ...CLASS_FROM_KELVIN, Infinity] as const;
const CLASSES: readonly StarClass[] = ["L", ...MAIN_SEQUENCE];
const WITH_DIGIT: ReadonlySet<StarClass> = new Set(["M", "K", "G", "F", "A"]);

export function classOdds(code: MassCode, dice: ClassDice, place: ClassPlace): ClassOdds {
  const steps =
    place.factor != null ? KNOWN_FACTOR : OPEN_FACTOR.find(([upTo]) => place.fromCentreLy <= upTo)![1];
  const factor = place.factor ?? 1;
  const lost = lostRoll(code, dice.calm, place.fromSolLy);
  // The share of such stars cooler than `kelvin`: by the star's own roll, or by any roll where that is another one.
  const under = (kelvin: number): number => {
    if (kelvin <= 0) return 0;
    if (kelvin === Infinity) return 1;
    const own = shareUnder(steps, kelvin / (dice.temperature * factor));
    const any = Math.min(1, Math.max(0, (kelvin / (dice.base * factor) - 0.9) / 0.2));
    return (1 - lost) * own + lost * any;
  };
  let best = 0;
  let right = -1;
  let below = 0;
  for (let i = 0; i < CLASSES.length; i++) {
    const upTo = under(LIMITS[i + 1]!);
    if (upTo - below > right) {
      best = i;
      right = upTo - below;
    }
    below = upTo;
  }
  const cls = CLASSES[best]!;
  if (code === "e" || !WITH_DIGIT.has(cls)) return { cls, right };
  const from = LIMITS[best]!;
  const tenth = (LIMITS[best + 1]! - from) / 10;
  let digit = 9;
  let digitRight = -1;
  below = under(from);
  for (let d = 9; d >= 0; d--) {
    const upTo = under(from + tenth * (10 - d));
    if (upTo - below > digitRight) {
      digit = d;
      digitRight = upTo - below;
    }
    below = upTo;
  }
  return { cls, right, digit, digitRight };
}
