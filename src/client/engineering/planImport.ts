/**
 * A build from EDSY, as a plan for the shopping list (owner 2026-12-13: "now do the import from EDSY"). EDSY's
 * Export → SLEF (JSON: `[{ header, data: <Loadout> }]`) is read, and so are EDSY's import links (`#/I=`, what "Open in
 * EDSY" makes: gzipped base64url), Coriolis's SLEF and the game's own Loadout events. EDSY's own build link (`#/L=`) is its private
 * packed format: the commander is told to use Export → SLEF instead.
 *
 * planSteps compares the build with a ship, slot by slot: what each engineered module still takes (the grades from the
 * fitted one's, or from the start when the module or the blueprint differs; the experimental effect when it is not
 * there yet), and which modules have to be fitted first. planListItems turns the open steps into shopping list items,
 * as "+ List" makes them (ModulesView BlueprintPlan).
 */
import { loadoutStats, modifiersOf, type EngModifier, type EngShip, type EngShipStats } from "@shared/engineeringState";
import { BOUGHT_ENGINEERED, itemName, typeOfItem, type EngData } from "./engData";
import type { ListItem } from "./useEngineering";
import { blueprintLabel, tiedTo } from "./listLines";
import { alignToShip, fittedFor } from "./slotAlign";
import { inGameUnits } from "./buildUnits";

export interface PlanModule {
  slot: string;
  item: string;
  /** false: switched off in the build (its combat numbers leave it out). */
  on?: boolean;
  /** Its power priority as the game counts it (0 is the first), where the build says. */
  priority?: number;
  /** `bought`: the module comes engineered, no engineer rolled it (the game's own id for it, BOUGHT_ENGINEERED). */
  engineering: { blueprint: string; level: number; quality: number; effect: string | null; modifiers: EngModifier[]; bought?: true } | null;
}

export interface PlanBuild {
  ship: string;
  name: string;
  ident: string;
  /** Who wrote it: SLEF's appName, or "journal" / "EDSY link". */
  from: string;
  modules: PlanModule[];
  /** Its totals as the SLEF or Loadout gives them (jump range, mass, …); null when it has none. */
  stats?: EngShipStats | null;
  /** Hull plus modules, credits. */
  value?: number | null;
}

type Obj = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function buildOf(data: Obj, from: string): PlanBuild | null {
  const ship = str(data.Ship).toLowerCase();
  const mods = Array.isArray(data.Modules) ? (data.Modules as Obj[]) : null;
  if (!ship || !mods) return null;
  const modules: PlanModule[] = [];
  for (const m of mods) {
    if (!m || typeof m !== "object") continue;
    const slot = str(m.Slot);
    const item = str(m.Item).toLowerCase();
    if (!slot || !item) continue;
    const e = m.Engineering && typeof m.Engineering === "object" ? (m.Engineering as Obj) : null;
    const blueprint = e ? str(e.BlueprintName) : "";
    modules.push({
      slot,
      item,
      ...(m.On === false ? { on: false } : {}),
      ...(num(m.Priority) != null ? { priority: num(m.Priority)! } : {}),
      engineering: blueprint
        ? {
            blueprint,
            level: num(e!.Level) ?? 0,
            quality: num(e!.Quality) ?? 0,
            effect: str(e!.ExperimentalEffect) || null,
            modifiers: modifiersOf(e!.Modifiers),
            ...(e!.EngineerID === BOUGHT_ENGINEERED ? { bought: true as const } : {}),
          }
        : null,
    });
  }
  const hull = num(data.HullValue);
  const value = hull != null ? hull + (num(data.ModulesValue) ?? 0) : null;
  // Coriolis writes percentages as fractions and has some blueprint names of its own (buildUnits.ts).
  return inGameUnits({ ship, name: str(data.ShipName), ident: str(data.ShipIdent), from, modules, stats: loadoutStats(data), value });
}

async function gunzipText(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

function b64urlBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "===".slice(0, (4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** The builds in pasted text: SLEF, an EDSY import link, or Loadout event(s). */
export async function parseBuilds(text: string): Promise<{ builds: PlanBuild[]; error?: string }> {
  let t = text.trim();
  if (!t) return { builds: [], error: "Paste EDSY's SLEF export first." };
  let from = "";
  // JSON first: EDSY's SLEF names the build's own EDSY link (#/L=) in its header.
  const isJson = t.startsWith("[") || t.startsWith("{");
  if (!isJson && /#\/L=/.test(t) && !/#\/I=/.test(t))
    return { builds: [], error: "That is EDSY's own build link, which only EDSY reads. In EDSY use Export (top right) → SLEF → copy, and paste that." };
  const link = isJson ? null : /#\/I=([^\s#/]+)/.exec(t);
  if (link) {
    try {
      t = (await gunzipText(b64urlBytes(decodeURIComponent(link[1]!)))).trim();
      from = "EDSY link";
    } catch {
      return { builds: [], error: "The EDSY link could not be read." };
    }
  }
  let json: unknown;
  try {
    json = JSON.parse(t);
  } catch {
    return { builds: [], error: "Not SLEF or a Loadout: paste what EDSY's Export → SLEF copies." };
  }
  const list = Array.isArray(json) ? json : [json];
  const builds: PlanBuild[] = [];
  for (const x of list) {
    if (!x || typeof x !== "object") continue;
    const o = x as Obj;
    if (o.header && typeof o.header === "object" && o.data && typeof o.data === "object") {
      const b = buildOf(o.data as Obj, from || str((o.header as Obj).appName) || "SLEF");
      if (b) builds.push(b);
    } else if (str(o.event) === "Loadout" || (o.Ship && o.Modules)) {
      const b = buildOf(o, from || "journal");
      if (b) builds.push(b);
    }
  }
  return builds.length ? { builds } : { builds, error: "No ship found in it." };
}

export interface PlanStep {
  slot: string;
  item: string;
  /** The module's name ("Frame Shift Drive 5A"). */
  name: string;
  mtype: string | null;
  /** The data's blueprint key, matched without regard to case; null when the data does not know it. */
  blueprint: string | null;
  blueprintName: string;
  from: number;
  to: number;
  /** How far the fitted grade is done, when the fitted module has this blueprint at grade `from`. */
  quality: number;
  /** The fitted module is at the build's grade but that grade is not done (G5 at 40 %): the rest of it is open. */
  rest: boolean;
  effect: string | null;
  effectName: string | null;
  /** The effect still has to be applied. */
  effectToDo: boolean;
  /** The slot holds another module (or nothing): fit this one first; its grades count from the start. */
  fitFirst: boolean;
  /** A blueprint only a pre-engineered module has (technology broker): nothing for an engineer to do. */
  preOnly: boolean;
  done: boolean;
}

const lowerKeys = <T,>(o: Record<string, T>) => new Map(Object.keys(o).map((k) => [k.toLowerCase(), k]));

/** The build against a ship (or none), slot by slot, for the modules the build has engineered. */
export function planSteps(data: EngData, pasted: PlanBuild, ship: EngShip | null): PlanStep[] {
  // On the ship's own slots (slotAlign.ts: the outfitting tools fill slots of one size in another order).
  const build = alignToShip(pasted, ship);
  const bps = lowerKeys(data.blueprints);
  const fxs = lowerKeys(data.effects);
  const sameShip = !!ship && ship.type.toLowerCase() === build.ship;
  const fitted = fittedFor(build, sameShip ? (ship!.modules ?? []) : []);
  const out: PlanStep[] = [];
  for (const m of build.modules) {
    const e = m.engineering;
    if (!e) continue;
    const mtype = typeOfItem(data, m.item);
    const blueprint = bps.get(e.blueprint.toLowerCase()) ?? null;
    const effect = e.effect ? (fxs.get(e.effect.toLowerCase()) ?? null) : null;
    const have = fitted.get(m);
    const fitFirst = !have;
    const haveEng = have?.engineering ?? null;
    const sameBp = !!haveEng && !!blueprint && haveEng.blueprint.toLowerCase() === blueprint.toLowerCase();
    const from = sameBp ? Math.min(haveEng!.level, e.level) : 0;
    const atFitted = sameBp && from > 0 && from === haveEng!.level;
    const rest = atFitted && from === e.level && haveEng!.quality < 1;
    // Another blueprint takes the module's engineering off, the effect with it: it is applied again.
    const effectToDo = !!e.effect && (!sameBp || (haveEng!.effect ?? "").toLowerCase() !== e.effect.toLowerCase());
    const preOnly = !!(mtype && blueprint && data.moduleTypes[mtype]?.notes?.[blueprint]?.kind === "pre");
    out.push({
      // The module's own slot on the ship, also when the build has it in a slot of another size.
      slot: have?.slot ?? m.slot,
      item: m.item,
      name: itemName(data, m.item),
      mtype,
      blueprint,
      blueprintName: blueprint ? (data.blueprints[blueprint]?.name ?? blueprint) : e.blueprint,
      from,
      to: e.level,
      quality: atFitted ? haveEng!.quality : 1,
      rest,
      effect: effect ?? e.effect,
      effectName: effect ? (data.effects[effect]?.name ?? effect) : e.effect,
      effectToDo,
      fitFirst,
      preOnly,
      done: from >= e.level && !rest && !effectToDo && !fitFirst,
    });
  }
  return out;
}

/** Modules the build has that the ship does not (a different item in the slot, or none), engineered or not. */
export function planFits(data: EngData, pasted: PlanBuild, ship: EngShip | null): { slot: string; name: string }[] {
  const build = alignToShip(pasted, ship);
  const sameShip = !!ship && ship.type.toLowerCase() === build.ship;
  const fitted = fittedFor(build, sameShip ? (ship!.modules ?? []) : []);
  return build.modules.filter((m) => !fitted.has(m)).map((m) => ({ slot: m.slot, name: itemName(data, m.item) }));
}

/**
 * The steps by the ship's slots. A slot can have two: its own module's (which the build has elsewhere) and that of the
 * module the build wants there; the fitted module's own comes first.
 */
export function stepsBySlot(steps: readonly PlanStep[]): Map<string, PlanStep> {
  const out = new Map<string, PlanStep>();
  for (const s of steps) if (!out.has(s.slot) || out.get(s.slot)!.fitFirst) out.set(s.slot, s);
  return out;
}

/**
 * The key a build's items carry on the shopping list: reading the same build again replaces them. Ship, name and ident
 * alone let two unnamed builds of one ship type in the same paste (a fleet) share a key, so adding the second replaced
 * the first's items (Fable review 2026-12-13 R4): with the paste's builds given, the second and later of a key get
 * "#2", "#3" by their order, which the same paste read again gives back. The first keeps the old key (lists saved
 * before stay matched); the server keeps 120 characters, so a numbered key shortens its base to fit the number.
 */
export function planKey(b: PlanBuild, all?: readonly PlanBuild[]): string {
  const keyOf = (x: PlanBuild) => [x.ship, x.name, x.ident].join("|").slice(0, 120);
  const base = keyOf(b);
  if (!all) return base;
  let n = 0;
  for (const o of all) {
    if (o === b) break;
    if (keyOf(o) === base) n++;
  }
  return n ? `${base.slice(0, 115)}#${n + 1}` : base;
}

/**
 * The open steps as shopping list items: a blueprint from the fitted grade to the build's, and the effect. With `ship`
 * (the ship the build was compared with, of the build's type) each item is that ship's module's line, slot by slot
 * (owner 2026-12-15): "Add what is left" and the build then name the same module once, and the line follows the rolls.
 * A slot the build fills with another module is tied to the build's module, so it counts from the start until that
 * module is fitted.
 */
export function planListItems(data: EngData, steps: readonly PlanStep[], plan?: string, ship?: EngShip | null): ListItem[] {
  const out: ListItem[] = [];
  for (const s of steps) {
    if (s.done || s.preOnly || !s.mtype) continue;
    const typeName = data.moduleTypes[s.mtype]?.name ?? s.mtype;
    const tag = plan ? { plan } : {};
    const tie = (it: ListItem) => (ship ? tiedTo(it, ship, s) : it);
    if (s.blueprint && (s.to > s.from || s.rest))
      out.push(
        tie({
          kind: "blueprint",
          ref: s.blueprint,
          mtype: s.mtype,
          from: s.from,
          to: s.to,
          ...(s.quality < 1 && s.from > 0 ? { quality: s.quality } : {}),
          qty: 1,
          label: blueprintLabel(data, s.blueprint, s.mtype, s.from, s.to),
          ...tag,
        }),
      );
    if (s.effectToDo && s.effect && data.effects[s.effect]) out.push(tie({ kind: "effect", ref: s.effect, mtype: s.mtype, qty: 1, label: `${s.effectName ?? s.effect} (${typeName})`, ...tag }));
  }
  return out;
}
