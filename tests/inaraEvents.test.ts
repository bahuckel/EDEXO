/**
 * The journal as Inara's API wants it (server/inaraEvents.ts), against the examples in its documentation.
 */
import { describe, expect, it } from "vitest";
import { inaraCargo, inaraLine, inaraMaterials, newInaraSession, type InaraEvent } from "../src/server/inaraEvents";
import type { JournalLine } from "../src/shared/types";

const T = "2026-12-20T10:00:00Z";
const line = (event: string, rest: Record<string, unknown> = {}): JournalLine => ({ timestamp: T, event, ...rest }) as JournalLine;
const loadGame = line("LoadGame", { FID: "F1", Commander: "Tester", gameversion: "4.3.0.1", Credits: 1200, Loan: 0 });
const loadout = line("Loadout", { Ship: "sidewinder", ShipID: 2, ShipName: " ", ShipIdent: "TE-01", HullValue: 10, ModulesValue: 20, Rebuy: 3, MaxJumpRange: 12.5, CargoCapacity: 4, Modules: [] });
const docked = line("Docked", { StarSystem: "Inara", StationName: "Koontz Port", MarketID: 77 });

/** A session that has seen these lines; `run` gives what the next one makes. */
function session(...lines: JournalLine[]) {
  const s = newInaraSession();
  for (const l of [line("Fileheader", { part: 1, gameversion: "4.3.0.1" }), loadGame, ...lines]) inaraLine(s, l);
  return { s, run: (l: JournalLine): InaraEvent[] => inaraLine(s, l), state: (k: Parameters<typeof s.state.get>[0]) => s.state.get(k)?.map((e) => [e.eventName, e.eventData]) };
}

describe("what happened", () => {
  it("a jump, a docking and a landing, with the ship flown", () => {
    const { run } = session(loadout);
    expect(run(line("FSDJump", { StarSystem: "Kokatese", StarPos: [66.938, -32.344, -34.969], JumpDist: 10.28 }))).toEqual([
      {
        eventName: "addCommanderTravelFSDJump",
        eventTimestamp: T,
        eventData: { starsystemName: "Kokatese", starsystemCoords: [66.938, -32.344, -34.969], jumpDistance: 10.28, shipType: "sidewinder", shipGameID: 2 },
      },
    ]);
    expect(run(line("Docked", { StarSystem: "Kokatese", StationName: "Koontz Enterprise", MarketID: 5 }))[0]).toMatchObject({
      eventName: "addCommanderTravelDock",
      eventData: { starsystemName: "Kokatese", stationName: "Koontz Enterprise", marketID: 5, shipGameID: 2 },
    });
    expect(run(line("Touchdown", { PlayerControlled: true, OnPlanet: true, Body: "Kokatese A 1", Latitude: 1.5, Longitude: -20 }))[0]).toMatchObject({
      eventName: "addCommanderTravelLand",
      eventData: { starsystemBodyName: "Kokatese A 1", starsystemBodyCoords: [1.5, -20] },
    });
    // The ship coming down by itself is no landing of theirs.
    expect(run(line("Touchdown", { PlayerControlled: false, OnPlanet: true, Body: "Kokatese A 1" }))).toEqual([]);
  });

  it("no docking from the line a session starts with, only the place", () => {
    const { run, state } = session(loadout);
    expect(run(line("Location", { Docked: true, StarSystem: "Inara", StarPos: [1, 2, 3], StationName: "Koontz Port", MarketID: 77 }))).toEqual([]);
    expect(state("place")).toEqual([["setCommanderTravelLocation", { starsystemName: "Inara", starsystemCoords: [1, 2, 3], stationName: "Koontz Port", marketID: 77 }]]);
  });

  it("a ride is told as a ride, without the ship", () => {
    const { run } = session(loadout, line("BookDropship"));
    const jump = run(line("FSDJump", { Taxi: true, StarSystem: "Kokatese", StarPos: [1, 2, 3], JumpDist: 5 }))[0]!.eventData;
    expect(jump).toMatchObject({ isTaxiDropship: true });
    expect(jump).not.toHaveProperty("shipType");
    run(line("BookTaxi"));
    expect(run(line("Docked", { ...docked, Taxi: true }))[0]!.eventData).toMatchObject({ isTaxiShuttle: true });
  });

  it("nothing of another commander's ship", () => {
    const { run, state } = session(loadout);
    expect(run(line("FSDJump", { Multicrew: true, StarSystem: "Elsewhere", StarPos: [1, 2, 3] }))).toEqual([]);
    run(line("JoinACrew", { Captain: "Somebody" }));
    expect(run(line("Docked", { StarSystem: "Elsewhere", StationName: "Their Port", MarketID: 9 }))).toEqual([]);
    expect(state("place")).toBeUndefined();
    run(line("QuitACrew"));
    expect(run(docked)).toHaveLength(1);
  });

  it("ships bought, swapped, sold, moved and named", () => {
    const { run } = session(loadout, docked);
    const here = { starsystemName: "Inara", stationName: "Koontz Port", marketID: 77 };
    const made = (l: JournalLine) => run(l).map((e) => [e.eventName, e.eventData]);
    expect(made(line("ShipyardBuy", { ShipType: "adder", ShipPrice: 1, StoreOldShip: "sidewinder", StoreShipID: 2 }))).toEqual([["setCommanderShip", { shipType: "sidewinder", shipGameID: 2, ...here }]]);
    expect(made(line("ShipyardNew", { ShipType: "adder", NewShipID: 3 }))).toEqual([["addCommanderShip", { shipType: "adder", shipGameID: 3 }]]);
    expect(made(line("ShipyardBuy", { ShipType: "asp", SellOldShip: "adder", SellShipID: 3 }))).toEqual([["delCommanderShip", { shipType: "adder", shipGameID: 3 }]]);
    expect(made(line("ShipyardSwap", { ShipType: "asp", ShipID: 4, StoreOldShip: "adder", StoreShipID: 3 }))).toEqual([
      ["setCommanderShip", { shipType: "adder", shipGameID: 3, ...here }],
      ["setCommanderShip", { shipType: "asp", shipGameID: 4, isCurrentShip: true }],
    ]);
    expect(made(line("ShipyardSell", { ShipType: "sidewinder", SellShipID: 2 }))).toEqual([["delCommanderShip", { shipType: "sidewinder", shipGameID: 2 }]]);
    // To where the commander is, not where the ship was.
    expect(made(line("ShipyardTransfer", { ShipType: "SideWinder", ShipID: 7, System: "Eranin", TransferTime: 2262 }))).toEqual([
      ["setCommanderShipTransfer", { shipType: "SideWinder", shipGameID: 7, ...here, transferTime: 2262 }],
    ]);
    expect(made(line("SetUserShipName", { Ship: "asp", ShipID: 4, UserShipName: "Test Ship", UserShipId: "TE-02" }))).toEqual([
      ["setCommanderShip", { shipType: "asp", shipGameID: 4, shipName: "Test Ship", shipIdent: "TE-02" }],
    ]);
  });

  it("a mission from its start to its reward", () => {
    const { run } = session(docked);
    expect(
      run(
        line("MissionAccepted", {
          Faction: "People's HIP 15415 League",
          Name: "Mission_PassengerVIP",
          Commodity: "$ConsumerTechnology_Name;",
          Commodity_Localised: "Consumer Technology",
          Count: 2,
          DestinationSystem: "Tougeir",
          DestinationStation: "Janes Dock",
          Expiry: "2026-12-21T01:06:32Z",
          Influence: "+++",
          Reputation: "+++++",
          PassengerCount: 6,
          PassengerVIPs: true,
          PassengerWanted: false,
          PassengerType: "Tourist",
          MissionID: 173224636,
        }),
      )[0]!.eventData,
    ).toEqual({
      missionName: "Mission_PassengerVIP",
      missionGameID: 173224636,
      missionExpiry: "2026-12-21T01:06:32Z",
      influenceGain: "+++",
      reputationGain: "+++++",
      starsystemNameOrigin: "Inara",
      stationNameOrigin: "Koontz Port",
      minorfactionNameOrigin: "People's HIP 15415 League",
      starsystemNameTarget: "Tougeir",
      stationNameTarget: "Janes Dock",
      commodityName: "$ConsumerTechnology_Name;",
      commodityCount: 2,
      passengerType: "Tourist",
      passengerCount: 6,
      passengerIsVIP: true,
    });
    expect(
      run(
        line("MissionCompleted", {
          MissionID: 171735583,
          Reward: 12000,
          PermitsAwarded: ["Alioth"],
          CommodityReward: [{ Name: "Bromellite", Count: 2 }],
          MaterialsReward: [{ Name: "Arsenic", Category: "$MICRORESOURCE_CATEGORY_Elements;", Count: 2 }],
          FactionEffects: [{ Faction: "Inara Nexus", Influence: [{ Influence: "+" }, { Influence: "++++" }], Reputation: "++" }, { Faction: "" }],
        }),
      ),
    ).toEqual([
      {
        eventName: "setCommanderMissionCompleted",
        eventTimestamp: T,
        eventData: {
          missionGameID: 171735583,
          rewardCredits: 12000,
          rewardPermits: [{ starsystemName: "Alioth" }],
          rewardCommodities: [{ itemName: "Bromellite", itemCount: 2 }],
          rewardMaterials: [{ itemName: "Arsenic", itemCount: 2 }],
          minorfactionEffects: [{ minorfactionName: "Inara Nexus", influenceGain: "++++", reputationGain: "++" }],
        },
      },
    ]);
    expect(run(line("MissionFailed", { MissionID: 1 }))[0]).toMatchObject({ eventName: "setCommanderMissionFailed", eventData: { missionGameID: 1 } });
    expect(run(line("MissionAbandoned", { MissionID: 1 }))[0]).toMatchObject({ eventName: "setCommanderMissionAbandoned" });
  });
});

describe("how things are", () => {
  it("credits as the login has them, and the statistics as they stand", () => {
    const { state } = session(line("Statistics", { Bank_Account: { Current_Wealth: 5 }, Multicrew: { Multicrew_Time_Total: 0 } }));
    expect(state("credits")).toEqual([["setCommanderCredits", { commanderCredits: 1200, commanderLoan: 0 }]]);
    expect(state("statistics")).toEqual([["setCommanderGameStatistics", { Bank_Account: { Current_Wealth: 5 }, Multicrew: { Multicrew_Time_Total: 0 } }]]);
  });

  it("ranks with their progress; a promotion starts the next one at nothing", () => {
    const { state, run } = session(line("Rank", { Explore: 7, Exobiologist: 2 }), line("Progress", { Explore: 40, Exobiologist: 100 }));
    expect(state("ranks")).toEqual([["setCommanderRankPilot", [{ rankName: "explore", rankValue: 7, rankProgress: 0.4 }, { rankName: "exobiologist", rankValue: 2, rankProgress: 1 }]]]);
    run(line("Promotion", { Exobiologist: 3 }));
    expect(state("ranks")![0]![1]).toContainEqual({ rankName: "exobiologist", rankValue: 3, rankProgress: 0 });
    expect(state("ranks")![0]![1]).toContainEqual({ rankName: "explore", rankValue: 7, rankProgress: 0.4 });
  });

  it("reputation, engineers and the power pledged to", () => {
    const { state, run } = session(
      line("Reputation", { Empire: 84, Federation: -36 }),
      line("EngineerProgress", { Engineers: [{ Engineer: "Felicity Farseer", EngineerID: 1, Progress: "Unlocked", Rank: 3 }, { Engineer: "Elvira Martuuk", EngineerID: 2, Progress: "Known" }] }),
      line("Powerplay", { Power: "Felicia Winters", Rank: 2, Merits: 1452 }),
    );
    expect(state("reputation")![0]![1]).toEqual([
      { majorfactionName: "empire", majorfactionReputation: 0.84 },
      { majorfactionName: "federation", majorfactionReputation: -0.36 },
    ]);
    run(line("EngineerProgress", { Engineer: "Felicity Farseer", EngineerID: 1, Rank: 4 }));
    expect(state("engineers")![0]![1]).toEqual([{ engineerName: "Felicity Farseer", rankValue: 4 }, { engineerName: "Elvira Martuuk", rankStage: "Known" }]);
    expect(state("power")).toEqual([["setCommanderRankPower", { powerName: "Felicia Winters", rankValue: 2, meritsValue: 1452 }]]);
    run(line("PowerplayMerits", { Power: "Felicia Winters", MeritsGained: 8, TotalMerits: 1460 }));
    expect(state("power")![0]![1]).toEqual({ powerName: "Felicia Winters", rankValue: 2, meritsValue: 1460 });
    run(line("PowerplayLeave", { Power: "Felicia Winters" }));
    expect(state("power")![0]![1]).toEqual({ powerName: "Felicia Winters", rankValue: -1 });
  });

  it("the ship flown with its modules and their engineering", () => {
    const { state } = session({
      ...loadout,
      Modules: [
        {
          Slot: "FrameShiftDrive",
          Item: "int_hyperdrive_size2_class5",
          On: true,
          Priority: 0,
          Health: 1,
          Value: 100,
          Engineering: {
            Engineer: "Felicity Farseer",
            BlueprintName: "FSD_LongRange",
            Level: 5,
            Quality: 0.9,
            ExperimentalEffect: "special_fsd_heavy",
            Modifiers: [{ Label: "Mass", Value: 3, OriginalValue: 2, LessIsGood: 1 }, { Label: "DamageType", ValueStr: "$Thermic;" }],
          },
        },
      ],
    } as JournalLine);
    expect(state("ship")).toEqual([
      ["setCommanderShip", { shipType: "sidewinder", shipGameID: 2, shipIdent: "TE-01", isCurrentShip: true, shipHullValue: 10, shipModulesValue: 20, shipRebuyCost: 3, shipMaxJumpRange: 12.5, shipCargoCapacity: 4 }],
      [
        "setCommanderShipLoadout",
        {
          shipType: "sidewinder",
          shipGameID: 2,
          shipLoadout: [
            {
              slotName: "FrameShiftDrive",
              itemName: "int_hyperdrive_size2_class5",
              itemValue: 100,
              itemHealth: 1,
              isOn: true,
              itemPriority: 0,
              engineering: {
                blueprintName: "FSD_LongRange",
                blueprintLevel: 5,
                blueprintQuality: 0.9,
                experimentalEffect: "special_fsd_heavy",
                modifiers: [{ name: "Mass", value: 3, originalValue: 2, lessIsGood: true }, { name: "DamageType", value: "$Thermic;" }],
              },
            },
          ],
        },
      ],
    ]);
  });

  it("ships and modules in store, with their place; one on its way has none", () => {
    const at = { StarSystem: "Inara", StationName: "Koontz Port", MarketID: 77 };
    const { s, state } = session(
      line("StoredShips", { ...at, ShipsHere: [{ ShipID: 5, ShipType: "asp", Hot: false }], ShipsRemote: [{ ShipID: 6, ShipType: "adder", Name: "Test Ship", StarSystem: "Lave", ShipMarketID: 8, Hot: true }, { ShipID: 7, ShipType: "eagle", InTransit: true }] }),
      line("StoredModules", {
        ...at,
        Items: [
          { Name: "$int_cargorack_size7_class1_name;", BuyPrice: 12800, Hot: false, StarSystem: "Inara", MarketID: 77 },
          { Name: "$hpt_pulselaser_gimbal_large_name;", BuyPrice: 350640, Hot: true, StarSystem: "Lave", MarketID: 8, EngineerModifications: "Weapon_Overcharged", Level: 4, Quality: 0 },
          { Name: "$int_hyperdrive_size2_class5_name;", BuyPrice: 1, Hot: false, InTransit: true },
        ],
      }),
    );
    const here = { starsystemName: "Inara", stationName: "Koontz Port", marketID: 77 };
    const stored = () => [...s.state.keys()].filter((k) => k.startsWith("stored "));
    expect(stored().flatMap((k) => state(k)!)).toEqual([
      ["setCommanderShip", { shipType: "asp", shipGameID: 5, ...here }],
      ["setCommanderShip", { shipType: "adder", shipGameID: 6, shipName: "Test Ship", isHot: true, starsystemName: "Lave", marketID: 8 }],
      ["setCommanderShip", { shipType: "eagle", shipGameID: 7 }],
    ]);
    expect(state("modules")).toEqual([
      [
        "setCommanderStorageModules",
        [
          { itemName: "$int_cargorack_size7_class1_name;", itemValue: 12800, isHot: false, ...here },
          { itemName: "$hpt_pulselaser_gimbal_large_name;", itemValue: 350640, isHot: true, starsystemName: "Lave", marketID: 8, engineering: { blueprintName: "Weapon_Overcharged", blueprintLevel: 4, blueprintQuality: 0 } },
          { itemName: "$int_hyperdrive_size2_class5_name;", itemValue: 1, isHot: false },
        ],
      ],
    ]);
  });

  it("a stored ship sold, renamed, moved or taken out since the list was read is not told as it was", () => {
    const list = line("StoredShips", { StarSystem: "Inara", MarketID: 77, ShipsHere: [1, 2, 3, 4, 5, 6].map((ShipID) => ({ ShipID, ShipType: "asp" })), ShipsRemote: [] });
    const { s, run } = session(docked, list);
    run(line("ShipyardSell", { ShipType: "asp", SellShipID: 1 }));
    run(line("SellShipOnRebuy", { ShipType: "asp", SellShipId: 2 }));
    run(line("SetUserShipName", { Ship: "asp", ShipID: 3, UserShipName: "New" }));
    run(line("ShipyardTransfer", { ShipType: "asp", ShipID: 4 }));
    run(line("ShipyardSwap", { ShipType: "asp", ShipID: 5, StoreOldShip: "adder", StoreShipID: 9 }));
    const stored = () => [...s.state.keys()].filter((k) => k.startsWith("stored "));
    expect(stored()).toEqual(["stored 6"]);
    // The next list replaces the one before it.
    run(line("StoredShips", { ShipsHere: [{ ShipID: 9, ShipType: "adder" }], ShipsRemote: [] }));
    expect(stored()).toEqual(["stored 9"]);
  });

  it("community goals, and a progress only where something was brought", () => {
    const goal = { CGID: 726, Title: "Alliance Research Initiative", SystemName: "Kaushpoos", MarketName: "Neville Horizons", Expiry: "2026-12-28T14:58:14Z", IsComplete: false, CurrentTotal: 10062, NumContributors: 101, TopTier: { Name: "Tier 8", Bonus: "" }, TopRankSize: 10, PlayerInTopRank: false, TierReached: "Tier 1", PlayerPercentileBand: 50, Bonus: 200000 };
    const { state } = session(line("CommunityGoal", { CurrentGoals: [{ ...goal, PlayerContribution: 562 }, { ...goal, CGID: 727, PlayerContribution: 0 }] }));
    expect(state("goals")!.map(([name]) => name)).toEqual(["setCommunityGoal", "setCommanderCommunityGoalProgress", "setCommunityGoal"]);
    expect(state("goals")![0]![1]).toMatchObject({ communitygoalGameID: 726, tierReached: 1, tierMax: 8, isCompleted: false, contributorsNum: 101, contributionsTotal: 10062 });
    expect(state("goals")![1]![1]).toEqual({ communitygoalGameID: 726, contribution: 562, percentileBand: 50, percentileBandReward: 200000, isTopRank: false });
  });

  it("cargo from the game's file, the stolen part by itself; materials by the game's names", () => {
    const cargo = { timestamp: T, event: "Cargo", Vessel: "Ship", Inventory: [{ Name: "modularterminals", Count: 8, Stolen: 2 }, { Name: "cobalt", Count: 6, Stolen: 0, MissionID: 170577201 }] };
    expect(inaraCargo(cargo, T)).toEqual({
      eventName: "setCommanderInventoryCargo",
      eventTimestamp: T,
      eventData: [{ itemName: "modularterminals", itemCount: 6 }, { itemName: "modularterminals", itemCount: 2, isStolen: true }, { itemName: "cobalt", itemCount: 6, missionGameID: 170577201 }],
    });
    // An empty hold is told too: it empties the one on Inara.
    expect(inaraCargo({ ...cargo, Inventory: [] }, T)!.eventData).toEqual([]);
    expect(inaraCargo({ ...cargo, Vessel: "SRV" }, T)).toBeNull();
    expect(inaraCargo(null, T)).toBeNull();
    // Every commander on the PC writes this file: only the one of the journal's own last line counts.
    expect(inaraCargo(cargo, "2026-12-20T09:00:00Z")).toBeNull();
    expect(inaraCargo(cargo, null)).toBeNull();
    expect(inaraMaterials({ iron: 3, arsenic: 0, carbon: 2 }, T)!.eventData).toEqual([{ itemName: "carbon", itemCount: 2 }, { itemName: "iron", itemCount: 3 }]);
    expect(inaraMaterials(null, T)).toBeNull();
  });

  it("another commander, or a new session, starts from nothing; a second file of the same one goes on", () => {
    const { s, run, state } = session(loadout, docked);
    run(line("Fileheader", { part: 2, gameversion: "4.3.0.1" }));
    expect([s.commander, s.station]).toEqual(["Tester", "Koontz Port"]);
    run(line("LoadGame", { FID: "F2", Commander: "Other", gameversion: "4.3.0.1" }));
    expect([s.commander, s.fid, s.station, s.ship, state("ship")]).toEqual(["Other", "F2", null, null, undefined]);
    run(line("Fileheader", { part: 1, gameversion: "3.8.0.1" }));
    expect([s.commander, s.gameversion]).toEqual([null, "3.8.0.1"]);
  });
});
