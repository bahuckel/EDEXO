/**
 * Review R25 (2026-12-03): since 1.4.0 a list naming a gas does not cover its "-rich" form; the volcanic-only list
 * (Fungoida gelata / stabitis: Methane and Ammonia only with volcanism) folded "-rich" away and let them through on
 * MethaneRich, where their profiles hold no body at all.
 */
import { describe, expect, it } from "vitest";
import { speciesMatchesCriteria } from "../src/server/matchSpecies.js";
import { loadSpeciesDatabaseFromTree } from "../src/server/speciesTreeLoader.js";
import type { PlanetScan } from "../src/shared/types.js";

const db = loadSpeciesDatabaseFromTree(process.cwd());
const gelata = db.species.find((e) => /gelata/i.test(e.id))!;

const body = (atmo: string) =>
  ({
    PlanetClass: "Icy body",
    AtmosphereType: atmo,
    Atmosphere: `thin ${atmo.toLowerCase()} atmosphere`,
    Volcanism: "minor water magma volcanism",
    SurfaceTemperature: 120,
    SurfaceGravity: 1.0,
    Landable: true,
  }) as PlanetScan;

describe("volcanic-only atmospheres keep '-rich' apart", () => {
  it("takes gelata on volcanic Methane, not on volcanic MethaneRich", () => {
    expect(gelata.criteria?.volcanicOnlyAtmospheres?.map((a) => a.toLowerCase().replace(/\s/g, ""))).toContain("methane");
    const plain = speciesMatchesCriteria(gelata, body("Methane"), null, null, null);
    const rich = speciesMatchesCriteria(gelata, body("MethaneRich"), null, null, null);
    expect(plain.reasons.some((r) => r.field === "AtmosphereType" && /only with volcanism/.test(r.detail))).toBe(true);
    expect(rich.reasons.some((r) => r.field === "AtmosphereType" && /only with volcanism/.test(r.detail))).toBe(false);
    expect(rich.ok).toBe(false);
    expect(rich.reasons.some((r) => r.field === "AtmosphereType")).toBe(true);
  });
});
