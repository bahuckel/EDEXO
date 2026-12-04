/**
 * The Bubble left out of the star and system predictions (owner 2026-12-04, plan-1.4.5.md §4a4: "Even Procgen
 * systems in the bubble should be excluded for system/star predictions, they should only be allowed for exobio").
 * shared/bubble.ts, server/developerPopulatedSystems.ts `developerNumbersIn` and the predictors that use them.
 */
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUBBLE_RADIUS_LY, boxelTouchesBubble, cubeTouchesBubble } from "../src/shared/bubble.js";
import { developerNumbersIn, setDeveloperPopulatedSystemsForTests } from "../src/server/developerPopulatedSystems.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";
import { boxelFrameFor, boxelPositionSet, setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import { boxelStarSet } from "../src/server/boxelStars.js";
import { hPredictedCount } from "../src/server/huntStarPredictor.js";
import { clearWolfRayets, predictedWolfRayets } from "../src/server/wolfRayetList.js";

const root = path.resolve(__dirname, "..");

afterEach(() => {
  setDeveloperPopulatedSystemsForTests(null);
  setBoxelSectorSource(null);
  setBoxelLookupSource(null);
});

describe("the Bubble's edge", () => {
  it("takes in every cube any part of which is within 500 ly of Sol", () => {
    expect(BUBBLE_RADIUS_LY).toBe(500);
    expect(cubeTouchesBubble([-10, -10, -10], 20)).toBe(true);
    expect(cubeTouchesBubble([499, 0, 0], 10)).toBe(true);
    expect(cubeTouchesBubble([501, 0, 0], 10)).toBe(false);
    // Each axis well inside 500 but the nearest corner past it (300² × 3 > 500²), and one within (280² × 3 < 500²).
    expect(cubeTouchesBubble([300, 300, 300], 10)).toBe(false);
    expect(cubeTouchesBubble([280, 280, 280], 10)).toBe(true);
    expect(cubeTouchesBubble([-290, -290, -290], 10)).toBe(true);
    expect(cubeTouchesBubble([400, 400, 0], 10)).toBe(false);
    // An h boxel holding Sol, and one three sectors along z.
    expect(boxelTouchesBubble({ center: { x: 575, y: 615, z: -425 }, cubeLy: 1280 })).toBe(true);
    expect(boxelTouchesBubble({ center: { x: 575, y: 615, z: 3415 }, cubeLy: 1280 })).toBe(false);
  });
});

describe("Frontier's own systems by boxel", () => {
  it("lists a boxel's hand-placed numbers from their addresses", () => {
    const f = boxelFrame(1605783)!; // Wredgou AA-A h0
    const a = (n: number) => Number(f.base | (BigInt(n) << f.shift));
    setDeveloperPopulatedSystemsForTests([a(3), a(17), 1671319]);
    expect([...developerNumbersIn(f.base)].sort((x, y) => x - y)).toEqual([3, 17]);
    expect(developerNumbersIn(f.base + 8n).size).toBe(0);
    // A new list is read again.
    setDeveloperPopulatedSystemsForTests([a(5)]);
    expect([...developerNumbersIn(f.base)]).toEqual([5]);
  });
});

describe("no predictions in the Bubble", () => {
  it("places and types no system of a boxel near Sol, and does a few sectors on", () => {
    // Wregoe's cell holds Sol.
    setBoxelSectorSource((s) => (s === "Wregoe" ? [39, 32, 18] : null));
    expect(boxelStarSet("Wregoe AA-A h", 20, null, new Map())).toBeNull();
    expect(boxelStarSet("Wregoe AA-A g", 20, null, new Map())).toBeNull();
    expect(boxelPositionSet("Wregoe AA-A g", 20, null).predicted.size).toBe(0);
    expect(hPredictedCount(root, "Wregoe AA-A h", ["W"], 255)).toBeNull();
    setBoxelSectorSource((s) => (s === "Wregoe" ? [39, 32, 21] : null));
    expect(boxelStarSet("Wregoe AA-A h", 20, null, new Map())!.stars.size).toBe(21);
  });

  it("leaves Frontier's own systems out wherever they are", () => {
    setBoxelSectorSource((s) => (s === "Wregoe" ? [39, 32, 21] : null));
    const frame = boxelFrameFor("Wregoe AA-A h")!;
    expect(boxelStarSet("Wregoe AA-A h", 20, null, new Map())!.stars.has(4)).toBe(true);
    setDeveloperPopulatedSystemsForTests([Number(frame.base | (4n << frame.shift))]);
    const set = boxelStarSet("Wregoe AA-A h", 20, null, new Map())!;
    expect(set.stars.has(4)).toBe(false);
    expect(set.stars.size).toBe(20);
  });

  it("lists no predicted Wolf-Rayet in the Bubble", () => {
    clearWolfRayets();
    const list = predictedWolfRayets(root);
    if (!list) return; // no h-boxels.bin in this checkout
    expect(list.length).toBeGreaterThan(1000);
    for (const w of list) {
      const f = boxelFrame(BigInt(w.address))!;
      expect(cubeTouchesBubble(f.origin, f.cubeLy), w.name).toBe(false);
    }
  });
});
