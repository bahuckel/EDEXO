/**
 * The Engineering tab's data and the commander's state, as the server sends them (1.4.7):
 * - GET /api/engineering/data: data/engineering/engineering.json (docs/perf/build_engineering.py) with each engineer's
 *   system position joined in;
 * - GET /api/engineering: shared/engineeringState.ts plus the materials aboard and the commander's position.
 * And the arithmetic the views share: what is held, the storage caps, who offers a blueprint, how far.
 */
import { commodityMergeBucket } from "@shared/colonize/commodityKey";
import type { EngModule, EngineeringState } from "@shared/engineeringState";
import { partOf } from "@shared/shipDamage";

export type MatKind = "raw" | "manufactured" | "encoded";

export interface EngData {
  format: number;
  sources: { name: string; repo: string; commit: string; date: string; licence: string }[];
  /** family = a material trader's row (EDSY matgrp); 0 = not tradeable (Guardian, Thargoid, obelisk data). */
  materials: Record<string, { name: string; kind: MatKind; grade: number | null; family?: number | null; nameUnverified?: boolean }>;
  attributes: Record<string, { name: string; unit: string; bad: boolean }>;
  /** `merc`: Merc Coin a roll at that grade, besides the materials (docs/perf/add_merc_coin.py, 2026-12-20). */
  blueprints: Record<string, { name: string; grades: { mats: Record<string, number>; mods: Record<string, number>; merc?: number }[] }>;
  effects: Record<string, { name: string; mats: Record<string, number>; mods: Record<string, number>; note: string }>;
  moduleTypes: Record<
    string,
    {
      name: string;
      blueprints: string[];
      effects: string[];
      engineers: Record<string, Record<string, number>>;
      /** Blueprints no ordinary engineer roll covers (research 2026-12-13): MercGear only, pre-engineered only, Ram Tah's G1. */
      notes?: Record<string, { kind: "merc" | "pre" | "ram"; note: string; inferred?: boolean }>;
    }
  >;
  modules: Record<string, { mtype: string; name: string; class: number | null; rating: string; mount: string }>;
  armourType: string;
  engineers: Record<
    string,
    {
      id: number;
      system: string;
      systemAddress: number;
      base: string;
      marketId: number;
      body: string;
      onFoot: boolean;
      coords: { x: number; y: number; z: number } | null;
    }
  >;
  engineerUnlocks: Record<string, { ingredients: Record<string, number>; anyOf?: { items: string[]; total: number }; note?: string }>;
  synthesis: {
    type: string;
    grade: string;
    ingredients: Record<string, number>;
    effects: { name: string | null; value: string | null; good: boolean | null }[];
    journalName?: string;
  }[];
  broker: {
    broker: string;
    item: string;
    ingredients: Record<string, number>;
    /** The module symbols the TechnologyBroker line writes for it (pre-engineered items: the plain module). */
    symbols?: string[];
    /** Bought one at a time (pre-engineered), not a lasting unlock. */
    perPurchase?: boolean;
    costNote?: string;
    since?: string;
  }[];
  onFoot: {
    kind: "suit" | "weapon";
    mod: string;
    engineers: string[];
    grade: number | null;
    ingredients: Record<string, number>;
    effects: { name: string | null; value: string | null; good: boolean | null }[];
    symbol?: string;
    credits?: number;
    /** "18.08": the grade-up cost as since Update 18.08 (Aug 2024). */
    costsSince?: string;
    costNote?: string;
  }[];
  microResources: Record<string, { name: string; category: string }>;
}

export interface EngReply {
  rev: number;
  position: { x: number; y: number; z: number } | null;
  state: EngineeringState;
  materials: { raw: Record<string, number> | null; mats: Record<string, number> | null; at: string | null };
  /** The ship's hold (Cargo.json), keyed by commodityMergeBucket; null when the game has not written it. */
  cargo?: { items: Record<string, number>; at: string | null } | null;
}

/** Merc Coin in an ingredient list (owner 2026-12-20: "add the Merc Coin line"): a grade's coins a roll. */
export const MERC_COIN = "#merccoin";

/** True once a Statistics event gave the Merc Coin balance (each login writes one). */
export function mercKnown(reply: EngReply | null): boolean {
  return !!reply?.state.mercCoins;
}

/** The mark of a blueprint that charges Merc Coin while nobody has published how many (owner, 2026-12-23). */
export const MERC_WIP = "Merc Coin (WIP)";

/** A grade's cost a roll: its materials, and its Merc Coin where it charges any. */
export function gradeCost(g: { mats: Record<string, number>; merc?: number }): Record<string, number> {
  return g.merc ? { ...g.mats, [MERC_COIN]: g.merc } : g.mats;
}

/** True when the hold is known, so a commodity can be counted. */
export function cargoKnown(reply: EngReply | null): boolean {
  return !!reply?.cargo;
}

/** Storage caps by grade (raw stops at grade 4). */
export const CAP = [0, 300, 250, 200, 150, 100] as const;

export const KIND_NAME: Record<MatKind, string> = { raw: "Raw", manufactured: "Manufactured", encoded: "Encoded" };

/** How many of a material, an on-foot item or a commodity ("@Gold": in the ship's hold, 0 when it is not known) the commander holds. */
export function heldOf(reply: EngReply | null, sym: string): number {
  if (!reply) return 0;
  if (sym.startsWith("@")) return reply.cargo?.items[commodityMergeBucket(sym.slice(1))] ?? 0;
  if (sym === MERC_COIN) return reply.state.mercCoins?.current ?? 0;
  const m = reply.materials;
  const v = m.raw?.[sym] ?? m.mats?.[sym];
  if (v != null) return v;
  const l = reply.state.locker;
  if (!l) return 0;
  return l.items[sym] ?? l.components[sym] ?? l.consumables[sym] ?? l.data[sym] ?? 0;
}

/** A name for anything an ingredient list names. */
export function nameOf(data: EngData | null, sym: string): string {
  if (sym.startsWith("@")) return sym.slice(1);
  if (sym === MERC_COIN) return "Merc Coin";
  return data?.materials[sym]?.name ?? data?.microResources[sym]?.name ?? sym;
}

/** The module type a fitted item is (bulkheads are named per ship: "asp_armour_grade3"). */
export function typeOfItem(data: EngData, item: string): string | null {
  const key = item.toLowerCase();
  return data.modules[key]?.mtype ?? (/_armour_/.test(key) ? data.armourType : null);
}

/** "Int_Hyperdrive_Size5_Class5" without its own name in the data: the readable part. */
export function itemName(data: EngData | null, item: string): string {
  const m = data?.modules[item];
  // Size 0 only where it comes in ratings (a booster 0E and 0A), not for the one kind of a heat sink ("I").
  if (m) return `${m.name}${m.class || /^[A-E]$/.test(m.rating) ? ` ${m.class}${m.rating}` : ""}${m.mount ? ` (${m.mount === "F" ? "fixed" : m.mount === "G" ? "gimballed" : m.mount === "T" ? "turret" : m.mount})` : ""}`;
  if (/_armour_/.test(item)) {
    const g = /_armour_(grade\d|mirrored|reflective|reactive)/.exec(item)?.[1] ?? "";
    const names: Record<string, string> = {
      grade1: "Lightweight Alloy",
      grade2: "Reinforced Alloy",
      grade3: "Military Grade Composite",
      mirrored: "Mirrored Surface Composite",
      reflective: "Reflective Surface Composite",
      reactive: "Reactive Surface Composite",
    };
    return `Bulkheads: ${names[g] ?? g}`;
  }
  return item.replace(/^\$|_name;$/g, "").replace(/_/g, " ");
}

export function distanceLy(a: { x: number; y: number; z: number } | null, b: { x: number; y: number; z: number } | null): number | null {
  if (!a || !b) return null;
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function fmtLy(d: number | null): string {
  if (d == null) return "";
  return d < 10 ? `${d.toFixed(1)} ly` : `${Math.round(d).toLocaleString("en-US")} ly`;
}

/** Who offers a blueprint on a module type, up to which grade, with the commander's standing and the distance. */
export interface EngineerOffer {
  name: string;
  maxGrade: number;
  progress: string | null;
  rank: number | null;
  distance: number | null;
  system: string;
  base: string;
}

export function offersFor(data: EngData, reply: EngReply | null, mtype: string, blueprint: string): EngineerOffer[] {
  const byName = data.moduleTypes[mtype]?.engineers[blueprint] ?? {};
  const states = Object.values(reply?.state.engineers ?? {});
  return Object.entries(byName)
    .map(([name, maxGrade]) => {
      const e = data.engineers[name];
      const s = states.find((x) => x.name === name);
      return {
        name,
        maxGrade,
        progress: s?.progress ?? null,
        rank: s?.rank ?? null,
        distance: distanceLy(reply?.position ?? null, e?.coords ?? null),
        system: e?.system ?? "",
        base: e?.base ?? "",
      };
    })
    .sort((a, b) => b.maxGrade - a.maxGrade || unlockRank(a.progress) - unlockRank(b.progress) || (a.distance ?? 1e12) - (b.distance ?? 1e12));
}

/** Unlocked first, then invited, known, unknown. */
export function unlockRank(p: string | null): number {
  return p === "Unlocked" ? 0 : p === "Invited" || p === "Acquainted" ? 1 : p === "Known" ? 2 : 3;
}

/**
 * The rolls a grade takes at the engineer's rank since Update 18.08 (Aug 2024; each roll fills a fixed share): 5 at
 * the grade's own rank, one fewer per rank above. His journals agree exactly (0.2 / 0.25 / 0.333 / 0.5 a roll; plan
 * 1.4.7 §19a). Null below the grade's rank (the engineer can't roll it).
 */
export function rollsAbout(grade: number, rank: number | null): number | null {
  if (rank == null || rank < grade) return null;
  return Math.max(1, 5 - (rank - grade));
}

/**
 * What a blueprint takes from grade `from` (with `quality` of it done) to `to`, roll by roll. The engineer is picked
 * first (pickEngineer: the nearest unlocked who rolls grade `to`, the ★ and the row's "ready (name)") and every grade
 * is counted at that engineer's rank (rollsAbout; Fable review 2026-12-15 G2: they were counted at the best rank
 * while the ★ named the nearest, so a commander flying to the nearest ran out part way). With nobody for grade `to`,
 * each grade is counted at the nearest who rolls it, and a grade nobody unlocked rolls at 5 rolls (the most a grade
 * takes) and marked. `quality` < 1 leaves the rest of the current grade to do.
 */
export function blueprintRolls(
  data: EngData,
  reply: EngReply | null,
  mtype: string,
  blueprint: string,
  from: number,
  to: number,
  quality = 1,
): { need: Record<string, number>; rolls: { grade: number; rolls: number; known: boolean; engineer: string | null }[]; engineer: EngineerOffer | null } {
  const need: Record<string, number> = {};
  const rolls: { grade: number; rolls: number; known: boolean; engineer: string | null }[] = [];
  const g = data.blueprints[blueprint]?.grades ?? [];
  const offers = offersFor(data, reply, mtype, blueprint);
  const go = pickEngineer(offers, to);
  const add = (grade: number, share: number) => {
    const at = go ?? pickEngineer(offers, grade);
    const per = at ? rollsAbout(grade, at.rank) : null;
    // The journal's quality is rounded: a third done reads 0.3329, 0.333 or 0.3333, two thirds 0.6657, 0.666 or 0.66.
    // (1 − 0.66) × 3 = 1.02 must stay 1 roll and a true 0.65 (1.05) 2 (Fable review R2, G8): a margin of 0.03.
    const n = Math.max(1, Math.ceil((per ?? 5) * share - 0.03));
    addNeeds(need, gradeCost(g[grade - 1]!), n);
    rolls.push({ grade, rolls: n, known: per != null, engineer: per != null ? at!.name : null });
  };
  if (from >= 1 && from <= g.length && quality < 1) add(from, 1 - quality);
  for (let grade = Math.max(1, from + 1); grade <= Math.min(to, g.length); grade++) add(grade, 1);
  return { need, rolls, engineer: go };
}

/**
 * How many times the materials on hand cover a recipe, and what is short for one more. `used`: what is already spoken
 * for (the modules counted ready before this one; shipStates), taken off what is held first.
 */
export function coverage(reply: EngReply | null, need: Record<string, number>, used?: Record<string, number>): { times: number; short: Record<string, number> } {
  let times = Infinity;
  const short: Record<string, number> = {};
  for (const [k, n] of Object.entries(need)) {
    if (!(n > 0)) continue;
    if (k.startsWith("@") && !cargoKnown(reply)) {
      times = Math.min(times, 0); // the hold is not known: never claim a commodity is on hand
      short[k] = n;
      continue;
    }
    const have = Math.max(0, heldOf(reply, k) - (used?.[k] ?? 0));
    times = Math.min(times, Math.floor(have / n));
    if (have < n) short[k] = n - have;
  }
  return { times: Number.isFinite(times) ? times : 0, short };
}

/** Sum several ingredient lists, `times` each. */
export function addNeeds(into: Record<string, number>, need: Record<string, number>, times = 1): void {
  for (const [k, n] of Object.entries(need)) into[k] = (into[k] ?? 0) + n * times;
}

/**
 * EDEngineer's broker names where the modules' names differ ("Guardian FSD Booster" is the "Guardian Frame Shift Drive
 * Booster"). Pre-engineered variants (Sirius, "Modified ...", "Engineered ... V1") and fighters have no module of their
 * own in the data and stay unmatched: better "not seen" than a wrong "unlocked".
 */
const BROKER_ALIAS: Record<string, string> = {
  "corrosion resistant cargo rack": "anti-corrosion cargo rack",
  "guardian hull reinforcement": "guardian hull reinforcement package",
  "guardian module reinforcement": "guardian module reinforcement package",
  "guardian shield reinforcement": "guardian shield reinforcement package",
  "guardian fsd booster": "guardian frame shift drive booster",
  "guardian power distributor": "guardian hybrid power distributor",
  "guardian power plant": "guardian hybrid power plant",
  "meta alloy hull reinforcement": "meta alloy hull reinforcement package",
};
const SIZE: Record<string, number> = { small: 1, medium: 2, large: 3, huge: 4 };
const MOUNT: Record<string, string> = { fixed: "F", gimballed: "G", turreted: "T" };
const bareName = (s: string) => s.replace(/\(.*?\)/g, "").trim().toLowerCase();

/**
 * The modules a broker item unlocks: the symbols the TechnologyBroker line writes for it when the data has them
 * (pre-engineered items log the plain module), else same name (or its alias) and the size, mount or classes its note
 * gives.
 */
export function brokerModules(data: EngData, row: EngData["broker"][number]): string[] {
  if (row.symbols?.length) return row.symbols.map((s) => s.toLowerCase());
  const item = row.item;
  const base = bareName(item);
  const name = BROKER_ALIAS[base] ?? base;
  const note = /\((.*?)\)/.exec(item)?.[1]?.toLowerCase() ?? "";
  const words = note.split(/[\s,]+/);
  const size = words.map((w) => SIZE[w]).find((x) => x != null);
  const mount = words.map((w) => MOUNT[w]).find((x) => x != null);
  const classes = [...note.matchAll(/(\d)[a-e]\b/g)].map((m) => Number(m[1]));
  return Object.entries(data.modules)
    .filter(
      ([, m]) =>
        bareName(m.name) === name &&
        (size == null || m.class === size) &&
        (mount == null || m.mount === mount) &&
        (!classes.length || (m.class != null && classes.includes(m.class))),
    )
    .map(([fd]) => fd);
}

/** A material a trader takes or gives (not Guardian, Thargoid or obelisk data: family 0). */
export function tradeable(data: EngData, sym: string): boolean {
  const m = data.materials[sym];
  return !!m && m.grade != null && m.family !== 0;
}

/**
 * How many of `from` a material trader takes for `want` of `to` (null when it can't): a trader trades only its own
 * kind; within one family (a row) a grade down gives 3 for 1 and a grade up costs 6 for 1, and another family of the
 * same kind costs a further 6 for 1 (checked on the owner's 10 trades, 2026-12-13). Another family going down `d`
 * grades trades in pairs, two for 3^(d−1) (his trades: 10 → 45, 10 → 5, 10 → 5), so it takes an even number: 163
 * Atypical Disrupted Wake Echoes (G1) take 14 Adaptive Encryptors Capture (G5), not 13 (Fable review 2026-12-15 G3).
 */
export function tradeCost(data: EngData, from: string, to: string, want: number): number | null {
  const a = data.materials[from];
  const b = data.materials[to];
  if (!a || !b || from === to || !tradeable(data, from) || !tradeable(data, to) || a.kind !== b.kind) return null;
  if (a.family == null || b.family == null) return null;
  const up = b.grade! - a.grade!;
  const other = a.family !== b.family;
  if (other && up < 0) return 2 * Math.ceil(want / 3 ** (-up - 1) - 1e-9);
  const perOne = (up > 0 ? 6 ** up : 1 / 3 ** -up) * (other ? 6 : 1);
  return Math.ceil(want * perOne - 1e-9);
}

/** The game's EngineerID on a module bought engineered (an SCO FSD, size 5 / 6 racks); it names no engineer there. */
export const BOUGHT_ENGINEERED = 399999;

/**
 * Was the module bought engineered? The game's id says so, or a blueprint no engineer applies to it. No engineer named
 * says nothing: EDSY's and Coriolis's exports name none for any module.
 */
export function isPreEngineered(data: EngData, m: Pick<EngModule, "item" | "engineering">): boolean {
  const e = m.engineering;
  if (!e) return false;
  if (e.engineerId === BOUGHT_ENGINEERED) return true;
  const mtype = typeOfItem(data, m.item);
  return !!mtype && data.moduleTypes[mtype]?.notes?.[e.blueprint]?.kind === "pre";
}

/**
 * Where a fitted module stands, in words for its row (Fable review E2): it takes no engineering, is not engineered, was
 * bought engineered, is at its top grade, or its next step (the rest of a half-done grade, else the next grade) can be
 * done now ("ready": the materials are held and an unlocked engineer rolls that grade), waits on an engineer ("locked":
 * materials held, none unlocked rolls it) or is short of some materials.
 *
 * `used`: the materials the modules counted ready before this one take (shipStates). A step its own materials cover
 * but those left after them do not is "short" with `shared` (Fable review 2026-12-15, by the reader: four boosters
 * needing the same materials, enough for one, read "4 ready"). `need`: what the step takes.
 */
export type ModState =
  | { kind: "never" | "none" | "pre" | "top" }
  /*
    Against an EDSY build kept for the ship (buildTemplate.ts, Nimblor 2026-12-19): at the build's grade ("match"),
    past it ("above"), engineered where the build has nothing ("extra"), another module fitted than the build's ("fit"),
    only the build's experimental effect left ("effect").
  */
  | { kind: "match"; to: number }
  | { kind: "above"; level: number; to: number }
  | { kind: "extra" }
  | { kind: "fit"; name: string }
  /** `now`: another experimental is on it (owner 2026-12-20: flagged, as another blueprint is). */
  | { kind: "effect"; effectName: string; now: string | null }
  | {
      kind: "ready" | "locked" | "short";
      mtype: string;
      blueprint: string;
      level: number;
      quality: number;
      max: number;
      rest: boolean;
      short: number;
      engineer: string | null;
      need: Record<string, number>;
      shared: boolean;
      /**
       * Against a kept build (buildTemplate.ts): its blueprint; `differs`, another blueprint on the module now ("Low
       * Emissions G5"); `effectNow`, another experimental on it than the build's `effectName`. Either is flagged (owner
       * 2026-12-20: "if it asks for G3 of upgrade A, but you have G5 of upgrade B it should get flagged. Same thing with
       * experimentals").
       */
      build?: { bpName: string; differs: string | null; effectName: string | null; effectNow: string | null };
    };

export function moduleState(data: EngData, reply: EngReply | null, m: EngModule, used?: Record<string, number>): ModState {
  const mtype = typeOfItem(data, m.item);
  const t = mtype ? data.moduleTypes[mtype] : undefined;
  const e = m.engineering;
  if (!e) return { kind: !t || !t.blueprints.length ? "never" : "none" };
  if (isPreEngineered(data, m)) return { kind: "pre" };
  const max = data.blueprints[e.blueprint]?.grades.length ?? 0;
  if (!mtype || !max) return { kind: "top" };
  const rest = e.level > 0 && e.quality < 1;
  if (e.level >= max && !rest) return { kind: "top" };
  const to = rest ? e.level : e.level + 1;
  // One engineer for both (G2): the materials are counted at the rank of the engineer the row names.
  const plan = blueprintRolls(data, reply, mtype, e.blueprint, e.level, to, e.quality);
  const alone = coverage(reply, plan.need);
  const cov = used ? coverage(reply, plan.need, used) : alone;
  const short = Object.keys(cov.short).length;
  const engineer = plan.engineer?.name ?? null;
  const kind = cov.times < 1 ? "short" : engineer ? "ready" : "locked";
  const shared = alone.times >= 1 && cov.times < 1;
  return { kind, mtype, blueprint: e.blueprint, level: e.level, quality: e.quality, max, rest, short, engineer, need: plan.need, shared };
}

/** The groups a ship's modules are listed in, in this order (Modules view, and the order "ready now" counts in). */
export const MODULE_GROUPS = ["core", "hardpoint", "utility", "optional"] as const;
export type ModuleGroup = (typeof MODULE_GROUPS)[number];

/** A fitted module's group (bulkheads are core); null for slots the list does not show (paint, cockpit, …). */
export function moduleGroup(m: Pick<EngModule, "slot" | "item">): ModuleGroup | null {
  return partOf(m.slot, m.item)?.group ?? (m.slot === "Armour" ? "core" : null);
}

/**
 * Every fitted module's state, with materials two modules share counted once (Fable review 2026-12-15, by the reader:
 * four shield boosters needing the same materials, enough for one, read "4 ready"). The modules are taken in the order
 * the Modules view lists them, top to bottom (core, hardpoints, utility, optional internals; within a group the
 * Loadout's slot order, which the game keeps), and a module is ready only when its next step's materials are still held
 * after the ready ones above it took theirs. That order because it is the one on screen: a row that says "after the
 * ones above" means the rows the commander sees above it, the core modules (FSD, thrusters, distributor) come first,
 * and the same ship gives the same answer every time. A module that waits on an engineer takes nothing.
 */
export function shipStates(data: EngData, reply: EngReply | null, modules: readonly EngModule[]): Map<string, ModState> {
  return statesInOrder(modules, (m, used) => moduleState(data, reply, m, used));
}

/** A module's place in the list: its group's (core, hardpoints, utility, optional internals), the rest after. */
export function moduleRank(m: Pick<EngModule, "slot" | "item">): number {
  const g = moduleGroup(m);
  return g ? MODULE_GROUPS.indexOf(g) : MODULE_GROUPS.length;
}

/**
 * Each module's state, top to bottom as the list shows them (moduleRank, then the Loadout's order), a ready one taking
 * its materials from what the ones below can still count on (shipStates; buildTemplate.ts against a kept build).
 */
export function statesInOrder<M extends Pick<EngModule, "slot" | "item">>(modules: readonly M[], stateOf: (m: M, used: Record<string, number>) => ModState): Map<string, ModState> {
  const ordered = modules.map((m, i) => ({ m, i })).sort((a, b) => moduleRank(a.m) - moduleRank(b.m) || a.i - b.i);
  const used: Record<string, number> = {};
  const out = new Map<string, ModState>();
  for (const { m } of ordered) {
    const st = stateOf(m, used);
    if (st.kind === "ready") addNeeds(used, st.need);
    out.set(m.slot, st);
  }
  return out;
}

/** The row's words for a state. */
export function stateText(st: ModState): string {
  switch (st.kind) {
    case "never":
      return "cannot be engineered";
    case "none":
      return "not engineered";
    case "pre":
      return "pre-engineered";
    case "top":
      return "top grade";
    case "match":
      return `as the build (G${st.to})`;
    case "above":
      return `above the build (G${st.level}, build G${st.to})`;
    case "extra":
      return "engineered, not in the build";
    case "fit":
      return `fit ${st.name} first (build)`;
    case "effect":
      return st.now ? `⚠ the build's experimental: ${st.effectName} (now ${st.now})` : `the build's experimental: ${st.effectName}`;
    case "ready":
    case "locked":
    case "short": {
      // Against a build: its blueprint named when the module has another one now (that one comes off).
      const flag = st.build?.differs || st.build?.effectNow ? "⚠ " : "";
      const step = `${flag}${st.build?.differs ? `${st.build.bpName} ` : ""}${st.rest ? `rest of G${st.level}` : `G${st.level + 1}`}`;
      const tail =
        (st.build?.differs ? ` (now ${st.build.differs})` : "") + (st.build?.effectNow ? ` (experimental now ${st.build.effectNow}, build ${st.build.effectName})` : "");
      if (st.kind === "ready") return `${step}: ready (${st.engineer})${tail}`;
      if (st.kind === "locked") return `${step}: materials in hand, no engineer for it yet${tail}`;
      return `${step}: short ${st.short} material${st.short === 1 ? "" : "s"}${st.shared ? " after the ones above" : ""}${tail}`;
    }
  }
}

/**
 * The engineer to fly to for a blueprint to `grade` (Fable review E9): the nearest one unlocked who rolls that grade at
 * the commander's rank with them (a grade above the rank can't be rolled there yet); null when there is none.
 */
export function pickEngineer(offers: readonly EngineerOffer[], grade: number): EngineerOffer | null {
  let best: EngineerOffer | null = null;
  for (const o of offers) {
    if (o.progress !== "Unlocked" || o.maxGrade < grade || o.rank == null || o.rank < grade) continue;
    if (!best || (o.distance ?? 1e12) < (best.distance ?? 1e12)) best = o;
  }
  return best;
}

/** The engineer for a list item when none is unlocked: who rolls that grade, invited / known first, nearest. */
export function nextEngineer(offers: readonly EngineerOffer[], grade: number): EngineerOffer | null {
  return (
    pickEngineer(offers, grade) ??
    [...offers].filter((o) => o.maxGrade >= grade).sort((a, b) => unlockRank(a.progress) - unlockRank(b.progress) || (a.distance ?? 1e12) - (b.distance ?? 1e12))[0] ??
    null
  );
}

/** A modifier's journal label in words: "FSDOptimalMass" -> "FSD optimal mass". */
export function modifierWords(label: string): string {
  return label
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/ ([A-Z])([a-z])/g, (_m, a: string, b: string) => ` ${a.toLowerCase()}${b}`);
}

/** A modifier's value: whole from 100, one decimal from 10, two below; "—" for none. */
export function fmtModValue(v: number | null): string {
  if (v == null) return "—";
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
}
