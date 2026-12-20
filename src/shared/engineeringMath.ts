/**
 * A module's values under a blueprint grade and an experimental, worked out as EDSY does (the build editor, owner
 * 2026-12-20: "edit it live somewhere and see how things would change"). EDSY's rules (edsy.js, taleden/EDSY
 * @9b93daf98cd4; the attribute table's flags are in shipstats.json `rules`):
 *  - a grade's modifier for an attribute: its drawback (the change that makes the module worse) is the grade's full
 *    value; its gain is the previous grade's value plus `roll` of the way to this grade's (G1: from the value G1 is
 *    short of G2 by, below G1);
 *  - percentages are divided by 100; attributes with `modmod` (resistances, boosts) by modmod, and change
 *    (1 + value / modmod); `modadd` ones are added, `modset` ones replaced;
 *  - the blueprint's and the experimental's modifiers combine (1 + a)(1 + b) - 1 (added for modadd, the blueprint's
 *    for modset);
 *  - the result is clamped to the attribute's min / max and rounded to its step.
 * Checked against the journal's values of the owner's engineered modules (tests/engineeringMath.test.ts).
 */
import type { EngModifier } from "./engineeringState";
import type { ShipStatsData } from "./shipStats";

export interface AttrRule {
  modmod?: number;
  modadd?: number;
  modset?: number;
  min?: number;
  max?: number;
  step?: number;
  bad?: number;
  default?: number;
}

export interface EngTables {
  blueprints: Record<string, { grades: { mods?: Record<string, number> }[] }>;
  effects: Record<string, { mods?: Record<string, number> }>;
}

export interface EngChoice {
  blueprint: string;
  level: number;
  /** How far into its grade the roll got, 0..1 (the journal's Quality). */
  quality: number;
  effect: string | null;
}

const divisor = (r: AttrRule): number => r.modmod || (r.modadd || r.modset ? 1 : 100);

/** A grade's modifier for one attribute (EDSY getBlueprintGradeRollAttrModifier). */
export function gradeModifier(rule: AttrRule, perGrade: readonly (number | undefined)[], grade: number, roll: number): number | null {
  const g = Math.min(Math.max(grade, 1), perGrade.length);
  const hi = perGrade[g - 1];
  if (hi == null || hi === 0) return null;
  const next = perGrade[1];
  const lo = g > 1 ? (perGrade[g - 2] ?? 0) : next != null ? hi - (next - hi) : 0;
  const r = Math.min(Math.max(roll, 0), 1);
  // The drawback is always the full value: a negative change on a good attribute, a positive one on a bad attribute.
  const drawback = hi < 0 === !rule.bad;
  return (drawback ? hi : lo + r * (hi - lo)) / divisor(rule);
}

/** An experimental's modifier for one attribute. */
export function effectModifier(rule: AttrRule, pct: number): number {
  return pct / (rule.modset || rule.modadd ? 1 : rule.modmod || 100);
}

export function sumModifiers(rule: AttrRule, a: number | null, b: number | null): number | null {
  if (!a || !b) return b || a || null;
  if (rule.modset) return b;
  if (rule.modadd) return a + b;
  return (1 + a) * (1 + b) - 1;
}

/** A value with a modifier applied (EDSY getAttrValue). */
export function applyModifier(rule: AttrRule, value: number, mod: number): number {
  let v: number;
  if (rule.modset) v = mod;
  else if (rule.modadd) v = value + mod;
  else if (rule.modmod) v = ((1 + value / rule.modmod) * (1 + mod) - 1) * rule.modmod;
  else v = value * (1 + mod);
  if (rule.step) v = Math.round(v / rule.step) * rule.step;
  if (rule.min != null) v = Math.max(v, rule.min);
  if (rule.max != null) v = Math.min(v, rule.max);
  return v;
}

/** Each attribute's first label in the stats data, made once per data (engineeredModifiers runs for every module). */
const labelCache = new WeakMap<ShipStatsData, Map<string, string>>();
function labelsByAttr(stats: ShipStatsData): Map<string, string> {
  let m = labelCache.get(stats);
  if (!m) {
    m = new Map<string, string>();
    for (const [label, attr] of Object.entries(stats.labels)) if (attr && !m.has(attr)) m.set(attr, label);
    labelCache.set(stats, m);
  }
  return m;
}

/**
 * The module's values that the blueprint and experimental change, as the journal's modifiers (label, value, the
 * module's own value): what the combat numbers and the side by side read. Empty when nothing is known for it.
 */
export function engineeredModifiers(stats: ShipStatsData, tables: EngTables, item: string, choice: EngChoice): EngModifier[] {
  const key = item.toLowerCase();
  const base = stats.armour[key] ?? stats.modules[key];
  const rules = stats.rules ?? {};
  if (!base) return [];
  const bp = tables.blueprints[choice.blueprint];
  const fx = choice.effect ? tables.effects[choice.effect] : null;
  const attrs = new Set<string>([...(bp?.grades.flatMap((g) => Object.keys(g.mods ?? {})) ?? []), ...Object.keys(fx?.mods ?? {})]);
  const labelOf = labelsByAttr(stats);
  const out: EngModifier[] = [];
  for (const attr of attrs) {
    const rule = rules[attr] ?? {};
    const was = typeof base[attr] === "number" ? (base[attr] as number) : (rule.default ?? null);
    if (was == null || (was === 0 && !rule.modmod && !rule.modadd && !rule.modset)) continue;
    const g = bp ? gradeModifier(rule, bp.grades.map((x) => x.mods?.[attr]), choice.level, choice.quality) : null;
    const e = fx?.mods?.[attr] != null ? effectModifier(rule, fx.mods[attr]!) : null;
    const mod = sumModifiers(rule, e, g);
    if (!mod) continue;
    const label = labelOf.get(attr);
    if (!label) continue;
    const value = applyModifier(rule, was, mod);
    out.push({ label, value, original: was, lessIsGood: !!rule.bad });
  }
  return out;
}
