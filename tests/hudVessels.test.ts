/**
 * What the launcher's HUD profiles follow (src/shared/hudVessels.ts): the ship or vehicle the commander is in, read from
 * the journal lines the game writes for each way in and out. The Nomad's are `LaunchVessel` and `DockSRV`, with an SRV's
 * `Disembark` and `Embark` in between.
 */
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState";
import { hudVessels } from "../src/shared/hudVessels";

const AT = "2026-12-20T10:00:00Z";
function playing(...lines: Record<string, unknown>[]) {
  const s = new GameStateStore();
  const play = (...more: Record<string, unknown>[]) => {
    for (const l of more) s.apply({ timestamp: AT, ...l } as never);
    return hudVessels(s).now?.key ?? null;
  };
  play(
    { event: "LoadGame", Ship: "Explorer_NX", ShipID: 7, ShipName: "", ShipIdent: "" },
    { event: "Loadout", Ship: "explorer_nx", ShipID: 7, HullHealth: 1, Modules: [] },
    { event: "Location", StarSystem: "Test", SystemAddress: 1, StarPos: [0, 0, 0], Docked: false, Taxi: false, Multicrew: false },
    ...lines,
  );
  return { s, play };
}
const launchNomad = { event: "LaunchVessel", VesselType: "lander01", VesselType_Localised: "Nomad", Loadout: "starter", ID: 18, PlayerControlled: true };
const out = (ID: number, SRV = true) => ({ event: "Disembark", SRV, Taxi: false, Multicrew: false, ID, OnPlanet: true });
const into = (ID: number, SRV = true) => ({ event: "Embark", SRV, Taxi: false, Multicrew: false, ID, OnPlanet: true });

describe("the ship or vehicle the commander is in", () => {
  it("follows them into the Nomad, on foot, back into it and home", () => {
    const { s, play } = playing();
    expect(hudVessels(s).now).toEqual({ key: "explorer_nx", name: "Caspian Explorer" });
    expect(play(launchNomad)).toBe("lander01");
    expect(hudVessels(s).now!.name).toBe("Nomad");
    expect(play(out(18))).toBeNull(); // on foot: the HUD stays as it is
    expect(play(into(18))).toBe("lander01");
    expect(play({ event: "DockSRV", SRVType: "lander01", SRVType_Localised: "Nomad", ID: 18 })).toBe("explorer_nx");
  });

  it("tells a Rhino and a Nomad that both stand outside apart, by the game's id", () => {
    const { play } = playing(launchNomad, out(18), into(7, false));
    expect(play()).toBe("explorer_nx");
    expect(play({ event: "LaunchSRV", SRVType: "mev_rhino", ID: 41, PlayerControlled: true })).toBe("mev_rhino");
    play(out(41));
    expect(play(into(18))).toBe("lander01");
    play(out(18));
    expect(play(into(41))).toBe("mev_rhino");
  });

  it("never takes the Nomad for the Rhino driven before, whatever it knows of the Nomad", () => {
    const rhino = { event: "LaunchSRV", SRVType: "mev_rhino", ID: 41, PlayerControlled: true };
    const home = { event: "DockSRV", SRVType: "mev_rhino", ID: 41 };
    const login = (Ship: string, ShipID: number) => ({ event: "LoadGame", Ship, ShipID });
    // Out of the Nomad and back in, the Rhino in the hangar.
    expect(playing(rhino, home, launchNomad, out(18)).play(into(18))).toBe("lander01");
    // Logged in at the Nomad's wheel, which gives its id; the Rhino out as well by then.
    expect(playing(login("Lander01", 18), out(18), rhino, out(41)).play(into(18))).toBe("lander01");
    // Logged in beside a Nomad whose launch EDEXO never saw: not the Rhino, and back aboard it is the ship again.
    const { s, play } = playing(rhino, out(41), login("ExplorationSuit_Class2", 7));
    expect(play(into(18))).toBeNull();
    expect(s.shipDamage.vehicles.find((v) => v.key === s.shipDamage.inVehicle)).toMatchObject({ name: "SRV", id: 18, state: "out" });
    expect(play({ event: "DockSRV", SRVType: "lander01", ID: 18 })).toBe("explorer_nx");
    expect(s.shipDamage.vehicles.find((v) => v.type === "mev_rhino")!.state).toBe("docked");
    // The same with the Rhino outside too: the one that comes home is the one the game names.
    const both = playing(into(18), out(18), into(7, false), rhino, out(41));
    both.play(into(18), { event: "DockSRV", SRVType: "lander01", ID: 18 });
    expect(both.s.shipDamage.vehicles.find((v) => v.type === "mev_rhino")!.state).toBe("out");
    // Logged in at a Scarab's wheel, and then into something else.
    expect(playing(login("TestBuggy", 5), out(5)).play(into(18))).toBeNull();
  });

  it("knows the suit worn on foot, whatever its grade, and that they are on foot without one", () => {
    const { s, play } = playing();
    const suit = () => hudVessels(s).suit;
    const wears = (SuitName: string, LoadoutID: number) => ({ event: "SuitLoadout", SuitID: 100 + LoadoutID, SuitName, SuitName_Localised: "$ExplorationSuit_Class1_Name;", LoadoutID, LoadoutName: "x", Modules: [] });
    expect(suit()).toBeNull(); // in the ship
    play(out(7, false));
    expect(suit()).toEqual({ key: "suit", name: "On foot" });
    play(wears("explorationsuit_class3", 1));
    expect(suit()).toEqual({ key: "suit:explorationsuit", name: "Artemis suit" });
    play(into(7, false), out(7, false), wears("flightsuit", 2));
    expect(suit()).toEqual({ key: "suit:flightsuit", name: "Flight suit" });
    expect(play()).toBeNull(); // still in no ship or vehicle
    play(into(7, false));
    expect(suit()).toBeNull();
    // A login on foot: the game names the suit after the place.
    play({ event: "LoadGame", Ship: "UtilitySuit_Class2", ShipID: 7 }, { event: "Location", StarSystem: "Test", SystemAddress: 1, StarPos: [0, 0, 0], OnFoot: true }, wears("utilitysuit_class2", 3));
    expect(suit()!.name).toBe("Maverick suit");
  });

  it("knows the two scanners by what the game has in front", () => {
    const { s } = playing();
    const screen = (focus: number) => {
      s.guiFocus = focus;
      return hudVessels(s).screen?.key ?? null;
    };
    expect([0, 6, 9, 10, 11].map(screen)).toEqual([null, null, "screen:fss", "screen:dss", null]);
    expect(hudVessels(s).now!.key).toBe("explorer_nx"); // the ship stays theirs meanwhile
  });

  it("knows another ship, an SRV and a fighter, and leaves a taxi and a crewmate's launch alone", () => {
    const { s, play } = playing();
    expect(play({ event: "LaunchVessel", VesselType: "lander01", ID: 18, PlayerControlled: false })).toBe("explorer_nx");
    expect(play({ event: "ShipyardSwap", ShipType: "smallcombat01_nx", ShipID: 9, StoreOldShip: "Explorer_NX", StoreShipID: 7 })).toBe("smallcombat01_nx");
    expect(hudVessels(s).now!.name).toBe("Kestrel Mk II");
    expect(play({ event: "LaunchSRV", SRVType: "testbuggy", ID: 3, PlayerControlled: true })).toBe("testbuggy");
    play({ event: "DockSRV", SRVType: "testbuggy", ID: 3 }, { event: "RestockVehicle", Type: "independent_fighter", Count: 1 });
    expect(play({ event: "LaunchFighter", Loadout: "one", ID: 25, PlayerControlled: true })).toBe("fighter");
    play({ event: "DockFighter", ID: 25 }, out(0, false));
    expect(play({ event: "Embark", SRV: false, Taxi: true, Multicrew: false })).toBeNull();
  });

  it("logged in at the wheel of one", () => {
    const { play } = playing();
    expect(play({ event: "LoadGame", Ship: "MEV_Rhino", ShipID: 7 }, { event: "Location", StarSystem: "Test", SystemAddress: 1, StarPos: [0, 0, 0], InSRV: true })).toBe("mev_rhino");
    expect(play({ event: "LoadGame", Ship: "Lander01", ShipID: 7 }, { event: "Location", StarSystem: "Test", SystemAddress: 1, StarPos: [0, 0, 0], InSRV: true })).toBe("lander01");
  });

  it("lists each type owned once, by name, and the vehicles", () => {
    const { s, play } = playing();
    play({ event: "StoredShips", ShipsHere: [{ ShipID: 1, ShipType: "python" }, { ShipID: 2, ShipType: "asp" }], ShipsRemote: [{ ShipID: 3, ShipType: "python" }] });
    const v = hudVessels(s);
    expect(v.ships.map((x) => x.name)).toEqual(["Asp Explorer", "Caspian Explorer", "Python"]);
    expect(v.vehicles.map((x) => x.name)).toEqual(["Nomad", "Rhino", "SRV Scarab", "SRV Scorpion", "Fighters"]);
  });

  it("a ship that is sold is no longer one of theirs", () => {
    const { s, play } = playing();
    play({ event: "StoredShips", ShipsHere: [{ ShipID: 1, ShipType: "python" }, { ShipID: 2, ShipType: "asp" }], ShipsRemote: [{ ShipID: 3, ShipType: "python" }] });
    play({ event: "ShipyardSell", ShipType: "asp", SellShipID: 2 });
    play({ event: "ShipyardSell", ShipType: "python", SellShipID: 1 }); // the other Python is still there
    expect(hudVessels(s).ships.map((x) => x.name)).toEqual(["Caspian Explorer", "Python"]);
  });

  it("a death in the Nomad keeps the ship's unsold scans, as one in an SRV does", () => {
    const { s, play } = playing(launchNomad);
    expect(s.aboard).toBe("srv");
    play({ event: "DockSRV", SRVType: "lander01", ID: 18 });
    expect(s.aboard).toBe("ship");
  });
});
