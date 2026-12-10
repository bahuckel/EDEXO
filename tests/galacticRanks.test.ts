/**
 * Where an age or a birth mass sits in the galaxy (owner 2026-12-11; shared/galacticRanks.ts).
 */
import { describe, expect, it } from "vitest";
import { AGE_PERCENTILES_MY, BIRTH_MASS_PERCENTILES_MSUN, percentileOf, rankBand } from "../src/shared/galacticRanks";

describe("galactic ranks", () => {
  it("reads a value's percentile between the measured ones, and clamps at the ends", () => {
    expect(AGE_PERCENTILES_MY).toHaveLength(101);
    expect(BIRTH_MASS_PERCENTILES_MSUN).toHaveLength(101);
    expect(percentileOf(AGE_PERCENTILES_MY[50]!, AGE_PERCENTILES_MY)).toBeCloseTo(50, 0);
    expect(percentileOf(-5, AGE_PERCENTILES_MY)).toBe(0);
    expect(percentileOf(1e9, BIRTH_MASS_PERCENTILES_MSUN)).toBe(100);
    expect(percentileOf(NaN, AGE_PERCENTILES_MY)).toBeNaN();
  });

  it("five bands: the bottom and top tenths, the next two tenths, the middle", () => {
    expect([5, 20, 50, 80, 95].map(rankBand)).toEqual(["lowest", "low", "mid", "high", "highest"]);
    // A 100 My star is among the youngest tenth; a 12.9 Gy one among the oldest.
    expect(rankBand(percentileOf(100, AGE_PERCENTILES_MY))).toBe("lowest");
    expect(rankBand(percentileOf(12_900, AGE_PERCENTILES_MY))).toBe("highest");
  });
});
