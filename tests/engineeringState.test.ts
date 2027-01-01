import { describe, expect, it } from "vitest";
import { carrierOf, ENGINEERING_EVENTS, engineeringLine, hydrateEngineering, isSuitOrVehicle, newEngineering, type EngineeringState } from "../src/shared/engineeringState.js";
import { GameStateStore } from "../src/server/gameState.js";

const T = "2026-12-13T10:00:00Z";
function feed(st: EngineeringState, ...lines: Record<string, unknown>[]): EngineeringState {
  for (const l of lines) engineeringLine(st, { timestamp: T, ...l });
  return st;
}

const fsd = {
  Slot: "FrameShiftDrive",
  Item: "Int_Hyperdrive_Size5_Class5",
  On: true,
  Priority: 0,
  Health: 1,
  Value: 5103950,
  Engineering: {
    Engineer: "Felicity Farseer",
    EngineerID: 300100,
    BlueprintID: 128673694,
    BlueprintName: "FSD_LongRange",
    Level: 5,
    Quality: 1,
    ExperimentalEffect: "special_fsd_heavy",
    ExperimentalEffect_Localised: "Mass Manager",
    Modifiers: [
      { Label: "Mass", Value: 26, OriginalValue: 20, LessIsGood: 1 },
      { Label: "FSDOptimalMass", Value: 1692.6, OriginalValue: 1050, LessIsGood: 0 },
    ],
  },
};

describe("Engineering state (shared/engineeringState.ts)", () => {
  it("keeps a ship's modules and their engineering from its Loadout", () => {
    const st = feed(newEngineering(), {
      event: "Loadout",
      Ship: "Mandalay",
      ShipID: 12,
      ShipName: "Ze Zoom",
      ShipIdent: "ZZ-01",
      HullValue: 100,
      ModulesValue: 50,
      Modules: [fsd, { Slot: "Armour", Item: "Mandalay_Armour_Grade1", On: true, Priority: 1, Health: 1 }],
    });
    const s = st.ships["12"]!;
    expect(st.currentShipId).toBe(12);
    expect(s).toMatchObject({ type: "mandalay", name: "Ze Zoom", ident: "ZZ-01", value: 150, loadoutAt: T });
    expect(s.modules).toHaveLength(2);
    expect(s.modules![0]!.item).toBe("int_hyperdrive_size5_class5");
    expect(s.modules![0]!.engineering).toMatchObject({
      blueprint: "FSD_LongRange",
      level: 5,
      quality: 1,
      effect: "special_fsd_heavy",
      effectName: "Mass Manager",
      engineerId: 300100,
    });
    expect(s.modules![0]!.engineering!.modifiers[0]).toEqual({ label: "Mass", value: 26, original: 20, lessIsGood: true });
    expect(s.modules![1]!.engineering).toBeNull();
  });

  it("knows every owned ship from StoredShips and drops the ones sold", () => {
    const st = feed(
      newEngineering(),
      { event: "Location", StarSystem: "Sol", Docked: true, StationName: "Abraham Lincoln", MarketID: 1 },
      { event: "Loadout", Ship: "mandalay", ShipID: 12, Modules: [] },
      { event: "Loadout", Ship: "asp", ShipID: 4, Modules: [] }, // flown once, then sold below
      { event: "Loadout", Ship: "mandalay", ShipID: 12, Modules: [] },
      {
        event: "StoredShips",
        StationName: "Abraham Lincoln",
        MarketID: 1,
        StarSystem: "Sol",
        ShipsHere: [{ ShipID: 11, ShipType: "panthermkii", ShipType_Localised: "Panther Clipper Mk II", Name: "Ze carry", Value: 9, Hot: false }],
        ShipsRemote: [
          { ShipID: 15, ShipType: "lakonminer", StarSystem: "Shinrarta Dezhra", ShipMarketID: 7, TransferPrice: 1, TransferTime: 2 },
          { ShipID: 17, ShipType: "explorer_nx", InTransit: true },
        ],
      },
    );
    expect(Object.keys(st.ships).sort()).toEqual(["11", "12", "15", "17"]);
    expect(st.ships["11"]).toMatchObject({ name: "Ze carry", typeName: "Panther Clipper Mk II", system: "Sol", station: "Abraham Lincoln", marketId: 1 });
    expect(st.ships["15"]).toMatchObject({ system: "Shinrarta Dezhra", station: null, marketId: 7, inTransit: false, modules: null });
    expect(st.ships["17"]).toMatchObject({ inTransit: true, system: null });
    expect(st.ships["12"]).toMatchObject({ system: "Sol", station: "Abraham Lincoln" });
  });

  describe("ships stored on carriers", () => {
    const list = (remote: object[], here: object[] = [], at: object = { StationName: "Abraham Lincoln", MarketID: 128016640 }) => ({
      event: "StoredShips",
      StarSystem: "Sol",
      ...at,
      ShipsHere: here,
      ShipsRemote: remote,
    });
    const away = (ShipID: number, ShipMarketID: number) => ({ ShipID, ShipType: "asp", StarSystem: "Far", ShipMarketID, TransferPrice: 1, TransferTime: 2 });
    const kinds = (st: ReturnType<typeof newEngineering>) => Object.fromEntries(Object.values(st.ships).map((s) => [s.id, carrierOf(st, s)]));

    it("tells a fleet carrier from a squadron's by the name it was docked at, though the game calls both FleetCarrier", () => {
      const st = feed(
        newEngineering(),
        { event: "Docked", StarSystem: "Far", StationName: "ABC-12D", StationType: "FleetCarrier", MarketID: 3700001024 },
        { event: "Docked", StarSystem: "Far", StationName: "TST1", StationType: "FleetCarrier", MarketID: 3713000192 },
        list([away(1, 3700001024), away(2, 3713000192), away(3, 128016896), away(4, 3700009984), { ShipID: 5, ShipType: "asp", InTransit: true }]),
      );
      // 4 is on a carrier the journals never named: no guess.
      expect(kinds(st)).toEqual({ 1: "fleet", 2: "squadron", 3: null, 4: null, 5: null });
      expect(kinds(hydrateEngineering(JSON.parse(JSON.stringify(st))))).toEqual(kinds(st));
    });

    it("knows the ships beside him on the carrier, and those left there by a swap", () => {
      const st = feed(
        newEngineering(),
        { event: "Loadout", Ship: "asp", ShipID: 1, Modules: [] },
        list([], [{ ShipID: 2, ShipType: "python" }], { StationName: "TST1", MarketID: 3713000192 }),
        { event: "CarrierJump", Docked: true, StarSystem: "Farther", StationName: "ABC-12D", MarketID: 3700001024 },
        { event: "ShipyardSwap", ShipType: "krait_mkii", ShipID: 3, StoreOldShip: "Asp", StoreShipID: 1, MarketID: 3700001024 },
      );
      expect(kinds(st)).toMatchObject({ 1: "fleet", 2: "squadron" });
    });

    it("takes the commander's own carriers from their own lines, where the docking is older than the journals", () => {
      const st = newEngineering();
      const own = (CarrierID: number, CarrierType: string) => engineeringLine(st, { event: "CarrierLocation", CarrierType, CarrierID, StarSystem: "Far" });
      expect([own(3700001024, "FleetCarrier"), own(3713000192, "SquadronCarrier"), own(3713000192, "SquadronCarrier")]).toEqual([true, true, false]);
      expect(engineeringLine(st, { event: "CarrierStats", CarrierID: 3700002048, Callsign: "XYZ-98W", Name: "TEST" })).toBe(true);
      feed(st, list([away(1, 3700001024), away(2, 3713000192), away(3, 3700002048)]));
      expect(kinds(st)).toEqual({ 1: "fleet", 2: "squadron", 3: "fleet" });
    });

    it("follows a carrier that jumps, with the commander aboard or away, and leaves ships elsewhere where they are", () => {
      const places = (st: ReturnType<typeof newEngineering>) => Object.fromEntries(Object.values(st.ships).map((s) => [s.id, s.system]));
      const st = feed(
        newEngineering(),
        { event: "Docked", StarSystem: "Far", StationName: "ABC-12D", StationType: "FleetCarrier", MarketID: 3700001024 },
        { event: "Loadout", Ship: "asp", ShipID: 9, Modules: [] },
        list([away(2, 3713000192), away(3, 128016896)], [{ ShipID: 1, ShipType: "python" }], { StarSystem: "Far", StationName: "ABC-12D", MarketID: 3700001024 }),
        { event: "StoredModules", Items: [{ Name: "$int_cargorack_size4_class1_name;", StorageSlot: 1, StarSystem: "Far", MarketID: 3700001024 }] },
      );
      expect(places(st)).toEqual({ 1: "Far", 2: "Far", 3: "Far", 9: "Far" });
      feed(st, { event: "CarrierJump", Docked: true, StarSystem: "Farther", StationName: "ABC-12D", MarketID: 3700001024 });
      expect(places(st)).toEqual({ 1: "Farther", 2: "Far", 3: "Far", 9: "Farther" });
      expect(st.stored![0]!.system).toBe("Farther");

      // The other one jumps while the commander is somewhere else: only its own line says so.
      const line = { event: "CarrierLocation", CarrierType: "SquadronCarrier", CarrierID: 3713000192, StarSystem: "Farthest" };
      expect(engineeringLine(st, line)).toBe(true);
      expect(places(st)).toEqual({ 1: "Farther", 2: "Farthest", 3: "Far", 9: "Farther" });
      expect(engineeringLine(st, line)).toBe(false);
    });

    it("takes no station for a carrier, whatever its name", () => {
      const st = feed(newEngineering(), { event: "Docked", StarSystem: "Far", StationName: "NOVA", StationType: "Coriolis", MarketID: 3790000128 }, list([away(1, 3790000128)]));
      expect(kinds(st)).toEqual({ 1: null });
    });
  });

  it("treats a ShipID of another type as another ship", () => {
    const st = feed(
      newEngineering(),
      { event: "Loadout", Ship: "cobramkv", ShipID: 1, ShipName: "Old", Modules: [fsd] },
      { event: "StoredShips", StarSystem: "Sol", ShipsHere: [{ ShipID: 1, ShipType: "cobramkiii", Name: "terakilowatt" }], ShipsRemote: [] },
    );
    expect(st.ships["1"]).toMatchObject({ type: "cobramkiii", name: "terakilowatt", modules: null, loadoutAt: null });
  });

  it("follows swaps, sales, transfers and renames", () => {
    const st = feed(
      newEngineering(),
      { event: "Docked", StarSystem: "Deciat", StationName: "Garay Terminal", MarketID: 5 },
      { event: "Loadout", Ship: "asp", ShipID: 4, Modules: [] },
      { event: "ShipyardSwap", ShipType: "python", ShipID: 2, StoreOldShip: "Asp", StoreShipID: 4, MarketID: 5 },
      { event: "SetUserShipName", Ship: "python", ShipID: 2, UserShipName: "Zettawatt", UserShipId: "ZW-2" },
      { event: "ShipyardTransfer", ShipType: "krait_mkii", ShipID: 7, System: "Far", Distance: 10, TransferPrice: 1, TransferTime: 60, MarketID: 5 },
      { event: "ShipyardSell", ShipType: "asp", SellShipID: 4, ShipPrice: 1, MarketID: 5 },
    );
    expect(st.currentShipId).toBe(2);
    expect(st.ships["4"]).toBeUndefined();
    expect(st.ships["2"]).toMatchObject({ name: "Zettawatt", ident: "ZW-2", system: "Deciat", station: "Garay Terminal" });
    expect(st.ships["7"]).toMatchObject({ inTransit: true, system: "Deciat", marketId: 5 });
    feed(st, { event: "Undocked", StationName: "Garay Terminal" }, { event: "FSDJump", StarSystem: "Next" });
    expect(st.ships["2"]).toMatchObject({ system: "Next", station: null });
  });

  it("forgets the ship traded in for a new one, and keeps one that is stored", () => {
    const bought = (buy: object) => {
      const st = feed(
        newEngineering(),
        { event: "Docked", StarSystem: "Deciat", StationName: "Garay Terminal", MarketID: 5 },
        { event: "Loadout", Ship: "asp", ShipID: 4, Modules: [] },
        { event: "ShipyardBuy", ShipType: "python", ShipPrice: 1, MarketID: 5, ...buy },
        { event: "ShipyardNew", ShipType: "python", NewShipID: 8 },
      );
      return [st.currentShipId, ...Object.keys(st.ships)];
    };
    expect(ENGINEERING_EVENTS.has("ShipyardBuy")).toBe(true);
    expect(bought({ SellOldShip: "Asp", SellShipID: 4, SellPrice: 1 })).toEqual([8, "8"]);
    expect(bought({ SellOldShip: "Asp", SellPrice: 1 })).toEqual([8, "8"]);
    expect(bought({ StoreOldShip: "Asp", StoreShipID: 4 })).toEqual([8, "4", "8"]);
  });

  it("keeps stored modules and follows store, retrieve and remote sale", () => {
    const st = feed(
      newEngineering(),
      { event: "Docked", StarSystem: "Sol", StationName: "Galileo", MarketID: 9 },
      {
        event: "StoredModules",
        MarketID: 9,
        Items: [
          { Name: "$int_hyperdrive_size5_class5_name;", Name_Localised: "FSD", StorageSlot: 1, StarSystem: "Sol", MarketID: 9, Hot: false, EngineerModifications: "FSD_LongRange", Level: 5, Quality: 1 },
          { Name: "$int_shieldgenerator_size4_class5_name;", StorageSlot: 2, InTransit: true },
        ],
      },
      { event: "ModuleStore", MarketID: 9, Slot: "Slot01", StoredItem: "$int_cargorack_size4_class1_name;", StoredItem_Localised: "Cargo", Ship: "asp", ShipID: 4 },
      { event: "ModuleRetrieve", MarketID: 9, Slot: "FrameShiftDrive", RetrievedItem: "$int_hyperdrive_size5_class5_name;", Ship: "asp", ShipID: 4 },
      { event: "ModuleSellRemote", StorageSlot: 2, SellItem: "$int_shieldgenerator_size4_class5_name;", ServerId: 1, SellPrice: 1, Ship: "asp", ShipID: 4 },
    );
    expect(st.stored!.map((m) => m.item)).toEqual(["$int_cargorack_size4_class1_name;"]);
    expect(st.stored![0]).toMatchObject({ itemName: "Cargo", system: "Sol", marketId: 9 });
  });

  it("keeps the engineers' progress from the start-up list and later updates", () => {
    const st = feed(
      newEngineering(),
      {
        event: "EngineerProgress",
        Engineers: [
          { Engineer: "Felicity Farseer", EngineerID: 300100, Progress: "Unlocked", RankProgress: 0, Rank: 5 },
          { Engineer: "Elvira Martuuk", EngineerID: 300160, Progress: "Invited" },
        ],
      },
      { event: "EngineerProgress", Engineer: "Elvira Martuuk", EngineerID: 300160, Progress: "Unlocked" },
      { event: "EngineerProgress", Engineer: "Elvira Martuuk", EngineerID: 300160, Rank: 2, RankProgress: 10 },
    );
    expect(st.engineers["300100"]).toMatchObject({ progress: "Unlocked", rank: 5 });
    expect(st.engineers["300160"]).toMatchObject({ name: "Elvira Martuuk", progress: "Unlocked", rank: 2, rankProgress: 10 });
  });

  it("keeps suits, weapons and loadouts with their grades and mods", () => {
    const st = feed(newEngineering(), {
      event: "SuitLoadout",
      SuitID: 1700,
      SuitName: "utilitysuit_class3",
      SuitName_Localised: "$UtilitySuit_Class1_Name;",
      SuitMods: ["suit_backpackcapacity", "suit_increasedbatterycapacity"],
      LoadoutID: 4293000001,
      LoadoutName: "Scan",
      Modules: [
        { SlotName: "PrimaryWeapon1", SuitModuleID: 1800, ModuleName: "wpn_m_assaultrifle_kinetic_fauto", ModuleName_Localised: "Karma AR-50", Class: 4, WeaponMods: ["weapon_headshotdamage"] },
      ],
    });
    expect(st.suits["1700"]).toEqual({ id: 1700, name: "utilitysuit_class3", displayName: null, grade: 3, mods: ["suit_backpackcapacity", "suit_increasedbatterycapacity"] });
    expect(st.weapons["1800"]).toMatchObject({ displayName: "Karma AR-50", grade: 4, mods: ["weapon_headshotdamage"] });
    expect(st.loadouts["4293000001"]).toEqual({ id: 4293000001, name: "Scan", suitId: 1700, weapons: { PrimaryWeapon1: 1800 } });
    expect(st.currentLoadoutId).toBe(4293000001);
    feed(st, { event: "UpgradeWeapon", Name: "wpn_m_assaultrifle_kinetic_fauto", SuitModuleID: 1800, Class: 5, Cost: 1, Resources: [] });
    expect(st.weapons["1800"]!.grade).toBe(5);
    feed(st, { event: "SellSuit", SuitID: 1700, Name: "utilitysuit_class3", Price: 1 });
    expect(st.suits["1700"]).toBeUndefined();
  });

  it("reads the locker from full ShipLocker lines and ignores the empty ones", () => {
    const st = feed(newEngineering(), {
      event: "ShipLocker",
      Items: [{ Name: "largecapacitypowerregulator", OwnerID: 0, Count: 2 }],
      Components: [{ Name: "graphene", OwnerID: 0, Count: 5 }, { Name: "graphene", OwnerID: 0, MissionID: 9, Count: 1 }],
      Consumables: [{ Name: "healthpack", OwnerID: 0, Count: 3 }],
      Data: [],
    });
    expect(st.locker).toEqual({ items: { largecapacitypowerregulator: 2 }, components: { graphene: 6 }, consumables: { healthpack: 3 }, data: {} });
    expect(engineeringLine(st, { timestamp: T, event: "ShipLocker" })).toBe(false);
    expect(st.locker!.components.graphene).toBe(6);
  });

  it("keeps what a broker purchase charged, by the item it gave (his SCO FSD line)", () => {
    const st = newEngineering();
    engineeringLine(st, {
      timestamp: "2026-11-02T10:00:00Z",
      event: "TechnologyBroker",
      BrokerType: "human",
      MarketID: 3228854528,
      ItemsUnlocked: [{ Name: "Int_Hyperdrive_Overcharge_Size5_Class5", Name_Localised: "$Int_Hyperdrive_Overcharge_Size2_Class3_Name;" }],
      Commodities: [{ Name: "tg_titandrivecomponent", Count: 1 }],
      Materials: [
        { Name: "dataminedwake", Count: 15, Category: "Encoded" },
        { Name: "tellurium", Count: 24, Category: "Raw" },
      ],
    });
    expect(st.brokerPaid.int_hyperdrive_overcharge_size5_class5).toEqual({
      at: "2026-11-02T10:00:00Z",
      broker: "human",
      materials: { dataminedwake: 15, tellurium: 24 },
      commodities: { tg_titandrivecomponent: 1 },
    });
    expect(hydrateEngineering({ ...st, brokerPaid: undefined }).brokerPaid).toEqual({});
  });

  it("says when a line changed it, and reads an older cache's copy back", () => {
    const st = newEngineering();
    expect(engineeringLine(st, { timestamp: T, event: "Loadout", Ship: "asp", ShipID: 4, Modules: [] })).toBe(true);
    expect(engineeringLine(st, { timestamp: T, event: "Music", MusicTrack: "x" })).toBe(false);
    expect(hydrateEngineering(null)).toEqual(newEngineering());
    const back = hydrateEngineering(JSON.parse(JSON.stringify({ ships: st.ships })));
    expect(back.ships["4"]!.type).toBe("asp");
    expect(back.engineers).toEqual({});
  });

  it("stores a module once when its line is read twice", () => {
    const st = newEngineering();
    const lines = [
      { timestamp: T, event: "StoredModules", Items: [] },
      { timestamp: T, event: "ModuleStore", MarketID: 9, Slot: "Slot01", StoredItem: "$int_cargorack_size4_class1_name;", Ship: "asp", ShipID: 4 },
    ];
    for (const l of [...lines, ...lines]) engineeringLine(st, l);
    expect(st.stored).toHaveLength(1);
  });

  it("keeps two identical modules stored by one line, and still stores nothing new when that line is read again", () => {
    const st = newEngineering();
    const twin = { Slot: "Slot05", Name: "$int_hullreinforcement_size5_class2_name;", Hot: false };
    const lines = [
      { timestamp: T, event: "StoredModules", Items: [] },
      { timestamp: T, event: "MassModuleStore", MarketID: 9, Ship: "asp", ShipID: 4, Items: [twin, { ...twin, Slot: "Slot06" }] },
    ];
    for (const l of lines) engineeringLine(st, l);
    expect(st.stored).toHaveLength(2);
    engineeringLine(st, lines[1]!);
    expect(st.stored).toHaveLength(2);
  });

  it("finds a module stored this session (no slot yet) when it is sold or fetched by its slot", () => {
    const st = newEngineering();
    feed(
      st,
      { timestamp: T, event: "StoredModules", Items: [] },
      { timestamp: T, event: "ModuleStore", MarketID: 9, Slot: "Slot01", StoredItem: "$int_cargorack_size4_class1_name;", Ship: "asp", ShipID: 4 },
      { timestamp: T, event: "ModuleStore", MarketID: 9, Slot: "Slot02", StoredItem: "$int_repairer_size3_class5_name;", Ship: "asp", ShipID: 4 },
    );
    engineeringLine(st, { timestamp: T, event: "ModuleSellRemote", StorageSlot: 7, SellItem: "$int_cargorack_size4_class1_name;", ServerId: 1, ShipID: 4 });
    expect(st.stored!.map((m) => m.item)).toEqual(["$int_repairer_size3_class5_name;"]);
    engineeringLine(st, { timestamp: T, event: "FetchRemoteModule", StorageSlot: 8, StoredItem: "$int_repairer_size3_class5_name;", ShipID: 4 });
    expect(st.stored![0]!.inTransit).toBe(true);
  });

  it("gets LoadGame and Loadout from the store, which returns early for both", () => {
    const s = new GameStateStore();
    s.apply({ timestamp: T, event: "LoadGame", Commander: "X", Ship: "asp", ShipID: 4, ShipName: "A", ShipIdent: "A-1" } as never);
    s.apply({ timestamp: T, event: "Loadout", Ship: "asp", ShipID: 4, Modules: [fsd, { Slot: "Slot01_Size3", Item: "Int_Repairer_Size3_Class5", On: true, Priority: 1, Health: 1 }] } as never);
    expect(s.engineering.currentShipId).toBe(4);
    expect(s.engineering.ships["4"]!.modules).toHaveLength(2);
    // The Laboratory's fitted AFMUs come from the same line.
    expect(s.jumponium.afmu).toHaveLength(1);
    expect(s.engineeringRev).toBe(2);
  });

  it("takes a roll at an engineer onto the module flown, and moves the counter on material lines (Fable review K1, K2)", () => {
    const s = new GameStateStore();
    s.apply({ timestamp: T, event: "Loadout", Ship: "asp", ShipID: 4, Modules: [fsd] } as never);
    const rev = s.engineeringRev;
    s.apply({
      timestamp: T,
      event: "EngineerCraft",
      Slot: "FrameShiftDrive",
      Module: "int_hyperdrive_size5_class5",
      Ingredients: [{ Name: "arsenic", Count: 1 }],
      Engineer: "Felicity Farseer",
      EngineerID: 300100,
      BlueprintID: 128673694,
      BlueprintName: "FSD_LongRange",
      Level: 5,
      Quality: 0.25,
      ApplyExperimentalEffect: "special_fsd_heavy",
      ExperimentalEffect: "special_fsd_heavy",
      ExperimentalEffect_Localised: "Mass Manager",
      Modifiers: [{ Label: "FSDOptimalMass", Value: 1500, OriginalValue: 1050, LessIsGood: 0 }],
    } as never);
    const e = s.engineering.ships["4"]!.modules![0]!.engineering!;
    expect(e).toMatchObject({ blueprint: "FSD_LongRange", level: 5, quality: 0.25, effect: "special_fsd_heavy", effectName: "Mass Manager", engineer: "Felicity Farseer" });
    expect(e.modifiers[0]).toMatchObject({ label: "FSDOptimalMass", value: 1500, original: 1050 });
    expect(s.engineeringRev).toBe(rev + 1);
    // A craft for a slot the ship flown does not have changes nothing, and still moves the counter (its materials).
    s.apply({ timestamp: T, event: "EngineerCraft", Slot: "Slot09_Size1", Module: "int_x", BlueprintName: "Misc_LightWeight", Level: 1, Quality: 1 } as never);
    expect(s.engineeringRev).toBe(rev + 2);
    for (const ev of ["MaterialCollected", "MaterialDiscarded", "MaterialTrade", "Synthesis", "TechnologyBroker"]) s.apply({ timestamp: T, event: ev } as never);
    expect(s.engineeringRev).toBe(rev + 7);
  });

  it("never takes a suit or the SRV for a ship at login, and drops a cached suit ship (review 2026-12-13)", () => {
    const st = newEngineering();
    feed(st, { event: "Loadout", Ship: "mandalay", ShipID: 9, ShipName: "Ze Zoom", Modules: [fsd] });
    // On foot: a suit with its own big id.
    engineeringLine(st, { timestamp: T, event: "LoadGame", Ship: "UtilitySuit_Class1", Ship_Localised: "Maverick Suit", ShipID: 4293000001 });
    expect(Object.keys(st.ships)).toEqual(["9"]);
    expect(st.currentShipId).toBe(9);
    // In the SRV: the ship's own id; its type, name and modules stay.
    engineeringLine(st, { timestamp: T, event: "LoadGame", Ship: "TestBuggy", Ship_Localised: "SRV Scarab", ShipID: 9, ShipName: "", ShipIdent: "" });
    expect(st.ships["9"]).toMatchObject({ type: "mandalay", name: "Ze Zoom" });
    expect(st.ships["9"]!.modules).toHaveLength(1);
    expect(st.currentShipId).toBe(9);
    // A cache written before the fix: the suit ship goes, and so does the current pick on it.
    const old = { ...st, ships: { ...st.ships, "4293000001": { ...st.ships["9"]!, id: 4293000001, type: "utilitysuit_class1" } }, currentShipId: 4293000001 };
    const h = hydrateEngineering(JSON.parse(JSON.stringify(old)));
    expect(Object.keys(h.ships)).toEqual(["9"]);
    expect(h.currentShipId).toBeNull();
  });

  it("keeps the experimental effect when a roll line leaves it out (Fable review R5)", () => {
    const st = feed(newEngineering(), { event: "Loadout", Ship: "asp", ShipID: 4, Modules: [fsd] });
    const craft = (extra: Record<string, unknown>) =>
      feed(st, { event: "EngineerCraft", Slot: "FrameShiftDrive", Module: "int_hyperdrive_size5_class5", Engineer: "Felicity Farseer", EngineerID: 300100, BlueprintName: "FSD_LongRange", Level: 5, Quality: 0.4, Modifiers: [], ...extra });
    const e = () => st.ships["4"]!.modules![0]!.engineering!;
    // A roll of the same blueprint without the effect: the module keeps Mass Manager.
    craft({});
    expect(e()).toMatchObject({ quality: 0.4, effect: "special_fsd_heavy", effectName: "Mass Manager" });
    // An effect named only as applied counts.
    craft({ ApplyExperimentalEffect: "special_fsd_fuelcapacity", ApplyExperimentalEffect_Localised: "Deep Charge" });
    expect(e()).toMatchObject({ effect: "special_fsd_fuelcapacity", effectName: "Deep Charge" });
    // Another blueprint clears it, as in the game.
    craft({ BlueprintName: "FSD_FastBoot", Level: 1 });
    expect(e()).toMatchObject({ blueprint: "FSD_FastBoot", effect: null });
  });

  it("never takes an Apex taxi for a ship", () => {
    const st = feed(newEngineering(), { event: "Loadout", Ship: "mandalay", ShipID: 9, Modules: [fsd] });
    expect(isSuitOrVehicle("adder_taxi")).toBe(true);
    expect(isSuitOrVehicle("Adder_Taxi")).toBe(true);
    expect(isSuitOrVehicle("adder")).toBe(false);
    for (const v of ["mev_rhino", "MEV_Rhino", "lander01", "combat_multicrew_srv_01"]) expect(isSuitOrVehicle(v), v).toBe(true);
    engineeringLine(st, { timestamp: T, event: "Loadout", Ship: "adder_taxi", ShipID: 9, Modules: [] });
    expect(st.ships["9"]).toMatchObject({ type: "mandalay" });
    expect(st.ships["9"]!.modules).toHaveLength(1);
  });

  it("goes through the store's journal cache", () => {
    const a = new GameStateStore();
    feed(a.engineering, { event: "Loadout", Ship: "asp", ShipID: 4, Modules: [fsd] });
    const b = new GameStateStore();
    expect(b.hydrateJournalMergePayload(a.serializeJournalMergePayload())).toBe(true);
    expect(b.engineering.ships["4"]!.modules![0]!.engineering!.blueprint).toBe("FSD_LongRange");
  });
});
