/**
 * Build vs build (owner 2026-12-18: "Engineering build vs build comparison, same page - EDSY/SLEF vs current build"): a
 * pasted build (EDSY's SLEF, an EDSY link, a Loadout) beside the ship picked above, slot by slot (module, blueprint and
 * grade, experimental, each value the engineering changed) and by the totals both carry (jump range, mass, cargo, fuel,
 * rebuy, value). Pure: BuildCompare.tsx draws it.
 */
import type { EngModifier, EngShip, EngShipStats } from "@shared/engineeringState";
import { shipSlots } from "@shared/shipSlots";
import { shipCombatStats, type ShipCombatStats, type ShipStatsData, type StatModule } from "@shared/shipStats";
import { itemName, moduleGroup, MODULE_GROUPS, type EngData, type ModuleGroup } from "./engData";
import { slotWords } from "./listLines";
import type { PlanBuild } from "./planImport";
import { alignToShip } from "./slotAlign";

/** One side of a slot: the module and its engineering, in words. */
export interface SideModule {
  item: string;
  name: string;
  /** "Increased Range G5", "" when not engineered. */
  engineering: string;
  /** The grade not done yet, 0..1, on the ship's side only (a build's quality is the tool's, not a roll). */
  quality: number | null;
  effect: string;
  modifiers: EngModifier[];
}

/** same; engineering: the same module engineered otherwise; module: another module; buildOnly / shipOnly: one side empty. */
export type SlotDiff = "same" | "engineering" | "module" | "buildOnly" | "shipOnly";

export interface CompareRow {
  slot: string;
  group: ModuleGroup;
  /** "Frame shift drive", "Large hardpoint 1", "Utility 3", "Slot 2 (size 6)". */
  title: string;
  ship: SideModule | null;
  build: SideModule | null;
  diff: SlotDiff;
  /** The same module and engineering, but a value apart by more than 0.5 % (another roll, EDSY's own grade value). */
  valuesDiffer: boolean;
}

const CORE_TITLES: Record<string, string> = {
  Armour: "Armour",
  PowerPlant: "Power plant",
  MainEngines: "Thrusters",
  FrameShiftDrive: "Frame shift drive",
  LifeSupport: "Life support",
  PowerDistributor: "Power distributor",
  Radar: "Sensors",
  FuelTank: "Fuel tank",
};
const CORE_ORDER = Object.keys(CORE_TITLES);
const HARDPOINT_SIZES = ["huge", "large", "medium", "small"];

/** A slot in words, capitalised, for the table's first column; `ship`: its type, for the slot's own size. */
export function slotTitle(slot: string, ship?: string): string {
  const core = CORE_TITLES[slot];
  if (core) return core;
  const w = slotWords(slot, ship) || slot;
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** Where a slot sits in the game's own order: core, hardpoints by size, utility, optional internals then military. */
function slotRank(slot: string, group: ModuleGroup, places: ReadonlyMap<string, number>): number[] {
  const g = MODULE_GROUPS.indexOf(group);
  if (group === "core") return [g, CORE_ORDER.indexOf(slot) < 0 ? 99 : CORE_ORDER.indexOf(slot)];
  let m = /^(Huge|Large|Medium|Small)(?:Mining)?Hardpoint(\d+)$/i.exec(slot);
  if (m) return [g, HARDPOINT_SIZES.indexOf(m[1]!.toLowerCase()), Number(m[2])];
  m = /^TinyHardpoint(\d+)$/i.exec(slot);
  if (m) return [g, Number(m[1])];
  const place = places.get(slot.toLowerCase());
  if (place != null) return [g, place];
  m = /^Slot(\d+)_Size\d+$/i.exec(slot);
  if (m) return [g, Number(m[1])];
  m = /^Military(\d+)$/i.exec(slot);
  if (m) return [g, 100 + Number(m[1])];
  return [g, 999];
}

const lowerKeys = <T>(o: Record<string, T>) => new Map(Object.keys(o).map((k) => [k.toLowerCase(), k]));

interface Eng {
  blueprint: string;
  level: number;
  quality: number;
  effect: string | null;
  effectName?: string | null;
  modifiers: EngModifier[];
}

function side(data: EngData, item: string, e: Eng | null, quality: boolean, bps: Map<string, string>, fxs: Map<string, string>): SideModule {
  const bp = e ? bps.get(e.blueprint.toLowerCase()) : undefined;
  const fx = e?.effect ? fxs.get(e.effect.toLowerCase()) : undefined;
  return {
    item,
    name: itemName(data, item),
    engineering: e ? `${bp ? (data.blueprints[bp]?.name ?? bp) : e.blueprint} G${e.level}` : "",
    quality: e && quality && e.quality < 1 ? e.quality : null,
    effect: e?.effect ? (e.effectName ?? (fx ? (data.effects[fx]?.name ?? fx) : e.effect)) : "",
    modifiers: e?.modifiers ?? [],
  };
}

const sameEng = (a: Eng | null, b: Eng | null): boolean =>
  !a || !b
    ? !a && !b
    : a.blueprint.toLowerCase() === b.blueprint.toLowerCase() && a.level === b.level && (a.effect ?? "").toLowerCase() === (b.effect ?? "").toLowerCase();

/**
 * The two builds slot by slot, in the game's order. Only the slots the Modules list shows (core, hardpoints, utility,
 * optional internals); a slot one side leaves empty, or does not have (another ship type), is the other side's alone.
 * Engineering counts as the same when blueprint, grade and experimental are: a build's quality is not a roll.
 */
export function compareBuild(data: EngData, pasted: PlanBuild, ship: EngShip | null): CompareRow[] {
  // On the ship's own slots (slotAlign.ts): the outfitting tools fill slots of one size in another order.
  const build = alignToShip(pasted, ship);
  const bps = lowerKeys(data.blueprints);
  const fxs = lowerKeys(data.effects);
  const slots = new Map<string, { group: ModuleGroup; ship?: { item: string; e: Eng | null }; build?: { item: string; e: Eng | null } }>();
  const add = (slot: string, item: string, e: Eng | null, which: "ship" | "build") => {
    const group = moduleGroup({ slot, item });
    if (!group) return;
    const row = slots.get(slot) ?? { group };
    row[which] = { item: item.toLowerCase(), e };
    slots.set(slot, row);
  };
  for (const m of ship?.modules ?? []) add(m.slot, m.item, m.engineering, "ship");
  for (const m of build.modules) add(m.slot, m.item, m.engineering, "build");
  const places = new Map([...(shipSlots(build.ship)?.keys() ?? [])].map((s, i) => [s, i]));
  const rows: (CompareRow & { rank: number[] })[] = [];
  for (const [slot, r] of slots) {
    const s = r.ship ? side(data, r.ship.item, r.ship.e, true, bps, fxs) : null;
    const b = r.build ? side(data, r.build.item, r.build.e, false, bps, fxs) : null;
    const diff: SlotDiff = !s ? "buildOnly" : !b ? "shipOnly" : s.item !== b.item ? "module" : sameEng(r.ship!.e, r.build!.e) ? "same" : "engineering";
    const valuesDiffer = diff === "same" && compareModifiers({ ship: s, build: b }).some((m) => m.change != null && Math.abs(m.change) > VALUE_TOLERANCE);
    rows.push({ slot, group: r.group, title: slotTitle(slot, build.ship), ship: s, build: b, diff, valuesDiffer, rank: slotRank(slot, r.group, places) });
  }
  rows.sort((a, b) => {
    for (let i = 0; i < Math.max(a.rank.length, b.rank.length); i++) {
      const d = (a.rank[i] ?? 0) - (b.rank[i] ?? 0);
      if (d) return d;
    }
    return a.slot.localeCompare(b.slot);
  });
  return rows.map(({ rank: _rank, ...r }) => r);
}

/** A value counts as the same within this share (EDSY rounds, the journal does not). */
const VALUE_TOLERANCE = 0.005;

/** Values where less is the better one, for a build's modifiers (EDSY's SLEF leaves LessIsGood out). */
const LESS_IS_GOOD = new Set(["mass", "powerdraw", "thermalload", "distributordraw", "jitter", "reloadtime", "fsdheatrate", "boottime"]);

export interface ModifierRow {
  label: string;
  ship: number | null;
  build: number | null;
  /** The side's value is the module's own (not engineered there): the other side's original. */
  shipBase: boolean;
  buildBase: boolean;
  text: string | null;
  /** (build - ship) / |ship|; null when a side has no number. */
  change: number | null;
  /** true: the build's value is the better one; false: the ship's; null: the same, or not known which way is better. */
  buildBetter: boolean | null;
}

/**
 * The values the engineering changed, both sides on one line: every label either side has. A side without that label
 * has the module's own value when both sides fit the same module (the other side's original), else none.
 */
export function compareModifiers(row: Pick<CompareRow, "ship" | "build">): ModifierRow[] {
  const s = row.ship?.modifiers ?? [];
  const b = row.build?.modifiers ?? [];
  const sameItem = !!row.ship && !!row.build && row.ship.item === row.build.item;
  const labels = [...new Set([...s.map((x) => x.label), ...b.map((x) => x.label)])].filter(Boolean);
  return labels.map((label) => {
    const sm = s.find((x) => x.label === label);
    const bm = b.find((x) => x.label === label);
    const shipVal = sm ? sm.value : sameItem ? (bm?.original ?? null) : null;
    const buildVal = bm ? bm.value : sameItem ? (sm?.original ?? null) : null;
    const less = sm ? sm.lessIsGood : bm?.lessIsGood || LESS_IS_GOOD.has(label.toLowerCase());
    const change = shipVal != null && buildVal != null && shipVal !== 0 ? (buildVal - shipVal) / Math.abs(shipVal) : null;
    const buildBetter = shipVal == null || buildVal == null || shipVal === buildVal ? null : less ? buildVal < shipVal : buildVal > shipVal;
    return {
      label,
      ship: shipVal,
      build: buildVal,
      shipBase: !sm && shipVal != null,
      buildBase: !bm && buildVal != null,
      text: sm?.text ?? bm?.text ?? null,
      change,
      buildBetter,
    };
  });
}

export interface StatRow {
  key: keyof EngShipStats | "value";
  label: string;
  unit: string;
  digits: number;
  ship: number | null;
  build: number | null;
  /** 1: more is better, -1: less is better, 0: neither. */
  better: 1 | -1 | 0;
}

const STATS: Omit<StatRow, "ship" | "build">[] = [
  { key: "maxJumpLy", label: "Max jump range", unit: "ly", digits: 2, better: 1 },
  { key: "unladenMass", label: "Unladen mass", unit: "t", digits: 1, better: -1 },
  { key: "cargo", label: "Cargo capacity", unit: "t", digits: 0, better: 1 },
  { key: "fuelMain", label: "Fuel tank", unit: "t", digits: 0, better: 0 },
  { key: "rebuy", label: "Rebuy", unit: "cr", digits: 0, better: -1 },
  { key: "value", label: "Value", unit: "cr", digits: 0, better: 0 },
];

/** The totals both builds carry, each as its own tool counted it (the game's Loadout, EDSY's SLEF). */
export function compareStats(build: PlanBuild, ship: EngShip | null): StatRow[] {
  const pick = (stats: EngShipStats | null | undefined, value: number | null | undefined, key: StatRow["key"]) =>
    key === "value" ? (value ?? null) : (stats?.[key] ?? null);
  return STATS.map((s) => ({ ...s, ship: pick(ship?.stats, ship?.value, s.key), build: pick(build.stats, build.value, s.key) })).filter(
    (r) => r.ship != null || r.build != null,
  );
}

export interface CombatRow {
  key: string;
  label: string;
  title?: string;
  unit: string;
  digits: number;
  ship: number | null;
  build: number | null;
  /** 1: more is better, -1: less is better, 0: neither. */
  better: 1 | -1 | 0;
  /** Shares 0..1, shown as %. */
  percent?: boolean;
}

const toStat = (m: { slot: string; item: string; on?: boolean; engineering: { modifiers: readonly { label: string; value: number | null }[] } | null }): StatModule => ({
  slot: m.slot,
  item: m.item,
  ...(m.on === false ? { on: false } : {}),
  modifiers: m.engineering?.modifiers ?? [],
});

/**
 * The combat and flight numbers of both (owner 2026-12-18: "also combat parameters and so on, shields, damage per
 * second, everything"), each worked out the same way from its modules (shared/shipStats.ts), so the two compare.
 * Rows neither side has anything for (no shield cells, no module reinforcement, no explosive weapons) are left out.
 */
export function compareCombat(data: ShipStatsData, build: PlanBuild, ship: EngShip | null): CombatRow[] {
  const s = ship?.modules ? shipCombatStats(data, ship.type, ship.modules.map(toStat)) : null;
  const b = shipCombatStats(data, build.ship, build.modules.map(toStat));
  if (!s && !b) return [];
  const rows: CombatRow[] = [];
  const add = (key: string, label: string, get: (x: ShipCombatStats) => number, unit: string, digits: number, better: 1 | -1 | 0, more: Partial<CombatRow> = {}) => {
    // A side with no shield generator has no shield numbers (its resistances are not 0 %, there is nothing to resist).
    const of = (x: ShipCombatStats | null) => (!x || (key.startsWith("shield") && key !== "shield-cells" && !x.hasShield) ? null : get(x));
    rows.push({ key, label, unit, digits, better, ship: of(s), build: of(b), ...more });
  };
  const any = (get: (x: ShipCombatStats) => number) => (s ? get(s) : 0) !== 0 || (b ? get(b) : 0) !== 0;
  // Worked out the same way for both sides (2026-12-20, the build editor: an edited build has no game totals); they
  // agree with the game's own Loadout figures (tests/shipStats.test.ts), and stand in for them on the page.
  add("jump", "Max jump range", (x) => x.jumpRange, "ly", 2, 1, { title: "Unladen, fuel for one jump aboard, as the game counts it" });
  add("mass", "Unladen mass", (x) => x.unladenMass, "t", 1, -1);
  add("cargo2", "Cargo capacity", (x) => x.cargoCap, "t", 0, 1);
  add("fuel2", "Fuel tank", (x) => x.fuelCap, "t", 0, 0);
  add("shield", "Shields", (x) => x.shield, "MJ", 1, 1, { title: "The generator on the hull's mass, boosters and Guardian shield reinforcements" });
  for (const [k, w] of [
    ["kinetic", "kinetic"],
    ["thermal", "thermal"],
    ["explosive", "explosive"],
  ] as const)
    add(`shield-${k}`, `Shield resistance, ${w}`, (x) => x.shieldResist[k], "", 1, 1, { percent: true });
  add("shield-regen", "Shield regeneration", (x) => x.shieldRegen, "MJ/s", 2, 1, { title: "While up; broken, the generator's own broken-regeneration rate applies" });
  if (any((x) => x.shieldCells)) add("shield-cells", "Shield cells, all of them", (x) => x.shieldCells, "MJ", 0, 1, { title: "Each cell's MJ times the cells loaded and spare, every bank" });
  add("armour", "Armour", (x) => x.armour, "", 0, 1, { title: "The hull's base armour with the bulkheads' boost, plus hull reinforcement packages" });
  for (const [k, w] of [
    ["kinetic", "kinetic"],
    ["thermal", "thermal"],
    ["explosive", "explosive"],
    ["caustic", "caustic"],
  ] as const)
    if (k !== "caustic" || any((x) => x.armourResist.caustic ?? 0)) add(`hull-${k}`, `Hull resistance, ${w}`, (x) => x.armourResist[k] ?? 0, "", 1, 1, { percent: true });
  if (any((x) => x.moduleProtection)) add("module-protection", "Module protection", (x) => x.moduleProtection, "", 0, 1, { percent: true });
  add("dps", "Damage per second", (x) => x.dps, "", 1, 1, { title: "Every weapon firing, before reloads (the game's own engineered values)" });
  for (const [k, w] of [
    ["kinetic", "kinetic"],
    ["thermal", "thermal"],
    ["explosive", "explosive"],
    ["absolute", "absolute"],
  ] as const)
    if (any((x) => x.dpsByType[k])) add(`dps-${k}`, `  of it ${w}`, (x) => x.dpsByType[k], "", 1, 1);
  add("dps-sustained", "Damage per second with reloads", (x) => x.sustainedDps, "", 1, 1, { title: "Over a long fight: each clip's firing time against its reload (ammunition aside)" });
  add("wep-time", "Firing before the weapons capacitor runs dry", (x) => x.wepTime, "s", 1, 1, { title: "Every weapon firing, four pips to WEP" });
  add("weapon-heat", "Heat from the weapons", (x) => x.weaponHeat, "/s", 1, -1);
  add("power", "Power to spare", (x) => x.powerCapacity - x.powerDraw, "MW", 2, 1, { title: "The power plant's output less what every module switched on draws, hardpoints deployed" });
  add("speed", "Top speed", (x) => x.topSpeed, "m/s", 0, 1, { title: "Four pips to ENG, a full tank, nothing in the hold" });
  add("boost", "Boost speed", (x) => x.boostSpeed, "m/s", 0, 1);
  return rows;
}
