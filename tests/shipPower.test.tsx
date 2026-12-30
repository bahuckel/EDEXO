// @vitest-environment jsdom
/**
 * Power (shared/shipPower.ts, PowerPanel, powerPlants.ts): the load EDSY shows for two builds, which priorities the game
 * switches off, every plant with its engineered output, and the priorities the game writes to ModulesInfo.json.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { newEngineering, type EngModule } from "@shared/engineeringState";
import { shipPower } from "@shared/shipPower";
import { plantOutput, type ShipStatsData } from "@shared/shipStats";
import { partOf } from "@shared/shipDamage";
import shipstats from "../data/engineering/shipstats.json";
import { EngineeringScreen } from "../src/client/engineering/EngineeringScreen";
import { PowerPanel, powerModules } from "../src/client/engineering/PowerPanel";
import { PLANT_VARIANTS, plantRows } from "../src/client/engineering/powerPlants";
import { readModulesInfo, withModulesInfo } from "../src/server/routes/engineeringRoutes";
import { click, engData, engModule, engReply, engShip, mount, settle, stubFetch } from "./helpers/engFixture";
import fixture from "./fixtures/power-builds.json";

const data = engData();
const stats = shipstats as unknown as ShipStatsData;
const build = (key: string) => fixture.builds.find((b) => b.key === key)!;
const modulesOf = (key: string): EngModule[] =>
  build(key).modules.map((m) => ({
    ...engModule(m.blueprint ? { blueprint: m.blueprint, level: 5, quality: 1, effect: m.effect } : null, m.slot, m.item),
    on: m.on,
    priority: m.priority,
  }));
const powerOf = (modules: EngModule[]) => shipPower(stats, powerModules(data, stats, modules, false));

describe("a ship's power", () => {
  it.each(fixture.builds.map((b) => [b.key, b.retracted, b.deployed] as const))("loads the plant of the %s build as EDSY does (%s / %s %%)", (key, retracted, deployed) => {
    const p = powerOf(modulesOf(key));
    expect(+((p.retracted.total / p.output) * 100).toFixed(1)).toBe(retracted);
    expect(+((p.deployed.total / p.output) * 100).toFixed(1)).toBe(deployed);
  });

  it("switches off whole priorities, the last first, and only where they do not fit", () => {
    const p = powerOf(modulesOf("armed"));
    expect(p.output).toBeCloseTo(40.32, 2);
    expect(p.retracted.groups.every((g) => g.runs)).toBe(true);
    expect(p.deployed.groups.map((g) => [g.priority, g.runs])).toEqual([
      [1, true],
      [2, true],
      [3, true],
      [4, true],
      [5, false],
    ]);
    // Two draws of half the plant fill it: both stay on, a third does not.
    const full = (n: number) => shipPower(stats, [{ slot: "PowerPlant", item: "int_powerplant_size2_class5" }, ...Array.from({ length: n }, (_, i) => ({ slot: `Slot0${i + 1}_Size1`, item: "int_supercruiseassist", priority: i, modifiers: [{ label: "PowerDraw", value: 4.8 }] }))]);
    expect(full(2).deployed.groups.map((g) => g.runs)).toEqual([true, true]);
    expect(full(3).deployed.groups.map((g) => g.runs)).toEqual([true, true, false]);
  });

  it("counts weapons and scanners only with the hardpoints out, boosters always, and nothing switched off", () => {
    const uses = new Map(powerOf([...modulesOf("armed"), engModule(null, "TinyHardpoint9", "hpt_cloudscanner_size0_class3")]).uses.map((u) => [u.slot, u]));
    expect(uses.get("HugeHardpoint1")!.deployedOnly).toBe(true);
    expect(uses.get("TinyHardpoint9")!.deployedOnly).toBe(true);
    expect(uses.get("TinyHardpoint1")!.deployedOnly).toBe(false);
    expect(uses.get("CargoHatch")).toMatchObject({ mw: 0.6, priority: 3, deployedOnly: false });
    expect(uses.get("Slot05_Size5")!.on).toBe(false);
  });

  it("adds a Guardian distributor's share to the plant", () => {
    const plant = { slot: "PowerPlant", item: "int_powerplant_size4_class5" };
    expect(plantOutput(stats, [plant])).toBe(15.6);
    expect(plantOutput(stats, [plant, { slot: "PowerDistributor", item: "int_guardianpowerdistributor_size4" }])).toBeCloseTo(15.6 * 1.04, 6);
    expect(plantOutput(stats, [])).toBe(0);
  });
});

describe("every power plant", () => {
  const rows = plantRows(data, stats, "anacondamkii", powerModules(data, stats, modulesOf("armed"), false));
  const row = (key: string) => rows.find((r) => r.key === key)!;
  const col = (key: string) => PLANT_VARIANTS.findIndex((v) => v.key === key);

  it("lists all of them up to the ship's slot, as bought and engineered", () => {
    expect(rows).toHaveLength(42 + 2); // every plant in the data, and the two sold engineered for Merc Coin
    expect(row("int_powerplant_size8_class5").output[col("stock")]).toBe(36);
    // The build's own plant, 8A Armoured: the value EDSY exports.
    expect(row("int_powerplant_size8_class5").output[col("armoured")]).toBeCloseTo(40.32, 2);
    expect(row("int_powerplant_size8_class5").output[col("boosted")]).toBeCloseTo(50.4, 2);
    expect(row("int_powerplant_size8_class5").output[col("monstered")]!).toBeGreaterThan(row("int_powerplant_size8_class5").output[col("boosted")]!);
    expect(row("int_powerplant_size8_class5").output[col("stealth")]!).toBeLessThan(36);
    expect(row("int_guardianpowerplant_size8").output).toEqual([47.5, null, null, null, null]);
    expect(row("int_powerplant_size6_class5|merc").output[0]).toBeCloseTo(25.2 * (1 - 0.1128), 2);
  });

  it("stops at the slot's size", () => {
    expect(Math.max(...plantRows(data, stats, "mandalay", []).map((r) => r.size))).toBe(5);
  });
});

describe("the Power panel", () => {
  const show = (modules: EngModule[]) => {
    const m = mount();
    m.render(createElement(PowerPanel, { data, stats, shipType: "anacondamkii", modules, fromGame: false }));
    return m;
  };

  it("draws both lines, marks what is over 100 % and names what switches off", () => {
    const m = show(modulesOf("armed"));
    const text = m.host.textContent!;
    expect(text).toContain("Armoured G5, Thermal Spread: gives 40.32 MW");
    expect(text).toContain("86.0 %");
    expect(text).toContain("102.2 %");
    expect(text).toContain("Hardpoints out: more than the plant gives. Priority 5 switches off: Planetary Vehicle Hangar 4G.");
    expect(m.host.querySelectorAll(".eng-power__seg.is-off")).toHaveLength(1);
    const full = [...m.host.querySelectorAll<HTMLElement>(".eng-power__full")].map((x) => parseFloat(x.style.left));
    expect(full.every((x) => x > 97 && x < 98.5)).toBe(true); // 100 / 102.2
    m.unmount();
  });

  it("lists what draws power by priority: a card each, a line a module, the largest first", () => {
    const m = show(modulesOf("armed"));
    const cards = [...m.host.querySelectorAll(".eng-power__cards > section")].map((c) => ({
      name: c.getAttribute("aria-label"),
      over: c.className,
      lists: [...c.querySelectorAll("ul")].map((ul) => [...ul.children].map((li) => [...li.children].map((x) => x.textContent))),
      when: c.querySelector(".eng-power__when")?.textContent ?? null,
    }));
    expect(cards.map((c) => c.name)).toEqual(["Priority 1", "Priority 2", "Priority 3", "Priority 4", "Priority 5", "Switched off"]);
    expect(cards.map((c) => c.over)).toEqual(["", "", "", "", "is-over", "is-out"]);
    const lines = cards.flatMap((c) => c.lists.flat());
    // The same ones together, with what they draw together.
    expect(lines.filter((l) => l[0]!.startsWith("Shield Booster"))).toEqual([["Shield Booster 0A × 6", "9.00"]]);
    expect(cards.at(-1)!.lists).toEqual([[["Auto Field-Maintenance Unit 5A", expect.stringMatching(/^\d+\.\d\d$/)]]]);
    for (const list of cards.flatMap((c) => c.lists)) {
      const mw = list.map((l) => Number(l[1]));
      expect(mw).toEqual([...mw].sort((a, b) => b - a));
    }
    // Each module once: the lines make what the ship draws, and what is switched off.
    const own = powerOf(modulesOf("armed"));
    const off = own.uses.filter((u) => !u.on).reduce((s, u) => s + u.mw, 0);
    expect(lines.reduce((s, l) => s + Number(l[1]), 0)).toBeCloseTo(own.deployed.total + off, 0);
    // The weapons in a list of their own, named as such.
    const guns = cards.filter((c) => c.when);
    expect(guns.length).toBeGreaterThan(0);
    for (const c of guns) expect([c.when, c.lists.length <= 2]).toEqual(["Only with the hardpoints out", true]);
    m.unmount();
  });

  it("says so when everything stays on, and shows nothing for a ship without a plant", () => {
    const m = show(modulesOf("explorer"));
    expect(m.host.textContent).toContain("Everything switched on stays on");
    m.unmount();
    const none = show([engModule(null)]);
    expect(none.host.querySelector(".eng-power")).toBeNull();
    none.unmount();
  });
});

describe("the ship's page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the ship's power, and a picked module's draw with its priority", async () => {
    const reply = engReply();
    reply.state.ships["7"] = engShip(7, [engModule(null), engModule(null, "PowerPlant", "int_powerplant_size5_class5"), { ...engModule(null, "Slot01_Size6", "int_fuelscoop_size6_class5"), on: false, priority: 3 }]);
    reply.state.currentShipId = 7;
    stubFetch((url) => {
      if (url === "/api/engineering/data") return { body: data };
      if (url === "/api/engineering/shipstats") return { body: stats };
      if (url === "/api/engineering/list") return { body: { items: [] } };
      return { body: url === "/api/engineering" ? reply : {} };
    });
    const m = mount();
    m.render(createElement(EngineeringScreen, { rev: 1, onClose: () => {} }));
    await settle();
    expect(m.host.querySelector(".eng-power")?.textContent).toContain("Power Plant 5A, not engineered: gives 20.40 MW");
    const panel = async (name: string) => {
      await click([...m.host.querySelectorAll(".eng-modrow--ship")].find((b) => b.textContent?.includes(name)));
      return m.host.querySelector(".eng-detail")!.textContent;
    };
    expect(await panel("Fuel scoop")).toMatch(/Draws \d\.\d\d MW · power priority 4 · switched off/);
    expect(await panel("Power plant")).not.toContain("Draws");
    m.unmount();
  });
});

describe("ModulesInfo.json", () => {
  const ship = () => {
    const st = newEngineering();
    const s = { ...engShip(7, [engModule(null), engModule(null, "Slot01_Size6", "int_fuelscoop_size6_class5")]), loadoutAt: "3312-01-01T10:00:00Z" };
    st.ships["7"] = s;
    st.currentShipId = 7;
    return st;
  };
  const file = (at: string, rows: [string, string, number][]) => ({ at, modules: new Map(rows.map(([slot, item, priority]) => [slot, { item, priority }])) });
  const FSD = "int_hyperdrive_size5_class5";
  const priorities = (st: ReturnType<typeof ship>) => st.ships["7"]!.modules!.map((m) => m.priority);

  it("gives the priorities changed in the cockpit since the Loadout, built-in parts aside", () => {
    const st = ship();
    const got = withModulesInfo(st, file("3312-01-01T10:05:00Z", [["FrameShiftDrive", FSD, 2], ["Slot01_Size6", "int_fuelscoop_size6_class5", 4], ["DataLinkScanner", "hpt_shipdatalinkscanner", 0]]));
    expect(priorities(got)).toEqual([2, 4]);
    expect(priorities(st)).toEqual([0, 0]); // the store's own state stays as it is
  });

  it("is left alone when older than the Loadout, or of another ship", () => {
    const st = ship();
    expect(withModulesInfo(st, file("3312-01-01T09:00:00Z", [["FrameShiftDrive", FSD, 2]]))).toBe(st);
    expect(withModulesInfo(st, file("3312-01-01T10:05:00Z", [["FrameShiftDrive", "int_hyperdrive_size4_class5", 2]]))).toBe(st);
    expect(withModulesInfo(st, file("3312-01-01T10:05:00Z", [["FrameShiftDrive", FSD, 2], ["Slot02_Size5", "int_repairer_size5_class5", 1]]))).toBe(st);
    expect(withModulesInfo(st, null)).toBe(st);
  });

  it("is read as the game writes it", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-mods-"));
    try {
      expect(await readModulesInfo(dir)).toBeNull();
      writeFileSync(path.join(dir, "ModulesInfo.json"), JSON.stringify({ timestamp: "3312-01-01T10:05:00Z", event: "ModuleInfo", Modules: [{ Slot: "MainEngines", Item: "Int_Engine_Size7_Class5", Power: 9.8, Priority: 1 }, { Slot: "ShipCockpit", Item: "x", Power: 0 }] }));
      const f = await readModulesInfo(dir);
      expect([...f!.modules]).toEqual([["MainEngines", { item: "int_engine_size7_class5", priority: 1 }]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("slots kept for one use", () => {
  it("are optional internals like the others", () => {
    for (const slot of ["Cargo01", "Passenger02", "LimpetController01", "FighterBay01", "Military01", "Slot04_Size5"]) expect(partOf(slot, "int_cargorack_size6_class1")?.group, slot).toBe("optional");
    expect(partOf("CargoHatch", "modularcargobaydoor")).toBeNull();
    expect(partOf("Cargo01", "int_largecargorack_size6_class1")?.label).toBe("Mk II cargo rack 6E");
    expect(partOf("LargeMiningHardpoint1", "hpt_mininglaser_fixed_medium")).toEqual({ group: "hardpoint", label: "Mining laser (L)" });
  });

  it("have a name in words for every module, not the game's run-together one", () => {
    const CORE = /^int_(engine|mkiiagileboost_engine|hyperdrive|lifesupport|powerdistributor|guardianpowerdistributor|powerplant|guardianpowerplant|sensors)/;
    const raw = Object.keys(data.modules)
      .filter((k) => /^(int|hpt)_/.test(k) && !CORE.test(k))
      .filter((k) => {
        const stem = k.split("_")[1]!;
        const label = partOf(k.startsWith("int_") ? "Slot01_Size8" : "TinyHardpoint1", k)!.label.replace(/ \d[A-E]$/, "");
        return label.toLowerCase() === stem && !["cannon", "refinery"].includes(stem);
      });
    expect(raw).toEqual([]);
  });
});
