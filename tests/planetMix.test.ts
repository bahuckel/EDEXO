/**
 * Planets or none (owner 2026-12-02: "build the bodies cell"; research-edastro-01122026): about a third of
 * systems have no planets at all, so the Bodies cell gives the share with planets and the bodies with them, by the
 * main star seen or predicted (shared/planetOdds.ts planetMixOf; table shared/planetMixTable.ts).
 */
import { describe, expect, it } from "vitest";
import { bodiesOrNone, mixGroupOf, planetMixOf, planetOddsOf, planetOddsWords, predictedMixWeights, sharpenByBoxel } from "../src/shared/planetOdds.js";
import { PLANET_MIX, PLANET_MIX_DICE } from "../src/shared/planetMixTable.js";

describe("planets or none", () => {
  it("names a main star's group", () => {
    expect(mixGroupOf("K")).toBe("K");
    expect(mixGroupOf("K5 V")).toBe("K");
    expect(mixGroupOf("N")).toBe("neutron");
    expect(mixGroupOf("DA")).toBe("whiteDwarf");
    expect(mixGroupOf("TTS")).toBe("tTauri");
    expect(mixGroupOf("M_RedGiant")).toBe("giant");
  });

  it("reads the main star seen, else the mass code", () => {
    const d = PLANET_MIX.d!;
    expect(planetMixOf("d", "N")).toMatchObject({ planetShare: d.neutron![1], withPlanets: d.neutron![2], from: "star" });
    expect(planetMixOf("d", null)).toMatchObject({ planetShare: d.all![1], from: "code" });
    // A star with no row of its own: the code's.
    expect(planetMixOf("d", "Y")?.from).toBe("code");
    expect(planetMixOf("z", null)).toBeNull();
  });

  it("weighs a prediction's odds, the rest the code's row: a likely Wolf-Rayet means a bare h system", () => {
    const h = PLANET_MIX.h!;
    const wr = planetMixOf("h", null, [{ group: "wolfRayet", share: 1 }])!;
    expect(wr.planetShare).toBeCloseTo(h.wolfRayet![1], 3);
    const half = planetMixOf("h", null, [{ group: "blackHole", share: 0.5 }])!;
    expect(half.planetShare).toBeCloseTo(0.5 * h.blackHole![1] + 0.5 * h.all![1], 2);
    expect(half.from).toBe("predicted");
    expect(predictedMixWeights({ cls: "", right: 0.6, odds: [{ key: "W", share: 0.6 }, { key: "H", share: 0.4 }] })).toEqual([
      { group: "wolfRayet", share: 0.6 },
      { group: "blackHole", share: 0.4 },
    ]);
    expect(predictedMixWeights({ cls: "F", right: 0.9, stage: "neutron" })).toEqual([{ group: "neutron", share: 0.9 }]);
    expect(predictedMixWeights({ cls: "F", right: 0.9, alive: 0.5 })).toEqual([{ group: "F", share: 0.45 }]);
  });

  it("reads the system's own dice too in mass codes e to g, by star and without one", () => {
    const e = PLANET_MIX_DICE.e!;
    expect(planetMixOf("e", "B", undefined, { path: "young", third: "middle" })).toMatchObject({ planetShare: e.B!.young[1]![1], withPlanets: e.B!.young[1]![2], from: "star" });
    expect(planetMixOf("e", null, undefined, { path: "A", third: "heavy" })).toMatchObject({ planetShare: e.all!.A[2]![1], from: "code" });
    // f and g: the path alone. A star without a row there keeps its own.
    expect(planetMixOf("g", "O", undefined, { path: "A" })!.planetShare).toBe(PLANET_MIX_DICE.g!.O!.A[0]![1]);
    expect(planetMixOf("e", "K_OrangeGiant", undefined, { path: "A", third: "light" })!.planetShare).toBe(PLANET_MIX.e!.giant![1]);
    // The odds carry the dice there, and only there.
    expect(planetOddsOf("e", 4n)!.born?.third).toBeDefined();
    expect(planetOddsOf("g", 6n)!.born).toEqual({ path: expect.any(String) });
    expect(planetOddsOf("d", 3n)!.born).toBeUndefined();
    // Every row of the table is whole: the three paths, thirds in e, shares between 0 and 1.
    for (const [code, groups] of Object.entries(PLANET_MIX_DICE))
      for (const paths of Object.values(groups))
        for (const path of ["A", "young", "old"] as const) {
          expect(paths[path]).toHaveLength(code === "e" ? 3 : 1);
          for (const [, share, withPlanets, without] of paths[path]) {
            expect(share).toBeGreaterThan(0);
            expect(share).toBeLessThan(1);
            expect(withPlanets).toBeGreaterThan(without);
          }
        }
  });

  it("the HUD's and the System card's cell: the bodies when there are planets, and how many have none", () => {
    expect(bodiesOrNone({ bodies: 11.8, mix: { planetShare: 0.72, withPlanets: 15.6, without: 2.2, from: "code" } })).toBe("≈ 16 · 28 % none");
    expect(bodiesOrNone({ bodies: 11.8 })).toBe("≈ 12");
  });

  it("says it in the cell and the hover, and the boxel's departure goes to the systems with planets", () => {
    const o = { ...planetOddsOf("d", 123n)!, mix: planetMixOf("d", "N")! };
    const w = planetOddsWords(o);
    expect(w.bodies).toBe(`planets ${Math.round(o.mix!.planetShare * 100)} % · ≈ ${Math.round(o.mix!.withPlanets)}`);
    expect(w.title).toContain("With its main star,");
    expect(w.csv).toContain("bodies with them");
    const s = sharpenByBoxel(o, [{ odds: o, bodies: o.bodies + 9, hasGasGiant: false }]);
    // One system, weight 1 / 9: +1 body on average, all of it on the systems with planets.
    expect(s.mix!.planetShare).toBe(o.mix!.planetShare);
    expect(s.mix!.withPlanets).toBeCloseTo(o.mix!.withPlanets + 1 / o.mix!.planetShare, 1);
  });
});
