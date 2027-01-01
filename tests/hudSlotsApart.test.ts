/**
 * Every slot of the cockpit HUD is its own, whatever the commander is in: only a Rhino has them drawn larger (statusTick.ts
 * tells it, electron/hudCockpit.cjs setRhino), and what is changed of one slot changes nothing of another in the file the
 * DLL reads.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState";
import { createStatusTick } from "../src/server/statusTick";
import { VEHICLE_NAMES } from "../src/shared/shipDamage";
import { SHIP_NAMES } from "../src/shared/shipNames";

type Cockpit = {
  setSettings: (patch: Record<string, unknown>) => { ok: boolean };
  setGuiFocus: (focus: number) => void;
  setRhino: (inside: boolean) => void;
  dispose: () => void;
};
const { createHudCockpit } = createRequire(import.meta.url)("../electron/hudCockpit.cjs") as { createHudCockpit: (deps: Record<string, unknown>) => Cockpit };

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

describe("the slots' size in every ship and vehicle", () => {
  /** What the cockpit HUD is told of the Rhino after each of these journal lines. */
  function playing() {
    const store = new GameStateStore();
    const told: boolean[] = [];
    const tick = createStatusTick({
      store,
      getJournalDir: () => "J",
      gameIsAnotherCommander: () => false,
      applyNavRoute: () => false,
      readLiveNavRouteWaypoints: () => null,
      broadcastExoLive: () => {},
      buildExoLive: () => ({ exoOrganicOverlay: null, exoMinimap: null }) as never,
      push: () => {},
      readStatus: () => JSON.stringify({ event: "Status", Flags: 0 }),
      onRhino: (inside) => told.push(inside),
    });
    const after = (...lines: Record<string, unknown>[]) => {
      for (const line of lines) {
        store.apply({ timestamp: "2026-12-20T10:00:00Z", ...line } as never);
        tick();
      }
      return told.splice(0);
    };
    return { store, after };
  }
  const aboard = (Ship: string) => [
    { event: "LoadGame", Ship, ShipID: 7, ShipName: "", ShipIdent: "" },
    { event: "Loadout", Ship, ShipID: 7, HullHealth: 1, Modules: [] },
    { event: "Location", StarSystem: "Test", SystemAddress: 1, StarPos: [0, 0, 0], Docked: false, Taxi: false, Multicrew: false },
  ];
  /** Out into this vehicle, as the game writes it for its kind. */
  const launch = (type: string, ID: number) =>
    type === "lander01"
      ? { event: "LaunchVessel", VesselType: type, ID, PlayerControlled: true }
      : type.includes("fighter")
        ? { event: "LaunchFighter", FighterType: type, ID, PlayerControlled: true }
        : { event: "LaunchSRV", SRVType: type, ID, PlayerControlled: true };
  const others = Object.keys(VEHICLE_NAMES).filter((type) => type !== "mev_rhino");
  const rhino = launch("mev_rhino", 41);
  const walk = { event: "Disembark", SRV: false, Taxi: false, Multicrew: false, ID: 7, OnPlanet: true };

  it.each(Object.keys(SHIP_NAMES))("is as set in the %s", (ship) => {
    expect(playing().after(...aboard(ship))).toEqual([]);
  });

  it.each(others)("is as set in the %s, also beside a Rhino", (type) => {
    const { store, after } = playing();
    expect(after(...aboard("explorer_nx"), launch(type, 18))).toEqual([]);
    expect(store.shipDamage.vehicles.find((v) => v.key === store.shipDamage.inVehicle)?.type).toBe(type); // in it
    const beside = playing();
    expect(beside.after(...aboard("explorer_nx"), rhino)).toEqual([true]);
    expect(beside.after({ event: "DockSRV", SRVType: "mev_rhino", ID: 41 }, launch(type, 18))).toEqual([false]);
  });

  it.each(["TestBuggy", "Combat_Multicrew_SRV_01", "Lander01"])("is as set logged in at the wheel of the %s", (Ship) => {
    expect(playing().after({ event: "LoadGame", Ship, ShipID: 7 }, { event: "Location", StarSystem: "Test", SystemAddress: 1, StarPos: [0, 0, 0], InSRV: true })).toEqual([]);
  });

  it("is as set on foot, out of the ship and out of a Rhino", () => {
    const { after } = playing();
    expect(after(...aboard("explorer_nx"), walk)).toEqual([]);
    expect(after({ ...walk, event: "Embark" }, rhino)).toEqual([true]);
    expect(after({ ...walk, SRV: true, ID: 41 })).toEqual([false]);
    expect(after({ ...walk, event: "Embark" })).toEqual([]); // the ship, with the Rhino still outside
  });
});

describe("a change to one slot", () => {
  function setup() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "edexo-slots-"));
    const ini = path.join(dir, "edexo_hud.ini");
    // No server to draw a page from: the file is written all the same.
    const cockpit = createHudCockpit({
      electron: { BrowserWindow: class {} },
      getBaseUrl: () => null,
      getPathnames: () => [],
      iniPath: ini,
      pipeName: `\\\\.\\pipe\\edexo-slots-test-${process.pid}`,
      setInterval: () => null,
    });
    stops.push(() => {
      cockpit.dispose();
      rmSync(dir, { recursive: true, force: true });
    });
    /** The file's lines by slot, slot 1's without a prefix. */
    const bySlot = () => {
      const out: Record<number, string[]> = {};
      const lines = readFileSync(ini, "utf8").split("\r\n");
      for (const line of lines.slice(lines.findIndex((l) => l.startsWith("ownorder")) + 1).filter(Boolean)) {
        const [, k = "1", rest = line] = /^slot(\d)\.(.*)$/.exec(line) ?? [];
        (out[Number(k)] ??= []).push(rest);
      }
      return out;
    };
    return { ini, cockpit, bySlot };
  }
  const inCockpit = [
    { sections: ["jump"], surface: "2048x1280", x: 1.234, y: -0.456, width: 0.291, height: 0.789, tiltMode: "rotate", pitch: 3, yaw: -19, roll: 2, depth: -0.65, brightness: 0.9, opacity: 0.8, shadow: 0.3 },
    { sections: ["fss"], surface: "2200x1800", x: 0.333, y: 0.111, width: 0.222, height: 0.555, tiltMode: "turn", tilt: 12, depth: 0.25, brightness: 1.2, opacity: 0.7, shadow: 0.6, behind: true },
    { sections: ["distance"], surface: "2048x1280", x: -0.512, y: 0.2, width: 0.345, height: 0.678, tiltMode: "slant", slant: -7, brightness: 0.8, opacity: 0.6, shadow: 0.1 },
  ];
  const sets: [string, Record<string, unknown>[], boolean][] = [
    ["all in the cockpit", inCockpit, true],
    ["one under Comms and one on the screen", [inCockpit[0]!, { ...inCockpit[1]!, surface: "1024x1534" }, { ...inCockpit[2]!, surface: "screen", x: 0.4 }], false],
    ["one hidden", [inCockpit[0]!, inCockpit[1]!, { ...inCockpit[2]!, hidden: true }], true],
  ];
  const changes: [string, Record<string, unknown>][] = [
    ["place", { x: 0.61, y: 0.13 }],
    ["size", { width: 0.41, height: 0.37 }],
    ["swing", { tiltMode: "turn", tilt: -9 }],
    ["slant", { tiltMode: "slant", slant: 5 }],
    ["3D rotate", { tiltMode: "rotate", pitch: 11, yaw: 22, roll: -33 }],
    ["depth", { depth: 0.4 }],
  ];
  const inScanner = (focus: number) => (c: Cockpit) => {
    c.setGuiFocus(focus);
    c.setSettings({ screen: focus });
  };
  /** Where they are, as the app is told; `lends`: slots with nothing to hang on there are lent a place. */
  const places: [string, (c: Cockpit) => void, boolean][] = [
    ["in a ship", (c) => c.setSettings({ screen: 0 }), false],
    ["in a Rhino", (c) => c.setRhino(true), false],
    ["in the FSS", inScanner(9), true],
    ["in the DSS", inScanner(10), true],
    ["on foot with the ship's profile", (c) => c.setSettings({ screen: "foot" }), false],
    ["on foot with a suit's own profile", (c) => c.setSettings({ screen: "suit" }), true],
  ];

  describe.each(places)("%s", (_where, go, lends) => {
    it.each(sets)("leaves every number of the others as it was, %s", (_set, slots, without) => {
      const { cockpit, bySlot } = setup();
      for (const [what, change] of changes)
        for (const k of [1, 2, 3]) {
          cockpit.setGuiFocus(0);
          cockpit.setSettings({ screen: 0 });
          expect(cockpit.setSettings({ enabled: true, slotMode: true, ownOrder: true, slots }).ok).toBe(true);
          go(cockpit);
          const was = bySlot();
          const isLent = lends && without;
          if (isLent) expect(was[1]!.some((l) => l.startsWith("own = "))).toBe(true);
          expect(cockpit.setSettings({ slot: k, ...change }).ok).toBe(true);
          const now = bySlot();
          expect(now[k], `${what} of slot ${k}`).not.toEqual(was[k]);
          for (const other of [1, 2, 3].filter((n) => n !== k)) {
            // Where all were lent a place, moving one makes those places everybody's own: they stay where they are seen.
            const seen = (lines: string[]) => (isLent ? lines.filter((l) => !l.startsWith("own = ")) : lines);
            expect(seen(now[other]!), `slot ${other} after the ${what} of slot ${k}`).toEqual(seen(was[other]!));
          }
        }
    });
  });

  it("a Rhino changes nothing in the file: its slots are the ship's, drawn larger", () => {
    const { ini, cockpit } = setup();
    cockpit.setSettings({ enabled: true, slotMode: true, ownOrder: true, slots: inCockpit });
    const was = readFileSync(ini, "utf8");
    cockpit.setRhino(true);
    cockpit.setSettings({});
    expect(readFileSync(ini, "utf8")).toBe(was);
  });
});
