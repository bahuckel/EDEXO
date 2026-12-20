/**
 * Build vs build's combat and flight numbers (shared/shipStats.ts; owner 2026-12-18: "also combat parameters and so on,
 * shields, damage per second, everything"). Three of the owner's own ships (journal Loadouts, names left out), each
 * checked against EDSY (edsy.org, the same Loadout imported, 2026-12-18): shields, resistances, armour, module
 * protection, shield cells, the weapons capacitor's time and speed match it; damage per second is the game's own (the
 * journal's engineered values), which EDSY's import drops for some weapons.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { massCurve, shipCombatStats, stackResist, type ShipStatsData, type StatModule } from "../src/shared/shipStats";

const data = JSON.parse(readFileSync(path.join(__dirname, "..", "data", "engineering", "shipstats.json"), "utf8")) as ShipStatsData;
const loadouts = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "shipstats-loadouts.json"), "utf8")) as Record<string, { Ship: string; UnladenMass: number; Modules: Record<string, unknown>[] }>;

const modulesOf = (lo: { Modules: Record<string, unknown>[] }): StatModule[] =>
  lo.Modules.map((m) => ({
    slot: String(m.Slot),
    item: String(m.Item),
    on: m.On !== false,
    modifiers: (((m.Engineering as Record<string, unknown> | undefined)?.Modifiers as { Label: string; Value: number }[] | undefined) ?? []).map((x) => ({ label: x.Label, value: x.Value })),
  }));
const stats = (name: string) => shipCombatStats(data, loadouts[name]!.Ship, modulesOf(loadouts[name]!))!;
const pct = (x: number) => Math.round(x * 1000) / 10;

describe("ship combat stats", () => {
  it("adds up to the game's own unladen mass", () => {
    for (const name of ["krait", "pythonNx", "mandalay"]) expect(stats(name).unladenMass).toBeCloseTo(loadouts[name]!.UnladenMass, 1);
  });

  it("works out the game's own max jump range (the build editor's, 2026-12-20)", () => {
    for (const name of ["krait", "pythonNx", "mandalay"])
      expect(stats(name).jumpRange, name).toBeCloseTo((loadouts[name] as unknown as { MaxJumpRange: number }).MaxJumpRange, 1);
  });

  it("Krait Mk II, a 4A Reinforced G5 generator: the engineering lifts its whole curve (EDSY 498.6 MJ)", () => {
    const s = stats("krait");
    expect(s.shield).toBeCloseTo(498.6, 1);
    expect([pct(s.shieldResist.kinetic), pct(s.shieldResist.thermal), pct(s.shieldResist.explosive)]).toEqual([49.9, -0.2, 58.3]);
    expect(s.armour).toBeCloseTo(396, 1);
    expect(s.wepTime).toBeCloseTo(11.1, 1);
    // The game's own engineered values: the multicannon at its DamagePerSecond, the pulse laser at its own.
    expect(s.dpsByType.kinetic).toBeCloseTo(29.25, 1);
    expect(s.dpsByType.thermal).toBeCloseTo(27.9, 1);
  });

  it("Python Mk II: reinforcement packages stack on the bulkheads with diminishing returns (EDSY's numbers)", () => {
    const s = stats("pythonNx");
    expect(s.shield).toBeCloseTo(363.9, 1);
    expect(s.armour).toBeCloseTo(1190.8, 1);
    expect([pct(s.armourResist.kinetic), pct(s.armourResist.thermal), pct(s.armourResist.explosive)]).toEqual([-14.1, 4.9, -33.1]);
    expect(Math.round(s.moduleProtection * 100)).toBe(84);
    expect(s.wepTime).toBeCloseTo(5.78, 1);
    expect(Math.round(s.topSpeed)).toBe(295);
    expect(Math.round(s.boostSpeed)).toBe(398);
    expect(s.powerCapacity - s.powerDraw).toBeGreaterThan(0);
  });

  it("Mandalay: beam lasers count their damage each second, shield cells add up (EDSY's 4 × 93.1 MJ)", () => {
    const s = stats("mandalay");
    expect(s.dpsByType.thermal).toBeCloseTo(26.5, 1);
    expect(s.shieldCells).toBeCloseTo(372.3, 0);
    expect(s.armour).toBeCloseTo(525.8, 1);
    expect(s.wepTime).toBeCloseTo(16.8, 1);
    expect(Math.round(s.topSpeed)).toBe(387);
    expect(Math.round(s.boostSpeed)).toBe(483);
    // EDSY 339.2: its own import rolls the engineering again; within 0.5 %.
    expect(Math.abs(s.shield - 339.2) / 339.2).toBeLessThan(0.006);
  });

  it("a module switched off counts for nothing but its mass", () => {
    const mods = modulesOf(loadouts.krait!).map((m) => (/shieldgenerator/.test(m.item) ? { ...m, on: false } : m));
    const s = shipCombatStats(data, "krait_mkii", mods)!;
    expect(s.shield).toBe(0);
    expect(s.unladenMass).toBeCloseTo(loadouts.krait!.UnladenMass, 1);
  });

  it("the curve and the stacking rule on their own", () => {
    // At optimal mass the optimal multiplier; lighter gives more, up to the max at min mass and below.
    expect(massCurve(285, 143, 285, 713, 70, 120, 170)).toBeCloseTo(120, 6);
    expect(massCurve(143, 143, 285, 713, 70, 120, 170)).toBeCloseTo(170, 6);
    expect(massCurve(100, 143, 285, 713, 70, 120, 170)).toBeCloseTo(170, 6);
    expect(massCurve(713, 143, 285, 713, 70, 120, 170)).toBeCloseTo(70, 6);
    // Up to 30 % of stacked resistance counts in full, past it half.
    expect(stackResist(0, [20])).toBeCloseTo(0.2, 6);
    expect(stackResist(0, [50])).toBeCloseTo(0.4, 6);
    expect(stackResist(40, [])).toBeCloseTo(0.4, 6);
    expect(shipCombatStats(data, "no_such_ship", [])).toBeNull();
  });
});
