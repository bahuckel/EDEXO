/**
 * The FSS maps by body type (1.4.8, owner 2026-12-17: Leamuae BA-A f2076 2 c, 4 signals, Tussock at 55 %). One map per
 * genus lifted every low Tussock row; on rocky methane bodies with major silicate volcanism those rows came true 0 of 63
 * times over the year.
 */
import { describe, expect, it } from "vitest";
import { recalBodyFacts, recalibratedChance } from "../src/server/chanceRecalibration.js";
import { getProjectRoot } from "../src/server/paths.js";
import type { PlanetScan } from "../src/shared/types.js";

const root = getProjectRoot();
const owner = {
  PlanetClass: "Rocky body",
  AtmosphereType: "Methane",
  Volcanism: "major silicate vapour geysers volcanism",
} as PlanetScan;

describe("FSS maps by body type", () => {
  it("reads the journal's fields as the fit did", () => {
    expect(recalBodyFacts(owner, 4)).toEqual({ atmo: "Methane", volc: "volc", sig: "4", cls: "rocky" });
    expect(recalBodyFacts({ ...owner, AtmosphereType: undefined, Volcanism: "" } as PlanetScan, 7)).toMatchObject({ atmo: "None", volc: "none", sig: "4" });
    expect(recalBodyFacts({ ...owner, PlanetClass: "High metal content body", Volcanism: "No volcanism" } as PlanetScan, null)).toMatchObject({ cls: "hmc", volc: "none", sig: null });
    expect(recalBodyFacts({ ...owner, PlanetClass: "" } as PlanetScan, 4)).toBeNull();
  });

  it("keeps low Tussock low on the owner's body type, where the genus map lifted it", () => {
    const genusOnly = recalibratedChance(root, "Tussock", 9.5);
    const byType = recalibratedChance(root, "Tussock", 9.5, recalBodyFacts(owner, 4));
    expect(genusOnly).toBeGreaterThan(30);
    expect(byType).toBeLessThan(20);
  });

  it("falls back to a coarser cell when a fact is unknown, and to the genus map without facts", () => {
    const noSig = recalibratedChance(root, "Tussock", 9.5, recalBodyFacts(owner, null));
    expect(noSig).toBeLessThan(30);
    expect(recalibratedChance(root, "Tussock", 9.5, null)).toBe(recalibratedChance(root, "Tussock", 9.5));
    // 99.5 % and over are left alone, as before
    expect(recalibratedChance(root, "Fumerola", 100, recalBodyFacts(owner, 4))).toBe(100);
  });
});
