/**
 * The ship page against the EDSY build kept for the ship (shipBuilds.ts; Nimblor 2026-12-19: "have ready now / below
 * top grade use the edsy build as template. Lets say the edsy build has some stuff thats only G3 and your ship is already
 * G3 so it doesnt show under ready now/ below top grade? and if there is some engineering in the EDSY build that hasnt
 * even been started on the ship it shows that as well as points out if something is engineered differently/ higher than
 * in the edsy build? If there is no Build saved its just as it is rn").
 *
 * Each fitted module against the build's module in its slot (planImport planSteps):
 * - the build engineers it, the ship is at that grade: "match" (or "above" past it, same blueprint): nothing left;
 * - the build engineers it, the ship is below it or not started: the next roll toward the build's grade, ready / waits
 *   on an engineer / short, as on the plain page but stopping at the build's grade; with another blueprint on the
 *   module now, the build's blueprint from G1 and the one now named;
 * - another module fitted than the build's: "fit" it first; only the build's experimental left: "effect";
 * - the build leaves it plain but the ship has it engineered: "extra" (shown, not counted).
 * Flagged (owner 2026-12-20): another blueprint on the module than the build's, whatever its grade, and another
 * experimental than the build's (isFlagged). An experimental where the build has none is not.
 * Materials two modules share are counted once, top to bottom, as on the plain page (engData shipStates).
 */
import type { EngModule, EngShip } from "@shared/engineeringState";
import { MODULE_GROUPS, addNeeds, blueprintRolls, coverage, isPreEngineered, moduleGroup, moduleState, type EngData, type EngReply, type ModState } from "./engData";
import { planSteps, type PlanBuild, type PlanStep } from "./planImport";

export function templateStates(data: EngData, reply: EngReply | null, modules: readonly EngModule[], build: PlanBuild, ship: EngShip): Map<string, ModState> {
  const bySlot = new Map(planSteps(data, build, ship).map((s) => [s.slot, s]));
  const rank = (m: EngModule) => {
    const g = moduleGroup(m);
    return g ? MODULE_GROUPS.indexOf(g) : MODULE_GROUPS.length;
  };
  const ordered = modules.map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || a.i - b.i);
  const used: Record<string, number> = {};
  const out = new Map<string, ModState>();
  for (const { m } of ordered) {
    const st = stateAgainst(data, reply, m, bySlot.get(m.slot) ?? null, used);
    if (st.kind === "ready") addNeeds(used, st.need);
    out.set(m.slot, st);
  }
  return out;
}

function stateAgainst(data: EngData, reply: EngReply | null, m: EngModule, step: PlanStep | null, used: Record<string, number>): ModState {
  const e = m.engineering;
  if (!step) {
    // The build leaves this slot plain (or has no module there).
    if (e && !isPreEngineered(e)) return { kind: "extra" };
    const plain = moduleState(data, reply, m);
    return plain.kind === "never" || plain.kind === "pre" ? plain : { kind: "none" };
  }
  if (step.preOnly) return { kind: "pre" };
  if (step.fitFirst) return { kind: "fit", name: step.name };
  if (step.done) return e && e.level > step.to ? { kind: "above", level: e.level, to: step.to } : { kind: "match", to: step.to };
  const gradesLeft = !!step.blueprint && !!step.mtype && (step.to > step.from || step.rest);
  const effectNow = otherEffect(data, m, step);
  if (!gradesLeft) return step.effectToDo ? { kind: "effect", effectName: step.effectName ?? step.effect ?? "?", now: effectNow } : { kind: "match", to: step.to };
  const mtype = step.mtype!;
  const blueprint = step.blueprint!;
  const level = step.from;
  const quality = step.quality;
  const next = step.rest ? level : level + 1;
  const plan = blueprintRolls(data, reply, mtype, blueprint, level, next, quality);
  const alone = coverage(reply, plan.need);
  const cov = coverage(reply, plan.need, used);
  const engineer = plan.engineer?.name ?? null;
  const kind = cov.times < 1 ? "short" : engineer ? "ready" : "locked";
  const differs = e && !isPreEngineered(e) && e.blueprint.toLowerCase() !== blueprint.toLowerCase() ? `${data.blueprints[e.blueprint]?.name ?? e.blueprint} G${e.level}` : null;
  return {
    kind,
    mtype,
    blueprint,
    level,
    quality,
    max: step.to,
    rest: step.rest,
    short: Object.keys(cov.short).length,
    engineer,
    need: plan.need,
    shared: alone.times >= 1 && cov.times < 1,
    build: { bpName: step.blueprintName, differs, effectName: step.effect ? (step.effectName ?? step.effect) : null, effectNow },
  };
}

/** The experimental on the module now when the build asks for another one; null when it has none or the build's. */
function otherEffect(data: EngData, m: EngModule, step: PlanStep): string | null {
  const e = m.engineering;
  if (!step.effect || !e?.effect || isPreEngineered(e)) return null;
  if (e.effect.toLowerCase() === step.effect.toLowerCase()) return null;
  return e.effectName ?? data.effects[e.effect]?.name ?? e.effect;
}

/** Engineered otherwise than the build: another blueprint, or another experimental (owner 2026-12-20). */
export function isFlagged(s: ModState): boolean {
  if (s.kind === "effect") return !!s.now;
  if (s.kind === "ready" || s.kind === "locked" || s.kind === "short") return !!(s.build?.differs || s.build?.effectNow);
  return false;
}

/** The ship line's counts against a build: how many of the build's engineered modules are as the build, what is left. */
export function templateCounts(
  states: ReadonlyMap<string, ModState>,
  build: PlanBuild,
): { asBuild: number; engineered: number; left: number; differ: number; ready: number } {
  const all = [...states.values()];
  return {
    asBuild: all.filter((s) => s.kind === "match" || s.kind === "above").length,
    engineered: build.modules.filter((m) => m.engineering).length,
    left: all.filter((s) => isLeft(s)).length,
    differ: all.filter((s) => isFlagged(s)).length,
    ready: all.filter((s) => s.kind === "ready").length,
  };
}

/** Work left on a module (the filter's second chip): below its target, another module to fit, or the build's effect. */
export function isLeft(s: ModState): boolean {
  return s.kind === "ready" || s.kind === "locked" || s.kind === "short" || s.kind === "fit" || s.kind === "effect";
}
