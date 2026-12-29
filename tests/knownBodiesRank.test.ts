/**
 * "Known bodies" ranked again without a new EDEXO-API search (shared/knownBodiesRank.ts, 2026-12-13): the drawer's
 * Genus filter and the HUD's Hunt line, which ranks the last answer from where the ship is now.
 */
import { describe, expect, it } from "vitest";
import type { KnownBodyDTO, KnownSystemDTO } from "../src/shared/dto/expedition.js";
import { bodyHasGenus, knownGenera, rerankKnownSystems } from "../src/shared/knownBodiesRank.js";

const body = (bodyId: number, valueCr: number, genera: string[]): KnownBodyDTO => ({
  bodyId,
  name: `Sys ${bodyId}`,
  footfall: "open",
  footfallAt: "2026-11-03T10:00:00.000Z",
  bioSignals: 2,
  type: "Rocky body",
  distLs: 100,
  baseCr: valueCr / 5,
  valueCr,
  species: [],
  genera,
});
const sys = (id64: string, x: number, bodies: KnownBodyDTO[], jumps = 1): KnownSystemDTO => {
  const valueCr = bodies.reduce((a, b) => a + b.valueCr, 0);
  return { id64, name: `System ${id64}`, x, y: 0, z: 0, distanceLy: x, jumps, valueCr, valuePerJump: Math.round(valueCr / jumps), bodies };
};

describe("known bodies ranked again", () => {
  const answer = [
    sys("1", 50, [body(1, 30_000_000, ["Stratum"]), body(2, 10_000_000, ["Bacterium", "Fungoida"])], 1),
    sys("2", 300, [body(3, 50_000_000, ["Bacterium"])], 5),
    sys("3", 120, [body(4, 20_000_000, ["Brain Tree"])], 2),
  ];

  it("keeps only the bodies where the genus is predicted, their systems ranked by those bodies alone", () => {
    const r = rerankKnownSystems(answer, { genus: "Bacterium" });
    expect(r.map((s) => [s.id64, s.valueCr, s.valuePerJump, s.bodies.map((b) => b.bodyId)])).toEqual([
      // Equal per jump: the nearer first.
      ["1", 10_000_000, 10_000_000, [2]],
      ["2", 50_000_000, 10_000_000, [3]],
    ]);
    // No genus: the answer as it was ranked.
    expect(rerankKnownSystems(answer).map((s) => s.id64)).toEqual(["1", "3", "2"]);
  });

  it("matches a genus whatever its case or a plural s, and lists the answer's genera", () => {
    expect(bodyHasGenus({ genera: ["Brain Tree"] }, "brain trees")).toBe(true);
    expect(bodyHasGenus({ genera: ["Stratum"] }, "Tubus")).toBe(false);
    expect(bodyHasGenus({}, "Stratum")).toBe(false);
    expect(knownGenera(answer)).toEqual(["Bacterium", "Brain Tree", "Fungoida", "Stratum"]);
  });

  it("works distances and jumps out again from another place, and leaves out the systems asked", () => {
    // From x = 300 with a 60 ly range: system 2 is here (1 jump, 50 M), system 1 five jumps off.
    const r = rerankKnownSystems(answer, { from: { x: 300, y: 0, z: 0 }, jumpRangeLy: 60 });
    expect(r.map((s) => [s.id64, s.distanceLy, s.jumps, s.valuePerJump])).toEqual([
      ["2", 0, 1, 50_000_000],
      ["1", 250, 5, 8_000_000],
      // Three full ranges to the light year: the game needs a fourth jump, star to star.
      ["3", 180, 4, 5_000_000],
    ]);
    expect(rerankKnownSystems(answer, { from: { x: 300, y: 0, z: 0 }, jumpRangeLy: 60, skip: (s) => s.id64 === "2" })[0]!.id64).toBe("1");
  });
});
