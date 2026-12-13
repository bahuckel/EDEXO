/**
 * The Engineering tab's arithmetic (1.4.7): what is held, how often a recipe is covered, a blueprint's grades added
 * up, the shopping list's totals, broker items matched to the modules a TechnologyBroker line names, and the list
 * the server keeps (cleanList).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newEngineering } from "@shared/engineeringState";
import { shipTypeName } from "@shared/shipNames";
import { blueprintNeed, brokerModules, coverage, heldOf, rollsAbout, type EngData, type EngReply } from "../src/client/engineering/engData";
import { needOf } from "../src/client/engineering/ShoppingListView";
import { cleanList } from "../src/server/routes/engineeringRoutes";

const data = JSON.parse(readFileSync("data/engineering/engineering.json", "utf8")) as EngData;

function reply(raw: Record<string, number>, mats: Record<string, number> = {}): EngReply {
  return { rev: 1, position: null, state: newEngineering(), materials: { raw, mats, at: null } };
}

describe("engineering tab arithmetic", () => {
  it("counts held materials, on-foot items and never commodities", () => {
    const r = reply({ carbon: 12 }, { heatvanes: 3 });
    r.state.locker = { items: { suitschematic: 2 }, components: {}, consumables: {}, data: {} };
    expect(heldOf(r, "carbon")).toBe(12);
    expect(heldOf(r, "heatvanes")).toBe(3);
    expect(heldOf(r, "suitschematic")).toBe(2);
    expect(heldOf(r, "@Gold")).toBe(0);
    expect(heldOf(null, "carbon")).toBe(0);
  });

  it("covers a recipe a whole number of times and lists what is short", () => {
    const r = reply({ carbon: 7, vanadium: 2 });
    expect(coverage(r, { carbon: 3, vanadium: 1 })).toEqual({ times: 2, short: {} });
    expect(coverage(r, { carbon: 1, germanium: 2 })).toEqual({ times: 0, short: { germanium: 2 } });
    // A commodity is never claimed on hand.
    expect(coverage(r, { carbon: 1, "@Gold": 1 }).times).toBe(0);
    expect(coverage(r, {}).times).toBe(0);
  });

  it("adds a blueprint's grades from the one after `from` to `to`", () => {
    const bp = Object.keys(data.blueprints).find((k) => data.blueprints[k]!.grades.length === 5)!;
    const g = data.blueprints[bp]!.grades;
    const all = blueprintNeed(data, bp, 0, 5);
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    expect(sum(all)).toBe(g.reduce((a, x) => a + sum(x.mats), 0));
    expect(blueprintNeed(data, bp, 4, 5)).toEqual(g[4]!.mats);
    expect(blueprintNeed(data, bp, 5, 5)).toEqual({});
    expect(blueprintNeed(data, "no such blueprint", 0, 5)).toEqual({});
  });

  it("estimates rolls only where the engineer's rank reaches the grade", () => {
    expect(rollsAbout(5, 5)).toBe(5);
    expect(rollsAbout(3, 5)).toBe(3);
    expect(rollsAbout(1, 5)).toBe(1);
    expect(rollsAbout(5, 3)).toBeNull();
    expect(rollsAbout(2, null)).toBeNull();
  });

  it("totals every kind of list item", () => {
    const fsd = data.synthesis.find((s) => s.type === "FSD Injection" && s.grade === "Basic")!;
    expect(needOf(data, { kind: "synthesis", ref: "FSD Injection|Basic", qty: 2, label: "" })).toEqual(
      Object.fromEntries(Object.entries(fsd.ingredients).map(([k, n]) => [k, n * 2])),
    );
    const fx = Object.keys(data.effects)[0]!;
    expect(needOf(data, { kind: "effect", ref: fx, qty: 1, label: "" })).toEqual(data.effects[fx]!.mats);
    const broker = data.broker[0]!;
    expect(needOf(data, { kind: "broker", ref: broker.item, qty: 1, label: "" })).toEqual(broker.ingredients);
    const suit = data.onFoot.find((o) => o.kind === "suit" && o.grade === 3)!;
    expect(needOf(data, { kind: "onfoot", ref: `suit|${suit.mod}|3`, qty: 1, label: "" })).toEqual(suit.ingredients);
    const mod = data.onFoot.find((o) => o.grade == null)!;
    expect(needOf(data, { kind: "onfoot", ref: `${mod.kind}|${mod.mod}|mod`, qty: 1, label: "" })).toEqual(mod.ingredients);
    expect(needOf(data, { kind: "nonsense" as "effect", ref: "x", qty: 1, label: "" })).toEqual({});
  });
});

describe("broker items to modules", () => {
  it("matches by size and mount, not by name alone", () => {
    const small = brokerModules(data, "Guardian Gauss Cannon (Fixed, Small)");
    expect(small).toEqual(["hpt_guardian_gausscannon_fixed_small"]);
    expect(brokerModules(data, "Guardian Gauss Cannon (Fixed, Medium)")).toEqual(["hpt_guardian_gausscannon_fixed_medium"]);
  });

  it("knows the broker names that differ from the modules' (his journals: the 4D corrosion rack)", () => {
    const racks = brokerModules(data, "Corrosion Resistant Cargo Rack (2D and 4D)");
    expect(racks).toContain("int_corrosionproofcargorack_size4_class1");
    expect(racks.every((fd) => [2, 4].includes(data.modules[fd]!.class ?? 0))).toBe(true);
    expect(brokerModules(data, "Guardian FSD Booster").length).toBeGreaterThan(0);
  });

  it("leaves pre-engineered variants unmatched rather than guess", () => {
    expect(brokerModules(data, "Engineered FSD V1")).toEqual([]);
    expect(brokerModules(data, "Trident (Fighter)")).toEqual([]);
  });
});

describe("the saved shopping list", () => {
  it("keeps known kinds, clamps numbers and drops the rest", () => {
    const out = cleanList([
      { kind: "blueprint", ref: "Increased Range", mtype: "cfsd", from: -2, to: 9, qty: 5000, label: "FSD" },
      { kind: "evil", ref: "x", qty: 1, label: "" },
      { kind: "effect", ref: "", qty: 1, label: "" },
      null,
      "text",
    ]);
    expect(out).toEqual([{ kind: "blueprint", ref: "Increased Range", mtype: "cfsd", from: 0, to: 5, qty: 999, label: "FSD" }]);
    expect(cleanList("no")).toBeNull();
    expect(cleanList(Array.from({ length: 301 }, () => ({})))).toBeNull();
  });
});

describe("ship names", () => {
  it("names known types and words unknown ones", () => {
    expect(shipTypeName("federation_dropship_mkii")).toBe("Federal Assault Ship");
    expect(shipTypeName("Explorer_NX")).toBe("Caspian Explorer");
    expect(shipTypeName("new_ship_mk2")).toBe("New Ship Mk2");
    expect(shipTypeName(null)).toBe("");
  });
});
