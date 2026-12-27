/**
 * The body count predictions checked against his scans (owner 2026-12-04: "a tracker about how system body count is
 * predicted by procgen vs reality"; plan-1.4.5 §1; src/shared/planetOdds.ts checkBoxelBodies): each system he
 * scanned whole, by its dice alone and as the Boxels table shows it, never sharpened by itself.
 */
import { describe, expect, it } from "vitest";
import {
  bodyCheckSummary,
  checkBoxelBodies,
  expectedBodies,
  type BodyCheckSystem,
  type PlanetOdds,
} from "../src/shared/planetOdds.js";

const stats = { n: 100, bodies: 10, gasGiants: 0.6, gasGiantShare: 0.3, landable: 3, ringed: 1, valuableShare: 0.05 };
const odds: PlanetOdds = { ...stats, path: "A", richness: 5, average: stats };
const sys = (n: number, bodies: number, judged = true): BodyCheckSystem => ({ n, odds, bodies, hasGasGiant: false, star: null, judged });

describe("the body count check", () => {
  it("judges each system from the others only: one system alone is judged by its dice", () => {
    // Alone, nothing sharpens it: as shown = its dice (no star known, no mixture for mass code "zz").
    expect(checkBoxelBodies("zz", [sys(1, 20)])).toEqual([{ n: 1, dice: 10, shown: 10, real: 20, boxel: 0 }]);
  });

  it("is sharpened by the boxel's other systems, never by its own honk", () => {
    const out = checkBoxelBodies("zz", [sys(1, 20), sys(2, 20), sys(3, 20)]);
    // Each from the two others: +10 each, weight 2 / (2 + 8): 12.
    expect(out.map((o) => o.shown)).toEqual([12, 12, 12]);
    expect(out.every((o) => o.boxel === 2 && o.dice === 10 && o.real === 20)).toBe(true);
  });

  it("lets a system known from elsewhere (a Spansh look-up) sharpen the others without being judged", () => {
    const out = checkBoxelBodies("zz", [sys(1, 20), sys(2, 20, false)]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ n: 1, boxel: 1, shown: 11.1 });
  });

  it("takes the age its dice tell, for the system and its neighbours alike", () => {
    const young = { cls: "veryYoung", age: 5 } as const;
    const [plain] = checkBoxelBodies("e", [sys(1, 3)]);
    const [aged] = checkBoxelBodies("e", [{ ...sys(1, 3), age: young }]);
    expect(aged!.shown).toBeLessThan(plain!.shown);
    // Neighbours as bare as their age has them move nothing.
    const others = [2, 3, 4].map((n) => ({ ...sys(n, aged!.shown, false), age: young }));
    expect(checkBoxelBodies("e", [{ ...sys(1, 3), age: young }, ...others])[0]!.shown).toBeCloseTo(aged!.shown, 1);
  });

  it("expects the mixture's count where there is one (planets or none)", () => {
    expect(expectedBodies({ bodies: 10, mix: { planetShare: 0.5, withPlanets: 16, without: 2, from: "star" } })).toBe(9);
    expect(expectedBodies({ bodies: 10 })).toBe(10);
  });

  it("sums a boxel up: the mean miss and the bias, by the dice and as shown", () => {
    const s = bodyCheckSummary("b1", [
      { n: 1, dice: 10, shown: 12, real: 14, boxel: 1 },
      { n: 2, dice: 10, shown: 9, real: 8, boxel: 1 },
    ]);
    expect(s).toEqual({ boxelId: "b1", checked: 2, dice: { miss: 3, bias: -1 }, shown: { miss: 1.5, bias: -0.5 } });
    expect(bodyCheckSummary("b2", [])).toEqual({ boxelId: "b2", checked: 0, dice: { miss: 0, bias: 0 }, shown: { miss: 0, bias: 0 } });
  });
});
