/**
 * A build's slots on the ship's own names (slotAlign.ts; owner 2026-12-20): his Caspian Explorer sent to EDSY and
 * pasted back came with TinyHardpoint1/2 as 5/6 and Slot04/05/06/08 as Slot05/06/07/09, the same modules in each, and
 * "Only the slots that differ" listed ten slots where none differ.
 */
import { describe, expect, it } from "vitest";
import type { EngModule } from "@shared/engineeringState";
import { compareBuild } from "../src/client/engineering/compareBuilds";
import { planFits, planSteps, type PlanBuild, type PlanModule } from "../src/client/engineering/planImport";
import { alignToShip, settleSlots } from "../src/client/engineering/slotAlign";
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

describe("settleSlots (two modules never on one slot)", () => {
  it("sends a clashing module back, and again one that then clashes with it", () => {
    // A wants Slot06 (kept by B), so A stays on Slot05; C, moved onto Slot05, must then stay on Slot04.
    expect(settleSlots(["Slot05", "Slot06", "Slot04"], ["Slot06", "Slot06", "Slot05"])).toEqual(["Slot05", "Slot06", "Slot04"]);
  });

  it("keeps moves that clash with nothing", () => {
    expect(settleSlots(["Slot05", "Slot06"], ["Slot04", "Slot05"])).toEqual(["Slot04", "Slot05"]);
  });
});
