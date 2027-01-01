/**
 * The Engineering tab's state (1.4.7; owner 2026-12-12: "Each module shown on the ship outline ... With options to
 * switch between ships that the user owns", on-foot engineering and the shopping list in too). Fed from the journal
 * like the Laboratory (shared/jumponium.ts, which keeps the materials); this keeps the rest:
 *
 * - **ships** by ShipID: type, name, ident, where it is (StoredShips), and its modules with their engineering as of
 *   its last `Loadout`. A ship never boarded since the journals began has no modules (shown as "board it once").
 *   `StoredShips` lists every owned ship but the one flown, so a ship missing from it (and not flown) was sold.
 * - **stored modules** (`StoredModules`, then the module store / retrieve / sell lines until the next one).
 * - **engineers**: known / invited / unlocked and rank (`EngineerProgress`).
 * - **on foot**: suits and their mods, weapons with grade and mods, loadouts (`SuitLoadout`, buys, sells, upgrades),
 *   and the ship locker's items, components, consumables and data (`ShipLocker`, full in nearly every line: 3,168 of
 *   3,427 in the owner's last 40 journals).
 * - **traders and brokers used**: the kind the game named at each market (`MaterialTrade.TraderType`,
 *   `TechnologyBroker.BrokerType`), which beats the economy rule's guess (docs/perf/build_engineering_stations.py),
 *   and the broker items unlocked.
 *
 * Pure: one journal line in, the state changed in place (true when it changed); the server keeps it in the journal
 * cache. Reading a line twice leaves the same state (tests/journalReplayGolden.test.ts).
 */

export interface EngModifier {
  label: string;
  value: number | null;
  original: number | null;
  /** True when a lower value is the better one. */
  lessIsGood: boolean;
  /** Text values (some modifiers have no number). */
  text?: string;
}

export interface EngEngineering {
  engineer: string | null;
  engineerId: number | null;
  blueprintId: number | null;
  blueprint: string;
  level: number;
  quality: number;
  effect: string | null;
  effectName: string | null;
  modifiers: EngModifier[];
}

export interface EngModule {
  slot: string;
  item: string;
  on: boolean;
  priority: number | null;
  health: number | null;
  value: number | null;
  engineering: EngEngineering | null;
}

/**
 * A ship's totals as its Loadout gives them (owner 2026-12-18: "Engineering build vs build comparison, same page -
 * EDSY/SLEF vs current build"): the game's own numbers, and EDSY's SLEF carries the same fields, so the two compare.
 */
export interface EngShipStats {
  /** The game's "max": empty hold, fuel for one jump. */
  maxJumpLy: number | null;
  unladenMass: number | null;
  cargo: number | null;
  fuelMain: number | null;
  fuelReserve: number | null;
  rebuy: number | null;
}

export interface EngShip {
  id: number;
  type: string;
  typeName: string | null;
  name: string;
  ident: string;
  /** When its modules were read (its last `Loadout`), null when never boarded since the journals began. */
  loadoutAt: string | null;
  modules: EngModule[] | null;
  /** Where it is: the commander's place for the ship flown; from `StoredShips` for the others. */
  system: string | null;
  station: string | null;
  marketId: number | null;
  inTransit: boolean;
  hot: boolean;
  value: number | null;
  /** From its last Loadout; absent in a cache from before (format 53 re-reads the journals). */
  stats?: EngShipStats | null;
}

export interface EngStoredModule {
  item: string;
  itemName: string | null;
  storageSlot: number | null;
  system: string | null;
  marketId: number | null;
  inTransit: boolean;
  hot: boolean;
  blueprint: string | null;
  level: number | null;
  quality: number | null;
  /** The `ModuleStore` line that put it here, so a re-read line is not stored twice; null from `StoredModules`. */
  at?: string | null;
}

export interface EngEngineerState {
  id: number;
  name: string;
  /** "Known" | "Invited" | "Acquainted" | "Unlocked" | "Barred" as the journal writes it. */
  progress: string | null;
  rank: number | null;
  rankProgress: number | null;
}

export interface EngSuit {
  id: number;
  /** The journal's name, e.g. "utilitysuit_class3". */
  name: string;
  displayName: string | null;
  grade: number | null;
  mods: string[];
}

export interface EngWeapon {
  id: number;
  name: string;
  displayName: string | null;
  grade: number | null;
  mods: string[];
}

export interface EngSuitLoadout {
  id: number;
  name: string;
  suitId: number;
  /** Slot name ("PrimaryWeapon1", ...) -> weapon id. */
  weapons: Record<string, number>;
}

export interface EngLocker {
  items: Record<string, number>;
  components: Record<string, number>;
  consumables: Record<string, number>;
  data: Record<string, number>;
}

export type EngCarrierKind = "fleet" | "squadron";

export interface EngineeringState {
  currentShipId: number | null;
  /** Where the commander is (the ship flown sits here). */
  here: { system: string | null; station: string | null; marketId: number | null };
  ships: Record<string, EngShip>;
  stored: EngStoredModule[] | null;
  storedAt: string | null;
  engineers: Record<string, EngEngineerState>;
  suits: Record<string, EngSuit>;
  weapons: Record<string, EngWeapon>;
  loadouts: Record<string, EngSuitLoadout>;
  currentLoadoutId: number | null;
  locker: EngLocker | null;
  lockerAt: string | null;
  /** MarketID of a carrier the commander has been to or owns -> which kind it is ({@link carrierOf}). */
  carriers: Record<string, EngCarrierKind>;
  /** MarketID -> "raw" | "manufactured" | "encoded", from the commander's own trades there. */
  traderKinds: Record<string, string>;
  /** MarketID -> "human" | "guardian", from the commander's own unlocks there. */
  brokerKinds: Record<string, string>;
  /** Broker items unlocked (the journal's item name, lower case) -> when. */
  brokerUnlocked: Record<string, string>;
  /**
   * What each broker purchase charged (TechnologyBroker Materials / Commodities), by item: the game's own cost, which
   * beats the published tables (they disagree for some items; research 2026-12-13).
   */
  brokerPaid: Record<string, EngBrokerPaid>;
  /**
   * Merc Coin held (Operations' currency, owner 2026-12-20: engineers charge it per roll on some blueprints), from the
   * last Statistics event (written at each login: Bank_Account.MercCoins_Current); null before one is read.
   */
  mercCoins?: { current: number; at: string } | null;
}

export interface EngBrokerPaid {
  at: string;
  broker: string | null;
  materials: Record<string, number>;
  commodities: Record<string, number>;
}

export function newEngineering(): EngineeringState {
  return {
    currentShipId: null,
    here: { system: null, station: null, marketId: null },
    ships: {},
    stored: null,
    storedAt: null,
    engineers: {},
    suits: {},
    weapons: {},
    loadouts: {},
    currentLoadoutId: null,
    locker: null,
    lockerAt: null,
    carriers: {},
    traderKinds: {},
    brokerKinds: {},
    brokerUnlocked: {},
    brokerPaid: {},
    mercCoins: null,
  };
}

export const ENGINEERING_EVENTS: ReadonlySet<string> = new Set([
  "Statistics",
  "LoadGame",
  "Loadout",
  "SetUserShipName",
  "StoredShips",
  "ShipyardBuy",
  "ShipyardNew",
  "ShipyardSwap",
  "ShipyardSell",
  "SellShipOnRebuy",
  "ShipyardTransfer",
  "StoredModules",
  "ModuleStore",
  "MassModuleStore",
  "ModuleRetrieve",
  "ModuleSellRemote",
  "FetchRemoteModule",
  "EngineerProgress",
  "EngineerCraft",
  "Location",
  "FSDJump",
  "CarrierJump",
  "Docked",
  "Undocked",
  "CarrierLocation",
  "CarrierStats",
  "SuitLoadout",
  "SwitchSuitLoadout",
  "CreateSuitLoadout",
  "DeleteSuitLoadout",
  "RenameSuitLoadout",
  "LoadoutEquipModule",
  "LoadoutRemoveModule",
  "BuySuit",
  "SellSuit",
  "UpgradeSuit",
  "BuyWeapon",
  "SellWeapon",
  "UpgradeWeapon",
  "ShipLocker",
  "MaterialTrade",
  "TechnologyBroker",
]);

type Line = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const lc = (v: unknown): string => str(v).trim().toLowerCase();
const numOr = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const id = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);
const arr = (v: unknown): Line[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Line[]) : []);
/** A `_Localised` text, unless it is a game symbol the localiser left as is ("$...;"). */
const loc = (v: unknown): string | null => {
  const s = str(v).trim();
  return s && !s.startsWith("$") ? s : null;
};
/** "utilitysuit_class3" -> 3; "wpn_m_assaultrifle_kinetic_fauto" + Class 2 -> 2. */
const gradeOf = (name: string, cls: unknown): number | null => numOr(cls) ?? numOr(Number(/_class(\d)/i.exec(name)?.[1]));

/** A Loadout's (or SLEF's) totals; null when it names none of them. */
export function loadoutStats(line: Record<string, unknown>): EngShipStats | null {
  const fuel = line.FuelCapacity && typeof line.FuelCapacity === "object" ? (line.FuelCapacity as Line) : null;
  const out: EngShipStats = {
    maxJumpLy: numOr(line.MaxJumpRange),
    unladenMass: numOr(line.UnladenMass),
    cargo: numOr(line.CargoCapacity),
    fuelMain: numOr(fuel?.Main),
    fuelReserve: numOr(fuel?.Reserve),
    rebuy: numOr(line.Rebuy),
  };
  return Object.values(out).some((v) => v != null) ? out : null;
}

/** A module's modifiers as the journal (or SLEF) lists them. EDSY's SLEF has no LessIsGood: false there. */
export function modifiersOf(v: unknown): EngModifier[] {
  return arr(v).map((m) => {
    const out: EngModifier = {
      label: str(m.Label),
      value: numOr(m.Value),
      original: numOr(m.OriginalValue),
      lessIsGood: m.LessIsGood === 1 || m.LessIsGood === true,
    };
    if (typeof m.ValueStr === "string" && m.ValueStr) out.text = m.ValueStr;
    return out;
  });
}

function engineeringOf(v: unknown): EngEngineering | null {
  if (!v || typeof v !== "object") return null;
  const e = v as Line;
  const blueprint = str(e.BlueprintName);
  if (!blueprint) return null;
  return {
    engineer: str(e.Engineer) || null,
    engineerId: id(e.EngineerID),
    blueprintId: id(e.BlueprintID),
    blueprint,
    level: numOr(e.Level) ?? 0,
    quality: numOr(e.Quality) ?? 0,
    effect: str(e.ExperimentalEffect) || null,
    effectName: loc(e.ExperimentalEffect_Localised),
    modifiers: modifiersOf(e.Modifiers),
  };
}

/**
 * Login lines name what the commander is in, not always a ship (review 2026-12-13, his journals): on foot a suit
 * ("UtilitySuit_Class1" with ShipID 4293000001), in the SRV "TestBuggy" with the ship's own id, so a suit became a
 * phantom ship and the SRV's name replaced the ship's type (and so its modules, as "another ship").
 */
const ON_FOOT = /suit_class\d|^flightsuit$/i;
// Apex taxis ("adder_taxi") too: no ship of the commander's (Fable review 2026-12-15, by the reader).
const VEHICLE = /^testbuggy$|^combat_multicrew_srv|^mev_|^lander\d|_fighter$|^gdn_hybrid_fighter|_taxi$/i;
export const isSuitOrVehicle = (type: unknown): boolean => typeof type === "string" && (ON_FOOT.test(type) || VEHICLE.test(type));

function ship(st: EngineeringState, shipId: number, type?: string): EngShip {
  const k = String(shipId);
  let s = st.ships[k];
  if (!s) {
    s = {
      id: shipId,
      type: lc(type),
      typeName: null,
      name: "",
      ident: "",
      loadoutAt: null,
      modules: null,
      system: null,
      station: null,
      marketId: null,
      inTransit: false,
      hot: false,
      value: null,
      stats: null,
    };
    st.ships[k] = s;
  } else if (type && lc(type) !== s.type) {
    // A ShipID of another type is another ship (the owner's journals reuse id 1: a Cobra Mk V's in 2025, a Cobra
    // Mk III's now): the old one's modules, name and value are not this one's.
    if (s.type) {
      s.modules = null;
      s.loadoutAt = null;
      s.name = "";
      s.ident = "";
      s.typeName = null;
      s.value = null;
      s.stats = null;
    }
    s.type = lc(type);
  }
  return s;
}

/** The game's numbers for carriers of both kinds, mixed; the stations built by commanders come after them. */
const isCarrierNumber = (market: number): boolean => market >= 3_700_000_000 && market < 3_750_000_000;

/**
 * Which kind of carrier `market` is. Docked at one of a squadron, the game says "FleetCarrier" too, and `StoredShips`
 * gives a ship elsewhere the bare number: what tells them apart is the name, "ABC-12D" for a fleet carrier and the
 * squadron's four characters for the other. The commander's own say it themselves (`CarrierType`). A ship is stored only
 * where one has docked, so the name was there before the ship. True when it is news.
 */
function noteCarrier(st: EngineeringState, market: number | null, name: unknown, type?: unknown): boolean {
  if (market == null || !isCarrierNumber(market)) return false;
  const n = str(name).trim();
  const kind: EngCarrierKind | null =
    type === "SquadronCarrier" || (!type && /^[A-Z0-9]{4}$/.test(n)) ? "squadron" : type === "FleetCarrier" || /^[A-Z0-9]{3}-[A-Z0-9]{3}$/.test(n) ? "fleet" : null;
  if (!kind || st.carriers[String(market)] === kind) return false;
  st.carriers[String(market)] = kind;
  return true;
}

/** The kind of carrier a ship is stored on; null when it is on none, on its way, or on one the journals do not name. */
export const carrierOf = (st: Pick<EngineeringState, "carriers">, s: Pick<EngShip, "marketId" | "inTransit">): EngCarrierKind | null =>
  s.inTransit || s.marketId == null ? null : (st.carriers[String(s.marketId)] ?? null);

/** A carrier takes what is stored on it along: the ships and modules there are where it is now. True when some moved. */
function moveWithCarrier(st: EngineeringState, market: number | null, system: string | null): boolean {
  if (market == null || !system || !isCarrierNumber(market)) return false;
  const moved = [...Object.values(st.ships), ...(st.stored ?? [])].filter((x) => x.marketId === market && x.system !== system);
  for (const x of moved) x.system = system;
  return moved.length > 0;
}

/** The ship flown sits where the commander is. */
function placeCurrent(st: EngineeringState): void {
  const s = st.currentShipId != null ? st.ships[String(st.currentShipId)] : undefined;
  if (!s) return;
  s.system = st.here.system;
  s.station = st.here.station;
  s.marketId = st.here.marketId;
  s.inTransit = false;
}

function counts(list: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of arr(list)) {
    const n = lc(x.Name);
    if (n) out[n] = (out[n] ?? 0) + (numOr(x.Count) ?? 0);
  }
  return out;
}

/**
 * The ship locker from a ShipLocker line or the ShipLocker.json file the empty lines point at (17 % of the owner's
 * lines are empty, 2026-12-13); null when it holds no lists.
 */
export function lockerFrom(o: unknown): EngLocker | null {
  if (!o || typeof o !== "object") return null;
  const j = o as Line;
  if (!Array.isArray(j.Items) && !Array.isArray(j.Components)) return null;
  return { items: counts(j.Items), components: counts(j.Components), consumables: counts(j.Consumables), data: counts(j.Data) };
}

function weaponFrom(st: EngineeringState, m: Line): number | null {
  const wid = id(m.SuitModuleID);
  if (wid == null) return null;
  const name = lc(m.ModuleName);
  st.weapons[String(wid)] = {
    id: wid,
    name,
    displayName: loc(m.ModuleName_Localised),
    grade: gradeOf(name, m.Class),
    mods: Array.isArray(m.WeaponMods) ? (m.WeaponMods as unknown[]).map(lc).filter(Boolean) : [],
  };
  return wid;
}

function suitFrom(st: EngineeringState, line: Line, nameKey = "SuitName"): number | null {
  const sid = id(line.SuitID);
  if (sid == null) return null;
  const name = lc(line[nameKey]);
  const old = st.suits[String(sid)];
  st.suits[String(sid)] = {
    id: sid,
    name: name || old?.name || "",
    displayName: loc(line[`${nameKey}_Localised`]) ?? old?.displayName ?? null,
    grade: gradeOf(name || old?.name || "", line.Class) ?? old?.grade ?? null,
    mods: Array.isArray(line.SuitMods) ? (line.SuitMods as unknown[]).map(lc).filter(Boolean) : (old?.mods ?? []),
  };
  return sid;
}

function loadoutFrom(st: EngineeringState, line: Line): void {
  const lid = id(line.LoadoutID);
  const sid = suitFrom(st, line);
  if (lid == null || sid == null) return;
  const weapons: Record<string, number> = {};
  for (const m of arr(line.Modules)) {
    const wid = weaponFrom(st, m);
    const slot = str(m.SlotName);
    if (wid != null && slot) weapons[slot] = wid;
  }
  st.loadouts[String(lid)] = { id: lid, name: str(line.LoadoutName), suitId: sid, weapons };
}

export function engineeringLine(st: EngineeringState, line: Line): boolean {
  const ev = line.event;
  const at = str(line.timestamp) || null;
  switch (ev) {
    case "LoadGame": {
      const sid = id(line.ShipID);
      if (sid == null) return false; // on foot or in a taxi: the ship flown is not known from this line
      if (ON_FOOT.test(str(line.Ship))) return false; // a suit: the ship flown is not known from this line
      if (VEHICLE.test(str(line.Ship))) {
        // In the SRV or a fighter: the id is the ship's, its type is not.
        if (!st.ships[String(sid)]) return false;
        st.currentShipId = sid;
        placeCurrent(st);
        break;
      }
      const s = ship(st, sid, str(line.Ship));
      if (typeof line.ShipName === "string") s.name = line.ShipName.trim();
      if (typeof line.ShipIdent === "string") s.ident = line.ShipIdent.trim();
      st.currentShipId = sid;
      placeCurrent(st);
      break;
    }
    case "Loadout": {
      const sid = id(line.ShipID);
      if (sid == null || isSuitOrVehicle(line.Ship)) return false;
      const s = ship(st, sid, str(line.Ship));
      if (typeof line.ShipName === "string") s.name = line.ShipName.trim();
      if (typeof line.ShipIdent === "string") s.ident = line.ShipIdent.trim();
      s.value = numOr(line.HullValue) != null ? (numOr(line.HullValue) ?? 0) + (numOr(line.ModulesValue) ?? 0) : s.value;
      s.stats = loadoutStats(line);
      s.loadoutAt = at;
      s.modules = arr(line.Modules).map((m) => ({
        slot: str(m.Slot),
        item: lc(m.Item),
        on: m.On !== false,
        priority: numOr(m.Priority),
        health: numOr(m.Health),
        value: numOr(m.Value),
        engineering: engineeringOf(m.Engineering),
      }));
      st.currentShipId = sid;
      placeCurrent(st);
      break;
    }
    /*
      A roll at an engineer (Fable review 2026-12-13, K1): the game writes no Loadout after it until the next login or
      outfitting visit, so the module flown takes the craft's engineering here (the line carries the whole of it:
      blueprint, grade, quality, effect, every modifier).
    */
    case "EngineerCraft": {
      const s = st.currentShipId != null ? st.ships[String(st.currentShipId)] : undefined;
      const slot = str(line.Slot);
      const item = lc(line.Module);
      const m = s?.modules?.find((x) => x.slot === slot && (!item || x.item === item));
      const e = engineeringOf(line);
      if (!m || !e) return false;
      // One roll line in seven of his carries no experimental effect though the module has one (Fable review R5): the
      // effect named as applied, else the module's own while the blueprint stays (a new blueprint clears it in the game).
      if (!e.effect) {
        const applied = str(line.ApplyExperimentalEffect);
        if (applied) {
          e.effect = applied;
          e.effectName = loc(line.ApplyExperimentalEffect_Localised);
        } else if (m.engineering?.effect && m.engineering.blueprint === e.blueprint) {
          e.effect = m.engineering.effect;
          e.effectName = m.engineering.effectName;
        }
      }
      m.engineering = e;
      break;
    }
    case "SetUserShipName": {
      const sid = id(line.ShipID);
      if (sid == null) return false;
      const s = ship(st, sid, str(line.Ship));
      s.name = str(line.UserShipName).trim();
      s.ident = str(line.UserShipId).trim();
      break;
    }
    case "StoredShips": {
      noteCarrier(st, id(line.MarketID), line.StationName);
      const owned = new Set<string>();
      if (st.currentShipId != null) owned.add(String(st.currentShipId));
      for (const x of arr(line.ShipsHere)) {
        const sid = id(x.ShipID);
        if (sid == null) continue;
        const s = ship(st, sid, str(x.ShipType));
        owned.add(String(sid));
        s.typeName = loc(x.ShipType_Localised) ?? s.typeName;
        if (typeof x.Name === "string") s.name = x.Name.trim();
        s.system = str(line.StarSystem) || null;
        s.station = str(line.StationName) || null;
        s.marketId = id(line.MarketID);
        s.inTransit = false;
        s.hot = x.Hot === true;
        s.value = numOr(x.Value) ?? s.value;
      }
      for (const x of arr(line.ShipsRemote)) {
        const sid = id(x.ShipID);
        if (sid == null) continue;
        const s = ship(st, sid, str(x.ShipType));
        owned.add(String(sid));
        s.typeName = loc(x.ShipType_Localised) ?? s.typeName;
        if (typeof x.Name === "string") s.name = x.Name.trim();
        s.inTransit = x.InTransit === true;
        s.system = s.inTransit ? null : str(x.StarSystem) || null;
        s.station = null;
        s.marketId = s.inTransit ? null : id(x.ShipMarketID);
        s.hot = x.Hot === true;
        s.value = numOr(x.Value) ?? s.value;
      }
      // Every owned ship but the one flown is in the list: any other was sold (or lost) since.
      for (const k of Object.keys(st.ships)) if (!owned.has(k)) delete st.ships[k];
      break;
    }
    case "ShipyardBuy": {
      // The ship traded in for the new one (`ShipyardNew` follows) is gone; without its number, it is the one flown.
      const sold = id(line.SellShipID) ?? (str(line.SellOldShip) ? st.currentShipId : null);
      if (sold == null || !st.ships[String(sold)]) return false;
      delete st.ships[String(sold)];
      break;
    }
    case "ShipyardNew": {
      const sid = id(line.NewShipID);
      if (sid == null) return false;
      ship(st, sid, str(line.ShipType)).typeName = loc(line.ShipType_Localised);
      st.currentShipId = sid;
      placeCurrent(st);
      break;
    }
    case "ShipyardSwap": {
      const sid = id(line.ShipID);
      if (sid == null) return false;
      const old = id(line.StoreShipID);
      if (old != null && st.ships[String(old)]) {
        const o = st.ships[String(old)]!;
        o.system = st.here.system;
        o.station = st.here.station;
        o.marketId = st.here.marketId;
      }
      const sold = id(line.SellShipID);
      if (sold != null) delete st.ships[String(sold)];
      ship(st, sid, str(line.ShipType)).typeName = loc(line.ShipType_Localised) ?? st.ships[String(sid)]?.typeName ?? null;
      st.currentShipId = sid;
      placeCurrent(st);
      break;
    }
    case "ShipyardSell":
    case "SellShipOnRebuy": {
      const sid = id(line.SellShipID ?? line.SellShipId);
      if (sid == null) return false;
      delete st.ships[String(sid)];
      break;
    }
    case "ShipyardTransfer": {
      const sid = id(line.ShipID);
      if (sid == null) return false;
      const s = ship(st, sid, str(line.ShipType));
      // On its way here; it arrives after TransferTime seconds.
      s.inTransit = true;
      s.system = st.here.system;
      s.station = st.here.station;
      s.marketId = id(line.MarketID) ?? st.here.marketId;
      break;
    }
    case "Location":
    case "FSDJump":
    case "CarrierJump":
      st.here = {
        system: str(line.StarSystem) || st.here.system,
        station: line.Docked === true ? str(line.StationName) || null : null,
        marketId: line.Docked === true ? id(line.MarketID) : null,
      };
      noteCarrier(st, st.here.marketId, st.here.station);
      moveWithCarrier(st, st.here.marketId, st.here.system);
      placeCurrent(st);
      break;
    case "Docked":
      st.here = { system: str(line.StarSystem) || st.here.system, station: str(line.StationName) || null, marketId: id(line.MarketID) };
      noteCarrier(st, st.here.marketId, st.here.station);
      moveWithCarrier(st, st.here.marketId, st.here.system);
      placeCurrent(st);
      break;
    case "CarrierLocation":
    case "CarrierStats": {
      const carrier = id(line.CarrierID);
      // Its jumps without the commander aboard: `CarrierLocation` says where it went (`CarrierStats` names no system).
      const moved = moveWithCarrier(st, carrier, str(line.StarSystem) || null);
      return noteCarrier(st, carrier, line.Callsign, line.CarrierType) || moved;
    }
    case "Undocked":
      st.here = { ...st.here, station: null, marketId: null };
      placeCurrent(st);
      break;
    case "StoredModules":
      st.stored = arr(line.Items).map((x) => ({
        item: lc(x.Name),
        itemName: loc(x.Name_Localised),
        storageSlot: id(x.StorageSlot),
        system: x.InTransit === true ? null : str(x.StarSystem) || null,
        marketId: x.InTransit === true ? null : id(x.MarketID),
        inTransit: x.InTransit === true,
        hot: x.Hot === true,
        blueprint: str(x.EngineerModifications) || null,
        level: numOr(x.Level),
        quality: numOr(x.Quality),
      }));
      st.storedAt = at;
      break;
    case "ModuleStore":
    case "MassModuleStore": {
      if (!st.stored) return false; // nothing known to add to until the first StoredModules
      const items = ev === "ModuleStore" ? [line] : arr(line.Items);
      // A line read twice stores nothing new, but two identical modules in one line are two (review 2026-12-13
      // 3.5): the n-th copy of an item in this line is new while fewer than n of it carry this line's time.
      const nth = new Map<string, number>();
      for (const x of items) {
        const item = lc(ev === "ModuleStore" ? x.StoredItem : x.Name);
        if (!item) continue;
        const n = (nth.get(item) ?? 0) + 1;
        nth.set(item, n);
        if (st.stored.filter((m) => m.at === at && m.item === item).length >= n) continue;
        st.stored.push({
          item,
          itemName: loc(ev === "ModuleStore" ? x.StoredItem_Localised : x.Name_Localised),
          storageSlot: null,
          system: st.here.system,
          marketId: id(line.MarketID) ?? st.here.marketId,
          inTransit: false,
          hot: x.Hot === true,
          blueprint: str(x.EngineerModifications) || null,
          level: numOr(x.Level),
          quality: numOr(x.Quality),
          at,
        });
      }
      break;
    }
    case "ModuleRetrieve": {
      if (!st.stored) return false;
      const item = lc(line.RetrievedItem);
      const market = id(line.MarketID) ?? st.here.marketId;
      const i = st.stored.findIndex((x) => x.item === item && (market == null || x.marketId === market));
      if (i >= 0) st.stored.splice(i, 1);
      break;
    }
    case "ModuleSellRemote": {
      if (!st.stored) return false;
      const slot = id(line.StorageSlot);
      const item = lc(line.SellItem);
      // A module stored since the last StoredModules has no slot yet: matched by its item then.
      let i = slot == null ? -1 : st.stored.findIndex((x) => x.storageSlot === slot);
      if (i < 0) i = st.stored.findIndex((x) => x.item === item && (slot == null || x.storageSlot == null));
      if (i >= 0) st.stored.splice(i, 1);
      break;
    }
    case "FetchRemoteModule": {
      if (!st.stored) return false;
      const slot = id(line.StorageSlot);
      const item = lc(line.StoredItem);
      // As for a sale: a module stored since the last StoredModules has no slot yet, so it is found by its item.
      const x =
        (slot != null ? st.stored.find((m) => m.storageSlot === slot) : undefined) ??
        (item ? st.stored.find((m) => m.storageSlot == null && m.item === item && !m.inTransit) : undefined);
      if (x) {
        x.inTransit = true;
        x.system = st.here.system;
        x.marketId = st.here.marketId;
      }
      break;
    }
    case "Statistics": {
      const bank = line.Bank_Account as Record<string, unknown> | undefined;
      const n = bank && typeof bank.MercCoins_Current === "number" ? bank.MercCoins_Current : null;
      if (n != null) st.mercCoins = { current: n, at: str(line.timestamp) };
      break;
    }
    case "EngineerProgress": {
      const list = Array.isArray(line.Engineers) ? arr(line.Engineers) : [line];
      for (const e of list) {
        const eid = id(e.EngineerID);
        if (eid == null) continue;
        const old = st.engineers[String(eid)];
        st.engineers[String(eid)] = {
          id: eid,
          name: str(e.Engineer) || old?.name || "",
          progress: str(e.Progress) || old?.progress || null,
          rank: numOr(e.Rank) ?? old?.rank ?? null,
          rankProgress: numOr(e.RankProgress) ?? old?.rankProgress ?? null,
        };
      }
      break;
    }
    case "SuitLoadout":
    case "SwitchSuitLoadout":
    case "CreateSuitLoadout":
      loadoutFrom(st, line);
      if (ev !== "CreateSuitLoadout") st.currentLoadoutId = id(line.LoadoutID);
      break;
    case "DeleteSuitLoadout": {
      const lid = id(line.LoadoutID);
      if (lid != null) delete st.loadouts[String(lid)];
      break;
    }
    case "RenameSuitLoadout": {
      const l = st.loadouts[String(id(line.LoadoutID))];
      if (l) l.name = str(line.LoadoutName);
      break;
    }
    case "LoadoutEquipModule": {
      const wid = weaponFrom(st, line);
      const l = st.loadouts[String(id(line.LoadoutID))];
      if (l && wid != null && str(line.SlotName)) l.weapons[str(line.SlotName)] = wid;
      break;
    }
    case "LoadoutRemoveModule": {
      const l = st.loadouts[String(id(line.LoadoutID))];
      if (l && str(line.SlotName)) delete l.weapons[str(line.SlotName)];
      break;
    }
    case "BuySuit":
      suitFrom(st, line, "Name");
      break;
    case "UpgradeSuit": {
      const s = st.suits[String(id(line.SuitID))];
      if (s) s.grade = numOr(line.Class) ?? s.grade;
      else suitFrom(st, line, "Name");
      break;
    }
    case "SellSuit": {
      const sid = id(line.SuitID);
      if (sid != null) delete st.suits[String(sid)];
      break;
    }
    case "BuyWeapon":
      weaponFrom(st, { ...line, ModuleName: line.Name, ModuleName_Localised: line.Name_Localised });
      break;
    case "UpgradeWeapon": {
      const w = st.weapons[String(id(line.SuitModuleID))];
      if (w) w.grade = numOr(line.Class) ?? w.grade;
      else weaponFrom(st, { ...line, ModuleName: line.Name, ModuleName_Localised: line.Name_Localised });
      break;
    }
    case "SellWeapon": {
      const wid = id(line.SuitModuleID);
      if (wid != null) delete st.weapons[String(wid)];
      break;
    }
    case "ShipLocker":
      // An empty line points at ShipLocker.json; the full ones (nearly all) carry the lists.
      {
        const l = lockerFrom(line);
        if (!l) return false;
        st.locker = l;
      }
      st.lockerAt = at;
      break;
    case "MaterialTrade": {
      const m = id(line.MarketID);
      const k = lc(line.TraderType);
      if (m == null || !k || st.traderKinds[String(m)] === k) return false;
      st.traderKinds[String(m)] = k;
      break;
    }
    case "TechnologyBroker": {
      const m = id(line.MarketID);
      const k = lc(line.BrokerType);
      if (m != null && k) st.brokerKinds[String(m)] = k;
      const paid: EngBrokerPaid = { at: at ?? "", broker: k || null, materials: counts(line.Materials), commodities: counts(line.Commodities) };
      for (const it of arr(line.ItemsUnlocked)) {
        const n = lc(it.Name);
        if (!n) continue;
        st.brokerUnlocked[n] ??= at ?? "";
        st.brokerPaid[n] = paid;
      }
      break;
    }
    default:
      return false;
  }
  return true;
}

/** A cache's copy back to a state, tolerating fields an older cache lacks. */
export function hydrateEngineering(v: unknown): EngineeringState {
  const base = newEngineering();
  if (!v || typeof v !== "object") return base;
  const o = v as Partial<EngineeringState>;
  // A cache from before the suit / SRV fix may hold a suit as a ship: dropped here rather than replaying every log.
  const ships = o.ships && typeof o.ships === "object" ? Object.fromEntries(Object.entries(o.ships).filter(([, x]) => !isSuitOrVehicle(x?.type))) : {};
  const current = o.currentShipId != null && ships[String(o.currentShipId)] ? o.currentShipId : null;
  return {
    ...base,
    ...o,
    currentShipId: current,
    here: { ...base.here, ...(o.here ?? {}) },
    ships,
    engineers: o.engineers && typeof o.engineers === "object" ? o.engineers : {},
    suits: o.suits && typeof o.suits === "object" ? o.suits : {},
    weapons: o.weapons && typeof o.weapons === "object" ? o.weapons : {},
    loadouts: o.loadouts && typeof o.loadouts === "object" ? o.loadouts : {},
    stored: Array.isArray(o.stored) ? o.stored : null,
    carriers: o.carriers && typeof o.carriers === "object" ? o.carriers : {},
    traderKinds: o.traderKinds && typeof o.traderKinds === "object" ? o.traderKinds : {},
    brokerKinds: o.brokerKinds && typeof o.brokerKinds === "object" ? o.brokerKinds : {},
    brokerUnlocked: o.brokerUnlocked && typeof o.brokerUnlocked === "object" ? o.brokerUnlocked : {},
    brokerPaid: o.brokerPaid && typeof o.brokerPaid === "object" ? o.brokerPaid : {},
    mercCoins: o.mercCoins && typeof o.mercCoins.current === "number" ? o.mercCoins : null,
  };
}
