/**
 * The card's names, fourth round (owner 2026-12-04): nebulae are not systems ("Dryi Aoc AA-A h60 is also a nebula",
 * from the shipped spatial catalogue, EDAstro's list), and "use procgen to determine a star" of each listed system:
 * the Boxels table's own predictor gives each name its star, and with a Stars target the likeliest come first.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { candidateParts, type ExpeditionBoxel } from "../src/server/expedition.js";
import { nebulaNumbersIn } from "../src/server/expeditionService.js";
import { loadSpatialCatalogue } from "../src/server/spatialCatalogue.js";
import { starTargetKeys } from "../src/shared/starGroups.js";
import type { SpatialCatalogue } from "../src/shared/spatialGates.js";

const root = path.resolve(__dirname, "..");

describe("nebulae take a system number", () => {
  it("finds the three he named in the shipped catalogue", () => {
    const cat = loadSpatialCatalogue(root);
    expect(nebulaNumbersIn(cat, "Dryi Aoc AA-A h").has(60)).toBe(true);
    expect(nebulaNumbersIn(cat, "mynoaw aa-a h").has(23)).toBe(true);
    expect(nebulaNumbersIn(cat, "Eor Aoc AA-A h").has(70)).toBe(true);
    expect(nebulaNumbersIn(cat, "Eephaim AA-A h").size).toBe(0);
    expect(nebulaNumbersIn(null, "Dryi Aoc AA-A h").size).toBe(0);
  });

  it("reads a nebula's number off its name only", () => {
    const cat = { nebulae: [{ n: "X AA-A h4", x: 0, y: 0, z: 0 }, { n: "Dr. Kay's Soul", x: 0, y: 0, z: 0 }] } as unknown as SpatialCatalogue;
    expect([...nebulaNumbersIn(cat, "X AA-A h")]).toEqual([4]);
  });
});

describe("a Stars target as the predictor's keys", () => {
  it.each([
    ["group:wolf-rayet", ["W"]],
    ["group:remnant", ["N", "H"]],
    ["group:young", ["TTS", "AeBe"]],
    ["group:giants", ["SG"]],
    ["Wolf-Rayet NC Star", ["W"]],
    ["Black Hole", ["H"]],
    ["Neutron Star", ["N"]],
    ["Herbig Ae/Be Star", ["AeBe"]],
    ["A (Blue-White super giant) Star", ["SG"]],
    ["K (Yellow-Orange) Star", ["K"]],
    ["L (Brown dwarf) Star", ["L"]],
    ["CN Star", ["C"]],
  ])("%s → %j", (star, keys) => {
    expect(starTargetKeys(star)).toEqual(keys);
  });
});

describe("the names, likeliest for the hunt first", () => {
  const boxel = { name: "X AA-A h" } as ExpeditionBoxel;
  const known = new Set(["x aa-a h0", "x aa-a h9"]);

  it("orders each part by the rank, then by number, and leaves nebulae out", () => {
    const rank = (n: number) => (n === 5 || n === 12 ? 0.6 : n === 3 ? 0.3 : 0);
    const p = candidateParts(boxel, 14, known, new Set([7]), rank);
    expect(p.sure).toEqual(["X AA-A h5", "X AA-A h3", "X AA-A h1", "X AA-A h2", "X AA-A h4", "X AA-A h6", "X AA-A h8"]);
    expect(p.maybe).toEqual(["X AA-A h12", "X AA-A h10", "X AA-A h11", "X AA-A h13"]);
    expect([p.sureCount, p.maybeCount]).toEqual([7, 4]);
  });
});

describe("the galaxy-wide Wolf-Rayet list", () => {
  it("leaves the nebulae out (owner 2026-12-04: Dryi Aoc AA-A h60 was still listed)", async () => {
    const { predictedWolfRayets, clearWolfRayets } = await import("../src/server/wolfRayetList.js");
    clearWolfRayets();
    const list = predictedWolfRayets(root);
    expect(list).not.toBeNull();
    const names = new Set(list!.map((s) => s.name));
    for (const n of ["Dryi Aoc AA-A h60", "Eor Aoc AA-A h70", "Eor Auscs AA-A h18"]) expect(names.has(n)).toBe(false);
    expect(names.has("Dryoea Flyao AA-A h0")).toBe(true);
  });
});
