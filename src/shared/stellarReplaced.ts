/**
 * Boxels that replace their stars by small ones (split out of shared/stellarClass.ts, docs/plan-1.4.5.md §3: the file
 * was back over 800 lines). By the boxel's place, near Sol and the galaxy's centre ({@link replacedShare}); read off
 * one of his scans in the boxel ({@link replacementWitness}); and the boxel's verdict from its witnesses
 * ({@link boxelReplacement}). The rule itself is described in shared/stellarClass.ts.
 */
import type { MassCode } from "./boxelAdvice.js";
import type { Vec3 } from "./boxelOrder.js";
import { systemRolls } from "./stellarPlacement.js";
import { MAIN_SEQUENCE, NEUTRON_FROM_MASS, SMALL_STAR_MASS, starDice, type ArrivalStarScan } from "./stellarClass.js";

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
