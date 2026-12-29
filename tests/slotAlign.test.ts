/**
 * A build's slots on the ship's own (slotAlign.ts): EDSY's import of a journal moves the modules to the last slots of
 * their size, so a Caspian Explorer sent there and back came with TinyHardpoint1/2 as 5/6 and Slot04/05/06/08 as
 * Slot05/06/07/09, and "Only the slots that differ" listed ten slots where none differ.
 */
import { describe, expect, it } from "vitest";
import type { EngModule } from "@shared/engineeringState";
import { compareBuild } from "../src/client/engineering/compareBuilds";
import { planFits, planSteps, stepsBySlot, type PlanBuild, type PlanModule } from "../src/client/engineering/planImport";
import { alignToShip } from "../src/client/engineering/slotAlign";
import { slotWords } from "../src/client/engineering/listLines";
import { shipSlots, slotKind } from "../src/shared/shipSlots";
import shipstats from "../data/engineering/shipstats.json";
import { engData, engModule, engShip } from "./helpers/engFixture";

const data = engData();
const SG = "int_shieldgenerator_size5_class2";
const HANGAR = "int_fighterbaymk2_size5_class1";
const GFSDB = "int_guardianfsdbooster_size5";
const AFMU = "int_repairer_size4_class5";
const WAKE = "hpt_cloudscanner_size0_class3";
const HSL = "hpt_heatsinklauncher_turret_tiny";
const SCOOP = "int_fuelscoop_size7_class5";
const DSS = "int_detailedsurfacescanner_tiny";

const sgEng = { blueprint: "ShieldGenerator_Optimised", level: 1, quality: 1, effect: null, modifiers: [] };

/** Nox Aeterna's own slots (his journal's Loadout, 2026-12-19). */
function ship() {
  const s = engShip(17, [
    engModule(null, "TinyHardpoint1", WAKE),
    engModule(null, "TinyHardpoint2", HSL),
    engModule(null, "Slot01_Size7", SCOOP),
    engModule({ blueprint: "ShieldGenerator_Optimised", level: 1, quality: 1 }, "Slot04_Size5", SG),
    engModule(null, "Slot05_Size5", HANGAR),
    engModule(null, "Slot06_Size5", GFSDB),
    engModule(null, "Slot08_Size4", AFMU),
    engModule(null, "Slot12_Size1", DSS),
  ] as EngModule[]);
  return { ...s, type: "explorer_nx" };
}

const pm = (slot: string, item: string, engineering: PlanModule["engineering"] = null): PlanModule => ({ slot, item, engineering });

/** The same ship as EDSY exported it. */
const edsy: PlanBuild = {
  ship: "explorer_nx",
  name: "Nox Aeterna",
  ident: "",
  from: "EDSY",
  modules: [
    pm("TinyHardpoint5", WAKE),
    pm("TinyHardpoint6", HSL),
    pm("Slot01_Size7", SCOOP),
    pm("Slot05_Size5", SG, sgEng),
    pm("Slot06_Size5", HANGAR),
    pm("Slot07_Size5", GFSDB),
    pm("Slot09_Size4", AFMU),
    pm("Slot12_Size1", DSS),
  ],
};

describe("a build on the ship's slot names (slotAlign)", () => {
  it("puts EDSY's renumbered slots back on the ship's", () => {
    const a = alignToShip(edsy, ship());
    expect(a.modules.map((m) => m.slot)).toEqual(["TinyHardpoint1", "TinyHardpoint2", "Slot01_Size7", "Slot04_Size5", "Slot05_Size5", "Slot06_Size5", "Slot08_Size4", "Slot12_Size1"]);
  });

  it("finds no slot differing for the same ship sent to EDSY and back, and nothing to fit or roll", () => {
    const s = ship();
    expect(compareBuild(data, edsy, s).filter((r) => r.diff !== "same")).toEqual([]);
    expect(planFits(data, edsy, s)).toEqual([]);
    expect(planSteps(data, edsy, s).every((x) => x.done)).toBe(true);
  });

  it("moves a module the ship lacks with its neighbours' shift, and leaves a build of the same names alone", () => {
    const changed: PlanBuild = { ...edsy, modules: edsy.modules.map((m) => (m.slot === "Slot06_Size5" ? pm("Slot06_Size5", "int_cargorack_size5_class1") : m)) };
    const rows = compareBuild(data, changed, ship()).filter((r) => r.diff !== "same");
    expect(rows.map((r) => [r.slot, r.diff])).toEqual([["Slot05_Size5", "module"]]);
    const plain: PlanBuild = { ...edsy, modules: alignToShip(edsy, ship()).modules };
    expect(alignToShip(plain, ship())).toBe(plain);
  });

  it("leaves another ship type's build as it is", () => {
    const other = { ...edsy, ship: "anaconda" };
    expect(alignToShip(other, ship())).toBe(other);
  });
});

/** Two Anaconda Mk II builds as EDSY exports them, optional internals and military slots. */
const MK2_A: [string, string][] = [
  ["Slot01_Size8", "int_fuelscoop_size8_class5"],
  ["Slot02_Size7", "int_mkiilargebuggybay_size6_class3"],
  ["Slot03_Size7", "int_fighterbaymk2_size6_class1"],
  ["Cargo01", "int_fueltank_size6_class3"],
  ["Slot04_Size5", "int_guardianfsdbooster_size5"],
  ["Slot05_Size5", "int_shieldgenerator_size5_class5"],
  ["Slot06_Size5", "int_repairer_size5_class5"],
  ["Slot07_Size4", "int_corrosionproofcargorack_size4_class1"],
  ["Slot08_Size4", "int_multidronecontrol_rescue_size3_class2"],
  ["Slot09_Size3", DSS],
  ["Slot10_Size2", "int_supercruiseassist"],
  ["Slot11_Size1", "int_dockingcomputer_advanced"],
];
const MK2_B: [string, string][] = [
  ["Slot01_Size8", "int_shieldgenerator_size8_class3_fast"],
  ["Slot02_Size7", "int_multidronecontrol_universal_size7_class5"],
  ["Slot03_Size7", SCOOP],
  ["Cargo01", "int_largecargorack_size6_class1"],
  ["Slot04_Size5", "int_guardianfsdbooster_size5"],
  ["Slot05_Size5", "int_repairer_size5_class5"],
  ["Slot06_Size5", "int_fighterbaymk2_size5_class1"],
  ["Slot07_Size4", "int_buggybay_size4_class2"],
  ["Slot08_Size4", "int_corrosionproofcargorack_size4_class1"],
  ["Slot09_Size3", "int_fsdinterdictor_size3_class5"],
  ["Slot10_Size2", "int_mkiilargebuggybay_size2_class3"],
  ["Slot11_Size1", DSS],
  ["Military01", "int_hullreinforcement_size5_class2"],
  ["Military02", "int_hullreinforcement_size5_class2"],
];
const mk2 = (id: number, slots: [string, string][]) => ({ ...engShip(id, slots.map(([slot, item]) => engModule(null, slot, item)) as EngModule[]), type: "AnacondaMkII" });
const asBuild = (type: string, slots: [string, string][]): PlanBuild => ({ ship: type, name: "", ident: "", from: "EDSY", modules: slots.map(([slot, item]) => pm(slot, item)) });

describe("two builds of an Anaconda Mk II", () => {
  const rows = compareBuild(data, asBuild("anacondamkii", MK2_B), mk2(3, MK2_A));

  it("shows each of the ship's slots once and none it does not have", () => {
    const own = shipSlots("anacondamkii")!;
    expect(rows.every((r) => own.has(r.slot.toLowerCase()))).toBe(true);
    expect(new Set(rows.map((r) => r.slot)).size).toBe(rows.length);
    expect(rows.map((r) => r.title)).toEqual([
      "Slot 1 (size 8)",
      "Slot 2 (size 7)",
      "Slot 3 (size 7)",
      "Cargo slot 1 (size 6)",
      ...[4, 5, 6].map((n) => `Slot ${n} (size 5)`),
      "Slot 7 (size 4)",
      "Slot 8 (size 4)",
      "Slot 9 (size 3)",
      "Slot 10 (size 2)",
      "Slot 11 (size 1)",
      "Military slot 1 (size 5)",
      "Military slot 2 (size 5)",
    ]);
  });

  it("leaves a module both have in slots of other sizes where each has it, and pairs the rest within their size", () => {
    const at = (slot: string) => {
      const r = rows.find((x) => x.slot === slot)!;
      return [r.ship?.item ?? null, r.build?.item ?? null, r.diff];
    };
    expect(at("Slot09_Size3")).toEqual([DSS, "int_fsdinterdictor_size3_class5", "module"]);
    expect(at("Slot10_Size2")).toEqual(["int_supercruiseassist", "int_mkiilargebuggybay_size2_class3", "module"]);
    expect(at("Slot11_Size1")).toEqual(["int_dockingcomputer_advanced", DSS, "module"]);
    expect(at("Slot07_Size4")).toEqual(["int_corrosionproofcargorack_size4_class1", "int_corrosionproofcargorack_size4_class1", "same"]);
    expect(at("Slot06_Size5")).toEqual(["int_repairer_size5_class5", "int_repairer_size5_class5", "same"]);
    expect(at("Slot05_Size5")).toEqual(["int_shieldgenerator_size5_class5", "int_fighterbaymk2_size5_class1", "module"]);
    expect(rows.filter((r) => r.diff === "shipOnly")).toEqual([]);
    expect(rows.filter((r) => r.diff === "buildOnly").map((r) => r.slot)).toEqual(["Military01", "Military02"]);
  });
});

/** The same numbers every run. */
function dice(seed: number) {
  let x = seed;
  return () => (x = (x * 1103515245 + 12345) % 2147483648) / 2147483648;
}
const SHIPS = Object.keys(shipstats.ships);

describe("every ship's slots", () => {
  it("has a slot list for each ship the numbers know", () => {
    expect(SHIPS.length).toBeGreaterThanOrEqual(50);
    expect(SHIPS.filter((t) => !shipSlots(t))).toEqual([]);
  });

  it("finds nothing differing on a ship sent through EDSY, whichever slots are empty", () => {
    const rnd = dice(7);
    for (const type of SHIPS) {
      const all = [...shipSlots(type)!.values()];
      const fitted = all.filter(() => rnd() > 0.35).map((s, i) => ({ s, item: `int_cargorack_size1_class${i}` }));
      // EDSY's import: each kind's modules, in order, in its last slots.
      const back = fitted.map(({ s, item }) => {
        const kind = all.filter((x) => x.kind === s.kind);
        const mine = fitted.filter((x) => x.s.kind === s.kind);
        return [kind[kind.length - mine.length + mine.findIndex((x) => x.s === s)]!.slot, item] as [string, string];
      });
      const own = { ...engShip(1, fitted.map(({ s, item }) => engModule(null, s.slot, item)) as EngModule[]), type };
      expect(alignToShip(asBuild(type, back), own).modules.map((m) => m.slot), type).toEqual(fitted.map(({ s }) => s.slot));
    }
  });

  it("keeps any two builds on slots the ship has, one module a slot, each in its own size", () => {
    const rnd = dice(11);
    const some = (type: string): [string, string][] =>
      [...shipSlots(type)!.values()].filter(() => rnd() > 0.3).map((s) => [s.slot, `int_cargorack_size1_class${Math.floor(rnd() * 5)}`]);
    for (let round = 0; round < 20; round++)
      for (const type of SHIPS) {
        const [a, b] = [some(type), some(type)];
        const own = { ...engShip(1, a.map(([slot, item]) => engModule(null, slot, item)) as EngModule[]), type };
        const got = alignToShip(asBuild(type, b), own).modules;
        expect(new Set(got.map((m) => m.slot)).size, type).toBe(b.length);
        expect(got.map((m) => m.item), type).toEqual(b.map(([, item]) => item));
        expect(got.map((m) => slotKind(type, m.slot)), type).toEqual(b.map(([slot]) => slotKind(type, slot)));
        expect(got.every((m) => shipSlots(type)!.has(m.slot.toLowerCase())), type).toBe(true);
      }
  });

  it("names a slot by its own size, and the ones kept for one use", () => {
    expect(slotWords("Slot03_Size5", "type7")).toBe("slot 3 (size 6)");
    expect(slotWords("Slot03_Size5")).toBe("slot 3 (size 5)");
    expect(slotWords("LimpetController01", "lakonminer")).toBe("limpet controller slot 1 (size 5)");
    expect(slotWords("LargeMiningHardpoint1")).toBe("large mining hardpoint 1");
    expect(slotWords("CargoHatch")).toBe("");
  });
});

describe("the same module in a slot of another size", () => {
  const eng = { blueprint: "Sensor_Expanded", level: 5, quality: 1, effect: null, modifiers: [] };
  const own = { ...mk2(4, MK2_A), modules: MK2_A.map(([slot, item]) => engModule(item === DSS ? { blueprint: eng.blueprint, level: 5, quality: 1 } : null, slot, item)) as EngModule[] };
  const build: PlanBuild = { ...asBuild("anacondamkii", MK2_B), modules: MK2_B.map(([slot, item]) => pm(slot, item, item === DSS || item.startsWith("int_fsdinterdictor") ? eng : null)) };

  it("keeps its engineering: only to be moved, nothing to fit or roll", () => {
    const steps = planSteps(data, build, own);
    expect(steps.find((s) => s.item === DSS)).toMatchObject({ slot: "Slot09_Size3", fitFirst: false, done: true });
    expect(planFits(data, build, own).map((f) => f.slot)).not.toContain("Slot11_Size1");
  });

  it("puts the fitted module's own step on its slot, not that of the one the build wants there", () => {
    const steps = planSteps(data, build, own);
    expect(steps.filter((s) => s.slot === "Slot09_Size3")).toHaveLength(2);
    expect(stepsBySlot(steps).get("Slot09_Size3")!.item).toBe(DSS);
    expect(stepsBySlot([...steps].reverse()).get("Slot09_Size3")!.item).toBe(DSS);
  });
});
