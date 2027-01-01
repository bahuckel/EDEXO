/** Repair limpets and the SRV's own repair: the hull the Ship HUD shows goes up with them, or says that it is not known. */
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { ship } from "../src/client/hud/sections/ship";
import type { HudSnapshot } from "../src/client/hud/types";
import { GameStateStore } from "../src/server/gameState";
import { shipStatsData } from "../src/server/shipStatsData";
import { shipCombatStats } from "../src/shared/shipStats";
import type { JournalLine } from "../src/shared/types";

let s: GameStateStore;
const tell = (event: string, rest: Record<string, unknown> = {}, at = "12:00:00") => s.apply({ timestamp: `2026-12-24T${at}Z`, event, ...rest } as unknown as JournalLine);
const shown = () => renderToStaticMarkup(ship.render({ shipDamage: s.shipDamage } as unknown as HudSnapshot) as ReactElement);
const PLATES = { Slot: "Armour", Item: "sidewinder_armour_grade1", Health: 1 };
const REINFORCED = { Slot: "Slot01_Size2", Item: "int_hullreinforcement_size2_class2", Health: 1 };
const board = (Modules: object[], Ship = "sidewinder") => tell("Loadout", { Ship, ShipID: 7, HullHealth: 1, Modules });
const armour = (...m: { Slot: string; Item: string }[]) => shipCombatStats(shipStatsData()!, "sidewinder", m.map((x) => ({ slot: x.Slot, item: x.Item })))!.armour;

beforeEach(() => void (s = new GameStateStore()));

describe("a repair limpet", () => {
  it("mends the hull by its points of the ship's armour, to whole at most", () => {
    board([PLATES, REINFORCED]);
    const all = armour(PLATES, REINFORCED);
    expect(all).toBeGreaterThan(armour(PLATES));
    tell("HullDamage", { Health: 0.4, PlayerPilot: true, Fighter: false });
    tell("RepairDrone", { HullRepaired: all * 0.25 });
    expect(s.shipDamage.hull).toBeCloseTo(0.65, 6);
    expect(shown()).toContain("hull 65%");
    tell("RepairDrone", { CockpitRepaired: 1 });
    expect(s.shipDamage.hull).toBeCloseTo(0.65, 6);
    tell("RepairDrone", { HullRepaired: all });
    expect(s.shipDamage.hull).toBe(1);
  });

  it.each([
    ["a ship EDEXO has no figures for", () => board([PLATES], "ship_of_tomorrow")],
    ["armour it does not know", () => board([{ ...PLATES, Item: "sidewinder_armour_grade9" }])],
    ["a reinforcement it does not know", () => board([PLATES, { ...REINFORCED, Item: "int_newhullreinforcement_size2_class2" }])],
  ])("leaves the hull unknown with %s, until it is told again", (_what, boarded) => {
    boarded();
    tell("HullDamage", { Health: 0.4, PlayerPilot: true, Fighter: false });
    tell("RepairDrone", { HullRepaired: 50 });
    expect(shown()).toContain("hull ?");
    expect(shown()).not.toContain("100%");
    tell("HullDamage", { Health: 0.3, PlayerPilot: true, Fighter: false });
    expect(shown()).toContain("hull 30%");
    tell("RepairDrone", { HullRepaired: 50 });
    tell("RepairAll", { Cost: 100 });
    expect(shown()).toContain("hull 100%");
  });
});

it("the SRV's own repair leaves its hull unknown, and the ship's as it was", () => {
  board([PLATES, { Slot: "Slot02_Size2", Item: "int_buggybay_size2_class2", Health: 1 }]);
  tell("HullDamage", { Health: 0.8, PlayerPilot: true, Fighter: false });
  tell("LaunchSRV", { SRVType: "testbuggy", ID: 40, PlayerControlled: true });
  expect(shown()).toContain("No hit taken since it launched.");
  tell("HullDamage", { Health: 0.6, PlayerPilot: true });
  expect(shown()).toContain("hull 60%");
  tell("Synthesis", { Name: "Ammo Basic", Materials: [] });
  expect(shown()).toContain("hull 60%");
  tell("Synthesis", { Name: "Repair Basic", Materials: [] });
  expect(shown()).toContain("hull ?");
  expect(shown()).toContain("Repaired since its last hit");
  expect(s.shipDamage.hull).toBe(0.8);
});
