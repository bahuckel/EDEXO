/**
 * What of the commander's journal goes to Inara, as the events of its API (inara.cz/elite/inara-api-docs).
 *
 * Two sorts:
 *
 * - **What happened** (jumps, dockings, landings, ships bought and sold, missions): one event each, returned by
 *   {@link inaraLine} and sent once.
 * - **How things are** (ranks, reputation, engineers, ships and modules, credits): the newest whole state by kind in
 *   {@link InaraSession.state}. A newer one replaces it, and the sender leaves out what Inara already has.
 *
 * Left out on purpose: the combat log (it names other commanders), friends, suits and the ship locker, reputation with
 * minor factions. Credits come from the login only, the one place the journal has them exact. A dock is never made from
 * the `Location` line at the start of a session: Inara asks for that, the session before already sent it.
 *
 * Pure: a session and one journal line in, events out.
 */
import type { JournalLine } from "../shared/types.js";

type Obj = Record<string, unknown>;

export interface InaraEvent {
  eventName: string;
  /** The journal line's own time. */
  eventTimestamp: string;
  eventData: Obj | Obj[];
}

/**
 * One kind of state, a stored ship each for itself (one sold, moved or renamed since the list was read must not go out
 * as it was). The materials and the cargo are added when it is sent (inaraUpload.ts).
 */
export type InaraStateKind = "credits" | "statistics" | "ranks" | "reputation" | "engineers" | "power" | "ship" | `stored ${number}` | "modules" | "goals" | "place";

export interface InaraSession {
  gameversion: string | null;
  fid: string | null;
  commander: string | null;
  /** Aboard another commander's ship: where that one goes is not this commander's log. */
  crew: boolean;
  dropship: boolean;
  system: string | null;
  coords: [number, number, number] | null;
  station: string | null;
  marketId: number | null;
  ship: { type: string; id: number } | null;
  ranks: Obj;
  engineers: Map<string, Obj>;
  /** The time of this commander's last `Cargo` line for the ship: `Cargo.json` has the same, or is not theirs. */
  cargoAt: string | null;
  state: Map<InaraStateKind, InaraEvent[]>;
}

export function newInaraSession(): InaraSession {
  return {
    gameversion: null,
    fid: null,
    commander: null,
    crew: false,
    dropship: false,
    system: null,
    coords: null,
    station: null,
    marketId: null,
    ship: null,
    ranks: {},
    engineers: new Map(),
    cargoAt: null,
    state: new Map(),
  };
}

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const yes = (v: unknown): true | undefined => (v === true ? true : undefined);
const objects = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** The object without what is not known. */
function known(o: Obj): Obj {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));
}

const PILOT_RANKS: readonly (readonly [journal: string, inara: string])[] = [
  ["Combat", "combat"],
  ["Trade", "trade"],
  ["Explore", "explore"],
  ["CQC", "cqc"],
  ["Soldier", "soldier"],
  ["Exobiologist", "exobiologist"],
  ["Federation", "federation"],
  ["Empire", "empire"],
];
const MAJOR_FACTIONS = ["Empire", "Federation", "Independent", "Alliance"] as const;

/** Whether this line is of a ride somebody else flies: Apex, Frontline or another commander's ship. */
const isRide = (line: JournalLine): boolean => line.Taxi === true;

/** One journal line: the session follows it, and what happened comes back as events. */
export function inaraLine(s: InaraSession, line: JournalLine): InaraEvent[] {
  const at = str(line.timestamp);
  if (!at) return [];
  const event = (eventName: string, eventData: Obj | Obj[]): InaraEvent => ({
    eventName,
    eventTimestamp: at,
    eventData: Array.isArray(eventData) ? eventData : known(eventData),
  });
  const keep = (kind: InaraStateKind, ...events: InaraEvent[]): void => void s.state.set(kind, events);
  /** What the last list of stored ships said of this one holds no more. */
  const notStored = (id: number | undefined): void => void s.state.delete(`stored ${id ?? -1}`);
  const shipNow = (): Obj => (s.ship && !isRide(line) ? { shipType: s.ship.type, shipGameID: s.ship.id } : {});
  const travel = (): Obj => ({
    starsystemName: s.system,
    starsystemCoords: s.coords,
    ...shipNow(),
    isTaxiShuttle: yes(isRide(line) && !s.dropship),
    isTaxiDropship: yes(isRide(line) && s.dropship),
  });
  const place = (): void => {
    if (s.system)
      keep("place", event("setCommanderTravelLocation", { starsystemName: s.system, starsystemCoords: s.coords, stationName: s.station, marketID: s.marketId }));
  };
  const arrive = (): void => {
    s.system = str(line.StarSystem) ?? null;
    const p = Array.isArray(line.StarPos) ? line.StarPos.map(num) : [];
    s.coords = p.length === 3 && p.every((v) => v !== undefined) ? (p as [number, number, number]) : null;
    s.station = str(line.StationName) ?? null;
    s.marketId = num(line.MarketID) ?? null;
  };

  switch (line.event) {
    case "Fileheader": {
      const next = newInaraSession();
      // A long session goes on in a second file: its commander and place are still the same.
      if ((num(line.part) ?? 1) > 1) s.gameversion = str(line.gameversion) ?? null;
      else Object.assign(s, next, { gameversion: str(line.gameversion) ?? null });
      return [];
    }
    case "Commander":
    case "LoadGame": {
      const fid = str(line.FID) ?? null;
      if (s.fid && fid !== s.fid) Object.assign(s, newInaraSession(), { gameversion: s.gameversion });
      s.fid = fid;
      s.commander = str(line.event === "LoadGame" ? line.Commander : line.Name) ?? s.commander;
      if (line.event !== "LoadGame") return [];
      s.crew = false;
      s.gameversion = str(line.gameversion) ?? s.gameversion;
      const credits = num(line.Credits);
      if (credits !== undefined) keep("credits", event("setCommanderCredits", { commanderCredits: credits, commanderLoan: num(line.Loan) ?? 0 }));
      return [];
    }
    case "JoinACrew":
      s.crew = true;
      return [];
    case "QuitACrew":
      s.crew = false;
      return [];
  }
  // Nothing of another commander's ship, whether the game says it on the line or said it before.
  if (s.crew || line.Multicrew === true) return [];

  switch (line.event) {
    case "Statistics": {
      const { timestamp: _t, event: _e, ...figures } = line as Obj;
      keep("statistics", event("setCommanderGameStatistics", figures));
      return [];
    }
    case "Rank":
    case "Progress":
    case "Promotion": {
      for (const [name, rankName] of PILOT_RANKS) {
        const v = num((line as Obj)[name]);
        if (v === undefined) continue;
        const had = isObj(s.ranks[rankName]) ? s.ranks[rankName] : {};
        // A promotion starts the next rank at nothing.
        s.ranks[rankName] =
          line.event === "Progress" ? { ...had, rankProgress: Math.min(100, v) / 100 } : { rankValue: v, ...(line.event === "Promotion" ? { rankProgress: 0 } : { rankProgress: had.rankProgress }) };
      }
      const list = PILOT_RANKS.filter(([, r]) => isObj(s.ranks[r])).map(([, rankName]) => known({ rankName, ...(s.ranks[rankName] as Obj) }));
      if (list.length) keep("ranks", event("setCommanderRankPilot", list));
      return [];
    }
    case "Reputation": {
      const list = MAJOR_FACTIONS.flatMap((f) => {
        const v = num((line as Obj)[f]);
        return v === undefined ? [] : [{ majorfactionName: f.toLowerCase(), majorfactionReputation: v / 100 }];
      });
      if (list.length) keep("reputation", event("setCommanderReputationMajorFaction", list));
      return [];
    }
    case "EngineerProgress": {
      // The whole list at the login, one engineer when something changes.
      for (const e of Array.isArray(line.Engineers) ? objects(line.Engineers) : [line as Obj]) {
        const engineerName = str(e.Engineer);
        if (engineerName) s.engineers.set(engineerName, known({ engineerName, rankStage: str(e.Progress), rankValue: num(e.Rank) }));
      }
      if (s.engineers.size) keep("engineers", event("setCommanderRankEngineer", [...s.engineers.values()]));
      return [];
    }
    case "Powerplay":
    case "PowerplayJoin":
    case "PowerplayRank":
    case "PowerplayMerits":
    case "PowerplayDefect":
    case "PowerplayLeave": {
      const powerName = str(line.event === "PowerplayDefect" ? line.ToPower : line.Power);
      if (!powerName) return [];
      const had = s.state.get("power")?.[0]?.eventData as Obj | undefined;
      const same = had?.powerName === powerName ? had : {};
      const fresh = line.event === "PowerplayJoin" || line.event === "PowerplayDefect";
      const rankValue = line.event === "PowerplayLeave" ? -1 : fresh ? 1 : (num(line.Rank) ?? num(same.rankValue));
      if (rankValue === undefined) return [];
      const meritsValue = line.event === "PowerplayLeave" ? undefined : fresh ? 0 : (num(line.Merits) ?? num(line.TotalMerits) ?? num(same.meritsValue));
      keep("power", event("setCommanderRankPower", { powerName, rankValue, meritsValue }));
      return [];
    }

    case "Location":
      arrive();
      place();
      return [];
    case "FSDJump":
      arrive();
      place();
      return s.system ? [event("addCommanderTravelFSDJump", { ...travel(), jumpDistance: num(line.JumpDist) })] : [];
    case "CarrierJump":
      arrive();
      place();
      return s.system && s.station ? [event("addCommanderTravelCarrierJump", { starsystemName: s.system, starsystemCoords: s.coords, stationName: s.station, marketID: s.marketId, ...shipNow() })] : [];
    case "Docked": {
      s.system = str(line.StarSystem) ?? s.system;
      s.station = str(line.StationName) ?? null;
      s.marketId = num(line.MarketID) ?? null;
      place();
      return s.system && s.station ? [event("addCommanderTravelDock", { ...travel(), stationName: s.station, marketID: s.marketId })] : [];
    }
    case "Undocked":
      s.station = null;
      s.marketId = null;
      place();
      return [];
    case "Touchdown": {
      const lat = num(line.Latitude);
      const lon = num(line.Longitude);
      // Not the ship coming down by itself when called, nor a ride's landing.
      if (!s.system || line.PlayerControlled === false || line.OnStation === true || isRide(line) || !str(line.Body)) return [];
      return [event("addCommanderTravelLand", { ...travel(), starsystemBodyName: str(line.Body), starsystemBodyCoords: lat !== undefined && lon !== undefined ? [lat, lon] : undefined })];
    }
    case "BookTaxi":
      s.dropship = false;
      return [];
    case "BookDropship":
      s.dropship = true;
      return [];

    case "Loadout": {
      const type = str(line.Ship);
      const id = num(line.ShipID);
      if (!type || id === undefined) return [];
      s.ship = { type, id };
      const ship = { shipType: type, shipGameID: id };
      keep(
        "ship",
        event("setCommanderShip", {
          ...ship,
          shipName: str(line.ShipName),
          shipIdent: str(line.ShipIdent),
          isCurrentShip: true,
          isHot: yes(line.Hot),
          shipHullValue: num(line.HullValue),
          shipModulesValue: num(line.ModulesValue),
          shipRebuyCost: num(line.Rebuy),
          shipMaxJumpRange: num(line.MaxJumpRange),
          shipCargoCapacity: num(line.CargoCapacity),
        }),
        event("setCommanderShipLoadout", { ...ship, shipLoadout: objects(line.Modules).map(moduleOf) }),
      );
      return [];
    }
    case "Cargo":
      if (line.Vessel === "Ship") s.cargoAt = at;
      return [];
    case "StoredShips": {
      const here = { starsystemName: str(line.StarSystem), stationName: str(line.StationName), marketID: num(line.MarketID) };
      const one = (x: Obj, where: Obj): void => {
        const shipType = str(x.ShipType);
        const shipGameID = num(x.ShipID);
        if (shipType && shipGameID !== undefined) keep(`stored ${shipGameID}`, event("setCommanderShip", { shipType, shipGameID, shipName: str(x.Name), isHot: yes(x.Hot), ...where }));
      };
      for (const kind of [...s.state.keys()]) if (kind.startsWith("stored ")) s.state.delete(kind);
      for (const x of objects(line.ShipsHere)) one(x, here);
      // One on its way has no place yet.
      for (const x of objects(line.ShipsRemote)) one(x, { starsystemName: str(x.StarSystem), marketID: num(x.ShipMarketID) });
      return [];
    }
    case "StoredModules":
      keep("modules", event("setCommanderStorageModules", objects(line.Items).flatMap((x) => storedModuleOf(x, line))));
      return [];

    case "ShipyardBuy":
    case "ShipyardSwap": {
      const out: InaraEvent[] = [];
      const oldType = str(line.StoreOldShip) ?? str(line.SellOldShip);
      const oldId = num(line.StoreShipID) ?? num(line.SellShipID);
      if (oldType && oldId !== undefined) {
        const old = { shipType: oldType, shipGameID: oldId };
        out.push(
          str(line.SellOldShip)
            ? event("delCommanderShip", old)
            : event("setCommanderShip", { ...old, starsystemName: s.system, stationName: s.station, marketID: s.marketId }),
        );
      }
      // A ship just bought is told by ShipyardNew, the first line with its number.
      const type = str(line.ShipType);
      const id = num(line.ShipID);
      if (line.event === "ShipyardSwap" && type && id !== undefined) {
        s.ship = { type, id };
        notStored(id);
        out.push(event("setCommanderShip", { shipType: type, shipGameID: id, isCurrentShip: true }));
      }
      return out;
    }
    case "ShipyardNew": {
      const type = str(line.ShipType);
      const id = num(line.NewShipID);
      if (!type || id === undefined) return [];
      // The game gives a sold ship's number to the next one.
      notStored(id);
      s.ship = { type, id };
      return [event("addCommanderShip", { shipType: type, shipGameID: id })];
    }
    case "ShipyardSell":
    case "SellShipOnRebuy": {
      const type = str(line.ShipType);
      const id = num(line.SellShipID) ?? num(line.SellShipId);
      notStored(id);
      return type && id !== undefined ? [event("delCommanderShip", { shipType: type, shipGameID: id })] : [];
    }
    case "ShipyardTransfer": {
      const type = str(line.ShipType);
      const id = num(line.ShipID);
      notStored(id);
      // To where the commander is; the line's own System is where the ship comes from.
      return type && id !== undefined && s.system && s.station
        ? [event("setCommanderShipTransfer", { shipType: type, shipGameID: id, starsystemName: s.system, stationName: s.station, marketID: s.marketId, transferTime: num(line.TransferTime) })]
        : [];
    }
    case "SetUserShipName": {
      const type = str(line.Ship);
      const id = num(line.ShipID);
      notStored(id);
      return type && id !== undefined ? [event("setCommanderShip", { shipType: type, shipGameID: id, shipName: str(line.UserShipName) ?? "", shipIdent: str(line.UserShipId) ?? "" })] : [];
    }

    case "MissionAccepted": {
      const missionGameID = num(line.MissionID);
      if (!str(line.Name) || missionGameID === undefined) return [];
      return [
        event("addCommanderMission", {
          missionName: str(line.Name),
          missionGameID,
          missionExpiry: str(line.Expiry),
          influenceGain: str(line.Influence),
          reputationGain: str(line.Reputation),
          starsystemNameOrigin: s.system,
          stationNameOrigin: s.station,
          minorfactionNameOrigin: str(line.Faction),
          starsystemNameTarget: str(line.DestinationSystem),
          stationNameTarget: str(line.DestinationStation),
          minorfactionNameTarget: str(line.TargetFaction),
          commodityName: str(line.Commodity),
          commodityCount: num(line.Count),
          targetName: str(line.Target),
          targetType: str(line.TargetType),
          killCount: num(line.KillCount),
          passengerType: str(line.PassengerType),
          passengerCount: num(line.PassengerCount),
          passengerIsVIP: yes(line.PassengerVIPs),
          passengerIsWanted: yes(line.PassengerWanted),
        }),
      ];
    }
    case "MissionCompleted": {
      const missionGameID = num(line.MissionID);
      if (missionGameID === undefined) return [];
      const permits = Array.isArray(line.PermitsAwarded) ? line.PermitsAwarded.flatMap((p) => (str(p) ? [{ starsystemName: str(p) }] : [])) : [];
      const items = (v: unknown): Obj[] => objects(v).flatMap((x) => (str(x.Name) && num(x.Count) !== undefined ? [{ itemName: str(x.Name), itemCount: num(x.Count) }] : []));
      return [
        event("setCommanderMissionCompleted", {
          missionGameID,
          rewardCredits: num(line.Reward),
          rewardPermits: some(permits),
          rewardCommodities: some(items(line.CommodityReward)),
          rewardMaterials: some(items(line.MaterialsReward)),
          minorfactionEffects: some(objects(line.FactionEffects).flatMap(factionEffectOf)),
        }),
      ];
    }
    case "MissionFailed":
    case "MissionAbandoned": {
      const missionGameID = num(line.MissionID);
      return missionGameID === undefined ? [] : [event(line.event === "MissionFailed" ? "setCommanderMissionFailed" : "setCommanderMissionAbandoned", { missionGameID })];
    }
    case "CommunityGoal":
      keep("goals", ...objects(line.CurrentGoals).flatMap((g) => goalOf(g).map(([name, data]) => event(name, data))));
      return [];
  }
  return [];
}

const some = (list: Obj[]): Obj[] | undefined => (list.length ? list : undefined);

/** "Tier 3" → 3. */
function tierOf(v: unknown): number | undefined {
  const m = /(\d+)/.exec(str(v) ?? "");
  return m ? Number(m[1]) : undefined;
}

function goalOf(g: Obj): [string, Obj][] {
  const communitygoalGameID = num(g.CGID);
  if (communitygoalGameID === undefined || !str(g.Title)) return [];
  const goal = {
    communitygoalGameID,
    communitygoalName: str(g.Title),
    starsystemName: str(g.SystemName),
    stationName: str(g.MarketName),
    goalExpiry: str(g.Expiry),
    tierReached: tierOf(g.TierReached),
    tierMax: isObj(g.TopTier) ? tierOf(g.TopTier.Name) : undefined,
    topRankSize: num(g.TopRankSize),
    isCompleted: g.IsComplete === true,
    contributorsNum: num(g.NumContributors),
    contributionsTotal: num(g.CurrentTotal),
  };
  const contribution = num(g.PlayerContribution);
  // Seen, and nothing brought there: no progress of theirs to tell.
  if (!contribution) return [["setCommunityGoal", goal]];
  return [
    ["setCommunityGoal", goal],
    [
      "setCommanderCommunityGoalProgress",
      {
        communitygoalGameID,
        contribution,
        percentileBand: num(g.PlayerPercentileBand),
        percentileBandReward: num(g.Bonus),
        isTopRank: typeof g.PlayerInTopRank === "boolean" ? g.PlayerInTopRank : undefined,
      },
    ],
  ];
}

/** What a mission did for one faction: its reputation, and the most influence it got in any system. */
function factionEffectOf(f: Obj): Obj[] {
  const minorfactionName = str(f.Faction);
  if (!minorfactionName) return [];
  const influence = objects(f.Influence).map((i) => str(i.Influence) ?? "");
  const most = influence.reduce((a, b) => (b.length > a.length ? b : a), "");
  return [known({ minorfactionName, influenceGain: most || undefined, reputationGain: str(f.Reputation) })];
}

function moduleOf(m: Obj): Obj {
  const e = isObj(m.Engineering) ? m.Engineering : null;
  return known({
    slotName: str(m.Slot),
    itemName: str(m.Item),
    itemValue: num(m.Value),
    itemHealth: num(m.Health),
    isOn: typeof m.On === "boolean" ? m.On : undefined,
    itemPriority: num(m.Priority),
    itemAmmoClip: num(m.AmmoInClip),
    itemAmmoHopper: num(m.AmmoInHopper),
    engineering: e
      ? known({
          blueprintName: str(e.BlueprintName),
          blueprintLevel: num(e.Level),
          blueprintQuality: num(e.Quality),
          experimentalEffect: str(e.ExperimentalEffect),
          modifiers: objects(e.Modifiers).map((x) =>
            known({
              name: str(x.Label),
              // Some have a word for a value (the kind of damage).
              value: num(x.Value) ?? str(x.ValueStr),
              originalValue: num(x.OriginalValue),
              lessIsGood: x.LessIsGood === undefined ? undefined : x.LessIsGood === 1 || x.LessIsGood === true,
            }),
          ),
        })
      : undefined,
  });
}

function storedModuleOf(x: Obj, line: JournalLine): Obj[] {
  const itemName = str(x.Name);
  if (!itemName) return [];
  const marketID = num(x.MarketID);
  const blueprintName = str(x.EngineerModifications);
  return [
    known({
      itemName,
      itemValue: num(x.BuyPrice),
      isHot: typeof x.Hot === "boolean" ? x.Hot : undefined,
      // One on its way has none of these, which is how Inara knows it.
      starsystemName: str(x.StarSystem),
      stationName: marketID !== undefined && marketID === num(line.MarketID) ? str(line.StationName) : undefined,
      marketID,
      engineering: blueprintName ? known({ blueprintName, blueprintLevel: num(x.Level), blueprintQuality: num(x.Quality) }) : undefined,
    }),
  ];
}

/**
 * `Cargo.json` as Inara's cargo event; null for another vessel's hold, a file that is not one, or one written at another
 * time than this commander's last `Cargo` line: every commander on the PC writes the same file.
 */
export function inaraCargo(file: unknown, lineAt: string | null): InaraEvent | null {
  if (!isObj(file) || file.event !== "Cargo" || file.Vessel !== "Ship" || !Array.isArray(file.Inventory)) return null;
  const at = str(file.timestamp);
  if (!at || at !== lineAt) return null;
  const items = objects(file.Inventory).flatMap((x) => {
    const itemName = str(x.Name);
    const itemCount = num(x.Count);
    if (!itemName || !itemCount) return [];
    const stolen = Math.min(itemCount, num(x.Stolen) ?? 0);
    const missionGameID = num(x.MissionID);
    const rows: Obj[] = [];
    if (itemCount > stolen) rows.push(known({ itemName, itemCount: itemCount - stolen, missionGameID }));
    if (stolen > 0) rows.push(known({ itemName, itemCount: stolen, isStolen: true, missionGameID }));
    return rows;
  });
  return { eventName: "setCommanderInventoryCargo", eventTimestamp: at, eventData: items };
}

/** The materials aboard, by the game's own names; null while no login told them. */
export function inaraMaterials(counts: Record<string, number> | null, at: string): InaraEvent | null {
  if (!counts) return null;
  const eventData = Object.entries(counts)
    .filter(([, n]) => n > 0)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([itemName, itemCount]) => ({ itemName, itemCount }));
  return { eventName: "setCommanderInventoryMaterials", eventTimestamp: at, eventData };
}
