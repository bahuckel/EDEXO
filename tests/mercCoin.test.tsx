// @vitest-environment jsdom
/**
 * Merc Coin a roll (owner 2026-12-20: "add the Merc Coin line"): the Operations-era blueprints charge it besides the
 * materials; the balance comes from the login's Statistics event; every ingredient list and the shopping list show it.
 */
import { describe, expect, it } from "vitest";
import { engineeringLine, newEngineering } from "@shared/engineeringState";
import { MERC_COIN, blueprintRolls, coverage, heldOf, mercKnown, nameOf } from "../src/client/engineering/engData";
import { Ingredients } from "../src/client/engineering/EngParts";
import { mercBlueprints, mercText, mercUnpriced } from "../src/client/engineering/engSearch";
import { BlueprintPanel } from "../src/client/engineering/ModulesView";
import { EngineersView } from "../src/client/engineering/EngineersView";
import { ShoppingListView } from "../src/client/engineering/ShoppingListView";
import type { ListItem } from "../src/client/engineering/useEngineering";
import { engData, engReply, mount, unlock } from "./helpers/engFixture";

const data = engData();

describe("Merc Coin a roll", () => {
  it("is in the data for the Operations blueprints: Scoop Rate Enhanced 10 to 30, a MercGear module's from grade 2", () => {
    expect(data.blueprints.FuelScoop_ScoopRateEnhanced!.grades.map((g) => g.merc)).toEqual([10, 15, 20, 25, 30]);
    expect(data.blueprints.BeamLaser_Overloaded!.grades.map((g) => g.merc ?? null)).toEqual([null, 10, 15, 25, 50]);
    expect(data.blueprints.FSD_LongRange!.grades.every((g) => g.merc == null)).toBe(true);
    expect(nameOf(data, MERC_COIN)).toBe("Merc Coin");
  });

  it("is counted per roll with the materials: G1 to G5 at rank 5 takes 350", () => {
    const reply = engReply({});
    unlock(data, reply, "Marsha Hicks", 5);
    const plan = blueprintRolls(data, reply, "ifs", "FuelScoop_ScoopRateEnhanced", 0, 5);
    expect(plan.rolls.map((r) => r.rolls)).toEqual([1, 2, 3, 4, 5]);
    expect(plan.need[MERC_COIN]).toBe(350);
    // No balance read yet: short of it.
    expect(coverage(reply, plan.need).short[MERC_COIN]).toBe(350);
  });

  it("a blueprint whose coin price nobody has published is marked Merc Coin (WIP) and says that it leaves the coins out", () => {
    const unpriced = Object.entries(data.moduleTypes).flatMap(([t, m]) => m.blueprints.filter((b) => mercUnpriced(data, t, b)));
    // Looked up 2026-12-23. A price that becomes known belongs in engineering.json, and its blueprint out of this list.
    expect(unpriced.sort()).toEqual(["BurstLaser_Regenerative", "Cannon_ForceImpact", "PlasmaAccelerator_Rapid", "PowerPlant_HeatEfficientS5C5", "PowerPlant_HeatEfficientS6C5"]);
    const m = mount();
    const text = (mtype: string, blueprint: string) => {
      m.render(<BlueprintPanel key={blueprint} data={data} reply={engReply({})} mtype={mtype} blueprint={blueprint} fromGrade={1} onMaterial={() => {}} />);
      return m.host.textContent ?? "";
    };
    const wip = text("hul", "BurstLaser_Regenerative");
    expect(wip).toContain("Merc Coin (WIP)");
    expect(wip).toContain("not published yet");
    const priced = text("hel", "BeamLaser_Overloaded");
    expect(priced).toContain("Merc Coin");
    expect(priced).not.toContain("WIP");
    m.unmount();
  });

  it("the shopping list and the engineers mark it too", () => {
    const m = mount();
    const line = (mtype: string, ref: string): ListItem => ({ kind: "blueprint", ref, mtype, from: 1, to: 5, qty: 1, label: ref });
    const items = [line("hul", "BurstLaser_Regenerative"), line("hel", "BeamLaser_Overloaded")];
    m.render(<ShoppingListView data={data} reply={engReply({})} items={items} canSave onSave={() => {}} onMaterial={() => {}} onPlan={() => {}} />);
    const labels = [...m.host.querySelectorAll(".eng-listitems__label")].map((x) => x.textContent);
    expect(labels).toEqual(["BurstLaser_RegenerativeMerc Coin (WIP)", "BeamLaser_Overloaded"]);

    const who = Object.keys(data.moduleTypes.hul!.engineers!.BurstLaser_Regenerative!)[0]!;
    expect(mercText(mercBlueprints(data, "hul", who))).toContain("Regenerative: Merc Coin (WIP), how many a roll is not published yet");
    m.render(<EngineersView data={data} reply={engReply({})} />);
    const badges = [...m.host.querySelectorAll(".eng-badge.is-merc")].map((x) => x.textContent);
    expect(new Set(badges)).toEqual(new Set(["Merc Coin", "Merc Coin (WIP)"]));
    m.unmount();
  });

  it("reads the balance from the login's Statistics", () => {
    const st = newEngineering();
    engineeringLine(st, { timestamp: "2026-12-20T10:00:00Z", event: "Statistics", Bank_Account: { MercCoins_Current: 420, MercCoins_Total_Earned: 500 } });
    expect(st.mercCoins).toEqual({ current: 420, at: "2026-12-20T10:00:00Z" });
    const reply = { ...engReply({}), state: st };
    expect(mercKnown(reply)).toBe(true);
    expect(heldOf(reply, MERC_COIN)).toBe(420);
  });

  it("shows in an ingredient list with what is held at login", () => {
    const st = newEngineering();
    engineeringLine(st, { timestamp: "2026-12-20T10:00:00Z", event: "Statistics", Bank_Account: { MercCoins_Current: 12 } });
    const m = mount();
    m.render(<Ingredients data={data} reply={{ ...engReply({}), state: st }} need={{ phosphorus: 1, [MERC_COIN]: 10 }} />);
    expect(m.host.textContent).toContain("Merc Coin");
    expect(m.host.textContent).toContain("have 12 at login, need 10 ✓");
    m.render(<Ingredients data={data} reply={engReply({})} need={{ [MERC_COIN]: 10 }} />);
    expect(m.host.textContent).toContain("need 10 (balance not read yet)");
    m.unmount();
  });
});
