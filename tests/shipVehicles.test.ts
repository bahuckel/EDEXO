/**
 * The ship's vehicles in the HUD's Ship section (1.3.1, owner 2026-10-25: "ship deployed vehicles ... Nomad, Rhino, the
 * SRVs"): launches, docks, losses and their hull, and the SRV's HullDamage kept off the ship's hull (1.3.0 put it there).
 * The SRV lines are the owner's own (2023-10-09); the Rhino and Nomad lines follow the Rhino update's journal
 * (`SRVType` mev_rhino; LaunchFighter's unnamed field "lander01" / "Nomad").
 */
import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  hydrateShipDamage,
  inRhino,
  newShipDamage,
  shipDamageHull,
  shipDamageCarried,
  shipDamageForget,
  shipDamageLoadout,
  shipDamageRepair,
  shipDamageSold,
  shipDamageShown,
  shipDamageVehicle,
  type ShipDamageState,
} from "../src/shared/shipDamage";
import { GameStateStore } from "../src/server/gameState";
import { ship } from "../src/client/hud/sections/ship";
import type { HudSnapshot } from "../src/client/hud/types";
import { VEHICLE_OUTLINES } from "../src/shared/vehicleOutlines";
import { outlinePath } from "../src/client/hud/sections/vehicleOutlines";

/** Feeds journal lines the way gameState.apply does: the vehicle events, and HullDamage to the hulls. */
function play(s: ShipDamageState, lines: Record<string, unknown>[]): void {
  for (const j of lines) {
    shipDamageVehicle(s, j);
    if (j.event === "HullDamage") shipDamageHull(s, j);
    if (j.event === "RepairAll") shipDamageRepair(s, j);
  }
}

const loaded = () => {
  const s = newShipDamage();
  shipDamageLoadout(s, { event: "Loadout", timestamp: "2023-10-09T18:00:00Z", Ship: "Krait_MkII", HullHealth: 1, Modules: [] });
  return s;
};

const html = (s: ShipDamageState) => renderToStaticMarkup(ship.render({ shipDamage: s } as unknown as HudSnapshot) as ReactElement);

describe("SRVs", () => {
  it("keeps the SRV's hits off the ship's hull (the owner's Scarab drive, 2023-10-09)", () => {
    const s = loaded();
    play(s, [
      { timestamp: "2023-10-09T18:18:22Z", event: "LaunchSRV", SRVType: "testbuggy", SRVType_Localised: "SRV Scarab", Loadout: "starter", ID: 9, PlayerControlled: true },
      { timestamp: "2023-10-09T18:24:09Z", event: "HullDamage", Health: 0.687058, PlayerPilot: true },
      { timestamp: "2023-10-09T18:37:51Z", event: "HullDamage", Health: 0.394384, PlayerPilot: true },
    ]);
    expect(s.hull).toBe(1);
    expect(s.inVehicle).toBe("srv:testbuggy");
    expect(s.vehicles[0]).toMatchObject({ name: "SRV Scarab", state: "out", hull: 0.394384, pilot: "you" });
    play(s, [{ timestamp: "2023-10-09T18:41:30Z", event: "DockSRV", SRVType: "testbuggy", SRVType_Localised: "SRV Scarab", ID: 9 }]);
    expect(s.inVehicle).toBeNull();
    // The bay mends it, without a line of its own in the journal.
    expect(s.vehicles[0]).toMatchObject({ state: "docked", hull: 1 });
    // Back in the ship, a hit with no Fighter field is the ship's again (old journals write it so).
    play(s, [{ timestamp: "2023-10-09T19:00:00Z", event: "HullDamage", Health: 0.9, PlayerPilot: true }]);
    expect(s.hull).toBe(0.9);
  });

  it("names the Rhino, and a lost SRV is at nothing until the next one launches", () => {
    const s = loaded();
    play(s, [
      { timestamp: "2026-09-03T10:00:00Z", event: "LaunchSRV", SRVType: "mev_rhino", Loadout: "default", ID: 41, PlayerControlled: true },
      { timestamp: "2026-09-03T10:20:00Z", event: "SRVDestroyed", ID: 41, SRVType: "mev_rhino" },
    ]);
    expect(s.vehicles[0]).toMatchObject({ key: "srv:mev_rhino", name: "Rhino", state: "destroyed", hull: 0 });
    expect(s.inVehicle).toBeNull();
  });

  it("the next one of a lost one's model does not have its hull, out or back in the hangar", () => {
    for (const lines of [
      [
        { event: "LaunchSRV", SRVType: "mev_rhino", ID: 41, PlayerControlled: true },
        { event: "SRVDestroyed", ID: 41, SRVType: "mev_rhino" },
        { event: "LaunchSRV", SRVType: "mev_rhino", ID: 42, PlayerControlled: true },
      ],
      [
        { event: "LaunchVessel", VesselType: "lander01", ID: 18, PlayerControlled: true },
        { event: "FighterDestroyed", ID: 18 },
        { event: "LaunchVessel", VesselType: "lander01", ID: 19, PlayerControlled: true },
      ],
    ]) {
      const s = loaded();
      play(s, lines);
      expect(s.vehicles).toHaveLength(1);
      expect(s.vehicles[0]).toMatchObject({ state: "out", hull: null, hullAt: null, pilot: "you" });
      expect(html(s)).not.toContain("hull 0%");
      expect(ship.relevant!({ shipDamage: s } as unknown as HudSnapshot)).toBe(false);
      play(s, [{ event: "DockSRV", SRVType: s.vehicles[0]!.type }]);
      expect(s.vehicles[0]).toMatchObject({ state: "docked", hull: 1 });
    }
  });

  it("one bought for a lost one is whole, and another model's stays lost", () => {
    const s = loaded();
    play(s, [
      { event: "LaunchSRV", SRVType: "testbuggy", ID: 9, PlayerControlled: true },
      { event: "SRVDestroyed", ID: 9, SRVType: "testbuggy" },
      { event: "RestockVehicle", Type: "mev_rhino", Loadout: "default", Cost: 1030, Count: 1 },
    ]);
    const scarab = () => s.vehicles.find((v) => v.type === "testbuggy");
    expect(scarab()).toMatchObject({ state: "destroyed", hull: 0 });
    play(s, [{ event: "RestockVehicle", Type: "TestBuggy", Loadout: "starter", Cost: 1030, Count: 1 }]);
    expect(scarab()).toMatchObject({ state: "docked", hull: 1 });
    play(s, [{ event: "LaunchSRV", SRVType: "testbuggy", ID: 10, PlayerControlled: true }]);
    expect(s.vehicles[0]).toMatchObject({ state: "out", hull: 1 });
  });

  it("one kept at nothing though it is still there is read as not known", () => {
    const kept = (state: string) => hydrateShipDamage({ vehicles: [{ key: "slv:lander01", kind: "slv", type: "lander01", name: "Nomad", state, hull: 0 }] });
    expect(kept("out").vehicles[0]!.hull).toBeNull();
    expect(kept("docked").vehicles[0]!.hull).toBeNull();
    expect(kept("destroyed").vehicles[0]!.hull).toBe(0);
  });

  it("follows the commander out on foot and back into the SRV", () => {
    const s = loaded();
    play(s, [
      { event: "LaunchSRV", SRVType: "testbuggy", ID: 9, PlayerControlled: true },
      { event: "Disembark", SRV: true, OnPlanet: true },
    ]);
    expect(s.inVehicle).toBeNull();
    play(s, [
      { event: "Embark", SRV: true, OnPlanet: true },
      { event: "HullDamage", Health: 0.7, PlayerPilot: true },
    ]);
    expect(s.inVehicle).toBe("srv:testbuggy");
    expect(s.vehicles[0]!.hull).toBe(0.7);
    expect(s.hull).toBe(1);
  });
});

describe("a login at an SRV's wheel", () => {
  it("knows the SRV by LoadGame's Ship, and its hits are not the ship's", () => {
    const s = loaded();
    const hull = s.hull;
    play(s, [
      { event: "LoadGame", Ship: "TestBuggy", Ship_Localised: "SRV Scarab", ShipID: 9 },
      { event: "HullDamage", Health: 0.5, PlayerPilot: true },
    ]);
    expect(s.inVehicle).toBe("srv:testbuggy");
    expect(s.vehicles[0]).toMatchObject({ name: "SRV Scarab", state: "out", hull: 0.5, pilot: "you" });
    expect(s.hull).toBe(hull);
    play(s, [{ event: "LoadGame", Ship: "MEV_Rhino", ShipID: 9 }]);
    expect(inRhino(s)).toBe(true);
    expect(s.vehicles[0]).toMatchObject({ name: "Rhino", state: "out" });
    play(s, [{ event: "DockSRV", SRVType: "mev_rhino", ID: 41 }]);
    expect(inRhino(s)).toBe(false);
  });

  it("back into one that stood outside since before the login", () => {
    const s = loaded();
    play(s, [
      { event: "LaunchSRV", SRVType: "mev_rhino", ID: 41, PlayerControlled: true },
      { event: "Disembark", SRV: true, OnPlanet: true },
      { event: "LoadGame", Ship: "ExplorationSuit_Class2" },
    ]);
    expect(inRhino(s)).toBe(false);
    play(s, [{ event: "Embark", SRV: true, OnPlanet: true }]);
    expect(inRhino(s)).toBe(true);
    expect(s.vehicles[0]).toMatchObject({ state: "out", pilot: "you" });
  });
});

describe("fighters and the Nomad", () => {
  it("reads the Nomad from the Rhino update's unnamed field, and its hits from Fighter: true", () => {
    const s = loaded();
    play(s, [
      { timestamp: "2026-09-03T11:00:00Z", event: "LaunchFighter", "": "lander01", _Localised: "Nomad", Loadout: "zero", ID: 68, PlayerControlled: true },
      { timestamp: "2026-09-03T11:05:00Z", event: "HullDamage", Health: 0.55, PlayerPilot: true, Fighter: true },
    ]);
    expect(s.vehicles[0]).toMatchObject({ key: "slv:lander01", kind: "slv", name: "Nomad", state: "out", hull: 0.55, pilot: "you" });
    expect(s.hull).toBe(1);
    play(s, [{ event: "DockFighter", ID: 68 }]);
    expect(s.vehicles[0]!.state).toBe("docked");
    expect(s.inVehicle).toBeNull();
  });

  it("reads the Nomad's own launch line, its hits, and its way home as an SRV's", () => {
    const s = loaded();
    play(s, [
      { event: "LaunchVessel", VesselType: "lander01", VesselType_Localised: "Nomad", Loadout: "starter", ID: 18, PlayerControlled: true },
      { event: "HullDamage", Health: 0.55, PlayerPilot: true, Fighter: true },
    ]);
    expect(s.vehicles[0]).toMatchObject({ key: "slv:lander01", kind: "slv", name: "Nomad", state: "out", hull: 0.55, pilot: "you" });
    expect(s.hull).toBe(1);
    const back = hydrateShipDamage(JSON.parse(JSON.stringify(s)));
    play(back, [{ event: "Disembark", SRV: true, ID: 18 }]);
    expect(back.inVehicle).toBeNull();
    play(back, [{ event: "Embark", SRV: true, ID: 18 }]);
    expect(back.inVehicle).toBe("slv:lander01");
    play(back, [{ event: "DockSRV", SRVType: "lander01", ID: 18 }]);
    expect(back.inVehicle).toBeNull();
    expect(back.vehicles[0]).toMatchObject({ state: "docked", hull: 1 });
    // Out again: whole on the card too, and nothing said of an old hit.
    play(back, [{ timestamp: "2027-01-01T10:00:00Z", event: "LaunchVessel", VesselType: "lander01", ID: 18, PlayerControlled: true }]);
    expect(html(back)).toContain("Nomad 100%");
    expect(html(back)).toContain("No hit taken since it launched.");
  });

  it("says nothing of a fighter's hull in its bay: whether that mends it no journal showed", () => {
    const s = loaded();
    play(s, [
      { event: "RestockVehicle", Type: "independent_fighter", Loadout: "three", Count: 1 },
      { event: "LaunchFighter", ID: 25, PlayerControlled: false },
      { event: "HullDamage", Health: 0.6, PlayerPilot: false, Fighter: true },
      { event: "DockFighter", ID: 25 },
    ]);
    expect(s.vehicles[0]).toMatchObject({ state: "docked", hull: null, hullAt: null });
  });

  it("knows a crew-flown fighter by its restock, keeps the mothership's hits on the ship, and follows a switch", () => {
    const s = loaded();
    play(s, [
      { event: "RestockVehicle", Type: "independent_fighter", Loadout: "three", Cost: 1030, Count: 1 },
      { event: "LaunchFighter", Loadout: "three", ID: 25, PlayerControlled: false },
      { event: "HullDamage", Health: 0.8, PlayerPilot: false, Fighter: true },
      { event: "HullDamage", Health: 0.9, PlayerPilot: true, Fighter: false },
    ]);
    expect(s.vehicles[0]).toMatchObject({ name: "Taipan", pilot: "crew", hull: 0.8 });
    expect(s.hull).toBe(0.9);
    expect(s.inVehicle).toBeNull();
    play(s, [
      { event: "VehicleSwitch", To: "Fighter" },
      // The ship, flown by the crew now, takes a hit: still the ship's.
      { event: "HullDamage", Health: 0.7, PlayerPilot: false, Fighter: false },
    ]);
    expect(s.inVehicle).toBe("fighter:independent_fighter");
    expect(s.hull).toBe(0.7);
    play(s, [{ event: "FighterDestroyed", ID: 25 }]);
    expect(s.vehicles[0]).toMatchObject({ state: "destroyed", hull: 0 });
    expect(s.inVehicle).toBeNull();
    play(s, [{ event: "FighterRebuilt", Loadout: "three", ID: 26 }]);
    expect(s.vehicles[0]).toMatchObject({ state: "docked", hull: 1 });
  });
});

describe("what stands in the hangar", () => {
  const scarab = (ID: number) => [
    { event: "LaunchSRV", SRVType: "testbuggy", SRVType_Localised: "SRV Scarab", ID, PlayerControlled: true },
    { event: "DockSRV", SRVType: "testbuggy", SRVType_Localised: "SRV Scarab", ID },
  ];
  const buy = (Type: string, more = {}) => ({ event: "RestockVehicle", Type, Loadout: "starter", Cost: 1030, Count: 1, ...more });
  const srvBay = (size: number) => `int_buggybay_size${size}_class2`;
  /** Aboard this ship, as the game's Loadout has it. */
  const aboard = (s: ShipDamageState, ShipID: number, Ship: string, ...bays: string[]) =>
    shipDamageLoadout(s, {
      event: "Loadout", Ship, ShipID, HullHealth: 1,
      Modules: [{ Slot: "PowerPlant", Item: "int_powerplant_size4_class5", Health: 1 }, ...bays.map((Item, i) => ({ Slot: `Slot0${i + 1}_Size6`, Item, Health: 1 }))],
    });
  const swap = (s: ShipDamageState, ...to: [number, string, ...string[]]) => {
    shipDamageForget(s);
    aboard(s, ...to);
  };
  const ids = (s: ShipDamageState) => shipDamageCarried(s).map((v) => v.id);

  it("lists two of one model apart, each with its own hull, and says when there can be more", () => {
    const s = newShipDamage();
    aboard(s, 1, "python", srvBay(6));
    expect(html(s)).toContain("SRV hangar: 4 bays, no vehicle seen yet.");
    play(s, scarab(9));
    expect(html(s)).toContain("SRV hangar: 4 bays, 1 vehicle seen.");
    play(s, [
      { event: "LaunchSRV", SRVType: "testbuggy", ID: 10, PlayerControlled: true },
      { event: "HullDamage", Health: 0.6, PlayerPilot: true },
      { event: "DockSRV", SRVType: "testbuggy", ID: 10 },
      ...scarab(9),
    ]);
    expect(s.vehicles.map((v) => [v.id, v.hull])).toEqual([[9, 1], [10, 1]]);
    expect(new Set(s.vehicles.map((v) => v.key)).size).toBe(2);
    const h = html(s);
    expect(h.match(/SRV Scarab/g)).toHaveLength(2);
    expect(h.match(/in the hangar<\/small><\/span><span class="v">100%/g)).toHaveLength(2);
    play(s, [buy("mev_rhino", { ID: 11, Count: 2 })]);
    expect(s.vehicles.map((v) => [v.type, v.id, v.hull])).toEqual([["mev_rhino", undefined, 1], ["mev_rhino", 11, 1], ["testbuggy", 9, 1], ["testbuggy", 10, 1]]);
    expect(html(s)).not.toContain("SRV hangar:");
    expect(ship.relevant!({ shipDamage: s } as unknown as HudSnapshot)).toBe(false); // none of it is a reason to show the card
  });

  it("drops none while the ship's modules are not known: that is not a ship without a hangar", () => {
    const s = newShipDamage();
    play(s, [...scarab(9), { event: "LaunchSRV", SRVType: "testbuggy", ID: 10, PlayerControlled: true }, { event: "SRVDestroyed", SRVType: "testbuggy", ID: 10 }]);
    expect(shipDamageCarried(s).map((v) => [v.id, v.state]).sort()).toEqual([[10, "destroyed"], [9, "docked"]]);
    expect(html(s)).not.toContain("SRV hangar:");
  });

  it("knows one that was out since before the login by its way home", () => {
    const s = newShipDamage();
    aboard(s, 1, "python", srvBay(2));
    play(s, [{ event: "DockSRV", SRVType: "combat_multicrew_srv_01", SRVType_Localised: "SRV Scorpion", ID: 5 }]);
    expect(s.vehicles).toMatchObject([{ name: "SRV Scorpion", state: "docked", id: 5 }]);
  });

  it("a newer one takes the place of an older where there are no more bays, or of a lost one", () => {
    const s = newShipDamage();
    aboard(s, 1, "python", srvBay(2));
    play(s, [...scarab(9), buy("combat_multicrew_srv_01", { ID: 12 })]);
    expect(ids(s)).toEqual([12]);
    play(s, [{ event: "LaunchSRV", SRVType: "combat_multicrew_srv_01", ID: 12, PlayerControlled: true }, { event: "SRVDestroyed", SRVType: "combat_multicrew_srv_01", ID: 12 }]);
    aboard(s, 1, "python", srvBay(2));
    expect(s.vehicles.map((v) => v.state)).toEqual(["docked"]); // the Scarab was still there, then
    aboard(s, 1, "python", srvBay(4));
    expect(html(s)).toContain("SRV hangar: 2 bays, 1 vehicle seen.");
    aboard(s, 1, "python"); // the hangar is sold
    expect(s.vehicles).toEqual([]);
    expect(html(s)).not.toContain("SRV hangar");
  });

  it("is remembered with each ship, without what was lost, and goes with a ship that is sold", () => {
    const s = newShipDamage();
    aboard(s, 1, "python", srvBay(4), "int_fighterbaymk2_size5_class1");
    play(s, [
      ...scarab(9),
      { event: "LaunchSRV", SRVType: "mev_rhino", ID: 8, PlayerControlled: true },
      { event: "SRVDestroyed", SRVType: "mev_rhino", ID: 8 },
      { event: "LaunchVessel", VesselType: "lander01", ID: 18, PlayerControlled: true },
    ]);
    swap(s, 2, "asp", srvBay(2));
    expect([s.vehicles, s.inVehicle]).toEqual([[], null]);
    play(s, scarab(20));
    const kept = hydrateShipDamage(JSON.parse(JSON.stringify(s)));
    expect(kept).toEqual(s);
    swap(kept, 1, "Python", srvBay(4), "int_fighterbaymk2_size5_class1");
    expect(kept.vehicles.map((v) => [v.name, v.state, v.id])).toEqual([["Nomad", "docked", 18], ["SRV Scarab", "docked", 9]]);
    expect(Object.keys(kept.hangars!)).toEqual(["2"]);
    // sold, and its id given to the next ship: to another type at once, to one of its own once the sale is known
    swap(kept, 2, "cobramkiii", srvBay(2));
    expect(kept.vehicles).toEqual([]);
    shipDamageSold(kept, { event: "ShipyardSell", SellShipID: 1 });
    swap(kept, 1, "python", srvBay(4));
    expect(kept.vehicles).toEqual([]);
    // the one flown, sold for the next
    play(kept, scarab(30));
    shipDamageSold(kept, { event: "ShipyardBuy", SellShipID: 1 });
    swap(kept, 1, "python", srvBay(4));
    expect(kept.vehicles).toEqual([]);
  });

  it("is there after a rebuy, how whole is not known", () => {
    const s = newShipDamage();
    aboard(s, 1, "python", srvBay(2));
    play(s, [{ event: "LaunchSRV", SRVType: "testbuggy", ID: 9, PlayerControlled: true }, { event: "HullDamage", Health: 0.3, PlayerPilot: true }]);
    shipDamageForget(s, true);
    aboard(s, 1, "python", srvBay(2));
    expect(s.vehicles).toMatchObject([{ id: 9, state: "docked", hull: null }]);
  });

  it("of the other ships nothing is sent to the pages", () => {
    const s = new GameStateStore();
    const say = (...lines: Record<string, unknown>[]) => lines.forEach((l) => s.apply({ timestamp: "2026-12-20T10:00:00Z", ...l } as never));
    const loadout = (ShipID: number, Ship: string) => ({ event: "Loadout", Ship, ShipID, HullHealth: 1, Modules: [{ Slot: "Slot01_Size2", Item: srvBay(2), Health: 1 }] });
    say(loadout(1, "python"), ...scarab(9), { event: "ShipyardSwap", ShipType: "asp", ShipID: 2, StoreShipID: 1 }, loadout(2, "asp"));
    expect(Object.keys(s.shipDamage.hangars!)).toEqual(["1"]);
    expect(JSON.stringify(shipDamageShown(s.shipDamage))).not.toContain("testbuggy");
    say({ event: "SellShipOnRebuy", SellShipId: 1 });
    expect(s.shipDamage.hangars).toEqual({});
  });
});

describe("sessions and the cache", () => {
  it("puts what was out back in the hangar on a new game in the ship, and survives a cache", () => {
    const hit = [
      { event: "LaunchSRV", SRVType: "testbuggy", ID: 9, PlayerControlled: true },
      { event: "HullDamage", Health: 0.6, PlayerPilot: true },
    ];
    const s = loaded();
    play(s, [...hit, { event: "LoadGame", Ship: "Krait_MkII" }]);
    expect(s.inVehicle).toBeNull();
    expect(s.vehicles[0]).toMatchObject({ state: "docked", hull: 1 });
    expect(hydrateShipDamage(JSON.parse(JSON.stringify(s))).vehicles).toEqual(s.vehicles);
    // On foot or at its wheel it never was in the bay: as damaged as before.
    for (const [Ship, more] of [["ExplorationSuit_Class5", [{ event: "Embark", SRV: true, ID: 9 }]], ["TestBuggy", []]] as const) {
      const out = loaded();
      play(out, [...hit, { event: "LoadGame", Ship, ShipID: 9 }, ...more]);
      expect(out.vehicles[0], Ship).toMatchObject({ state: "out", hull: 0.6, pilot: "you" });
    }
    // A cache from 1.3.0 has no vehicles at all.
    expect(hydrateShipDamage({ ship: "asp", parts: [] }).vehicles).toEqual([]);
  });
});

describe("the Ship section", () => {
  it("draws the vehicle the commander is in, with the ship as a row", () => {
    const s = loaded();
    play(s, [
      { event: "LaunchSRV", SRVType: "mev_rhino", ID: 41, PlayerControlled: true },
      { event: "HullDamage", Health: 0.42, PlayerPilot: true },
    ]);
    const h = html(s);
    expect(h).toContain("Rhino");
    expect(h).toContain("hull 42%");
    expect(h).toContain("ship--bad");
    expect(h).toContain("hull 100%");
    expect(ship.relevant!({ shipDamage: s } as unknown as HudSnapshot)).toBe(true);
    expect(ship.state!({ shipDamage: s } as unknown as HudSnapshot)).toBe("warn");
  });

  it("lists a vehicle out under the ship, and back in the hangar", () => {
    const s = newShipDamage();
    shipDamageLoadout(s, { event: "Loadout", Ship: "Krait_MkII", HullHealth: 1, Modules: [{ Slot: "Slot01_Size6", Item: "int_fighterbay_size6_class1", Health: 1 }] });
    play(s, [
      { event: "RestockVehicle", Type: "federation_fighter", Loadout: "one", Count: 1 },
      { event: "LaunchFighter", Loadout: "one", ID: 7, PlayerControlled: false },
    ]);
    expect(html(s)).toContain("F63 Condor");
    expect(html(s)).toContain("out · crew");
    play(s, [{ event: "DockFighter", ID: 7 }]);
    expect(html(s)).toMatch(/F63 Condor<small[^>]*>in the hangar/);
  });
});

describe("the vehicles' outlines", () => {
  it("has one for each SRV, the Nomad and the six fighters, each a right half from the centre line to the centre line", () => {
    expect(Object.keys(VEHICLE_OUTLINES).sort()).toEqual(
      [
        "combat_multicrew_srv_01",
        "empire_fighter",
        "federation_fighter",
        "gdn_hybrid_fighter_v1",
        "gdn_hybrid_fighter_v2",
        "gdn_hybrid_fighter_v3",
        "independent_fighter",
        "lander01",
        "mev_rhino",
        "testbuggy",
      ],
    );
    for (const [id, half] of Object.entries(VEHICLE_OUTLINES)) {
      expect(half.length % 2, id).toBe(0);
      expect(half[0], id).toBe(0);
      expect(half[half.length - 2], id).toBe(0);
      const xs = half.filter((_, i) => i % 2 === 0);
      const ys = half.filter((_, i) => i % 2 === 1);
      expect(Math.min(...xs), id).toBeGreaterThanOrEqual(0);
      expect(Math.max(...ys) - Math.min(...ys), id).toBeGreaterThan(90);
    }
  });

  it("draws a known model from its outline and a new one with its kind's shape", () => {
    expect(outlinePath("mev_rhino", 0, 0, 100, 100)).toMatch(/^M[\d.]+ [\d.]+ C/);
    expect(outlinePath("some_new_srv", 0, 0, 100, 100)).toBeNull();
    const s = loaded();
    play(s, [{ event: "LaunchSRV", SRVType: "some_new_srv", SRVType_Localised: "SRV Hornet", ID: 50, PlayerControlled: true }]);
    const h = html(s);
    expect(h).toContain("SRV Hornet");
    expect(h).toContain("ship-veh-detail");
  });
});
