/** Numbers as people type them (shared/typedNumber.ts): a decimal comma or point, and thousands set apart. */
import { describe, expect, it } from "vitest";
import { typedNumber, typedWhole } from "../src/shared/typedNumber.js";

describe("a typed number", () => {
  it("takes a decimal comma as the decimal point", () => {
    expect(["74,5", "74.5", " 74,52 ", "2,5", "0,125", "43.0589", "60", "60,"].map(typedNumber)).toEqual([74.5, 74.5, 74.52, 2.5, 0.125, 43.0589, 60, 60]);
  });

  it("takes thousands set apart by commas, spaces, apostrophes or points", () => {
    expect(["750,000", "1,500", "1,500.5", "1 500", "1 500,5", "12'000", "1,234,567", "1.234.567", "1.500,5"].map(typedNumber)).toEqual([
      750_000, 1500, 1500.5, 1500, 1500.5, 12_000, 1_234_567, 1_234_567, 1500.5,
    ]);
  });

  it("is nothing for an empty field, and no number for anything else", () => {
    expect([typedNumber(""), typedNumber("  ")]).toEqual([null, null]);
    expect(["far", "7,5,2", "1,5.2", "5m"].map(typedNumber)).toEqual([NaN, NaN, NaN, NaN]);
  });

  it("reads a point as thousands where only whole numbers are asked for", () => {
    expect(["1.232", "1,232", "1232", "720", "1 232", "", "much"].map(typedWhole)).toEqual([1232, 1232, 1232, 720, 1232, null, NaN]);
  });
});
