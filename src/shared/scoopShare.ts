/**
 * How often a predicted arrival star can be scooped (docs/plan-01122026-queue.md item 2, the scoop mark): O, B, A, F,
 * G, K and M stars, their giants included (shared/stellarClass.ts `scoopableStarType`). Read off what the prediction
 * already says, with shares measured by the app's own check on the EDDN year's scanned arrival stars (b 3,000 boxels,
 * c 3,000, d 4,000, e 6,000, f to h 2,000 each; docs/perf/procgen-sample-01122026/scoop_table.py, fitted on half the
 * boxels and judged on the other):
 * - a class with no stage: the star is scoopable while it is itself (`alive`) unless its class is L, and some of the
 *   rest are too (a giant, a small star in its place, a class told wrong) — {@link REST};
 * - a stage or a type with odds, mass codes d to h: the share measured for that answer ({@link ANSWER_SCOOP}); the
 *   odds of f to h promise more than their stars give (f's O / B answers 73 % scoopable, h's 29 %);
 * - mass codes b and c with T Tauri odds: what the odds leave besides T Tauri stars (it follows the distance from
 *   Sol);
 * - mass code a's "not scoopable" mark: what it leaves.
 * The app's own check, all seven mass codes: stars shown as scoopable (90 % and more) were scoopable for 99.0 % (98.7
 * % in d to 99.3 % in e), shown 98.5 %; "not scoopable" (under 10 %) for 2.2 % (0.1 % in d to 4.8 % in g), shown
 * 2.5 %; the ones between for 51.4 %, shown 51.5 %.
 */
import type { PredictedStarDTO } from "./boxel.js";
import type { MassCode } from "./boxelAdvice.js";

/** Star type keys (shared/galaxyTraits.ts STAR_CLASSES) of stars that cannot be scooped. */
const NOT_SCOOPABLE_KEYS: ReadonlySet<string> = new Set(["L", "T", "Y", "TTS", "AeBe", "W", "C", "D", "N", "H"]);

/** A class with no stage: how many of the stars that are not themselves can be scooped all the same. */
const REST: Partial<Record<MassCode, { aged: number; unaged: number }>> = {
  b: { aged: 0.5, unaged: 0.5 },
  c: { aged: 0.85, unaged: 0.85 },
  d: { aged: 0.38, unaged: 0.15 },
  e: { aged: 0.93, unaged: 0.06 },
};

/** A stage or a type with odds: the share scoopable, by the stage ("" for a class with odds), as measured. */
const ANSWER_SCOOP: Partial<Record<MassCode, Readonly<Record<string, number>>>> = {
  d: { neutron: 0, whiteDwarf: 0.01, small: 0.91, giant: 0.62 },
  e: { collapsed: 0.01, giant: 0.44, tTauri: 0.09, herbig: 0.09 },
  f: { "": 0.73, blackHole: 0.03, herbig: 0.03, tTauri: 0.05 },
  g: { "": 0.54, blackHole: 0.18, herbig: 0.05, tTauri: 0.47 },
  h: { "": 0.29, blackHole: 0.14, herbig: 0.29, tTauri: 0.24, wolfRayet: 0.24 },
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
