// @vitest-environment jsdom
/**
 * Builds as Coriolis exports them (buildUnits.ts): its SLEF has percentages as fractions (a 50.7 % shield boost is
 * 0.50696, where the game and EDSY write 50.696) and names of its own for some blueprints. Read, they are the same
 * build as the game's own way of writing it; a build already in percent is left alone; builds saved before come back
 * right too.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import type { ShipStatsData } from "@shared/shipStats";
import { compareCombat } from "../src/client/engineering/compareBuilds";
import { parseBuilds, planSteps, type PlanBuild } from "../src/client/engineering/planImport";
import { resetShipBuildCache, savedBuilds } from "../src/client/engineering/shipBuilds";
import { engData } from "./helpers/engFixture";

const data = engData();
const stats = JSON.parse(readFileSync("data/engineering/shipstats.json", "utf8")) as ShipStatsData;

type Mod = [label: string, value: number, original: number];
type Mod3 = { Label: string; Value: number; OriginalValue: number };
const PERCENT = /Resistance$|^DefenceModifier(Health|Shield)Multiplier$|^ShieldGenStrength$|^EngineOptPerformance$|^ModuleDefenceAbsorption$/;

/** A made-up Cobra Mk V in the game's units. */
const MODULES: { slot: string; item: string; bp?: string; mods?: Mod[] }[] = [
  { slot: "Armour", item: "cobramkv_armour_grade1", bp: "Armour_HeavyDuty", mods: [["DefenceModifierHealthMultiplier", 156.608, 80], ["KineticResistance", -17.42, -20], ["ThermicResistance", 2.15, 0], ["ExplosiveResistance", -36.99, -40]] },
  { slot: "MainEngines", item: "int_engine_size5_class5", bp: "Engine_Dirty", mods: [["EngineOptPerformance", 138.32, 100], ["Integrity", 95.2, 112], ["EngineHeatRate", 2.08, 1.3]] },
  { slot: "LifeSupport", item: "int_lifesupport_size3_class2", bp: "Misc_LightWeight", mods: [["Mass", 0.3, 2]] },
  { slot: "TinyHardpoint1", item: "hpt_shieldbooster_size0_class1", bp: "ShieldBooster_HeavyDuty", mods: [["DefenceModifierShieldMultiplier", 50.696, 4], ["KineticResistance", -2, 0], ["Mass", 2, 0.5]] },
  { slot: "Slot03_Size4", item: "int_shieldgenerator_size4_class5", bp: "ShieldGenerator_Reinforced", mods: [["ShieldGenStrength", 131.652, 120], ["KineticResistance", 49.9, 40], ["ThermicResistance", -0.2, -20], ["ExplosiveResistance", 58.25, 50], ["BrokenRegenRate", 2.28, 2.53]] },
];

function slef(app: string, modules = MODULES): string {
  const own = app === "Coriolis";
  const write = ([Label, value, original]: Mod): Mod3 => {
    const f = own && PERCENT.test(Label) ? 0.01 : 1;
    const six = (v: number) => Math.round(v * f * 1e6) / 1e6;
    return { Label, Value: six(value), OriginalValue: six(original) };
  };
  return JSON.stringify([
    {
      header: { appName: app, appVersion: "4.0" },
      data: {
        Ship: "CobraMkV",
        ShipName: "Made up",
        Modules: modules.map((m) => ({
          Slot: m.slot,
          Item: m.item,
          On: true,
          Priority: 0,
          ...(m.bp ? { Engineering: { BlueprintName: own ? m.bp.replace("Misc_", "LifeSupport_") : m.bp, Level: 5, Quality: 1, Modifiers: (m.mods ?? []).map(write) } } : {}),
        })),
      },
    },
  ]);
}

const read = async (text: string): Promise<PlanBuild> => (await parseBuilds(text)).builds[0]!;
const engOf = (b: PlanBuild, slot: string) => b.modules.find((m) => m.slot === slot)!.engineering!;
const valuesOf = (b: PlanBuild, slot: string) => Object.fromEntries(engOf(b, slot).modifiers.map((m) => [m.label, [m.value, m.original]]));

describe("a Coriolis export", () => {
  it("really has fractions in this test", () => {
    expect(slef("Coriolis")).toContain('"DefenceModifierShieldMultiplier","Value":0.50696,"OriginalValue":0.04');
  });

  it("reads as the same build as in the game's units", async () => {
    const c = await read(slef("Coriolis"));
    const e = await read(slef("EDSY"));
    expect(c.modules).toEqual(e.modules);
    expect(valuesOf(c, "TinyHardpoint1")).toEqual({ DefenceModifierShieldMultiplier: [50.696, 4], KineticResistance: [-2, 0], Mass: [2, 0.5] });
  });

  it("gives the same shields, hull and speed", async () => {
    const rows = async (app: string) => compareCombat(stats, await read(slef(app)), null).map((r) => [r.key, r.build]);
    const c = Object.fromEntries(await rows("Coriolis"));
    expect(c).toEqual(Object.fromEntries(await rows("EDSY")));
    // Read as they stand its fractions came to about 3 MJ and 5 m/s.
    expect(c.shield).toBeGreaterThan(100);
    expect(c.speed).toBeGreaterThan(200);
  });

  it("is told by its numbers, whatever the app is called", async () => {
    expect((await read(slef("Coriolis").replace('"appName":"Coriolis"', '"appName":"Another"'))).modules).toEqual((await read(slef("EDSY"))).modules);
  });

  it("with stock values of 0 only (a resistance-augmented booster) goes by the app's name", async () => {
    const one = [{ slot: "TinyHardpoint1", item: "hpt_shieldbooster_size0_class5", bp: "ShieldBooster_Resistive", mods: [["KineticResistance", 17, 0], ["ThermicResistance", 17, 0]] as Mod[] }];
    expect(valuesOf(await read(slef("Coriolis", one)), "TinyHardpoint1")).toEqual({ KineticResistance: [17, 0], ThermicResistance: [17, 0] });
    // Once Coriolis writes percent itself, that is read as it stands.
    expect(valuesOf(await read(slef("EDSY", one).replace('"appName":"EDSY"', '"appName":"Coriolis"')), "TinyHardpoint1")).toEqual({ KineticResistance: [17, 0], ThermicResistance: [17, 0] });
  });

  it.each([
    ["LifeSupport_LightWeight", "Misc_LightWeight"],
    ["CollectionLimpet_Reinforced", "Misc_Reinforced"],
    ["AFM_Shielded", "Misc_Shielded"],
    ["Refineries_Shielded", "Misc_Shielded"],
    ["Scanner_LongRange", "Sensor_LongRange"],
    ["Scanner_WideAngle", "Sensor_WideAngle"],
  ])("has its blueprint name %s known as %s", async (theirs, ours) => {
    const b = await read(slef("EDSY").replace("Misc_LightWeight", theirs));
    expect(engOf(b, "LifeSupport").blueprint).toBe(ours);
    expect(data.blueprints[ours]).toBeDefined();
    expect(planSteps(data, b, null).find((s) => s.slot === "LifeSupport")!.blueprint).toBe(ours);
  });
});

describe("a build in percent", () => {
  it("stays as it is, small stock percentages too", async () => {
    // Hull reinforcements resist from 0.5 %: alone that is no fraction.
    const hrp = [{ slot: "Slot05_Size3", item: "int_hullreinforcement_size1_class1", bp: "HullReinforcement_Kinetic", mods: [["KineticResistance", 12.4, 0.5], ["ThermicResistance", 0.2, 0.5]] as Mod[] }];
    expect(valuesOf(await read(slef("EDSY", hrp)), "Slot05_Size3")).toEqual({ KineticResistance: [12.4, 0.5], ThermicResistance: [0.2, 0.5] });
    expect(valuesOf(await read(slef("EDSY")), "Slot03_Size4")).toMatchObject({ ShieldGenStrength: [131.652, 120], ThermicResistance: [-0.2, -20] });
  });
});

describe("builds saved before", () => {
  beforeEach(() => {
    localStorage.clear();
    resetShipBuildCache();
  });

  it("from Coriolis, with its fractions kept, come back in percent", async () => {
    const e = await read(slef("EDSY"));
    const raw = JSON.parse(slef("Coriolis"))[0].data.Modules as { Slot: string; Item: string; Engineering?: { BlueprintName: string; Modifiers: Mod3[] } }[];
    const kept = {
      ...e,
      from: "Coriolis",
      modules: raw.map((m) => ({
        slot: m.Slot,
        item: m.Item,
        engineering: m.Engineering
          ? { blueprint: m.Engineering.BlueprintName, level: 5, quality: 1, effect: null, modifiers: m.Engineering.Modifiers.map((x) => ({ label: x.Label, value: x.Value, original: x.OriginalValue, lessIsGood: false })) }
          : null,
      })),
    };
    localStorage.setItem("edexo.engineering.builds", JSON.stringify({ builds: { b1: { id: "b1", build: kept, source: "Coriolis", text: "t", pick: 0, planKey: "k", savedAt: "2026-01-01T00:00:00Z" } }, targets: { 7: "b1" } }));
    // Saved without the power priorities, which are read since.
    expect(savedBuilds()[0]!.build.modules).toEqual(e.modules.map(({ priority: _p, ...m }) => m));
  });
});
