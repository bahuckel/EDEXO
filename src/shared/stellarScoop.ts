/**
 * What a scanned or predicted arrival star says beside its class (split out of shared/stellarClass.ts,
 * plan-1.4.5 §3): the mass code a "not scoopable" mark, whether a scanned star can be scooped, the scan as the
 * predictor reads it, and the boxel's temperature factor read off his scans.
 */
import { type MassCode } from "./boxelAdvice.js";
import { boxelFrame, systemRolls } from "./stellarPlacement.js";
import { E_HEAVY_YOUNG_FROM, FACTOR_MAX, FACTOR_MIN, MAIN_SEQUENCE, starDice, windowKindAt } from "./stellarClass.js";

/**
 * Mass code a's arrival star is a brown dwarf (L, T, Y) or a T Tauri star, and an M dwarf for only about one system
 * in twenty: none of them scoopable but the M. Which class it is the address does not tell: the boxel has a mass
 * budget, spent in system order, that cuts the birth mass of its later systems (boxel-star-placement-23112026
 * §3n "W found"). But a star born under 41/256 solar masses is never cut to an M one, so the mark below says "not
 * scoopable" (owner, 2026-11-29: "only the not scoopable mark"). The shares: the lower of Spansh's 3.3 million mass
 * code a main stars and the EDDN year's 499,000 arrival stars (docs/perf/ggg-study-23112026/forge_bd14.py). Born
 * 46 and over, a quarter to two fifths are M dwarfs: no mark.
 */
export const NO_SCOOP_BELOW = 41;
export const NO_SCOOP_LIKELY_BELOW = 46;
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

/** Whether the boxel of the system at `address` lies past 1,024 ly from the galaxy's plane. */
function highBoxel(address: bigint): boolean {
  const f = boxelFrame(address);
  return f != null && windowKindAt(f.origin[1] + f.cubeLy / 2) === "wide";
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

/** The mass codes whose stars' class the boxel's factor sharpens; e's is as right without it. */
export const SHARPENED_CODES: readonly MassCode[] = ["b", "c", "d"];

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
  /** Any code the temperature rule covers (the boxel's metallicity, b to e), not only the ones whose class it sharpens. */
  forMetal = false,
): { ratio: number; calm: boolean } | null {
  if (!forMetal && !SHARPENED_CODES.includes(code)) return null;
  if (!(MAIN_SEQUENCE as readonly string[]).includes(scan.starType)) return null;
  const dice = starDice(address, code, after, scan.age);
  if (!dice || Math.round(scan.stellarMass * 256) !== dice.birthMass) return null;
  const ratios = [scan.temperature / dice.temperature];
  // Which roll a heavy young mass code e star reads goes by its boxel being a living one, which height alone tells only
  // near the galaxy's plane (stellarLiving.ts). Past that both are tried, and the star counts where only one fits.
  if (code === "e" && !dice.calm && dice.birthMass >= E_HEAVY_YOUNG_FROM && highBoxel(address))
    ratios.push(scan.temperature / starDice(address, code, after, scan.age, true)!.temperature);
  const fits = ratios.filter((ratio) => ratio >= FACTOR_MIN && ratio <= FACTOR_MAX);
  return fits.length === 1 ? { ratio: fits[0]!, calm: dice.calm } : null;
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
