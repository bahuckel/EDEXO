/**
 * Modules → Plan from EDSY (planImport.ts, owner 2026-12-13): EDSY's SLEF, an EDSY import link and a journal Loadout are
 * read; EDSY's own build link is refused with the way to export; a build against the ship counts each grade from the
 * fitted one, from the start when the module or the blueprint differs, adds the effect when it is missing, and turns
 * the open steps into the shopping list's items.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { engineeringLine, newEngineering, type EngShip } from "../src/shared/engineeringState";
import { loadoutEvent } from "../src/shared/shipExport";
import { edsyImportUrl } from "../src/server/shipLinks";
import { parseBuilds, planFits, planKey, planListItems, planSteps, type PlanBuild } from "../src/client/engineering/planImport";
import type { EngData } from "../src/client/engineering/engData";

const data = JSON.parse(readFileSync(path.join(__dirname, "..", "data", "engineering", "engineering.json"), "utf8")) as EngData;

const FSD = "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii";
// As EDSY's exportSLEF writes it (edsy.js exportJournal: Slot, Item, On, Priority, Value, Engineering).
const edsySlef = JSON.stringify([
  {
    header: { appName: "EDSY", appVersion: 425002, appURL: "https://edsy.org/#/L=x" },
    data: {
      event: "Loadout",
      Ship: "Explorer_NX",
      ShipName: "Plan",
      ShipIdent: "PL-01",
      Modules: [
        { Slot: "FrameShiftDrive", Item: FSD, On: true, Priority: 0, Value: 1, Engineering: { BlueprintName: "FSD_LongRange", Level: 5, Quality: 1, ExperimentalEffect: "special_fsd_heavy" } },
        { Slot: "PowerPlant", Item: "int_powerplant_size6_class5", On: true, Priority: 0, Value: 1, Engineering: { BlueprintName: "PowerPlant_Armoured", Level: 3, Quality: 0 } },
        { Slot: "MainEngines", Item: "int_engine_size7_class5", On: true, Priority: 0, Value: 1, Engineering: { BlueprintName: "Engine_Dirty", Level: 4, Quality: 0 } },
        { Slot: "Slot01_Size7", Item: "int_fuelscoop_size7_class5", On: true, Priority: 0, Value: 1 },
        { Slot: "Slot02_Size6", Item: "int_shieldgenerator_size5_class2", On: true, Priority: 0, Value: 1, Engineering: { BlueprintName: "ShieldGenerator_Reinforced", Level: 2, Quality: 0 } },
      ],
    },
  },
]);

function ship(): EngShip {
  const st = newEngineering();
  engineeringLine(st, {
    timestamp: "2026-12-13T10:00:00Z",
    event: "Loadout",
    Ship: "explorer_nx",
    ShipID: 9,
    ShipName: "Nox",
    ShipIdent: "NX",
    Modules: [
      // Same FSD, same blueprint at G3 (60 % done), no effect: G4-5 and the effect left.
      { Slot: "FrameShiftDrive", Item: FSD, On: true, Priority: 0, Engineering: { BlueprintName: "FSD_LongRange", Level: 3, Quality: 0.6, Modifiers: [] } },
      // Same power plant, another blueprint: counted from the start.
      { Slot: "PowerPlant", Item: "int_powerplant_size6_class5", On: true, Priority: 0, Engineering: { BlueprintName: "PowerPlant_Stealth", Level: 5, Quality: 1, Modifiers: [] } },
      // Thrusters already past the plan: done.
      { Slot: "MainEngines", Item: "int_engine_size7_class5", On: true, Priority: 0, Engineering: { BlueprintName: "Engine_Dirty", Level: 5, Quality: 1, Modifiers: [] } },
      { Slot: "Slot01_Size7", Item: "int_fuelscoop_size7_class5", On: true, Priority: 0 },
      // Slot02: another module fitted: fit the shield first.
      { Slot: "Slot02_Size6", Item: "int_cargorack_size6_class1", On: true, Priority: 0 },
    ],
  });
  return st.ships["9"]!;
}

describe("plan from EDSY", () => {
  it("reads EDSY's SLEF", async () => {
    const r = await parseBuilds(edsySlef);
    expect(r.error).toBeUndefined();
    expect(r.builds).toHaveLength(1);
    expect(r.builds[0]).toMatchObject({ ship: "explorer_nx", name: "Plan", ident: "PL-01", from: "EDSY" });
    expect(r.builds[0]!.modules[0]!.engineering).toEqual({ blueprint: "FSD_LongRange", level: 5, quality: 1, effect: "special_fsd_heavy", modifiers: [] });
    expect(r.builds[0]!.modules[3]!.engineering).toBeNull();
  });

  it("reads the app's own EDSY link and a journal Loadout", async () => {
    const lo = loadoutEvent(ship())!;
    const fromLink = await parseBuilds(`look: ${edsyImportUrl(lo)} `);
    expect(fromLink.builds[0]).toMatchObject({ ship: "explorer_nx", name: "Nox", from: "EDSY link" });
    expect(fromLink.builds[0]!.modules).toHaveLength(5);
    const fromJournal = await parseBuilds(JSON.stringify(lo));
    expect(fromJournal.builds[0]).toMatchObject({ ship: "explorer_nx", from: "journal" });
  });

  it("refuses EDSY's own build link and text that is not a build, saying what to paste", async () => {
    expect((await parseBuilds("https://edsy.org/#/L=Iqz0r000000")).error).toMatch(/Export .*SLEF/);
    expect((await parseBuilds("hello")).error).toMatch(/SLEF/);
    expect((await parseBuilds("")).error).toBeDefined();
    expect((await parseBuilds("[1,2]")).error).toMatch(/No ship/);
  });

  it("counts each step from the fitted module: grades left, another blueprint from the start, the effect, fit first", async () => {
    const build = (await parseBuilds(edsySlef)).builds[0] as PlanBuild;
    const steps = planSteps(data, build, ship());
    const by = Object.fromEntries(steps.map((s) => [s.slot, s]));
    expect(by.FrameShiftDrive).toMatchObject({ from: 3, to: 5, quality: 0.6, effectToDo: true, fitFirst: false, done: false });
    expect(by.PowerPlant).toMatchObject({ from: 0, to: 3, effectToDo: false, done: false });
    expect(by.MainEngines).toMatchObject({ from: 4, to: 4, done: true });
    expect(by.Slot02_Size6).toMatchObject({ from: 0, to: 2, fitFirst: true, done: false });
    expect(by.Slot01_Size7).toBeUndefined();
    expect(planFits(data, build, ship()).map((f) => f.slot)).toEqual(["Slot02_Size6"]);
  });

  it("counts everything from the start against another ship type", async () => {
    const build = (await parseBuilds(edsySlef)).builds[0] as PlanBuild;
    const other = { ...ship(), type: "asp" };
    const steps = planSteps(data, build, other);
    expect(steps.every((s) => s.from === 0 && s.fitFirst)).toBe(true);
    expect(planSteps(data, build, null).every((s) => s.from === 0)).toBe(true);
  });

  it("turns the open steps into shopping list items as + List makes them", async () => {
    const build = (await parseBuilds(edsySlef)).builds[0] as PlanBuild;
    const items = planListItems(data, planSteps(data, build, ship()));
    const fsd = items.find((i) => i.kind === "blueprint" && i.ref === "FSD_LongRange")!;
    expect(fsd).toMatchObject({ from: 3, to: 5, quality: 0.6, qty: 1 });
    expect(fsd.mtype).toBe(data.modules[FSD]!.mtype);
    expect(items.find((i) => i.kind === "effect")).toMatchObject({ ref: "special_fsd_heavy", qty: 1 });
    expect(items.find((i) => i.ref === "PowerPlant_Armoured")).toMatchObject({ from: 0, to: 3 });
    expect(items.some((i) => i.ref === "Engine_Dirty")).toBe(false);
    expect(items.find((i) => i.ref === "ShieldGenerator_Reinforced")).toMatchObject({ from: 0, to: 2 });
  });
});

describe("plan from EDSY: half-done grades, blueprint changes, reading again (Fable review K4, K5)", () => {
  const one = (eng: Record<string, unknown>, fitted: Record<string, unknown>) => {
    const build: PlanBuild = { ship: "explorer_nx", name: "B", ident: "", from: "EDSY", modules: [{ slot: "FrameShiftDrive", item: FSD, engineering: eng as never }] };
    const st = newEngineering();
    engineeringLine(st, { timestamp: "2026-12-13T10:00:00Z", event: "Loadout", Ship: "explorer_nx", ShipID: 9, Modules: [{ Slot: "FrameShiftDrive", Item: FSD, On: true, Priority: 0, Engineering: { Modifiers: [], ...fitted } }] });
    return { build, steps: planSteps(data, build, st.ships["9"]!) };
  };

  it("keeps a top grade not yet done open, and lists its rest", () => {
    const { build, steps } = one({ blueprint: "FSD_LongRange", level: 5, quality: 1, effect: null }, { BlueprintName: "FSD_LongRange", Level: 5, Quality: 0.4 });
    expect(steps[0]).toMatchObject({ from: 5, to: 5, rest: true, quality: 0.4, done: false });
    const items = planListItems(data, steps, planKey(build));
    expect(items).toEqual([expect.objectContaining({ kind: "blueprint", from: 5, to: 5, quality: 0.4, plan: planKey(build) })]);
    expect(items[0]!.label).toContain("G5 (the rest)");
  });

  it("does not carry a higher fitted grade's progress onto a lower planned grade", () => {
    const { steps } = one({ blueprint: "FSD_LongRange", level: 4, quality: 1, effect: null }, { BlueprintName: "FSD_LongRange", Level: 5, Quality: 0.4 });
    expect(steps[0]).toMatchObject({ from: 4, to: 4, rest: false, quality: 1, done: true });
  });

  it("applies the effect again when the blueprint changes (another blueprint takes it off)", () => {
    const { steps } = one(
      { blueprint: "FSD_LongRange", level: 5, quality: 1, effect: "special_fsd_heavy" },
      { BlueprintName: "FSD_FastBoot", Level: 5, Quality: 1, ExperimentalEffect: "special_fsd_heavy" },
    );
    expect(steps[0]).toMatchObject({ from: 0, effectToDo: true });
  });

  it("gives two unnamed builds of one ship type in one paste their own keys, the same on a second read (review R4)", () => {
    const b = (): PlanBuild => ({ ship: "python", name: "", ident: "", from: "EDSY", modules: [] });
    const paste = [b(), { ...b(), ship: "anaconda" }, b(), b()];
    const keys = paste.map((x) => planKey(x, paste));
    expect(keys).toEqual(["python||", "anaconda||", "python||#2", "python||#3"]);
    // the first keeps the key a list saved before carries; read again, the same keys come back
    expect(planKey(paste[0]!)).toBe(keys[0]);
    const again = [b(), { ...b(), ship: "anaconda" }, b(), b()];
    expect(again.map((x) => planKey(x, again))).toEqual(keys);
    // the server keeps 120 characters: a numbered key stays distinct within them
    const long = [{ ...b(), name: "x".repeat(200) }, { ...b(), name: "x".repeat(200) }];
    const lk = long.map((x) => planKey(x, long));
    expect(lk[1]!.length).toBeLessThanOrEqual(120);
    expect(lk[1]!.slice(0, 120)).not.toBe(lk[0]!.slice(0, 120));
  });
});

describe("plan from EDSY: a real export", () => {
  // Written by EDSY 4.25 (Export → SLEF) for a made-up Caspian loaded from the app's own EDSY link, 2026-12-13.
  const real = readFileSync(path.join(__dirname, "fixtures", "edsy-slef-caspian.json"), "utf8");

  it("reads EDSY's own SLEF and plans the FSD from the ship", async () => {
    const r = await parseBuilds(real);
    expect(r.error).toBeUndefined();
    const b = r.builds[0]!;
    expect(b).toMatchObject({ ship: "explorer_nx", name: "EDEXO TEST", ident: "EX-01", from: "EDSY" });
    const steps = planSteps(data, b, ship());
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ slot: "FrameShiftDrive", blueprint: "FSD_LongRange", from: 3, to: 5, effect: "special_fsd_heavy", effectToDo: true, fitFirst: false });
    expect(planListItems(data, steps).map((i) => i.kind)).toEqual(["blueprint", "effect"]);
  });
});
