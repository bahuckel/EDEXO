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
import type { JournalLogCategory, JournalLogLineDTO, JournalLogNewerDTO, JournalLogPageDTO, JournalLogRowDTO } from "../shared/journalLog.js";
import { playerBuyPriceOf, stationBuyPriceOf } from "../shared/colonize/marketPrice.js";

export type { JournalLogPageDTO, JournalLogRowDTO };

/** The only lines left out (owner 2026-12-12: "all types of alerts aside from music"). */
export const HIDDEN_EVENTS = new Set(["Music"]);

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
const kv = (label: string, v: string): string => (v ? `${label}: ${v}` : "");

const signalList = (sigs: unknown): string =>
  arr(sigs)
    .map((x) => `${n(x.Count)} ${loc(x, "Type") || loc(x, "Genus")}`.trim())
    .filter(Boolean)
    .join(", ");

/** "48,496 cr each" from a trade's total and count (the line's own unit price is read in marketPrice.ts only). */
const each = (total: unknown, count: unknown): string =>
  typeof total === "number" && typeof count === "number" && count > 0 ? `${n(Math.round(total / count))} cr each` : "";

/** A mission's own words ("LocalisedName"), else the game's id in words ("Mission_Collect_name" -> "Mission Collect"). */
const missionName = (o: Line): string =>
  s(o.LocalisedName) || s(o.Name_Localised) || s(o.Name).replace(/_name$/i, "").replace(/_/g, " ");

/** One line of what an event says, for the events that read better than their raw fields. */
const DESCRIBE: Record<string, (o: Line) => string> = {
  FSSSignalDiscovered: (o) => join(loc(o, "SignalName"), loc(o, "USSType"), typeof o.ThreatLevel === "number" && o.ThreatLevel > 0 ? `threat ${o.ThreatLevel}` : ""),
  Scan: (o) => {
    const kind = loc(o, "StarType") ? `${loc(o, "StarType")} star${s(o.Luminosity) ? ` ${s(o.Luminosity)}` : ""}` : loc(o, "PlanetClass");
    return join(
      s(o.BodyName),
      kind,
      s(o.TerraformState),
      loc(o, "Atmosphere"),
      o.Landable === true ? "landable" : "",
      o.WasDiscovered === false ? "first discovery" : "",
      o.WasMapped === false && !loc(o, "StarType") ? "not mapped" : "",
      s(o.ScanType) && s(o.ScanType) !== "Detailed" ? s(o.ScanType) : "",
    );
  },
  Music: (o) => s(o.MusicTrack),
  ReceiveText: (o) => {
    const from = loc(o, "From");
    const ch = s(o.Channel) && s(o.Channel) !== "npc" ? ` (${s(o.Channel)})` : "";
    return `${from ? `${from}: ` : ""}${loc(o, "Message")}${ch}`;
  },
  SendText: (o) => `To ${s(o.To)}: ${s(o.Message)}`,
  ColonisationConstructionDepot: (o) =>
    join(kv("Progress", pct(o.ConstructionProgress)), o.ConstructionComplete === true ? "complete" : "", o.ConstructionFailed === true ? "failed" : ""),
  ColonisationContribution: (o) =>
    arr(o.Contributions)
      .map((c) => `${n(c.Amount)} ${loc(c, "Name")}`)
      .join(", "),
  ShipLocker: (o) => join(kv("Items", n(arr(o.Items).length)), kv("Components", n(arr(o.Components).length)), kv("Consumables", n(arr(o.Consumables).length)), kv("Data", n(arr(o.Data).length))),
  Backpack: (o) => join(kv("Items", n(arr(o.Items).length)), kv("Components", n(arr(o.Components).length)), kv("Consumables", n(arr(o.Consumables).length)), kv("Data", n(arr(o.Data).length))),
  FSSBodySignals: (o) => `${s(o.BodyName)}: ${signalList(o.Signals)}`,
  SAASignalsFound: (o) => join(`${s(o.BodyName)}: ${signalList(o.Signals)}`, arr(o.Genuses).map((g) => loc(g, "Genus")).join(", ")),
  FSDTarget: (o) => join(`${s(o.Name)}${s(o.StarClass) ? ` (${s(o.StarClass)})` : ""}`, typeof o.RemainingJumpsInRoute === "number" ? `${o.RemainingJumpsInRoute} jumps left` : ""),
  StartJump: (o) => (s(o.JumpType) === "Hyperspace" ? `Hyperspace to ${s(o.StarSystem)}${s(o.StarClass) ? ` (${s(o.StarClass)})` : ""}` : s(o.JumpType)),
  Cargo: (o) => join(`${n(o.Count)} t`, s(o.Vessel)),
  FuelScoop: (o) => join(`Scooped ${n(o.Scooped, 2)} t`, `tank ${n(o.Total, 2)} t`),
  FSDJump: (o) => join(s(o.StarSystem), typeof o.JumpDist === "number" ? `${n(o.JumpDist, 2)} ly` : "", typeof o.FuelUsed === "number" ? `fuel ${n(o.FuelUsed, 3)} t` : "", loc(o, "SystemSecurity"), typeof o.Population === "number" && o.Population > 0 ? `population ${n(o.Population)}` : ""),
  CarrierJump: (o) => join(s(o.StarSystem), s(o.Body)),
  Location: (o) => join(s(o.StarSystem), o.Docked === true ? `docked at ${s(o.StationName)}` : s(o.Body)),
  ReservoirReplenished: (o) => join(`Main ${n(o.FuelMain, 2)} t`, `reservoir ${n(o.FuelReservoir, 2)} t`),
  MiningRefined: (o) => loc(o, "Type"),
  ScanBaryCentre: (o) => `${s(o.StarSystem)} barycentre ${n(o.BodyID)}`,
  FSSDiscoveryScan: (o) => join(`${s(o.SystemName)}: ${n(o.BodyCount)} bodies`, `${n(o.NonBodyCount)} other signals`, typeof o.Progress === "number" ? `${pct(o.Progress)} scanned` : ""),
  FSSAllBodiesFound: (o) => `${s(o.SystemName)}: all ${n(o.Count)} bodies found`,
  DiscoveryScan: (o) => `${n(o.Bodies)} bodies`,
  NavBeaconScan: (o) => `${n(o.NumBodies)} bodies`,
  CommunityGoal: (o) => `${arr(o.CurrentGoals).length} goals: ${arr(o.CurrentGoals).map((g) => s(g.Title)).join(", ")}`,
  Screenshot: (o) => join(s(o.System), s(o.Body), s(o.Filename)),
  SupercruiseEntry: (o) => s(o.StarSystem),
  SupercruiseExit: (o) => join(s(o.Body) ? `${s(o.Body)}${s(o.BodyType) ? ` (${s(o.BodyType)})` : ""}` : "", s(o.StarSystem)),
  SupercruiseDestinationDrop: (o) => join(loc(o, "Type"), typeof o.Threat === "number" && o.Threat > 0 ? `threat ${o.Threat}` : ""),
  ApproachBody: (o) => join(s(o.Body), s(o.StarSystem)),
  LeaveBody: (o) => join(s(o.Body), s(o.StarSystem)),
  ApproachSettlement: (o) => join(loc(o, "Name"), s(o.BodyName)),
  LaunchDrone: (o) => s(o.Type),
  Loadout: (o) =>
    join(kv("Ship", loc(o, "Ship")), kv("Name", s(o.ShipName)), kv("Ident", s(o.ShipIdent)), kv("Modules", n(arr(o.Modules).length)), kv("Hull", pct(o.HullHealth)), kv("Rebuy", cr(o.Rebuy))),
  ScanOrganic: (o) => join(s(o.ScanType), loc(o, "Variant") || loc(o, "Species") || loc(o, "Genus"), s(o.Body) ? `body ${s(o.Body)}` : ""),
  SellOrganicData: (o) => {
    const bio = arr(o.BioData);
    const total = bio.reduce((t, b) => t + (typeof b.Value === "number" ? b.Value : 0) + (typeof b.Bonus === "number" ? b.Bonus : 0), 0);
    return join(`${bio.length} species`, cr(total));
  },
  ShipTargeted: (o) => {
    if (o.TargetLocked === false) return "Target lost";
    return join(
      loc(o, "Ship"),
      loc(o, "PilotName"),
      kv("Rank", s(o.PilotRank)),
      s(o.Faction),
      s(o.LegalStatus),
      typeof o.ShieldHealth === "number" ? `shields ${n(o.ShieldHealth)}%` : "",
      typeof o.HullHealth === "number" ? `hull ${n(o.HullHealth)}%` : "",
      typeof o.Bounty === "number" && o.Bounty > 0 ? `bounty ${cr(o.Bounty)}` : "",
    );
  },
  UnderAttack: (o) => s(o.Target),
  ShieldState: (o) => (o.ShieldsUp === true ? "Shields Up" : "Shields Down"),
  HullDamage: (o) => join(pct(o.Health), o.Fighter === true ? "fighter" : ""),
  Died: (o) => {
    const killers = arr(o.Killers);
    if (killers.length) return `Killed by ${killers.map((k) => join(s(k.Name), loc(k, "Ship"), s(k.Rank))).join("; ")}`;
    return join(`Killed by ${loc(o, "KillerName") || "?"}`, kv("Ship", loc(o, "KillerShip")), kv("Rank", s(o.KillerRank)));
  },
  Resurrect: (o) => join(kv("Option", s(o.Option)), kv("Cost", cr(o.Cost)), o.Bankrupt === true ? "bankrupt" : ""),
  SuitLoadout: (o) => join(loc(o, "SuitName"), s(o.LoadoutName)),
  SwitchSuitLoadout: (o) => join(loc(o, "SuitName"), s(o.LoadoutName)),
  Disembark: (o) => join(s(o.Body), o.SRV === true ? "from SRV" : o.Taxi === true ? "from taxi" : "from ship", o.OnStation === true ? "on station" : ""),
  Embark: (o) => join(s(o.Body), o.SRV === true ? "into SRV" : o.Taxi === true ? "into taxi" : "into ship", o.OnStation === true ? "on station" : ""),
  SAAScanComplete: (o) => join(s(o.BodyName), `${n(o.ProbesUsed)} probes (target ${n(o.EfficiencyTarget)})`),
  Touchdown: (o) => join(s(o.Body), typeof o.Latitude === "number" ? `${n(o.Latitude, 4)}, ${n(o.Longitude, 4)}` : "", o.PlayerControlled === false ? "automatic" : ""),
  Liftoff: (o) => join(s(o.Body), typeof o.Latitude === "number" ? `${n(o.Latitude, 4)}, ${n(o.Longitude, 4)}` : "", o.PlayerControlled === false ? "automatic" : ""),
  DockingRequested: (o) => s(o.StationName),
  DockingGranted: (o) => join(`${s(o.StationName)} on pad ${n(o.LandingPad)}`, kv("Type", s(o.StationType))),
  DockingDenied: (o) => join(s(o.StationName), s(o.Reason)),
  DockingCancelled: (o) => s(o.StationName),
  Docked: (o) => join(s(o.StationName), s(o.StarSystem), kv("Type", s(o.StationType))),
  Undocked: (o) => join(s(o.StationName), kv("Type", s(o.StationType))),
  RefuelAll: (o) => join(`${n(o.Amount, 2)} t`, cr(o.Cost)),
  RepairAll: (o) => cr(o.Cost),
  Repair: (o) => join(Array.isArray(o.Items) ? (o.Items as unknown[]).map(s).join(", ") : s(o.Item), cr(o.Cost)),
  BuyAmmo: (o) => cr(o.Cost),
  MaterialCollected: (o) => join(`${loc(o, "Name")} x${n(o.Count)}`, s(o.Category)),
  MaterialDiscovered: (o) => join(loc(o, "Name"), s(o.Category)),
  Materials: (o) => join(kv("Raw", n(arr(o.Raw).length)), kv("Manufactured", n(arr(o.Manufactured).length)), kv("Encoded", n(arr(o.Encoded).length))),
  ProspectedAsteroid: (o) =>
    join(
      loc(o, "Content"),
      arr(o.Materials)
        .slice(0, 3)
        .map((m) => `${loc(m, "Name")} ${n(m.Proportion, 1)}%`)
        .join(", "),
      loc(o, "MotherlodeMaterial") ? `motherlode ${loc(o, "MotherlodeMaterial")}` : "",
      typeof o.Remaining === "number" ? `${n(o.Remaining)}% left` : "",
    ),
  CodexEntry: (o) => join(loc(o, "Name"), loc(o, "SubCategory"), loc(o, "Region"), o.IsNewEntry === true ? "new entry" : ""),
  MarketBuy: (o) => join(`${n(o.Count)} ${loc(o, "Type")}`, cr(o.TotalCost), each(o.TotalCost, o.Count)),
  MarketSell: (o) => join(`${n(o.Count)} ${loc(o, "Type")}`, cr(o.TotalSale), each(o.TotalSale, o.Count)),
  Market: (o) => join(s(o.StationName), s(o.StarSystem)),
  Shipyard: (o) => join(s(o.StationName), s(o.StarSystem)),
  Outfitting: (o) => join(s(o.StationName), s(o.StarSystem)),
  StoredModules: (o) => join(s(o.StationName), s(o.StarSystem), `${arr(o.Items).length} modules`),
  StoredShips: (o) => join(s(o.StationName), s(o.StarSystem), `${arr(o.ShipsHere).length} here, ${arr(o.ShipsRemote).length} elsewhere`),
  CollectItems: (o) => join(`${loc(o, "Name")} x${n(o.Count)}`, o.Stolen === true ? "stolen" : ""),
  DropItems: (o) => `${loc(o, "Name")} x${n(o.Count)}`,
  BackpackChange: (o) =>
    join(
      arr(o.Added).length ? `added ${arr(o.Added).map((x) => `${loc(x, "Name")} x${n(x.Count)}`).join(", ")}` : "",
      arr(o.Removed).length ? `removed ${arr(o.Removed).map((x) => `${loc(x, "Name")} x${n(x.Count)}`).join(", ")}` : "",
    ),
  Missions: (o) => join(kv("Active", n(arr(o.Active).length)), kv("Failed", n(arr(o.Failed).length)), kv("Completed", n(arr(o.Complete).length))),
  MissionAccepted: (o) => join(missionName(o), s(o.DestinationSystem), cr(o.Reward)),
  MissionCompleted: (o) => join(missionName(o), cr(o.Reward)),
  MissionFailed: (o) => missionName(o),
  MissionAbandoned: (o) => missionName(o),
  MissionRedirected: (o) => join(s(o.LocalisedName), `to ${join(s(o.NewDestinationStation), s(o.NewDestinationSystem))}`),
  EngineerProgress: (o) =>
    s(o.Engineer) ? join(s(o.Engineer), s(o.Progress), typeof o.Rank === "number" ? `grade ${o.Rank}` : "") : `${arr(o.Engineers).length} engineers`,
  EngineerCraft: (o) => join(s(o.Engineer), s(o.BlueprintName), typeof o.Level === "number" ? `grade ${o.Level}` : "", loc(o, "Module") || s(o.Module), s(o.Slot)),
  Commander: (o) => s(o.Name),
  LoadGame: (o) => join(s(o.Commander), join(loc(o, "Ship"), s(o.ShipName)), cr(o.Credits), s(o.GameMode)),
  Fileheader: (o) => join(`Game ${s(o.gameversion)}`, s(o.build) ? `build ${s(o.build)}` : "", typeof o.part === "number" && o.part > 1 ? `part ${o.part}` : ""),
  Shutdown: () => "Game closed",
  GameModeChange: (o) => s(o.GameMode),
  Powerplay: (o) => join(s(o.Power), kv("Rank", n(o.Rank)), kv("Merits", n(o.Merits))),
  PowerplaySalary: (o) => join(s(o.Power), cr(o.Amount)),
  Friends: (o) => `${s(o.Name)}: ${s(o.Status)}`,
  Scanned: (o) => s(o.ScanType),
  CarrierLocation: (o) => s(o.StarSystem),
  CarrierJumpRequest: (o) => join(`To ${s(o.SystemName)}`, s(o.Body), s(o.DepartureTime) ? `departs ${s(o.DepartureTime).replace("T", " ").replace("Z", " UTC")}` : ""),
  CarrierStats: (o) => join(s(o.Name), s(o.Callsign), kv("Fuel", n(o.FuelLevel))),
  MultiSellExplorationData: (o) => join(`${arr(o.Discovered).length} systems`, cr(o.TotalEarnings)),
  SellExplorationData: (o) => join(`${Array.isArray(o.Systems) ? (o.Systems as unknown[]).length : 0} systems`, cr(o.TotalEarnings)),
  JetConeBoost: (o) => `x${n(o.BoostValue, 2)}`,
  Bounty: (o) => join(loc(o, "Target") || s(o.Target), cr(o.TotalReward ?? o.Reward), s(o.VictimFaction)),
  FactionKillBond: (o) => join(cr(o.Reward), s(o.AwardingFaction)),
  RedeemVoucher: (o) => join(s(o.Type), cr(o.Amount)),
  EjectCargo: (o) => join(`${n(o.Count)} ${loc(o, "Type")}`, o.Abandoned === true ? "abandoned" : ""),
  CollectCargo: (o) => join(loc(o, "Type"), o.Stolen === true ? "stolen" : ""),
  // Prices on a line are read by marketPrice.ts only (tests/marketPriceKeys): the commander pays the buy price.
  ModuleBuy: (o) => join(loc(o, "BuyItem"), s(o.Slot), cr(playerBuyPriceOf(o))),
  ModuleSell: (o) => join(loc(o, "SellItem"), s(o.Slot), cr(stationBuyPriceOf(o))),
  ModuleStore: (o) => join(loc(o, "StoredItem"), s(o.Slot)),
  ModuleRetrieve: (o) => join(loc(o, "RetrievedItem"), s(o.Slot)),
  ShipyardSwap: (o) => loc(o, "ShipType"),
  ShipyardBuy: (o) => join(loc(o, "ShipType"), cr(o.ShipPrice)),
  ShipyardTransfer: (o) => join(loc(o, "ShipType"), `from ${s(o.System)}`, cr(o.TransferPrice)),
  WingAdd: (o) => s(o.Name),
  WingInvite: (o) => s(o.Name),
  WingJoin: (o) => (Array.isArray(o.Others) ? (o.Others as unknown[]).map(s).join(", ") : ""),
  Interdicted: (o) => join(loc(o, "Interdictor") || s(o.Interdictor), o.Submitted === true ? "submitted" : "fought", o.IsPlayer === true ? "player" : ""),
  EscapeInterdiction: (o) => join(loc(o, "Interdictor") || s(o.Interdictor), o.IsPlayer === true ? "player" : ""),
  Promotion: (o) =>
    Object.entries(o)
      .filter(([k, v]) => k !== "timestamp" && k !== "event" && typeof v === "number")
      .map(([k, v]) => `${k} ${v}`)
      .join(", "),
  USSDrop: (o) => join(loc(o, "USSType"), typeof o.USSThreat === "number" ? `threat ${o.USSThreat}` : ""),
  CommitCrime: (o) => join(s(o.CrimeType), s(o.Victim), o.Fine != null ? `fine ${cr(o.Fine)}` : "", o.Bounty != null ? `bounty ${cr(o.Bounty)}` : ""),
  PayFines: (o) => cr(o.Amount),
  Synthesis: (o) => s(o.Name),
  BookTaxi: (o) => join(s(o.DestinationSystem), s(o.DestinationLocation), cr(o.Cost)),
  ColonisationSystemClaim: (o) => s(o.StarSystem),
  BuyDrones: (o) => join(`${n(o.Count)}`, cr(o.TotalCost)),
  UseConsumable: (o) => loc(o, "Name"),
  Statistics: (o) => {
    const bank = o.Bank_Account as Line | undefined;
    return bank ? kv("Wealth", cr(bank.Current_Wealth)) : "";
  },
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

/** One row's text for a parsed journal line. */
export function describeLine(o: Line): string {
  const event = s(o.event);
  let text = "";
  try {
    text = DESCRIBE[event]?.(o) ?? describeGeneric(o);
  } catch {
    text = describeGeneric(o);
  }
  text = text.replace(/\s+/g, " ").trim();
  return text.length > 400 ? `${text.slice(0, 399)}…` : text;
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
  const text = describeLine(o);
  if (
    q &&
    !label.toLowerCase().includes(q) &&
    !text.toLowerCase().includes(q) &&
    (SNAPSHOT_EVENTS.has(event) || !line.toLowerCase().includes(q))
  )
    return null;
  return { id: encodeCursor({ f: file, i }), at: ts, event, label, text, cat: eventCategory(event) };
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
  const limit = Math.max(1, Math.min(2000, query.limit ?? 300));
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
