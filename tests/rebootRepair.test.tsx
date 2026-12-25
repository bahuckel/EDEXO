// @vitest-environment jsdom
/**
 * `RebootRepair` names the slots it brought back from nothing and no health, and takes health from other modules: until
 * it is read again the HUD's ship must not show the figures from before, nor the drive's wear count on them.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import { ship } from "../src/client/hud/sections/ship";
import type { HudSnapshot } from "../src/client/hud/types";
import { GameStateStore } from "../src/server/gameState";
import { fsdWearEstimate } from "../src/shared/fsdWear";
import { hydrateShipDamage } from "../src/shared/shipDamage";
import type { JournalLine } from "../src/shared/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const line = (o: Record<string, unknown>) => ({ timestamp: "2026-12-24T12:00:00Z", ...o }) as unknown as JournalLine;
const LOADOUT = line({
  event: "Loadout",
  Ship: "asp",
  ShipID: 7,
  HullHealth: 1,
  Modules: [
    { Slot: "MainEngines", Item: "int_engine_size5_class5", Health: 1 },
    { Slot: "FrameShiftDrive", Item: "int_hyperdrive_size5_class5", Health: 1 },
    { Slot: "PowerPlant", Item: "int_powerplant_size4_class5", Health: 1 },
  ],
});
const REBOOT = line({ event: "RebootRepair", Modules: ["MainEngines"] });

let s: GameStateStore;
const engines = () => s.shipDamage.parts.find((p) => p.slot === "MainEngines")!;
const snap = () => ({ shipDamage: s.shipDamage }) as unknown as HudSnapshot;
const drawn = () => {
  const host = document.createElement("div");
  act(() => createRoot(host).render(ship.render(snap())));
  return host;
};

beforeEach(() => {
  s = new GameStateStore();
  s.apply(LOADOUT);
});

describe("after a reboot", () => {
  it("the HUD marks the module it brought back, and no longer calls the ship whole", () => {
    expect(drawn().textContent).toContain("Every module whole");
    expect(ship.relevant!(snap())).toBe(false);
    s.apply(REBOOT);
    const host = drawn();
    expect(host.textContent).toMatch(/Thrusters[^%]*rebooted/);
    expect(host.textContent).not.toContain("Every module whole");
    expect(host.querySelectorAll(".ship-part.ship--warn")).toHaveLength(1);
    expect(ship.relevant!(snap())).toBe(true);
  });

  it("the health is unknown until something says it: the AFMU, a repair or the next Loadout", () => {
    for (const [fix, health] of [
      [line({ event: "AfmuRepairs", Module: "$int_engine_size5_class5_name;", Health: 0.6 }), 0.6],
      [line({ event: "RepairAll" }), 1],
      [line({ event: "Repair", Items: ["int_engine_size5_class5"] }), 1],
      [LOADOUT, 1],
    ] as const) {
      s.apply(REBOOT);
      expect(engines()).toMatchObject({ health: null, rebooted: true });
      s.apply(fix);
      expect(engines().health).toBe(health);
      expect(engines().rebooted).toBeUndefined();
    }
  });

  it("the mark lasts over a restart of the app", () => {
    s.apply(REBOOT);
    expect(hydrateShipDamage(structuredClone(s.shipDamage)).parts).toEqual(s.shipDamage.parts);
  });

  it("the drive's health is unknown, and what it lost to the reboot is not learned as wear", () => {
    expect(fsdWearEstimate(s.fsdWear).health).toBe(1);
    s.apply(line({ event: "FSDJump", StarSystem: "Test", SystemAddress: 1, StarPos: [0, 0, 0], BoostUsed: 4 }));
    s.apply(REBOOT);
    expect(fsdWearEstimate(s.fsdWear).health).toBeNull();
    s.apply(line({ ...LOADOUT, Modules: [{ Slot: "FrameShiftDrive", Item: "int_hyperdrive_size5_class5", Health: 0.5 }] }));
    expect(fsdWearEstimate(s.fsdWear).health).toBe(0.5);
    expect(s.fsdWear.ships["7"]).toMatchObject({ boosts: 0, lost: 0 });
  });

  it("a reboot that mended nothing changes nothing", () => {
    s.apply(line({ event: "RebootRepair", Modules: [] }));
    expect(engines().health).toBe(1);
    expect(fsdWearEstimate(s.fsdWear).health).toBe(1);
  });
});
