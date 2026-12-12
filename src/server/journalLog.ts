/**
 * The Session log's full journal list (owner 2026-12-12: "It should be a full log similar to EDDiscovery's main
 * screen, not just visited systems landings footfalls and so on. Scan my journal files, separate each message type
 * and add it to the session log ... this session, last day, last 7 days, last 30 days, last 3 months, 6 months, 1 year,
 * and a custom time period ... with search for specific entries").
 *
 * Every journal line in a time range, newest first, as one row: when, the event's name in words ("DockingGranted" ->
 * "Docking Granted") and one line of what it says ("Kershner Terminal on pad 2, Type: Coriolis"). The 191 event types
 * in the owner's journals (461,413 lines, 2023-10 .. 2026-12) each get a row; the common ones have their own wording
 * (DESCRIBE), the rest the line's first few plain fields.
 *
 * Read straight from the journal files on each ask: files whose span misses the range are skipped by their first and
 * last timestamp (cached per file), lines are read newest first, and a page stops at `limit` rows with a cursor to go
 * on from. A search matches the event's name, the row's text and the raw line (so a system, body or station name
 * always matches). Each row carries an id (its file and line) and a category for its icon.
 *
 * Live (owner 2026-12-12: "session log does not get live events"): the window asks every 2 s for the rows after its
 * newest id (`readJournalLogNewer`), which reads only the newest file or two, and those only when they changed.
 * Every event shows but Music (owner: "Should include all types of alerts aside from music").
 */
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
  JournalLogCategory,
  JournalLogLineDTO,
  JournalLogNewerDTO,
  JournalLogPageDTO,
  JournalLogRowDTO,
  JournalLogStatsDTO,
} from "../shared/journalLog.js";
import { bodyKey } from "../shared/bodyKey.js";
import { playerBuyPriceOf, stationBuyPriceOf } from "../shared/colonize/marketPrice.js";

export type { JournalLogPageDTO, JournalLogRowDTO };

/**
 * The only lines left out (owner 2026-12-12: "all types of alerts aside from music"; "ShipLocker also has to be
 * hidden": it is written at every embark, disembark and locker change, 27,211 of his lines).
 */
export const HIDDEN_EVENTS = new Set(["Music", "ShipLocker"]);

/* ------------------------------------------------------------------------------------------------ icons */

const CATEGORY_EVENTS: Record<JournalLogCategory, string[]> = {
  travel: [
    "FSDJump", "StartJump", "FSDTarget", "Location", "SupercruiseEntry", "SupercruiseExit", "SupercruiseDestinationDrop",
    "NavRoute", "NavRouteClear", "JetConeBoost", "JetConeDamage", "USSDrop", "BookTaxi", "BookDropship",
  ],
  scan: [
    "Scan", "FSSDiscoveryScan", "FSSAllBodiesFound", "FSSSignalDiscovered", "FSSBodySignals", "SAAScanComplete",
    "SAASignalsFound", "DiscoveryScan", "NavBeaconScan", "ScanBaryCentre", "CodexEntry", "DataScanned", "DatalinkScan",
    "MaterialDiscovered",
  ],
  bio: ["ScanOrganic", "SellOrganicData"],
  dock: [
    "DockingRequested", "DockingGranted", "DockingDenied", "DockingCancelled", "DockingTimeout", "Docked", "Undocked",
    "ApproachBody", "LeaveBody", "ApproachSettlement", "Touchdown", "Liftoff",
  ],
  combat: [
    "ShipTargeted", "UnderAttack", "ShieldState", "HullDamage", "Died", "Resurrect", "Bounty", "FactionKillBond",
    "Interdicted", "Interdiction", "EscapeInterdiction", "CommitCrime", "CrimeVictim", "PayFines", "PayBounties",
    "HeatWarning", "HeatDamage", "SystemsShutdown", "SRVDestroyed", "FighterDestroyed", "CapShipBond", "DatalinkVoucher",
  ],
  comms: [
    "ReceiveText", "SendText", "Friends", "WingAdd", "WingInvite", "WingJoin", "WingLeave", "CrewMemberJoins",
    "CrewMemberQuits", "CrewMemberRoleChange", "KickCrewMember", "EndCrewSession", "CrewLaunchFighter",
    "SharedBookmarkToSquadron", "SquadronStartup",
  ],
  mission: [
    "MissionAccepted", "MissionCompleted", "MissionFailed", "MissionAbandoned", "MissionRedirected", "Missions",
    "CargoDepot", "CommunityGoal", "CommunityGoalJoin", "CommunityGoalReward", "CommunityGoalDiscard",
  ],
  trade: [
    "Market", "MarketBuy", "MarketSell", "Cargo", "CollectCargo", "EjectCargo", "CargoTransfer", "MiningRefined",
    "ProspectedAsteroid", "AsteroidCracked", "LaunchDrone", "BuyDrones", "SellDrones", "BuyTradeData",
    "ColonisationConstructionDepot", "ColonisationContribution", "ColonisationSystemClaim",
    "ColonisationBeaconDeployed", "CompleteConstruction",
  ],
  money: [
    "RefuelAll", "RefuelPartial", "RepairAll", "Repair", "BuyAmmo", "RedeemVoucher", "SellExplorationData",
    "MultiSellExplorationData", "BuyExplorationData", "PowerplaySalary", "Statistics",
  ],
  ship: [
    "Loadout", "ModuleInfo", "ModuleBuy", "ModuleSell", "ModuleSellRemote", "ModuleStore", "ModuleRetrieve", "ModuleSwap",
    "MassModuleStore", "FetchRemoteModule", "StoredModules", "StoredShips", "Shipyard", "ShipyardBuy", "ShipyardNew",
    "ShipyardSell", "ShipyardSwap", "ShipyardTransfer", "ShipyardRedeem", "ShipRedeemed", "SetUserShipName", "Outfitting",
    "FuelScoop", "ReservoirReplenished", "AfmuRepairs", "RepairDrone", "RebootRepair", "LaunchSRV", "DockSRV",
    "LaunchFighter", "DockFighter", "LaunchVessel", "RestockVehicle", "ClearImpound", "UseConsumable",
  ],
  materials: [
    "MaterialCollected", "MaterialDiscarded", "MaterialTrade", "Materials", "Synthesis", "EngineerCraft",
    "EngineerProgress", "EngineerContribution", "ShipLocker", "Backpack", "BackpackChange", "CollectItems", "DropItems",
    "TechnologyBroker", "BuyMicroResources", "SellMicroResources", "TradeMicroResources",
  ],
  onfoot: [
    "Embark", "Disembark", "SuitLoadout", "SwitchSuitLoadout", "CreateSuitLoadout", "DeleteSuitLoadout",
    "LoadoutEquipModule", "BuySuit", "SellSuit", "BuyWeapon", "SellWeapon", "UpgradeSuit", "UpgradeWeapon",
  ],
  carrier: [
    "CarrierJump", "CarrierJumpRequest", "CarrierJumpCancelled", "CarrierLocation", "CarrierStats", "CarrierFinance",
    "CarrierBankTransfer", "CarrierBuy", "CarrierCrewServices", "CarrierDockingPermission", "CarrierTradeOrder",
    "CarrierDepositFuel", "CarrierNameChange", "CarrierDecommission",
  ],
  game: [
    "Fileheader", "LoadGame", "Commander", "Shutdown", "Rank", "Progress", "Reputation", "Promotion", "Powerplay",
    "GameModeChange", "Music", "Continued",
  ],
  media: ["Screenshot"],
  other: [],
};

const CATEGORY = new Map<string, JournalLogCategory>();
for (const [cat, events] of Object.entries(CATEGORY_EVENTS) as [JournalLogCategory, string[]][]) {
  for (const e of events) if (!CATEGORY.has(e)) CATEGORY.set(e, cat);
}

/** The icon of each event (client/sessionLogIcons.tsx draws them); an event not here takes its kind's glyph. */
const ICON_EVENTS: Record<string, string[]> = {
  jump: ["FSDJump", "CarrierJump"],
  charge: ["StartJump"],
  pin: ["FSDTarget", "Location", "CarrierLocation"],
  route: ["NavRoute", "NavRouteClear"],
  "sc-in": ["SupercruiseEntry"],
  "sc-out": ["SupercruiseExit", "SupercruiseDestinationDrop", "USSDrop"],
  jet: ["JetConeBoost", "JetConeDamage"],
  ticket: ["BookTaxi", "BookDropship", "CancelTaxi"],
  radar: ["FSSDiscoveryScan", "FSSAllBodiesFound", "DiscoveryScan", "NavBeaconScan"],
  signal: ["FSSSignalDiscovered", "FSSBodySignals", "SAASignalsFound"],
  map: ["SAAScanComplete"],
  bary: ["ScanBaryCentre"],
  codex: ["CodexEntry"],
  data: ["DataScanned", "DatalinkScan", "DatalinkVoucher"],
  leaf: ["ScanOrganic", "SellOrganicData"],
  station: ["Docked", "Market", "Shipyard", "Outfitting"],
  undock: ["Undocked"],
  pad: ["DockingRequested", "DockingGranted"],
  denied: ["DockingDenied", "DockingCancelled", "DockingTimeout"],
  land: ["Touchdown"],
  liftoff: ["Liftoff"],
  orbit: ["ApproachBody", "LeaveBody", "ApproachSettlement"],
  crosshair: ["ShipTargeted"],
  impact: ["UnderAttack", "HullDamage"],
  skull: ["Died", "SRVDestroyed", "FighterDestroyed"],
  revive: ["Resurrect"],
  medal: ["Bounty", "FactionKillBond", "CapShipBond", "RedeemVoucher"],
  magnet: ["Interdicted", "Interdiction", "EscapeInterdiction"],
  warning: ["CommitCrime", "CrimeVictim", "PayFines", "PayBounties"],
  flame: ["HeatWarning", "HeatDamage", "SystemsShutdown"],
  chat: ["ReceiveText"],
  "chat-out": ["SendText"],
  people: ["Friends", "WingAdd", "WingInvite", "WingJoin", "WingLeave", "CrewMemberJoins", "CrewMemberQuits", "CrewMemberRoleChange", "KickCrewMember", "EndCrewSession", "JoinACrew", "QuitACrew", "SquadronStartup", "SharedBookmarkToSquadron"],
  flag: ["MissionAccepted", "MissionRedirected"],
  "flag-done": ["MissionCompleted"],
  "flag-fail": ["MissionFailed", "MissionAbandoned"],
  clipboard: ["Missions", "CargoDepot"],
  star5: ["CommunityGoal", "CommunityGoalJoin", "CommunityGoalReward", "CommunityGoalDiscard"],
  cart: ["MarketBuy", "MarketSell", "BuyTradeData", "BuyExplorationData"],
  crate: ["Cargo", "CollectCargo", "EjectCargo", "CargoTransfer"],
  rock: ["MiningRefined", "ProspectedAsteroid", "AsteroidCracked"],
  drone: ["LaunchDrone", "BuyDrones", "SellDrones", "RepairDrone"],
  build: ["ColonisationConstructionDepot", "ColonisationContribution", "ColonisationSystemClaim", "ColonisationSystemClaimRelease", "ColonisationBeaconDeployed", "CompleteConstruction"],
  coin: ["PowerplaySalary", "CarrierBankTransfer", "CarrierFinance"],
  fuel: ["RefuelAll", "RefuelPartial", "FuelScoop", "ReservoirReplenished", "CarrierDepositFuel"],
  wrench: ["Repair", "RepairAll", "AfmuRepairs", "RebootRepair"],
  ammo: ["BuyAmmo", "RestockVehicle"],
  chart: ["SellExplorationData", "MultiSellExplorationData", "Statistics"],
  ship: ["Loadout", "ShipyardBuy", "ShipyardNew", "ShipyardSell", "ShipyardSwap", "ShipyardTransfer", "ShipyardRedeem", "ShipRedeemed", "SetUserShipName", "StoredShips", "ClearImpound"],
  chip: ["ModuleInfo", "ModuleBuy", "ModuleSell", "ModuleSellRemote", "ModuleStore", "ModuleRetrieve", "ModuleSwap", "MassModuleStore", "FetchRemoteModule", "StoredModules"],
  buggy: ["LaunchSRV", "DockSRV", "LaunchVessel", "LaunchFighter", "DockFighter"],
  hex: ["MaterialCollected", "MaterialDiscarded", "MaterialDiscovered", "MaterialTrade", "Materials"],
  flask: ["Synthesis", "EngineerCraft", "EngineerProgress", "EngineerContribution", "TechnologyBroker"],
  pack: ["Backpack", "BackpackChange", "CollectItems", "DropItems", "BuyMicroResources", "SellMicroResources", "TradeMicroResources", "UseConsumable"],
  person: ["Embark", "Disembark"],
  helmet: ["SuitLoadout", "SwitchSuitLoadout", "CreateSuitLoadout", "DeleteSuitLoadout", "RenameSuitLoadout", "BuySuit", "SellSuit", "UpgradeSuit"],
  gun: ["BuyWeapon", "SellWeapon", "UpgradeWeapon", "LoadoutEquipModule", "LoadoutRemoveModule"],
  carrier: ["CarrierJumpRequest", "CarrierJumpCancelled", "CarrierStats", "CarrierBuy", "CarrierCrewServices", "CarrierDockingPermission", "CarrierTradeOrder", "CarrierNameChange", "CarrierDecommission", "CarrierCancelDecommission"],
  play: ["LoadGame", "Continued", "GameModeChange"],
  file: ["Fileheader", "Commander"],
  power: ["Shutdown"],
  rank: ["Rank", "Progress", "Promotion", "Reputation"],
  crown: ["Powerplay", "PowerplayJoin", "PowerplayLeave", "PowerplayMerits", "PowerplayRank"],
  camera: ["Screenshot"],
  eye: ["Scanned"],
};
const ICON = new Map<string, string>();
for (const [icon, events] of Object.entries(ICON_EVENTS)) for (const e of events) ICON.set(e, icon);

/** The icon key of one line: per event, with a scan drawn as a star, a gas giant, a belt or a planet. */
export function eventIcon(event: string, o: Record<string, unknown>): string {
  if (event === "Scan") {
    if (typeof o.StarType === "string" && o.StarType) return "star";
    const cls = typeof o.PlanetClass === "string" ? o.PlanetClass : "";
    if (/gas giant/i.test(cls)) return "giant";
    if (!cls) return "belt";
    return "planet";
  }
  if (event === "ShieldState") return o.ShieldsUp === true ? "shield" : "shield-down";
  return ICON.get(event) ?? "";
}

/** The icon group an event belongs to (1.4.7 puts an image per event in the same slot). */
export function eventCategory(event: string): JournalLogCategory {
  return CATEGORY.get(event) ?? (event.startsWith("Carrier") ? "carrier" : event.startsWith("Colonisation") ? "trade" : "other");
}

/**
 * Snapshots of a whole state (statistics, materials, lockers, stored ships...): their raw line holds hundreds of
 * names and numbers and matched nearly every search ("died" is in Statistics), so a search looks only at their label
 * and text.
 */
const SNAPSHOT_EVENTS = new Set([
  "Statistics",
  "Materials",
  "ShipLocker",
  "Backpack",
  "Cargo",
  "Loadout",
  "EngineerProgress",
  "StoredModules",
  "StoredShips",
  "Market",
  "Outfitting",
  "Shipyard",
  "ModuleInfo",
  "CommunityGoal",
  "Missions",
  "SuitLoadout",
  "SwitchSuitLoadout",
  "Progress",
  "Rank",
  "Reputation",
  "Powerplay",
  "CarrierStats",
  "CarrierFinance",
  "ColonisationConstructionDepot",
  "NavRoute",
  "SquadronStartup",
  "Friends",
]);

/* ------------------------------------------------------------------------------------------------ words */

/** "DockingGranted" -> "Docking Granted", "FSDJump" -> "FSD Jump", "SRVDestroyed" -> "SRV Destroyed". */
export function eventLabel(event: string): string {
  return event
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim();
}

type Line = Record<string, unknown>;

/** A game symbol with no localised text ("$ExplorationSuit_Class1_Name;") in words ("Exploration Suit Class1"). */
export function tidySymbol(v: string): string {
  const m = /^\$(.+?);?$/.exec(v.trim());
  if (!m) return v.trim();
  return m[1]!
    .replace(/_name$/i, "")
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .trim();
}
const s = (v: unknown): string => (typeof v === "string" ? tidySymbol(v) : typeof v === "number" ? String(v) : "");
/** The game's own words for a field when it gives them (`X_Localised`), else the field. */
const loc = (o: Line, k: string): string => s(o[`${k}_Localised`]) || s(o[k]);
const n = (v: unknown, digits = 0): string =>
  typeof v === "number" && Number.isFinite(v) ? v.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 }) : "";
const cr = (v: unknown): string => (typeof v === "number" ? `${n(v)} cr` : "");
const pct = (v: unknown): string => (typeof v === "number" ? `${Math.round(v * 100)}%` : "");
const arr = (v: unknown): Line[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Line[]) : []);
const join = (...parts: string[]): string => parts.filter(Boolean).join(", ");

/** "48,496 cr each" from a trade's total and count (the line's own unit price is read in marketPrice.ts only). */
const each = (total: unknown, count: unknown): string =>
  typeof total === "number" && typeof count === "number" && count > 0 ? `${n(Math.round(total / count))} cr each` : "";

/** An item's name with a capital first letter ("palladium" -> "Palladium"; the journal writes some in lower case). */
const cap = (t: string): string => (t ? t[0]!.toUpperCase() + t.slice(1) : t);

/** "56 min", "45 h 11 min". */
const dur = (sec: unknown): string => {
  if (typeof sec !== "number" || !Number.isFinite(sec)) return "";
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
};

/** Fuel to the hundredth, a sip to the thousandth ("0.004 t"). */
const tonnes = (v: unknown): string => (typeof v === "number" ? `${n(v, v > 0 && v < 0.1 ? 3 : 2)} t` : "");

/** "1 body", "5 bodies". */
const plural = (v: unknown, one: string, many = `${one}s`): string =>
  typeof v === "number" ? `${n(v)} ${v === 1 ? one : many}` : "";

/** "dockingMinorTresspass" / "RestrictedAccess" / "to_carrier" in words, first letter capital. */
export function words(v: unknown): string {
  const t = s(v)
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return t ? t[0]!.toUpperCase() + t.slice(1) : "";
}

/** A mission's own words ("LocalisedName"), else the game's id in words ("Mission_Collect_name" -> "Mission Collect"). */
const missionName = (o: Line): string =>
  s(o.LocalisedName) || s(o.Name_Localised) || s(o.Name).replace(/_name$/i, "").replace(/_/g, " ");

/** The game's ship ids that turn up without words of their own (Died, Loadout, ShipTargeted at a low scan stage). */
const SHIP_NAMES: Record<string, string> = {
  sidewinder: "Sidewinder", eagle: "Eagle", hauler: "Hauler", adder: "Adder", viper: "Viper Mk III",
  viper_mkiv: "Viper Mk IV", cobramkiii: "Cobra Mk III", cobramkiv: "Cobra Mk IV", cobramkv: "Cobra Mk V",
  type6: "Type-6 Transporter", type7: "Type-7 Transporter", type8: "Type-8 Transporter", type9: "Type-9 Heavy",
  type9_military: "Type-10 Defender", lakonminer: "Type-11 Prospector", asp: "Asp Explorer", asp_scout: "Asp Scout",
  vulture: "Vulture", empire_trader: "Imperial Clipper", empire_courier: "Imperial Courier", empire_eagle: "Imperial Eagle",
  cutter: "Imperial Cutter", federation_dropship: "Federal Dropship", federation_dropship_mkii: "Federal Assault Ship",
  federation_gunship: "Federal Gunship", federation_corvette: "Federal Corvette", orca: "Orca", ferdelance: "Fer-de-Lance",
  python: "Python", python_nx: "Python Mk II", anaconda: "Anaconda", krait_mkii: "Krait Mk II", krait_light: "Krait Phantom",
  mamba: "Mamba", diamondback: "Diamondback Scout", diamondbackxl: "Diamondback Explorer", dolphin: "Dolphin",
  independant_trader: "Keelback", typex: "Alliance Chieftain", typex_2: "Alliance Crusader", typex_3: "Alliance Challenger",
  belugaliner: "Beluga Liner", mandalay: "Mandalay", corsair: "Corsair", explorer_nx: "Caspian Explorer",
  panthermkii: "Panther Clipper Mk II", independent_fighter: "Taipan", federation_fighter: "F63 Condor",
  empire_fighter: "GU-97", testbuggy: "SRV Scarab", combat_multicrew_srv_01: "SRV Scorpion",
};

/** The game's words for a field, unless they are a code themselves ("$ExplorationSuit_Class1_Name;"). */
const own = (o: Line, k: string): string => {
  const v = o[`${k}_Localised`];
  return typeof v === "string" && v.trim() && !v.trim().startsWith("$") ? v.trim() : "";
};

/** A ship's name: the game's words, else a known id, else the id in words. */
function shipName(o: Line, k: string): string {
  const words0 = own(o, k);
  if (words0) return words0;
  const id = s(o[k]);
  return SHIP_NAMES[id.toLowerCase()] ?? (/^[a-z0-9_]+$/.test(id) ? words(id) : id);
}

/** "int_powerplant_size6_class5" -> "Powerplant 6A" when the game gave no words for a module. */
function moduleName(o: Line, k: string): string {
  const words0 = own(o, k);
  if (words0) return words0;
  const id = typeof o[k] === "string" ? (o[k] as string).replace(/^\$|_name;?$/gi, "") : "";
  const m = /^(?:int|hpt)_([a-z_]+?)_size(\d+)_class(\d+)/i.exec(id);
  if (m) return `${words(m[1])} ${m[2]}${"EDCBA"[Number(m[3]) - 1] ?? ""}`;
  return /^(int|hpt|\$)/i.test(id) ? words(id.replace(/^\$|_name;?$/gi, "")) : id;
}

/** "Slot08_Size4" -> "slot 8 (size 4)" ("slot 8" short), "MediumHardpoint2" -> "medium hardpoint 2". */
function slotName(v: unknown, short = false): string {
  const t = s(v);
  const m = /^Slot0*(\d+)_Size(\d+)$/i.exec(t);
  if (m) return short ? `slot ${m[1]}` : `slot ${m[1]} (size ${m[2]})`;
  return words(t).toLowerCase().replace(/(\D)(\d+)$/, "$1 $2");
}

/** The suits' names when the line has only the game's id ("$ExplorationSuit_Class1_Name;" -> "Artemis Suit G1"). */
const SUITS: Record<string, string> = { Exploration: "Artemis Suit", Utility: "Maverick Suit", Tactical: "Dominator Suit", Flight: "Flight Suit" };
function suitName(o: Line, k: string): string {
  const words0 = own(o, k);
  if (words0) return words0;
  const raw = typeof o[k] === "string" ? (o[k] as string) : "";
  const m = /(Exploration|Utility|Tactical|Flight)Suit(?:_Class(\d))?/i.exec(raw);
  if (m) return `${SUITS[cap(m[1]!.toLowerCase())] ?? words(m[1])}${m[2] ? ` G${m[2]}` : ""}`;
  return s(raw);
}

/** A part named in a Repair line ("$explorer_nx_cockpit_name;" -> "Canopy", "$modularcargobaydoor_name;" -> "Cargo hatch"). */
function repairPart(v: unknown): string {
  const id = (typeof v === "string" ? v : "").replace(/^\$|_name;?$/gi, "").toLowerCase();
  if (id.endsWith("cockpit")) return "Canopy";
  if (id.includes("cargobaydoor")) return "Cargo hatch";
  return cap(words(id).toLowerCase());
}

/** Which way cargo moved (CargoTransfer "tocarrier"). */
const DIRECTION: Record<string, string> = { tocarrier: "to the carrier", toship: "to the ship", tosrv: "to the SRV" };

const SCAN_STARS: Record<string, string> = {
  N: "Neutron star", H: "Black hole", SupermassiveBlackHole: "Supermassive black hole", TTS: "T Tauri star",
  AeBe: "Herbig Ae/Be star", W: "Wolf-Rayet star", WN: "Wolf-Rayet star", WNC: "Wolf-Rayet star", WC: "Wolf-Rayet star",
  WO: "Wolf-Rayet star", C: "Carbon star", CN: "Carbon star", CJ: "Carbon star", CH: "Carbon star", CHd: "Carbon star",
  MS: "MS-type star", S: "S-type star", X: "Exotic star", RoguePlanet: "Rogue planet", Nebula: "Nebula",
  StellarRemnantNebula: "Stellar remnant nebula",
};

/** "F5 Vab", "Neutron star", "White dwarf (DA)", "M red giant". */
function starKind(o: Line): string {
  const t = s(o.StarType);
  if (SCAN_STARS[t]) return SCAN_STARS[t]!;
  if (/^D[A-Z]*$/.test(t)) return `White dwarf (${t})`;
  if (t.includes("_")) return words(t); // "M_RedGiant" -> "M red giant"
  const sub = typeof o.Subclass === "number" ? String(o.Subclass) : "";
  return `${t}${sub}${s(o.Luminosity) ? ` ${s(o.Luminosity)}` : ""} star`;
}

/* The ranks' names (journal Rank / Promotion numbers). Elite I-V follow Elite on the five main ladders. */
const ELITE_ON = ["Elite", "Elite I", "Elite II", "Elite III", "Elite IV", "Elite V"];
const RANK_NAMES: Record<string, string[]> = {
  Combat: ["Harmless", "Mostly Harmless", "Novice", "Competent", "Expert", "Master", "Dangerous", "Deadly", ...ELITE_ON],
  Trade: ["Penniless", "Mostly Penniless", "Peddler", "Dealer", "Merchant", "Broker", "Entrepreneur", "Tycoon", ...ELITE_ON],
  Explore: ["Aimless", "Mostly Aimless", "Scout", "Surveyor", "Trailblazer", "Pathfinder", "Ranger", "Pioneer", ...ELITE_ON],
  Soldier: ["Defenceless", "Mostly Defenceless", "Rookie", "Soldier", "Gunslinger", "Warrior", "Gladiator", "Deadeye", ...ELITE_ON],
  Exobiologist: ["Directionless", "Mostly Directionless", "Compiler", "Collector", "Cataloguer", "Taxonomist", "Ecologist", "Geneticist", ...ELITE_ON],
  CQC: ["Helpless", "Mostly Helpless", "Amateur", "Semi Professional", "Professional", "Champion", "Hero", "Legend", ...ELITE_ON],
  Federation: ["None", "Recruit", "Cadet", "Midshipman", "Petty Officer", "Chief Petty Officer", "Warrant Officer", "Ensign", "Lieutenant", "Lieutenant Commander", "Post Commander", "Post Captain", "Rear Admiral", "Vice Admiral", "Admiral"],
  Empire: ["None", "Outsider", "Serf", "Master", "Squire", "Knight", "Lord", "Baron", "Viscount", "Count", "Earl", "Marquis", "Duke", "Prince", "King"],
};
const rankItems = (o: Line): string[] =>
  Object.entries(RANK_NAMES)
    .filter(([k]) => typeof o[k] === "number")
    .map(([k, names]) => `${k === "Explore" ? "Exploration" : k === "Soldier" ? "Mercenary" : k}: ${names[o[k] as number] ?? o[k]}`);

/** "12 Gold" for an inventory row. */
const countName = (x: Line, nameKey = "Name", countKey = "Count"): string =>
  `${typeof x[countKey] === "number" ? `${n(x[countKey])} ` : ""}${cap(loc(x, nameKey))}`.trim();

/** Same names counted once each: ["A", "A", "B"] -> ["A ×2", "B"]. */
function counted(list: string[]): string[] {
  const m = new Map<string, number>();
  for (const x of list) if (x) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].map(([k, c]) => (c > 1 ? `${k} ×${c}` : k));
}

/** What a row says: a lead and, for lists (signals, species, items), the list the window shortens to "(+N others)". */
export interface Desc {
  text: string;
  items?: string[];
}
type Describe = (o: Line) => string | Desc;
const list = (text: string, items: string[]): Desc => ({ text, items: items.filter(Boolean) });

/** One line of what an event says, for every event type in the owner's journals and the common others. */
const DESCRIBE: Record<string, Describe> = {
  /* travel */
  FSDJump: (o) =>
    join(
      s(o.StarSystem),
      typeof o.JumpDist === "number" ? `${n(o.JumpDist, 2)} ly` : "",
      typeof o.FuelUsed === "number" ? `fuel ${tonnes(o.FuelUsed)}` : "",
      loc(o, "SystemSecurity"),
      typeof o.Population === "number" && o.Population > 0 ? `population ${n(o.Population)}` : "",
    ),
  StartJump: (o) =>
    s(o.JumpType) === "Hyperspace" ? `Hyperspace to ${s(o.StarSystem)}${s(o.StarClass) ? ` (${s(o.StarClass)})` : ""}` : "Into supercruise",
  FSDTarget: (o) =>
    join(
      `${s(o.Name)}${s(o.StarClass) ? ` (${s(o.StarClass)})` : ""}`,
      typeof o.RemainingJumpsInRoute === "number" ? `${plural(o.RemainingJumpsInRoute, "jump")} left` : "",
    ),
  Location: (o) => join(s(o.StarSystem), o.Docked === true ? `docked at ${s(o.StationName)}` : s(o.Body)),
  SupercruiseEntry: (o) => s(o.StarSystem),
  SupercruiseExit: (o) => join(s(o.Body) ? `${s(o.Body)}${s(o.BodyType) ? ` (${words(o.BodyType).toLowerCase()})` : ""}` : "", s(o.StarSystem)),
  SupercruiseDestinationDrop: (o) => join(loc(o, "Type"), typeof o.Threat === "number" && o.Threat > 0 ? `threat ${o.Threat}` : ""),
  NavRoute: () => "Route plotted",
  NavRouteClear: () => "Route cleared",
  JetConeBoost: (o) => `Jump range ×${n(o.BoostValue, 2)}`,
  JetConeDamage: (o) => `Damaged: ${moduleName(o, "Module")}`,
  USSDrop: (o) => join(loc(o, "USSType"), typeof o.USSThreat === "number" && o.USSThreat > 0 ? `threat ${o.USSThreat}` : ""),
  BookTaxi: (o) => join(s(o.DestinationSystem), s(o.DestinationLocation), cr(o.Cost)),
  BookDropship: (o) => join(s(o.DestinationSystem), s(o.DestinationLocation), cr(o.Cost)),
  CancelTaxi: (o) => join("Taxi cancelled", cr(o.Refund)),

  /* scans */
  Scan: (o) => {
    const star = !!s(o.StarType);
    return join(
      s(o.BodyName),
      star ? starKind(o) : loc(o, "PlanetClass"),
      s(o.TerraformState) ? words(o.TerraformState).toLowerCase() : "",
      loc(o, "Atmosphere"),
      o.Landable === true ? "landable" : "",
      Array.isArray(o.Rings) && o.Rings.length && !star ? "ringed" : "",
      o.WasDiscovered === false ? "first discovery" : "",
      o.WasMapped === false && !star && s(o.PlanetClass) ? "not mapped" : "",
    );
  },
  ScanBaryCentre: (o) => `${s(o.StarSystem)}: barycentre ${n(o.BodyID)}`,
  FSSDiscoveryScan: (o) =>
    join(`${s(o.SystemName)}: ${plural(o.BodyCount, "body", "bodies")}`, plural(o.NonBodyCount, "other signal"), typeof o.Progress === "number" && o.Progress < 1 ? `${pct(o.Progress)} found` : ""),
  FSSAllBodiesFound: (o) => `${s(o.SystemName)}: all ${plural(o.Count, "body", "bodies")} found`,
  FSSSignalDiscovered: (o) => {
    const uss = loc(o, "USSType");
    return join(loc(o, "SignalName"), uss && uss !== loc(o, "SignalName") ? uss : "", typeof o.ThreatLevel === "number" && o.ThreatLevel > 0 ? `threat ${o.ThreatLevel}` : "");
  },
  FSSBodySignals: (o) => list(s(o.BodyName), arr(o.Signals).map((x) => countName(x, "Type"))),
  SAASignalsFound: (o) =>
    list(s(o.BodyName), [...arr(o.Signals).map((x) => countName(x, "Type")), ...arr(o.Genuses).map((g) => loc(g, "Genus"))]),
  SAAScanComplete: (o) =>
    join(s(o.BodyName), `mapped with ${plural(o.ProbesUsed, "probe")}`, typeof o.EfficiencyTarget === "number" ? `target ${n(o.EfficiencyTarget)}` : ""),
  DiscoveryScan: (o) => plural(o.Bodies, "body", "bodies"),
  NavBeaconScan: (o) => `Nav beacon: ${plural(o.NumBodies, "body", "bodies")}`,
  CodexEntry: (o) =>
    join(loc(o, "Name"), loc(o, "SubCategory"), loc(o, "Region"), o.IsNewEntry === true ? "new entry" : "", typeof o.VoucherAmount === "number" ? cr(o.VoucherAmount) : ""),
  DataScanned: (o) => loc(o, "Type"),
  DatalinkScan: (o) => loc(o, "Message"),
  MaterialDiscovered: (o) => join(cap(loc(o, "Name")), words(o.Category).toLowerCase(), typeof o.DiscoveryNumber === "number" ? `#${o.DiscoveryNumber}` : ""),

  /* exobiology */
  ScanOrganic: (o) => `${s(o.ScanType)}: ${loc(o, "Variant") || loc(o, "Species") || loc(o, "Genus")}`,
  SellOrganicData: (o) => {
    const bio = arr(o.BioData);
    const total = bio.reduce((t, b) => t + (typeof b.Value === "number" ? b.Value : 0) + (typeof b.Bonus === "number" ? b.Bonus : 0), 0);
    return list(join(plural(bio.length, "species", "species"), cr(total)), counted(bio.map((b) => loc(b, "Species") || loc(b, "Genus"))));
  },

  /* docking and landing */
  DockingRequested: (o) => s(o.StationName),
  DockingGranted: (o) => join(s(o.StationName), typeof o.LandingPad === "number" ? `pad ${o.LandingPad}` : ""),
  DockingDenied: (o) => `${s(o.StationName)}: ${words(o.Reason).toLowerCase()}`,
  DockingCancelled: (o) => s(o.StationName),
  DockingTimeout: (o) => s(o.StationName),
  Docked: (o) => join(s(o.StationName), s(o.StarSystem)),
  Undocked: (o) => s(o.StationName),
  ApproachBody: (o) => s(o.Body),
  LeaveBody: (o) => s(o.Body),
  ApproachSettlement: (o) => join(loc(o, "Name"), s(o.BodyName)),
  Touchdown: (o) => join(s(o.Body), o.PlayerControlled === false ? "automatic" : "", typeof o.Latitude === "number" ? `${n(o.Latitude, 2)}, ${n(o.Longitude, 2)}` : ""),
  Liftoff: (o) => join(s(o.Body), o.PlayerControlled === false ? "automatic" : "", typeof o.Latitude === "number" ? `${n(o.Latitude, 2)}, ${n(o.Longitude, 2)}` : ""),

  /* combat and crime */
  ShipTargeted: (o) => {
    if (o.TargetLocked === false) return "Target lost";
    return join(
      shipName(o, "Ship"),
      loc(o, "PilotName"),
      s(o.PilotRank),
      s(o.Faction),
      s(o.LegalStatus),
      typeof o.ShieldHealth === "number" ? `shields ${n(o.ShieldHealth)}%` : "",
      typeof o.HullHealth === "number" ? `hull ${n(o.HullHealth)}%` : "",
      typeof o.Bounty === "number" && o.Bounty > 0 ? `bounty ${cr(o.Bounty)}` : "",
    );
  },
  UnderAttack: (o) => (s(o.Target) === "You" ? "You are under attack" : `Your ${words(o.Target).toLowerCase()} is under attack`),
  ShieldState: (o) => (o.ShieldsUp === true ? "Shields up" : "Shields down"),
  HullDamage: (o) => join(`Hull at ${pct(o.Health)}`, o.Fighter === true ? "fighter" : "", o.PlayerPilot === false ? "not piloted" : ""),
  Died: (o) => {
    const killers = arr(o.Killers);
    if (killers.length) return list("Killed by a wing", killers.map((k) => `${s(k.Name)} (${join(shipName(k, "Ship"), s(k.Rank))})`));
    const by = loc(o, "KillerName");
    const what = join(shipName(o, "KillerShip"), s(o.KillerRank));
    return by ? `Killed by ${by}${what ? ` (${what})` : ""}` : "Died";
  },
  Resurrect: (o) => join(words(o.Option), cr(o.Cost), o.Bankrupt === true ? "bankrupt" : ""),
  Bounty: (o) =>
    join(`${cr(o.TotalReward ?? o.Reward)} bounty`, loc(o, "Target") ? shipName(o, "Target") : "", loc(o, "PilotName"), s(o.VictimFaction)),
  FactionKillBond: (o) => join(`${cr(o.Reward)} kill bond`, s(o.AwardingFaction), s(o.VictimFaction) ? `against ${s(o.VictimFaction)}` : ""),
  CapShipBond: (o) => join(`${cr(o.Reward)} capital ship bond`, s(o.AwardingFaction)),
  Interdicted: (o) => join(`By ${loc(o, "Interdictor") || "?"}`, o.IsPlayer === true ? "a player" : "", o.Submitted === true ? "submitted" : "fought", s(o.Faction)),
  Interdiction: (o) => join(`${o.Success === true ? "Caught" : "Missed"} ${loc(o, "Interdictee") || "?"}`, o.IsPlayer === true ? "a player" : "", s(o.Faction)),
  EscapeInterdiction: (o) => join(`Escaped ${loc(o, "Interdictor") || "?"}`, o.IsPlayer === true ? "a player" : ""),
  CommitCrime: (o) =>
    join(words(o.CrimeType), s(o.Victim) ? `against ${loc(o, "Victim")}` : "", typeof o.Fine === "number" ? `fine ${cr(o.Fine)}` : "", typeof o.Bounty === "number" ? `bounty ${cr(o.Bounty)}` : "", s(o.Faction)),
  CrimeVictim: (o) => join(`${words(o.CrimeType)} by ${s(o.Offender)}`, typeof o.Bounty === "number" ? `bounty ${cr(o.Bounty)}` : ""),
  PayFines: (o) => join(cr(o.Amount), s(o.Faction)),
  PayBounties: (o) => join(cr(o.Amount), s(o.Faction)),
  HeatWarning: () => "Heat above 100%",
  HeatDamage: () => "Taking heat damage",
  SystemsShutdown: () => "Ship systems shut down",
  SRVDestroyed: (o) => `${loc(o, "SRVType") || "SRV"} destroyed`,
  FighterDestroyed: () => "Fighter destroyed",
  DatalinkVoucher: (o) => join(cr(o.Reward), s(o.PayeeFaction), s(o.VictimFaction) ? `against ${s(o.VictimFaction)}` : ""),

  /* messages, wing, crew */
  ReceiveText: (o) => {
    const from = loc(o, "From");
    const ch = s(o.Channel);
    const where = ch && ch !== "npc" ? ` (${ch})` : "";
    return `${from ? `${from}: ` : ""}${loc(o, "Message")}${where}`;
  },
  SendText: (o) => `To ${s(o.To)}: ${s(o.Message)}`,
  Friends: (o) => `${s(o.Name)}: ${words(o.Status).toLowerCase()}`,
  WingAdd: (o) => `${s(o.Name)} joined the wing`,
  WingInvite: (o) => `Invited by ${s(o.Name)}`,
  WingJoin: (o) => list("Joined a wing", Array.isArray(o.Others) ? (o.Others as unknown[]).map((x) => s(typeof x === "object" && x ? (x as Line).Name : x)) : []),
  WingLeave: () => "Left the wing",
  CrewMemberJoins: (o) => `${s(o.Crew)} joined the crew`,
  CrewMemberQuits: (o) => `${s(o.Crew)} left the crew`,
  CrewMemberRoleChange: (o) => `${s(o.Crew)}: ${words(o.Role).toLowerCase()}`,
  KickCrewMember: (o) => `Removed ${s(o.Crew)} from the crew`,
  EndCrewSession: () => "Crew session ended",
  JoinACrew: (o) => `Joined ${s(o.Captain)}'s crew`,
  QuitACrew: (o) => `Left ${s(o.Captain)}'s crew`,
  SharedBookmarkToSquadron: (o) => `Bookmark shared with ${s(o.SquadronName)}`,
  SquadronStartup: (o) => join(s(o.SquadronName), s(o.CurrentRankName)),

  /* missions */
  MissionAccepted: (o) => join(missionName(o), s(o.DestinationSystem), typeof o.Reward === "number" ? cr(o.Reward) : ""),
  MissionCompleted: (o) => join(missionName(o), typeof o.Reward === "number" ? cr(o.Reward) : ""),
  MissionFailed: (o) => missionName(o),
  MissionAbandoned: (o) => missionName(o),
  MissionRedirected: (o) => join(missionName(o), `now to ${join(s(o.NewDestinationStation), s(o.NewDestinationSystem))}`),
  Missions: (o) => join(`${n(arr(o.Active).length)} active`, `${n(arr(o.Complete).length)} completed`, `${n(arr(o.Failed).length)} failed`),
  CargoDepot: (o) =>
    join(`${words(o.UpdateType)}: ${n(o.Count)} ${loc(o, "CargoType")}`.trim(), typeof o.TotalItemsToDeliver === "number" ? `${n(o.ItemsDelivered)} of ${n(o.TotalItemsToDeliver)} delivered` : ""),
  CommunityGoal: (o) => list(plural(arr(o.CurrentGoals).length, "goal"), arr(o.CurrentGoals).map((g) => s(g.Title))),
  CommunityGoalJoin: (o) => join(s(o.Name), s(o.System)),
  CommunityGoalReward: (o) => join(s(o.Name), cr(o.Reward)),
  CommunityGoalDiscard: (o) => join(s(o.Name), s(o.System)),

  /* trade, mining, colonisation */
  Market: (o) => join(s(o.StationName), s(o.StarSystem)),
  MarketBuy: (o) => join(`${n(o.Count)} ${cap(loc(o, "Type"))}`, cr(o.TotalCost), each(o.TotalCost, o.Count)),
  MarketSell: (o) => join(`${n(o.Count)} ${cap(loc(o, "Type"))}`, cr(o.TotalSale), each(o.TotalSale, o.Count)),
  Cargo: (o) => list(`${n(o.Count)} t in the ${words(o.Vessel).toLowerCase() || "ship"}`, arr(o.Inventory).map((x) => countName(x))),
  CollectCargo: (o) => join(cap(loc(o, "Type")), o.Stolen === true ? "stolen" : ""),
  EjectCargo: (o) => join(`${n(o.Count)} ${cap(loc(o, "Type"))}`, o.Abandoned === true ? "abandoned" : ""),
  CargoTransfer: (o) =>
    list("Cargo moved", arr(o.Transfers).map((t) => `${countName(t, "Type")} ${DIRECTION[s(t.Direction).toLowerCase()] ?? words(t.Direction).toLowerCase()}`)),
  MiningRefined: (o) => `1 t ${cap(loc(o, "Type"))}`,
  ProspectedAsteroid: (o) =>
    list(
      join(`${words(loc(o, "Content").replace(/^Material Content:\s*/i, "")) || "?"} content`, loc(o, "MotherlodeMaterial") ? `motherlode ${loc(o, "MotherlodeMaterial")}` : "", typeof o.Remaining === "number" && o.Remaining < 100 ? `${n(o.Remaining)}% left` : ""),
      arr(o.Materials).map((m) => `${cap(loc(m, "Name"))} ${n(m.Proportion, 1)}%`),
    ),
  AsteroidCracked: (o) => s(o.Body),
  LaunchDrone: (o) => `${words(o.Type)} limpet`,
  BuyDrones: (o) => join(plural(o.Count, "limpet"), cr(o.TotalCost)),
  SellDrones: (o) => join(plural(o.Count, "limpet"), cr(o.TotalSale)),
  BuyTradeData: (o) => join(s(o.System), cr(o.Cost)),
  BuyExplorationData: (o) => join(s(o.System), cr(o.Cost)),
  ColonisationConstructionDepot: (o) =>
    o.ConstructionComplete === true ? "Construction complete" : o.ConstructionFailed === true ? "Construction failed" : `${pct(o.ConstructionProgress)} built`,
  ColonisationContribution: (o) => list("Delivered", arr(o.Contributions).map((c) => `${n(c.Amount)} ${loc(c, "Name")}`)),
  ColonisationSystemClaim: (o) => s(o.StarSystem),
  ColonisationSystemClaimRelease: (o) => s(o.StarSystem),
  ColonisationBeaconDeployed: () => "Colonisation beacon deployed",
  CompleteConstruction: () => "Construction complete",

  /* credits */
  RefuelAll: (o) => join(`${n(o.Amount, 2)} t`, cr(o.Cost)),
  RefuelPartial: (o) => join(`${n(o.Amount, 2)} t`, cr(o.Cost)),
  RepairAll: (o) => cr(o.Cost),
  Repair: (o) => {
    const items = Array.isArray(o.Items) ? (o.Items as unknown[]).map(repairPart) : [repairPart(o.Item) || moduleName(o, "Item")];
    return list(cr(o.Cost), items);
  },
  BuyAmmo: (o) => cr(o.Cost),
  RedeemVoucher: (o) =>
    list(join(`${words(o.Type)} voucher`, cr(o.Amount)), [s(o.Faction), ...arr(o.Factions).map((f) => `${s(f.Faction)} ${cr(f.Amount)}`)]),
  SellExplorationData: (o) => list(join(plural(Array.isArray(o.Systems) ? o.Systems.length : 0, "system"), cr(o.TotalEarnings)), Array.isArray(o.Systems) ? (o.Systems as unknown[]).map(s) : []),
  MultiSellExplorationData: (o) => list(join(plural(arr(o.Discovered).length, "system"), cr(o.TotalEarnings)), arr(o.Discovered).map((d) => s(d.SystemName))),
  PowerplaySalary: (o) => join(s(o.Power), cr(o.Amount)),
  Statistics: (o) => {
    const bank = o.Bank_Account as Line | undefined;
    return bank ? `Wealth ${cr(bank.Current_Wealth)}` : "Statistics";
  },

  /* ship and outfitting */
  Loadout: (o) =>
    join(s(o.ShipName) ? `${s(o.ShipName)}${s(o.ShipIdent) ? ` (${s(o.ShipIdent)})` : ""}` : "", shipName(o, "Ship"), typeof o.HullHealth === "number" ? `hull ${pct(o.HullHealth)}` : "", typeof o.MaxJumpRange === "number" ? `${n(o.MaxJumpRange, 2)} ly` : "", typeof o.Rebuy === "number" ? `rebuy ${cr(o.Rebuy)}` : ""),
  ModuleInfo: () => "Modules updated",
  // Prices on a line are read by marketPrice.ts only (tests/marketPriceKeys): the commander pays the buy price.
  ModuleBuy: (o) => join(`${moduleName(o, "BuyItem")} in ${slotName(o.Slot)}`, cr(playerBuyPriceOf(o)), s(o.SellItem) ? `sold ${moduleName(o, "SellItem")}` : s(o.StoredItem) ? `stored ${moduleName(o, "StoredItem")}` : ""),
  ModuleSell: (o) => join(`${moduleName(o, "SellItem")} from ${slotName(o.Slot)}`, cr(stationBuyPriceOf(o))),
  ModuleSellRemote: (o) => join(moduleName(o, "SellItem"), cr(stationBuyPriceOf(o))),
  ModuleStore: (o) => `${moduleName(o, "StoredItem")} stored from ${slotName(o.Slot)}`,
  ModuleRetrieve: (o) => `${moduleName(o, "RetrievedItem")} fitted in ${slotName(o.Slot)}`,
  ModuleSwap: (o) => `${moduleName(o, "FromItem")} (${slotName(o.FromSlot, true)}) swapped with ${moduleName(o, "ToItem")} (${slotName(o.ToSlot, true)})`,
  MassModuleStore: (o) => list(`${plural(arr(o.Items).length, "module")} stored`, arr(o.Items).map((x) => moduleName(x, "Name"))),
  FetchRemoteModule: (o) =>
    join(moduleName(o, "StoredItem"), cr(o.TransferCost), typeof o.TransferTime === "number" ? `ready in ${dur(o.TransferTime)}` : ""),
  StoredModules: (o) => join(`${plural(arr(o.Items).length, "module")} in storage`, s(o.StationName)),
  StoredShips: (o) => join(`${plural(arr(o.ShipsHere).length, "ship")} here`, `${n(arr(o.ShipsRemote).length)} elsewhere`, s(o.StationName)),
  Shipyard: (o) => join(s(o.StationName), s(o.StarSystem)),
  Outfitting: (o) => join(s(o.StationName), s(o.StarSystem)),
  ShipyardBuy: (o) => join(shipName(o, "ShipType"), cr(o.ShipPrice), s(o.SellOldShip) ? `sold the ${shipName(o, "SellOldShip")}` : s(o.StoreOldShip) ? `stored the ${shipName(o, "StoreOldShip")}` : ""),
  ShipyardNew: (o) => shipName(o, "ShipType"),
  ShipyardSell: (o) => join(shipName(o, "ShipType"), cr(o.ShipPrice)),
  ShipyardSwap: (o) => join(`Now flying the ${shipName(o, "ShipType")}`, s(o.StoreOldShip) ? `stored the ${shipName(o, "StoreOldShip")}` : ""),
  ShipyardTransfer: (o) =>
    join(`${shipName(o, "ShipType")} from ${s(o.System)}`, cr(o.TransferPrice), typeof o.TransferTime === "number" ? `arrives in ${dur(o.TransferTime)}` : ""),
  ShipyardRedeem: (o) => shipName(o, "ShipType"),
  ShipRedeemed: (o) => shipName(o, "ShipType"),
  SetUserShipName: (o) => join(`${s(o.UserShipName)}${s(o.UserShipId) ? ` (${s(o.UserShipId)})` : ""}`, shipName(o, "Ship")),
  FuelScoop: (o) => join(`Scooped ${tonnes(o.Scooped)}`, `tank ${tonnes(o.Total)}`),
  ReservoirReplenished: (o) => join(`Main tank ${tonnes(o.FuelMain)}`, `reservoir ${tonnes(o.FuelReservoir)}`),
  AfmuRepairs: (o) => join(`${moduleName(o, "Module")} at ${pct(o.Health)}`, o.FullyRepaired === true ? "fully repaired" : ""),
  RebootRepair: (o) => list("Reboot and repair", Array.isArray(o.Modules) ? (o.Modules as unknown[]).map((x) => words(s(x))) : []),
  RepairDrone: (o) =>
    join(typeof o.HullRepaired === "number" ? `hull +${n(o.HullRepaired, 2)}` : "", typeof o.CockpitRepaired === "number" ? `canopy +${n(o.CockpitRepaired, 2)}` : "", typeof o.CorrosionRepaired === "number" ? `corrosion −${n(o.CorrosionRepaired, 2)}` : "") || "Repair limpet",
  LaunchSRV: (o) => loc(o, "SRVType") || "SRV",
  DockSRV: (o) => loc(o, "SRVType") || "SRV",
  LaunchFighter: (o) => join(`${words(o.Loadout)} fighter`, o.PlayerControlled === true ? "piloted by you" : ""),
  DockFighter: () => "Fighter docked",
  LaunchVessel: (o) => loc(o, "VesselType") || words(o.VesselType),
  RestockVehicle: (o) => join(`${n(o.Count)} ${loc(o, "Type") || words(o.Type)}`, cr(o.Cost)),
  ClearImpound: (o) => shipName(o, "ShipType"),
  UseConsumable: (o) => loc(o, "Name"),

  /* materials and engineering */
  MaterialCollected: (o) => join(`${n(o.Count)} ${cap(loc(o, "Name"))}`, words(o.Category).toLowerCase()),
  MaterialDiscarded: (o) => join(`${n(o.Count)} ${cap(loc(o, "Name"))}`, words(o.Category).toLowerCase()),
  MaterialTrade: (o) => {
    const paid = (o.Paid ?? {}) as Line;
    const got = (o.Received ?? {}) as Line;
    return `${n(paid.Quantity)} ${cap(loc(paid, "Material"))} for ${n(got.Quantity)} ${cap(loc(got, "Material"))}`;
  },
  Materials: (o) => join(`${n(arr(o.Raw).length)} raw`, `${n(arr(o.Manufactured).length)} manufactured`, `${n(arr(o.Encoded).length)} encoded`),
  Synthesis: (o) => list(s(o.Name), arr(o.Materials).map((m) => countName(m))),
  EngineerCraft: (o) =>
    join(
      `${s(o.Engineer)}: ${words(o.BlueprintName)}${typeof o.Level === "number" ? ` grade ${o.Level}` : ""}`,
      moduleName(o, "Module"),
      s(o.ApplyExperimentalEffect_Localised) || s(o.ExperimentalEffect_Localised) || words(s(o.ApplyExperimentalEffect || o.ExperimentalEffect).replace(/^special_/i, "")),
    ),
  EngineerProgress: (o) =>
    s(o.Engineer)
      ? join(`${s(o.Engineer)}: ${words(o.Progress).toLowerCase()}`, typeof o.Rank === "number" ? `grade ${o.Rank}` : "")
      : list(plural(arr(o.Engineers).length, "engineer"), arr(o.Engineers).map((e) => `${s(e.Engineer)}${typeof e.Rank === "number" ? ` G${e.Rank}` : ` (${words(e.Progress).toLowerCase()})`}`)),
  EngineerContribution: (o) => join(`${n(o.Quantity)} ${loc(o, "Commodity") || loc(o, "Material") || words(o.Type)} to ${s(o.Engineer)}`, typeof o.TotalQuantity === "number" ? `${n(o.TotalQuantity)} in all` : ""),
  Backpack: (o) => {
    const c = (k: string, w: string) => (arr(o[k]).length ? plural(arr(o[k]).length, w) : "");
    return join(c("Items", "item"), c("Components", "component"), c("Consumables", "consumable"), c("Data", "data file")) || "Empty";
  },
  BackpackChange: (o) =>
    list("Backpack", [...arr(o.Added).map((x) => `+${countName(x)}`), ...arr(o.Removed).map((x) => `−${countName(x)}`)]),
  CollectItems: (o) => join(countName(o), o.Stolen === true ? "stolen" : ""),
  DropItems: (o) => countName(o),
  TechnologyBroker: (o) => list(`${words(o.BrokerType)} broker`, arr(o.ItemsUnlocked).map((x) => moduleName(x, "Name"))),
  BuyMicroResources: (o) =>
    arr(o.Items).length ? list(cr(o.Price), arr(o.Items).map((x) => countName(x))) : join(countName(o), cr(o.Price)),
  SellMicroResources: (o) => list(join(plural(o.TotalCount, "item"), cr(o.Price)), arr(o.MicroResources).map((x) => countName(x))),
  TradeMicroResources: (o) => list(`For ${countName(o, "Received")}`, arr(o.Offered).map((x) => countName(x))),

  /* on foot */
  Embark: (o) => join(o.SRV === true ? "Into the SRV" : o.Taxi === true ? "Into a taxi" : "Into the ship", s(o.Body) || s(o.StationName)),
  Disembark: (o) => join(o.SRV === true ? "From the SRV" : o.Taxi === true ? "From a taxi" : "From the ship", s(o.Body) || s(o.StationName)),
  SuitLoadout: (o) => `${s(o.LoadoutName)} (${suitName(o, "SuitName")})`,
  SwitchSuitLoadout: (o) => `${s(o.LoadoutName)} (${suitName(o, "SuitName")})`,
  CreateSuitLoadout: (o) => `${s(o.LoadoutName)} (${suitName(o, "SuitName")})`,
  DeleteSuitLoadout: (o) => `${s(o.LoadoutName)} (${suitName(o, "SuitName")})`,
  RenameSuitLoadout: (o) => `${s(o.LoadoutName)} (${suitName(o, "SuitName")})`,
  LoadoutEquipModule: (o) => `${loc(o, "ModuleName")} in ${words(o.SlotName).toLowerCase()} (${s(o.LoadoutName)})`,
  LoadoutRemoveModule: (o) => `${loc(o, "ModuleName")} off ${words(o.SlotName).toLowerCase()} (${s(o.LoadoutName)})`,
  BuySuit: (o) => join(suitName(o, "Name"), cr(o.Price)),
  SellSuit: (o) => join(suitName(o, "Name"), cr(o.Price)),
  BuyWeapon: (o) => join(`${loc(o, "Name")}${typeof o.Class === "number" ? ` class ${o.Class}` : ""}`, cr(o.Price)),
  SellWeapon: (o) => join(`${loc(o, "Name")}${typeof o.Class === "number" ? ` class ${o.Class}` : ""}`, cr(o.Price)),
  UpgradeSuit: (o) => join(`${suitName(o, "Name")} to G${n(o.Class)}`, cr(o.Cost)),
  UpgradeWeapon: (o) => join(`${loc(o, "Name")} to class ${n(o.Class)}`, cr(o.Cost)),

  /* fleet carrier */
  CarrierJump: (o) => join(s(o.StarSystem), s(o.Body), o.Docked === true ? "docked" : ""),
  CarrierJumpRequest: (o) => join(`To ${s(o.SystemName)}`, s(o.Body), s(o.DepartureTime) ? `departs ${s(o.DepartureTime).slice(11, 16)} UTC` : ""),
  CarrierJumpCancelled: () => "Jump cancelled",
  CarrierLocation: (o) => s(o.StarSystem),
  CarrierStats: (o) => join(`${s(o.Name)}${s(o.Callsign) ? ` (${s(o.Callsign)})` : ""}`, typeof o.FuelLevel === "number" ? `${n(o.FuelLevel)} t tritium` : ""),
  CarrierFinance: (o) => join(`Balance ${cr(o.CarrierBalance)}`, typeof o.ReservePercent === "number" ? `${n(o.ReservePercent)}% reserved` : ""),
  CarrierBankTransfer: (o) => join(typeof o.Deposit === "number" ? `Deposited ${cr(o.Deposit)}` : `Withdrew ${cr(o.Withdraw)}`, `balance ${cr(o.CarrierBalance)}`),
  CarrierBuy: (o) => join(`${s(o.Callsign)} bought`, s(o.Location), cr(o.Price)),
  CarrierCrewServices: (o) => join(`${words(o.CrewRole)}: ${words(o.Operation).toLowerCase()}`, s(o.CrewName)),
  CarrierDockingPermission: (o) => join(`Docking: ${words(o.DockingAccess).toLowerCase()}`, o.AllowNotorious === true ? "notorious allowed" : ""),
  CarrierTradeOrder: (o) => {
    const what = loc(o, "Commodity") || words(o.Commodity);
    if (o.CancelTrade === true) return `${what}: order cancelled`;
    if (typeof o.SaleOrder === "number") return join(`Selling ${n(o.SaleOrder)} ${what}`, typeof o.Price === "number" ? `${n(o.Price)} cr each` : "");
    return join(`Buying ${n(o.PurchaseOrder)} ${what}`, typeof o.Price === "number" ? `${n(o.Price)} cr each` : "");
  },
  CarrierDepositFuel: (o) => join(`${n(o.Amount)} t tritium`, `${n(o.Total)} t in all`),
  CarrierNameChange: (o) => s(o.Name),
  CarrierDecommission: () => "Decommission requested",
  CarrierCancelDecommission: () => "Decommission cancelled",

  /* game and commander */
  Fileheader: (o) => join(`Game ${s(o.gameversion)}`, s(o.build) ? `build ${s(o.build)}` : "", typeof o.part === "number" && o.part > 1 ? `part ${o.part}` : ""),
  LoadGame: (o) => join(s(o.Commander), s(o.ShipName) ? `${s(o.ShipName)} (${shipName(o, "Ship")})` : shipName(o, "Ship"), cr(o.Credits), words(o.GameMode)),
  Commander: (o) => s(o.Name),
  Shutdown: () => "Game closed",
  Continued: (o) => `Journal continues in part ${n(o.Part)}`,
  GameModeChange: (o) => words(o.GameMode),
  Rank: (o) => list("Ranks", rankItems(o)),
  Promotion: (o) => list("Promoted", rankItems(o)),
  Progress: (o) =>
    list("Progress to the next rank", Object.entries(o).filter(([, v]) => typeof v === "number").map(([k, v]) => `${k === "Explore" ? "Exploration" : k === "Soldier" ? "Mercenary" : k} ${v}%`)),
  Reputation: (o) =>
    list("Reputation", Object.entries(o).filter(([, v]) => typeof v === "number").map(([k, v]) => `${k} ${n(v, 0)}%`)),
  Powerplay: (o) => join(s(o.Power), typeof o.Rank === "number" ? `rank ${o.Rank}` : "", typeof o.Merits === "number" ? plural(o.Merits, "merit") : ""),
  PowerplayJoin: (o) => s(o.Power),
  PowerplayLeave: (o) => s(o.Power),
  PowerplayMerits: (o) => join(s(o.Power), `+${plural(o.MeritsGained, "merit")}`),
  PowerplayRank: (o) => join(s(o.Power), `rank ${n(o.Rank)}`),

  /* other */
  Screenshot: (o) => join(s(o.Body) || s(o.System), s(o.Filename).split(/[\\/]/).pop() ?? ""),
  Scanned: (o) => `Your ship was scanned${s(o.ScanType) ? ` (${words(o.ScanType).toLowerCase()})` : ""}`,
  Music: (o) => s(o.MusicTrack),
};

const SKIP_KEY = /(^timestamp$|^event$|_Localised$|ID$|Id$|Address$|^StarPos$|^BoughtAtMarket$|^CarrierType$)/;

/** The line's first few plain fields, for events without their own wording. */
function describeGeneric(o: Line): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (SKIP_KEY.test(k)) continue;
    let val = "";
    if (typeof v === "string") val = loc(o, k);
    else if (typeof v === "number") val = n(v, 2);
    else if (typeof v === "boolean") val = v ? "yes" : "no";
    else if (Array.isArray(v)) val = v.length ? `${v.length}` : "";
    if (!val) continue;
    out.push(`${eventLabel(k)}: ${val}`);
    if (out.length >= 5) break;
  }
  return out.join(", ");
}

const tidyText = (t: string, max: number): string => {
  const x = t.replace(/\s+/g, " ").trim();
  return x.length > max ? `${x.slice(0, max - 1)}…` : x;
};

/** What a parsed journal line says, as a lead and an optional list. */
export function describeRow(o: Line): Desc {
  const event = s(o.event);
  let d: string | Desc;
  try {
    d = DESCRIBE[event]?.(o) ?? describeGeneric(o);
  } catch {
    d = describeGeneric(o);
  }
  if (typeof d === "string") return { text: tidyText(d, 400) };
  const items = (d.items ?? []).map((x) => tidyText(x, 120)).filter(Boolean).slice(0, 200);
  return items.length ? { text: tidyText(d.text, 300), items } : { text: tidyText(d.text, 400) };
}

/** One row's whole text for a parsed journal line (the lead, then the list). */
export function describeLine(o: Line): string {
  const d = describeRow(o);
  return d.items?.length ? `${d.text}${d.text ? ": " : ""}${d.items.join(", ")}` : d.text;
}

/* ------------------------------------------------------------------------------------------------ files */

interface FileSpan {
  name: string;
  first: string;
  last: string;
}

const spanCache = new Map<string, { key: string; span: FileSpan }>();
const TS = /"timestamp"\s*:\s*"([^"]+)"/;
const EV = /"event"\s*:\s*"([^"]+)"/;

function readChunk(file: string, start: number, length: number): string {
  const fd = openSync(file, "r");
  try {
    const buf = Buffer.alloc(length);
    const got = readSync(fd, buf, 0, length, start);
    return buf.subarray(0, got).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** A journal file's first and last timestamp, cached by size and change time. */
function spanOf(dir: string, name: string): FileSpan | null {
  const file = path.join(dir, name);
  let st;
  try {
    st = statSync(file);
  } catch {
    return null;
  }
  const key = `${st.size}|${st.mtimeMs}`;
  const hit = spanCache.get(file);
  if (hit && hit.key === key) return hit.span;
  if (st.size === 0) return null;
  const head = readChunk(file, 0, Math.min(st.size, 4096));
  const tail = readChunk(file, Math.max(0, st.size - 16384), Math.min(st.size, 16384));
  const first = TS.exec(head)?.[1];
  const tailLines = tail.split("\n");
  let last: string | undefined;
  for (let i = tailLines.length - 1; i >= 0 && !last; i--) last = TS.exec(tailLines[i]!)?.[1];
  if (!first || !last) return null;
  const span = { name, first, last };
  spanCache.set(file, { key, span });
  return span;
}

/** The folder's journal files, oldest first by their first timestamp. */
export function journalFiles(dir: string): FileSpan[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter((f) => /^Journal\..+\.log$/i.test(f));
  } catch {
    return [];
  }
  return names
    .map((f) => spanOf(dir, f))
    .filter((x): x is FileSpan => x != null)
    .sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : a.name.localeCompare(b.name)));
}

/** Where the newest game session began: the last LoadGame line (a login), or null. */
export function sessionStart(dir: string, files = journalFiles(dir)): string | null {
  for (let i = files.length - 1; i >= 0; i--) {
    const text = readFileSync(path.join(dir, files[i]!.name), "utf8");
    const at = text.lastIndexOf('"event":"LoadGame"');
    if (at < 0) continue;
    const lineStart = text.lastIndexOf("\n", at) + 1;
    const ts = TS.exec(text.slice(lineStart, at + 40))?.[1];
    if (ts) return ts;
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------ pages */

interface Cursor {
  f: string;
  i: number;
}

/** A row's id and a page's cursor: its file and line, in letters a URL carries as they are. */
const encodeCursor = (c: Cursor): string => Buffer.from(JSON.stringify(c)).toString("base64url");
function decodeCursor(v: string | null | undefined): Cursor | null {
  if (!v) return null;
  try {
    const c = JSON.parse(Buffer.from(v, "base64url").toString("utf8")) as Cursor;
    // -1: before a file's first line (a head in a file with no whole line yet).
    return typeof c?.f === "string" && JOURNAL_NAME.test(c.f) && Number.isInteger(c?.i) && c.i >= -1 ? c : null;
  } catch {
    return null;
  }
}

/** A journal file's name, and nothing that leaves the folder. */
const JOURNAL_NAME = /^Journal\.[^\\/]+\.log$/i;
/**
 * Today's journal names ("Journal.2026-12-12T140806.01.log"), whose order is their time order. The live reads take
 * only these: an older name ("Journal.210510123456.01.log", before 2021) would sort after them.
 */
const CURRENT_NAME = /^Journal\.\d{4}-\d{2}-\d{2}T\d{6}\.\d{2}\.log$/;

/** Where the newest file ends: its last whole line (the game may be writing the next one). */
function headOf(dir: string): string | null {
  let names: string[];
  try {
    names = readdirSync(dir).filter((f) => CURRENT_NAME.test(f));
  } catch {
    return null;
  }
  if (!names.length) return null;
  names.sort();
  const last = names[names.length - 1]!;
  const lines = linesOf(dir, last);
  return lines ? encodeCursor({ f: last, i: lines.length - 2 }) : null;
}

export interface JournalLogQuery {
  /** UTC ISO bounds, inclusive; `from` null = from the first journal line. */
  from: string | null;
  to: string | null;
  /** "This session": from the last LoadGame. Overrides `from`. */
  session?: boolean;
  q?: string;
  limit?: number;
  cursor?: string | null;
}

/** One journal line as a row, or null when it is hidden, not a journal line, or does not match the search. */
function rowOf(line: string, file: string, i: number, q: string): JournalLogRowDTO | null {
  if (!line || line.charCodeAt(0) !== 123) return null;
  const ts = TS.exec(line)?.[1];
  if (!ts) return null;
  const event = EV.exec(line)?.[1] ?? "";
  if (HIDDEN_EVENTS.has(event)) return null;
  let o: Line;
  try {
    o = JSON.parse(line) as Line;
  } catch {
    return null;
  }
  const label = eventLabel(event);
  const d = describeRow(o);
  if (
    q &&
    !label.toLowerCase().includes(q) &&
    !d.text.toLowerCase().includes(q) &&
    !(d.items ?? []).some((x) => x.toLowerCase().includes(q)) &&
    (SNAPSHOT_EVENTS.has(event) || !line.toLowerCase().includes(q))
  )
    return null;
  return {
    id: encodeCursor({ f: file, i }),
    at: ts,
    event,
    label,
    text: d.text,
    ...(d.items ? { items: d.items } : {}),
    cat: eventCategory(event),
    icon: eventIcon(event, o),
  };
}

/**
 * One page of the log, newest first. Files are read one at a time with the event loop free between them (a search
 * through a whole year reads ~250k lines, 3-5 s on the owner's journals), and the read stops when `signal` aborts
 * (the window closed or asked again).
 */
export async function readJournalLog(dir: string, query: JournalLogQuery, signal?: AbortSignal): Promise<JournalLogPageDTO> {
  const files = journalFiles(dir);
  const from = query.session ? sessionStart(dir, files) : query.from;
  const to = query.to;
  // "This session" shows every row (owner 2026-12-12: "for This session it shouldn't be limited"); the longer periods
  // come in pages to keep the window's memory small.
  const limit = Math.max(1, Math.min(query.session ? 100_000 : 2000, query.limit ?? 300));
  const q = (query.q ?? "").trim().toLowerCase();
  const cursor = decodeCursor(query.cursor);
  const rows: JournalLogRowDTO[] = [];
  let scanned = 0;
  // Before the page is read: a line written meanwhile comes in through the live ask (the window drops a repeat by id).
  const head = headOf(dir);
  const done = (next: string | null): JournalLogPageDTO => ({ rows, cursor: next, from, to, files: files.length, scanned, head });
  // A "this session" with no login line anywhere has nothing to show.
  if (query.session && !from) return done(null);

  let started = !cursor;
  for (let fi = files.length - 1; fi >= 0; fi--) {
    const f = files[fi]!;
    if (!started && f.name !== cursor!.f) continue;
    if (from && f.last < from) break; // this file and every older one end before the range
    if (to && f.first > to) {
      started = true;
      continue;
    }
    let lines: string[];
    try {
      lines = (await readFile(path.join(dir, f.name), "utf8")).split("\n");
    } catch {
      continue;
    }
    if (signal?.aborted) return done(null);
    let i = lines.length - 1;
    if (!started) {
      i = cursor!.i - 1;
      started = true;
    }
    for (; i >= 0; i--) {
      const line = lines[i]!;
      const ts = line.charCodeAt(0) === 123 ? TS.exec(line)?.[1] : undefined;
      if (!ts) continue;
      if (to && ts > to) continue;
      if (from && ts < from) return done(null);
      scanned++;
      const row = rowOf(line, f.name, i, q);
      if (!row) continue;
      rows.push(row);
      if (rows.length >= limit) return done(i > 0 || fi > 0 ? encodeCursor({ f: f.name, i }) : null);
    }
  }
  return done(null);
}

/* The newest files' lines, kept while they do not change, so the live ask every 2 s reads nothing when nothing moved. */
const linesCache = new Map<string, { key: string; lines: string[] }>();
function linesOf(dir: string, name: string): string[] | null {
  const file = path.join(dir, name);
  let st;
  try {
    st = statSync(file);
  } catch {
    return null;
  }
  const key = `${st.size}|${st.mtimeMs}`;
  const hit = linesCache.get(file);
  if (hit && hit.key === key) return hit.lines;
  let lines: string[];
  try {
    lines = readFileSync(file, "utf8").split("\n");
  } catch {
    return null;
  }
  linesCache.delete(file);
  linesCache.set(file, { key, lines });
  while (linesCache.size > 3) linesCache.delete(linesCache.keys().next().value!);
  return lines;
}

/**
 * The rows written after `after` (a head or row id), newest first, for the live list, and the new head. Only the file
 * of `after` and the files named after it are read (today's journal names carry their start time), each only when
 * its size or time changed. `reset` when that file is gone (the folder changed): the window reads its page again.
 */
export function readJournalLogNewer(dir: string, after: string, q = "", to: string | null = null): JournalLogNewerDTO {
  const c = decodeCursor(after);
  if (!c) return { rows: [], reset: true, head: null };
  let names: string[];
  try {
    names = readdirSync(dir).filter((f) => f === c.f || (CURRENT_NAME.test(f) && f > c.f));
  } catch {
    return { rows: [], reset: true, head: null };
  }
  if (!names.includes(c.f)) return { rows: [], reset: true, head: null };
  names.sort();
  const needle = q.trim().toLowerCase();
  const rows: JournalLogRowDTO[] = [];
  let head = after;
  for (const name of names) {
    const lines = linesOf(dir, name);
    if (!lines) continue;
    // The last element is the line the game may still be writing ("" after a whole last line): read next time.
    const end = lines.length - 1;
    for (let i = name === c.f ? c.i + 1 : 0; i < end; i++) {
      const row = rowOf(lines[i]!, name, i, needle);
      if (!row || (to && row.at > to)) continue;
      rows.push(row);
    }
    head = encodeCursor({ f: name, i: end - 1 });
  }
  return { rows: rows.reverse().slice(0, 2000), reset: false, head };
}

/** One line in full, for the row the commander opens: its fields as the game wrote them. */
export function readJournalLogLine(dir: string, id: string): JournalLogLineDTO | null {
  const c = decodeCursor(id);
  if (!c) return null;
  const lines = linesOf(dir, c.f);
  const line = lines?.[c.i];
  if (!line || line.charCodeAt(0) !== 123) return null;
  try {
    return { id, fields: JSON.parse(line) as Record<string, unknown> };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------------------------------ stats */

/*
  The cards above the list, for the whole period (owner 2026-12-12: "The cards on top should always include the entire
  period, so if I click on 1 year, while only 300 messages or something are being shown, it should include the total
  number of systems I visited"). The same rules as the live session log (sessionLog.ts): systems jumped to (here each
  system once), landings by the commander's own hand (one per body within 5 minutes), first footfalls, species
  analysed (each species once per body) priced from the price list (x5 on a first-footfall body), and organic data
  sold (value and bonus).

  Each file's part is kept by its size and time, so a year is read once (~3 s on the owner's journals) and after that
  only the file the game is writing is read again.
*/

/** What one file holds for the cards, each entry with its time so a period can take its part of the file. */
interface FileStats {
  /** [time, system address or name] per jump. */
  systems: Array<[string, string]>;
  /** [time, body key or name] per landing by the commander's own hand. */
  landings: Array<[string, string]>;
  /** [time, body key] per step out on a planet. */
  disembarks: Array<[string, string]>;
  /** Landable bodies a scan said nobody had walked. */
  unwalked: string[];
  /** [time, body key, species label, species id] per third scan (Analyse). */
  analysed: Array<[string, string, string, string]>;
  /** [time, credits] per organic data sale. */
  sold: Array<[string, number]>;
}

const STATS_EVENTS = /"event"\s*:\s*"(FSDJump|CarrierJump|Touchdown|Disembark|Scan|ScanOrganic|SellOrganicData)"/;

function fileStatsOf(text: string): FileStats {
  const st: FileStats = { systems: [], landings: [], disembarks: [], unwalked: [], analysed: [], sold: [] };
  for (const line of text.split("\n")) {
    const m = STATS_EVENTS.exec(line);
    if (!m) continue;
    let o: Line;
    try {
      o = JSON.parse(line) as Line;
    } catch {
      continue;
    }
    const at = s(o.timestamp);
    const addr = typeof o.SystemAddress === "number" ? o.SystemAddress : null;
    switch (m[1]) {
      case "FSDJump":
      case "CarrierJump": {
        const key = addr != null ? String(addr) : s(o.StarSystem);
        if (key) st.systems.push([at, key]);
        break;
      }
      case "Touchdown":
        if (o.PlayerControlled !== false && s(o.Body)) {
          st.landings.push([at, addr != null && typeof o.BodyID === "number" ? bodyKey(addr, o.BodyID) : s(o.Body)]);
        }
        break;
      case "Disembark":
        if (o.OnPlanet === true && o.OnStation !== true && addr != null && typeof o.BodyID === "number") {
          st.disembarks.push([at, bodyKey(addr, o.BodyID)]);
        }
        break;
      case "Scan":
        if (o.WasFootfalled === false && o.Landable === true && addr != null && typeof o.BodyID === "number") {
          st.unwalked.push(bodyKey(addr, o.BodyID));
        }
        break;
      case "ScanOrganic":
        if (s(o.ScanType) === "Analyse") {
          const label =
            s(o.Variant_Localised) || [s(o.Genus_Localised), s(o.Species_Localised)].filter(Boolean).join(" ") || s(o.Species);
          const key = addr != null && typeof o.Body === "number" ? bodyKey(addr, o.Body) : "";
          if (label) st.analysed.push([at, key, label, s(o.Species) || label]);
        }
        break;
      case "SellOrganicData": {
        const credits = arr(o.BioData).reduce(
          (t, b) => t + (typeof b.Value === "number" ? b.Value : 0) + (typeof b.Bonus === "number" ? b.Bonus : 0),
          0,
        );
        if (credits) st.sold.push([at, credits]);
        break;
      }
    }
  }
  return st;
}

const statsCache = new Map<string, { key: string; stats: FileStats }>();

async function statsOfFile(dir: string, name: string): Promise<FileStats | null> {
  const file = path.join(dir, name);
  let st;
  try {
    st = statSync(file);
  } catch {
    return null;
  }
  const key = `${st.size}|${st.mtimeMs}`;
  const hit = statsCache.get(file);
  if (hit && hit.key === key) return hit.stats;
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return null;
  }
  const stats = fileStatsOf(text);
  statsCache.set(file, { key, stats });
  return stats;
}

export interface JournalStatsDeps {
  /** A body EDEXO's store knows as this commander's first footfall (its replay holds every journal). */
  firstFootfall?: (bodyKey: string) => boolean;
  /** A species' price-list value, before the first-footfall x5. */
  price?: (label: string, id: string) => number | null;
}

/** The cards for a period: every journal line in it, not only the rows shown. */
export async function readJournalStats(
  dir: string,
  query: Pick<JournalLogQuery, "from" | "to" | "session">,
  deps: JournalStatsDeps = {},
  signal?: AbortSignal,
): Promise<JournalLogStatsDTO> {
  const files = journalFiles(dir);
  const from = query.session ? sessionStart(dir, files) : query.from;
  const to = query.to;
  const empty: JournalLogStatsDTO = { from, to, systems: 0, jumps: 0, landings: 0, firstFootfalls: 0, analysed: 0, analysedValue: 0, sold: 0 };
  if (query.session && !from) return empty;
  const inRange = (at: string) => (!from || at >= from) && (!to || at <= to);

  const systems = new Set<string>();
  let jumps = 0;
  const landings: Array<[string, string]> = [];
  const disembarks: Array<[string, string]> = [];
  const unwalked = new Set<string>();
  const analysed: Array<[string, string, string, string]> = [];
  let sold = 0;
  // The file just before the period too, for its scans only: a body scanned at the end of one session and walked on at
  // the start of the next (the store, when given, knows the older ones).
  const firstIn = files.findIndex((f) => !((from && f.last < from) || (to && f.first > to)));
  if (firstIn > 0) {
    const before = await statsOfFile(dir, files[firstIn - 1]!.name);
    for (const k of before?.unwalked ?? []) unwalked.add(k);
  }
  for (const f of files) {
    if ((from && f.last < from) || (to && f.first > to)) continue;
    const st = await statsOfFile(dir, f.name);
    if (signal?.aborted) return empty;
    if (!st) continue;
    for (const [at, key] of st.systems) {
      if (!inRange(at)) continue;
      systems.add(key);
      jumps++;
    }
    for (const x of st.landings) if (inRange(x[0])) landings.push(x);
    for (const x of st.disembarks) if (inRange(x[0])) disembarks.push(x);
    for (const k of st.unwalked) unwalked.add(k);
    for (const x of st.analysed) if (inRange(x[0])) analysed.push(x);
    for (const [at, credits] of st.sold) if (inRange(at)) sold += credits;
  }

  // One landing per body within 5 minutes (a hop to move the ship is not a second landing).
  landings.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  let landed = 0;
  const lastAt = new Map<string, number>();
  for (const [at, body] of landings) {
    const t = Date.parse(at);
    const prev = lastAt.get(body);
    if (prev == null || t - prev >= 5 * 60_000) landed++;
    lastAt.set(body, t);
  }

  // A first footfall: stepping out on a body a scan said nobody had walked, or one the store holds as one.
  const firsts = new Set<string>();
  for (const [, key] of disembarks) if (unwalked.has(key) || deps.firstFootfall?.(key)) firsts.add(key);

  // Each species once per body, priced, x5 where this commander had the first footfall.
  const seen = new Set<string>();
  let value = 0;
  for (const [, key, label, id] of analysed) {
    const k = `${key}|${label.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const list = deps.price?.(label, id) ?? null;
    if (list != null) value += list * (key && (firsts.has(key) || deps.firstFootfall?.(key)) ? 5 : 1);
  }
  return { from, to, systems: systems.size, jumps, landings: landed, firstFootfalls: firsts.size, analysed: seen.size, analysedValue: value, sold };
}
