import { describe, expect, it } from "vitest";
import { ALMOST_TOUCHING_LS, almostTouching, knownTwinsOf, sharedPositions } from "../src/shared/closeStars.js";

const LS = 299_792_458;

describe("almostTouching: two stars on one barycentre whose surfaces nearly meet", () => {
  const pair = (smaLs: [number, number], radiusLs: [number, number], e = 0) => [
    { key: "a", name: "Sys A", barycentre: 1, semiMajorAxisM: smaLs[0] * LS, eccentricity: e, radiusM: radiusLs[0] * LS },
    { key: "b", name: "Sys B", barycentre: 1, semiMajorAxisM: smaLs[1] * LS, eccentricity: e, radiusM: radiusLs[1] * LS },
  ];
  it("measures the surface gap at closest approach, for both stars", () => {
    // 3 + 2 ls apart, eccentricity 0.2: closest 4 ls; radii 1.5 + 1.3: gap 1.2 ls.
    const t = almostTouching(pair([3, 2], [1.5, 1.3], 0.2));
    expect(t.get("a")).toEqual({ gapLs: 1.2, with: "Sys B" });
    expect(t.get("b")).toEqual({ gapLs: 1.2, with: "Sys A" });
  });
  it("leaves out pairs wider than the threshold, and barycentres with more or fewer than two stars", () => {
    expect(almostTouching(pair([3, 2], [1, 1])).size).toBe(0); // gap 3 ls
    expect(ALMOST_TOUCHING_LS).toBe(1.5);
    const three = [...pair([1, 1], [0.4, 0.4]), { key: "c", name: "Sys C", barycentre: 1, semiMajorAxisM: LS, radiusM: LS }];
    expect(almostTouching(three).size).toBe(0);
    expect(almostTouching(pair([1, 1], [0.4, 0.4]).map((s) => ({ ...s, barycentre: null }))).size).toBe(0);
  });
  it("needs both orbits and radii", () => {
    const p = pair([1, 1], [0.4, 0.4]);
    p[1]!.radiusM = undefined as never;
    expect(almostTouching(p).size).toBe(0);
  });
});

describe("shared positions", () => {
  it("knows the galaxy's systems at one position", () => {
    expect(knownTwinsOf(41615675803)).toEqual(["PSR J1905+0154B"]);
    expect(knownTwinsOf(1)).toEqual([]);
  });
  it("finds two of his systems at the same journal position (whole 1/32 ly)", () => {
    const m = sharedPositions([
      [1, "One", { x: 10, y: 0.03125, z: -5 }],
      [2, "Two", { x: 10, y: 0.03125, z: -5 }],
      [3, "Three", { x: 10.03125, y: 0.03125, z: -5 }],
    ]);
    expect(m.get(1)).toEqual(["Two"]);
    expect(m.get(2)).toEqual(["One"]);
    expect(m.has(3)).toBe(false);
  });
});
