/**
 * How often a predicted arrival star can be scooped (docs/plan-01122026-queue.md item 2, the scoop mark): O, B, A, F,
 * G, K and M stars, their giants included (shared/stellarClass.ts `scoopableStarType`). Read off what the prediction
 * already says, with shares measured by the app's own check on the EDDN year's scanned arrival stars (b 3,000 boxels,
 * c 3,000, d 4,000, e 6,000, f to h 2,000 each; docs/perf/procgen-sample-01122026/scoop_table.py, fitted on half the
 * boxels and judged on the other):
 * - a class with no stage: the star is scoopable while it is itself (`alive`) unless its class is L, and some of the
 *   rest are too (a giant, a small star in its place, a class told wrong) — {@link REST};
 * - a stage or a type with odds, mass codes d to h: the share measured for that answer ({@link ANSWER_SCOOP}): f's
 *   and g's O / B answers are scoopable 80 % of the time, h's Wolf-Rayets 29 %, its black holes 5 %;
 * - mass codes b and c with T Tauri odds: what the odds leave besides T Tauri stars (it follows the distance from
 *   Sol);
 * - mass code a's "not scoopable" mark: what it leaves.
 * The app's own check, fitted on half the boxels and judged on the other: stars shown as scoopable (90 % and more)
 * were scoopable 98.0 % (b) to 99.5 % (c, e) of the time; "not scoopable" (under 10 %) 0.1 % (d, f) to 6.0 % (g).
 * Re-measured the night of 2026-12-01 with samples whose boxel names were read right (a boxel numbered 0 has no
 * hyphen; an earlier pattern misread every h boxel and some of the others).
 */
import type { PredictedStarDTO } from "./boxel.js";
import type { MassCode } from "./boxelAdvice.js";

/** Star type keys (shared/galaxyTraits.ts STAR_CLASSES) of stars that cannot be scooped. */
const NOT_SCOOPABLE_KEYS: ReadonlySet<string> = new Set(["L", "T", "Y", "TTS", "AeBe", "W", "C", "D", "N", "H"]);

/** A class with no stage: how many of the stars that are not themselves can be scooped all the same. */
const REST: Partial<Record<MassCode, { aged: number; unaged: number }>> = {
  b: { aged: 0.51, unaged: 0.51 },
  c: { aged: 0.86, unaged: 0.86 },
  d: { aged: 0.41, unaged: 0.02 },
  e: { aged: 0.92, unaged: 0.01 },
};

/** A stage or a type with odds: the share scoopable, by the stage ("" for a class with odds), as measured. */
const ANSWER_SCOOP: Partial<Record<MassCode, Readonly<Record<string, number>>>> = {
  d: { neutron: 0, whiteDwarf: 0.01, small: 0.91, giant: 0.61 },
  e: { collapsed: 0.01, giant: 0.43, tTauri: 0.11, herbig: 0.08 },
  f: { "": 0.8, blackHole: 0, herbig: 0, tTauri: 0 },
  g: { "": 0.8, blackHole: 0.07, herbig: 0.01, tTauri: 0.35 },
  h: { "": 0.99, blackHole: 0.05, herbig: 0.2, tTauri: 0.5, wolfRayet: 0.29 },
};
/** A stage no table has: a small star in its place is a K or M dwarf most often, a giant half the time scoopable. */
const OTHER_STAGE: Readonly<Record<string, number>> = { small: 0.91, giant: 0.5 };
/** Classes that can be scooped; mass code b's lightest stars are L dwarfs, which cannot. */
const SCOOPABLE_CLASS = /^[OBAFGKM]$/;
/**
 * A young b star of class L, shown with T Tauri odds: a third of them are scoopable all the same (M stars: the class
 * of these light young stars is told wrong more often; 25 of 76).
 */
const YOUNG_L_SCOOP = 0.33;

/** The share of such stars that can be scooped, 0 to 1; null where nothing says (no rule for the mass code). */
export function scoopShare(code: MassCode, p: PredictedStarDTO): number | null {
  if (p.noScoop) return 1 - p.right;
  if (p.stage || p.odds?.length) {
    const measured = ANSWER_SCOOP[code]?.[p.stage ?? ""];
    if (measured != null) return measured;
  }
  const brown = !SCOOPABLE_CLASS.test(p.cls);
  if (p.odds?.length)
    return brown ? YOUNG_L_SCOOP : 1 - p.odds.reduce((t, o) => t + (NOT_SCOOPABLE_KEYS.has(o.key) ? o.share : 0), 0);
  if (p.stage) return OTHER_STAGE[p.stage] ?? 0;
  const rest = REST[code];
  if (!rest) return null;
  // Still itself it is scoopable unless its class is L (b: 1.5 % of 205 such stars were); of the rest, some are.
  const alive = p.alive ?? 1;
  return (brown ? 0 : alive) + (1 - alive) * (p.aged ? rest.aged : rest.unaged);
}

/** The prediction with its {@link scoopShare} (two decimals), or as it was where none is told. */
export function withScoop(code: MassCode, star: PredictedStarDTO | null): PredictedStarDTO | null {
  if (!star) return null;
  const share = scoopShare(code, star);
  return share == null ? star : { ...star, scoop: Math.round(Math.min(1, Math.max(0, share)) * 100) / 100 };
}

/** From here a star is marked scoopable, under {@link SCOOP_NOT} not scoopable, between them maybe. */
export const SCOOP_SURE = 0.9;
export const SCOOP_NOT = 0.1;
