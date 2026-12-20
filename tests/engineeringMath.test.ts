/**
 * A module's values under a blueprint grade and an experimental (engineeringMath.ts), against the journal's values of
 * the owner's own engineered modules (Nox Aeterna's Loadout, 2026-12-19).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { engineeredModifiers } from "../src/shared/engineeringMath";
import type { ShipStatsData } from "../src/shared/shipStats";
import { engData } from "./helpers/engFixture";

const stats = JSON.parse(readFileSync("data/engineering/shipstats.json", "utf8")) as ShipStatsData;
const data = engData();
const vals = (item: string, blueprint: string, level: number, quality: number, effect: string | null) =>
  Object.fromEntries(engineeredModifiers(stats, data, item, { blueprint, level, quality, effect }).map((m) => [m.label, m.value]));

describe("engineered values (EDSY's rules)", () => {
  it("FSD Increased Range G5 with Mass Manager: as the journal", () => {
    const v = vals("int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii", "FSD_LongRange", 5, 1, "special_fsd_heavy");
    expect(v.Mass).toBeCloseTo(208, 2);
    expect(v.Integrity).toBeCloseTo(147.016, 2);
    expect(v.PowerDraw).toBeCloseTo(1.2075, 3);
    expect(v.FSDOptimalMass).toBeCloseTo(7528.04, 1);
  });

  it("thrusters Dirty Tuning G3 with Stripped Down, power plant Armoured G4: as the journal", () => {
    const t = vals("int_engine_size7_class5_gravityoptimised_mkii", "Engine_Dirty", 3, 1, "special_engine_lightweight");
    expect(t.Mass).toBeCloseTo(72, 2);
    expect(t.EngineOptimalMass).toBeCloseTo(1998, 1);
    expect(t.EngineOptPerformance).toBeCloseTo(126, 1);
    expect(t.EngineHeatRate).toBeCloseTo(1.82, 2);
    const p = vals("int_powerplant_size6_class5", "PowerPlant_Armoured", 4, 1, "special_powerplant_lightweight");
    expect(p.Mass).toBeCloseTo(20.88, 2);
    expect(p.Integrity).toBeCloseTo(248, 1);
    expect(p.PowerCapacity).toBeCloseTo(27.72, 2);
    expect(p.HeatEfficiency).toBeCloseTo(0.36, 3);
  });

  it("shield generator Enhanced Low Power G1: as the journal; a lower roll gains less, the drawbacks stay whole", () => {
    const s = vals("int_shieldgenerator_size5_class2", "ShieldGenerator_Optimised", 1, 1, null);
    expect(s.Mass).toBeCloseTo(6.56, 2);
    expect(s.PowerDraw).toBeCloseTo(1.664, 3);
    expect(s.ShieldGenOptimalMass).toBeCloseTo(396.9, 1);
    expect(s.ShieldGenStrength).toBeCloseTo(92.7, 1);
    const half = vals("int_shieldgenerator_size5_class2", "ShieldGenerator_Optimised", 1, 0, null);
    // G1 at roll 0 gains nothing on strength (from 0 % up to G1's 3 %): the module's own 90.
    expect(half.ShieldGenStrength ?? 90).toBeLessThan(s.ShieldGenStrength!);
    expect(half.Mass).toBeGreaterThan(s.Mass!);
    expect(half.ShieldGenOptimalMass).toBeCloseTo(396.9, 1);
  });

  it("knows nothing of an item it has no values for", () => {
    expect(engineeredModifiers(stats, data, "no_such_item", { blueprint: "FSD_LongRange", level: 5, quality: 1, effect: null })).toEqual([]);
  });
});
