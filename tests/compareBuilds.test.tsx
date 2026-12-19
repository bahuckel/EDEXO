// @vitest-environment jsdom
/**
 * Plan from EDSY → side by side (owner 2026-12-18: "Engineering build vs build comparison, same page - EDSY/SLEF vs
 * current build"): EDSY's real SLEF export (tests/fixtures/edsy-slef-caspian.json) beside a ship from a journal Loadout,
 * slot by slot in the game's order, the totals both carry, and the values the engineering changed; drawn on the plan
 * page above "What it takes".
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { engineeringLine, newEngineering, type EngShip } from "../src/shared/engineeringState";
import { compareBuild, compareModifiers, compareStats, slotTitle } from "../src/client/engineering/compareBuilds";
import { parseBuilds, type PlanBuild } from "../src/client/engineering/planImport";
import { BuildCompare } from "../src/client/engineering/BuildCompare";
import { engData, mount, settle, stubFetch } from "./helpers/engFixture";
import { compareCombat } from "../src/client/engineering/compareBuilds";
import type { ShipStatsData } from "../src/shared/shipStats";

const data = engData();
const SLEF = readFileSync(path.join(__dirname, "fixtures", "edsy-slef-caspian.json"), "utf8");
const FSD = "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii";

/** His ship as a Loadout gives it: the same FSD at G3 (a roll short), another power plant, a booster the build lacks. */
function ship(withStats = true): EngShip {
  const st = newEngineering();
  engineeringLine(st, {
    timestamp: "2026-12-18T20:00:00Z",
    event: "Loadout",
    Ship: "explorer_nx",
    ShipID: 7,
    ShipName: "Nox",
    ShipIdent: "NX-07",
    HullValue: 189326510,
    ModulesValue: 90000000,
    ...(withStats ? { UnladenMass: 1601.5, CargoCapacity: 16, MaxJumpRange: 58.4, FuelCapacity: { Main: 128, Reserve: 1.14 }, Rebuy: 14000000 } : {}),
    Modules: [
      { Slot: "Armour", Item: "explorer_nx_armour_grade1", On: true, Priority: 1 },
      { Slot: "PowerPlant", Item: "int_powerplant_size8_class5", On: true, Priority: 1 },
      { Slot: "MainEngines", Item: "int_engine_size7_class1", On: true, Priority: 0 },
      {
        Slot: "FrameShiftDrive",
        Item: FSD,
        On: true,
        Priority: 0,
        Engineering: {
          BlueprintName: "FSD_LongRange",
          Level: 3,
          Quality: 0.4,
          Modifiers: [
            { Label: "Mass", Value: 190, OriginalValue: 160, LessIsGood: 1 },
            { Label: "FSDOptimalMass", Value: 6200, OriginalValue: 4670, LessIsGood: 0 },
          ],
        },
      },
      { Slot: "LifeSupport", Item: "int_lifesupport_size5_class1", On: true, Priority: 0 },
      { Slot: "PowerDistributor", Item: "int_powerdistributor_size7_class1", On: true, Priority: 0 },
      { Slot: "Radar", Item: "int_sensors_size8_class1", On: true, Priority: 0 },
      { Slot: "FuelTank", Item: "int_fueltank_size7_class3", On: true, Priority: 1 },
      { Slot: "TinyHardpoint1", Item: "hpt_shieldbooster_size0_class5", On: true, Priority: 0 },
      { Slot: "PaintJob", Item: "paintjob_explorer_nx_default", On: true, Priority: 1 },
    ],
  });
  return st.ships["7"]!;
}

async function build(): Promise<PlanBuild> {
  const r = await parseBuilds(SLEF);
  expect(r.error).toBeUndefined();
  return r.builds[0]!;
}

describe("build vs build", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the totals and modifiers from EDSY's SLEF and from the ship's Loadout", async () => {
    const b = await build();
    expect(b.stats).toEqual({ maxJumpLy: 62.982569, unladenMass: 1552, cargo: 0, fuelMain: 128, fuelReserve: 1.14, rebuy: 14299044 });
    expect(b.value).toBe(189326510 + 96654370);
    const fsd = b.modules.find((m) => m.slot === "FrameShiftDrive")!;
    expect(fsd.engineering?.modifiers.map((m) => [m.label, m.value, m.original])).toEqual([
      ["Mass", 208, 160],
      ["Integrity", 172.96, 188],
      ["FSDOptimalMass", 7528, 4670],
    ]);
    expect(ship().stats).toEqual({ maxJumpLy: 58.4, unladenMass: 1601.5, cargo: 16, fuelMain: 128, fuelReserve: 1.14, rebuy: 14000000 });
    // A Loadout without them (an old line) leaves none.
    expect(ship(false).stats).toBeNull();
  });

  it("lines the slots up in the game's order and marks what differs", async () => {
    const rows = compareBuild(data, await build(), ship());
    // Core first (the game's order), then hardpoints, then utility; the cargo hatch and paint are not shown.
    expect(rows.map((r) => r.slot)).toEqual([
      "Armour",
      "PowerPlant",
      "MainEngines",
      "FrameShiftDrive",
      "LifeSupport",
      "PowerDistributor",
      "Radar",
      "FuelTank",
      "MediumHardpoint4",
      "TinyHardpoint1",
    ]);
    const by = Object.fromEntries(rows.map((r) => [r.slot, r]));
    expect(by.Armour!.diff).toBe("same");
    expect(by.PowerPlant!.diff).toBe("module");
    expect(by.FrameShiftDrive!.diff).toBe("engineering");
    expect(by.MediumHardpoint4!.diff).toBe("buildOnly");
    expect(by.TinyHardpoint1!.diff).toBe("shipOnly");
    expect(by.FrameShiftDrive!.ship).toMatchObject({ engineering: "Increased Range G3", quality: 0.4, effect: "" });
    expect(by.FrameShiftDrive!.build).toMatchObject({ engineering: "Increased Range G5", quality: null });
    expect(by.FrameShiftDrive!.build!.effect).toMatch(/Mass Manager/i);
    expect(by.MediumHardpoint4!.title).toBe("Medium hardpoint 4");
    expect(slotTitle("Slot02_Size6")).toBe("Slot 2 (size 6)");
    expect(slotTitle("TinyHardpoint3")).toBe("Utility 3");
  });

  it("puts each value the engineering changed side by side, the better one marked", async () => {
    const fsd = compareBuild(data, await build(), ship()).find((r) => r.slot === "FrameShiftDrive")!;
    const mods = Object.fromEntries(compareModifiers(fsd).map((m) => [m.label, m]));
    expect(mods.Mass).toMatchObject({ ship: 190, build: 208, buildBetter: false });
    expect(mods.FSDOptimalMass).toMatchObject({ ship: 6200, build: 7528, buildBetter: true });
    expect(mods.FSDOptimalMass!.change).toBeCloseTo((7528 - 6200) / 6200, 6);
    // The ship's FSD lists no integrity: the same module, so its own value (the build's original) stands in.
    expect(mods.Integrity).toMatchObject({ ship: 188, shipBase: true, build: 172.96, buildBase: false });
  });

  it("the same blueprint, grade and experimental with another roll: same, but its values differ", async () => {
    const b = await build();
    const s = ship();
    const fsd = s.modules!.find((m) => m.slot === "FrameShiftDrive")!;
    fsd.engineering = { ...fsd.engineering!, level: 5, quality: 1, effect: "special_fsd_heavy", modifiers: [
      { label: "Mass", value: 208, original: 160, lessIsGood: true },
      { label: "Integrity", value: 172.96, original: 188, lessIsGood: false },
      { label: "FSDOptimalMass", value: 7528.4, original: 4670, lessIsGood: false },
    ] };
    const same = compareBuild(data, b, s).find((r) => r.slot === "FrameShiftDrive")!;
    // 7528.4 vs EDSY's 7528: rounding, not a difference.
    expect(same).toMatchObject({ diff: "same", valuesDiffer: false });
    fsd.engineering.modifiers[2]!.value = 7300;
    expect(compareBuild(data, b, s).find((r) => r.slot === "FrameShiftDrive")).toMatchObject({ diff: "same", valuesDiffer: true });
  });

  it("the totals: both sides, the ship's missing ones until its next Loadout", async () => {
    const b = await build();
    const stats = Object.fromEntries(compareStats(b, ship()).map((r) => [r.key, r]));
    expect(stats.maxJumpLy).toMatchObject({ ship: 58.4, build: 62.982569, better: 1 });
    expect(stats.unladenMass).toMatchObject({ ship: 1601.5, build: 1552, better: -1 });
    expect(stats.value).toMatchObject({ ship: 189326510 + 90000000, build: 189326510 + 96654370 });
    const old = compareStats(b, ship(false));
    expect(old.find((r) => r.key === "maxJumpLy")).toMatchObject({ ship: null, build: 62.982569 });
  });

  it("draws on the plan page: totals, slots, only the differing ones, a slot's values", async () => {
    const b = await build();
    const { host, render, unmount } = mount();
    render(<BuildCompare data={data} build={b} ship={ship()} />);
    const text = host.textContent ?? "";
    expect(text).toContain("Max jump range");
    expect(text).toContain("58.40 ly");
    expect(text).toContain("62.98 ly");
    expect(text).toContain("+4.58 ly");
    expect(text).toContain("4 of 10 slots differ.");
    expect(text).toContain("engineering differs");
    expect(text).toContain("only in the build");
    expect(host.querySelectorAll("tr.eng-cmp__row")).toHaveLength(10);
    const only = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => only.click());
    expect(host.querySelectorAll("tr.eng-cmp__row")).toHaveLength(4);
    const open = [...host.querySelectorAll<HTMLButtonElement>("button.eng-link")].find((x) => /Frame shift drive/.test(x.textContent ?? ""))!;
    await act(async () => open.click());
    expect(host.textContent).toContain("FSD optimal mass");
    expect(host.textContent).toContain("+21.4 %");
    unmount();
  });

  it("combat and flight for both, worked out alike (owner 2026-12-18: shields, damage per second, everything)", async () => {
    const stats = JSON.parse(readFileSync(path.join(__dirname, "..", "data", "engineering", "shipstats.json"), "utf8")) as ShipStatsData;
    const b = await build();
    const rows = Object.fromEntries(compareCombat(stats, b, ship()).map((r) => [r.key, r]));
    // The test SLEF: a stock 8E power plant beside the ship's 8A; the build has a pulse laser the ship lacks.
    expect(rows.shield!.ship).toBeNull(); // no generator on that side: no shield numbers
    expect(rows["shield-kinetic"]!.ship).toBeNull();
    expect(rows.dps!.ship).toBe(0);
    expect(rows.dps!.build).toBeGreaterThan(0);
    expect(rows["dps-thermal"]!.build).toBeCloseTo(rows.dps!.build!, 6);
    expect(rows.armour!.ship).toBeCloseTo(rows.armour!.build!, 6);
    expect(rows["wep-time"]!.ship).toBe(Infinity);
    expect(rows.speed!.ship).toBeGreaterThan(0);
    expect(rows["shield-cells"]).toBeUndefined();
    const calls = stubFetch((url) => (url.includes("/api/engineering/shipstats") ? { body: stats } : { status: 404, body: {} }));
    const { host, render, unmount } = mount();
    render(<BuildCompare data={data} build={b} ship={ship()} />);
    await settle();
    expect(calls.some((c) => c.url.includes("/api/engineering/shipstats"))).toBe(true);
    const text = host.textContent ?? "";
    expect(text).toContain("Combat and flight");
    expect(text).toContain("Damage per second");
    expect(text).toContain("no limit");
    // In sections (owner 2026-12-20): the Hull card names its resistances shorter.
    const hull = [...host.querySelectorAll(".eng-cmpcard")].find((c) => c.querySelector("thead th")?.textContent === "Hull");
    expect(hull?.textContent).toContain("Kinetic resistance");
    expect([...host.querySelectorAll(".eng-cmpcard thead th:first-child")].map((t) => t.textContent)).toEqual(
      expect.arrayContaining(["Travel", "Shields", "Hull", "Weapons"]),
    );
    unmount();
  });

  it("says why there is nothing to set beside it: no ship, or a ship never boarded", async () => {
    const b = await build();
    const { host, render, unmount } = mount();
    render(<BuildCompare data={data} build={b} ship={null} />);
    expect(host.textContent).toContain("Pick a ship above");
    const never = { ...ship(), modules: null };
    render(<BuildCompare data={data} build={b} ship={never} />);
    expect(host.textContent).toContain("board it once");
    unmount();
  });
});
