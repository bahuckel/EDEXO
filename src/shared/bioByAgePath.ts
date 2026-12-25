/**
 * The path a system's age takes and its arrival star's birth mass, off its own dice, and the chance of biology that
 * goes with them (server/systemHolds.ts has the chances).
 *
 * A system's dice (shared/stellarPlacement.ts `systemRolls`) say how its age is made (shared/stellarClass.ts
 * `agePathOf`): roll 1 % 100 up to 50 is path A (the age from the boxel's window), else roll 2 % 100 under 75 is a
 * young system and 75 and up an old one; and roll 0 gives the arrival star's birth mass (stellarClass `MASS_BAND`).
 * Both go with what the system holds, beyond what its main star's class says: in mass code e a young system holds
 * biology almost twice as often as a path-A one; in b a star born light has a terraformable world less than half as
 * often as one born heavy. Mass code a reads its dice one roll later (its placement, and its arrival star's mass, do
 * too); its birth-mass rule is not settled, so a goes by path alone. Not read for f to h.
 */
import type { MassCode } from "./boxelAdvice.js";
import { agePathOfRolls, systemRolls } from "./stellarPlacement.js";

export type AgePathName = "A" | "young" | "old";
export type BirthMassThird = "light" | "middle" | "heavy";

/** Birth mass band (1/256 solar masses: first value, how many) and the two edges between its thirds. */
const THIRDS: Partial<Record<MassCode, { band: readonly [number, number]; edges: readonly [number, number] } | null>> = {
  a: null,
  b: { band: [51, 64], edges: [72, 93] },
  c: { band: [115, 115], edges: [156, 195] },
  d: { band: [230, 230], edges: [317, 398] },
  e: { band: [460, 1100], edges: [875, 1257] },
};

export interface BioOdds {
  /** Share of such systems with a body that carries biology. */
  chance: number;
  /** Absent for mass codes f to h, whose paths are not told apart. */
  path?: AgePathName;
  /** The arrival star's birth mass, in thirds of its mass code (absent for mass code a). */
  third?: BirthMassThird;
  /** The same share for every system of the mass code. */
  average: number;
  /** Sharpened by the boxel's systems he scanned whole (`sharpenBioByBoxel`): how many, and the change. */
  boxel?: { systems: number; change: number };
}

/**
 * Biology is partly a boxel's own, beyond the star, the metallicity and the dice: the boxel's other systems' mean
 * departure from their own chances, shrunk by n / (n + k). Measured on the EDDN year's systems scanned whole, one
 * boxel in four of b to e: with the metallicity known there is little left (k 64), and a smaller k makes it worse than
 * leaving the boxel out (d: error 0.2006 alone, 0.2025 with k 8, 0.2001 with k 64); in e a little more (k 32).
 */
export const BIO_SHARPEN_K: Partial<Record<MassCode, number>> = { e: 32 };
const BIO_SHARPEN_K_ELSE = 64;
/** `o` moved by the boxel's known systems (their odds and whether they hold biology); as it was with none. */
export function sharpenBioByBoxel(code: MassCode, o: BioOdds, known: readonly { chance: number; hasBio: boolean }[]): BioOdds {
  if (!known.length) return o;
  const k = BIO_SHARPEN_K[code] ?? BIO_SHARPEN_K_ELSE;
  const n = known.length;
  const change = ((n / (n + k)) * known.reduce((t, x) => t + ((x.hasBio ? 1 : 0) - x.chance), 0)) / n;
  const chance = Math.min(0.99, Math.max(0.002, o.chance + change));
  return { ...o, chance: Math.round(chance * 10000) / 10000, boxel: { systems: n, change: Math.round(change * 10000) / 10000 } };
}

/** The path a system's age takes, from its address. */
export function agePathName(code: MassCode, address: bigint): AgePathName {
  const path = agePathOfRolls(systemRolls(address, 4), code === "a" ? 1 : 0);
  return path === "a" ? "A" : path;
}

/** A system's age path, and its star's birth mass in thirds of the mass code (a: no third); null for f to h. */
export function birthMassThird(code: MassCode, address: bigint): { path: AgePathName; third?: BirthMassThird } | null {
  const t = THIRDS[code];
  if (t === undefined) return null;
  const path = agePathName(code, address);
  if (!t) return { path };
  const mass = t.band[0] + (systemRolls(address, 1)[0]! % t.band[1]);
  return { path, third: mass < t.edges[0] ? "light" : mass < t.edges[1] ? "middle" : "heavy" };
}
