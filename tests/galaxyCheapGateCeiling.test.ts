/**
 * Review R26 (2026-12-03): the galaxy body scan's cheap gate must never be stricter than the matcher. A 195 K cap is
 * lifted to 200 K on thin CO2 under 0.047 g (gameLimits.ts), so the gate's edge must reach past 200 K.
 */
import { describe, expect, it } from "vitest";
import { cheapGateFor } from "../src/server/galaxyBodyScanGates.js";
import type { SpeciesEntry } from "../src/shared/types.js";

describe("the galaxy scan's cheap gate", () => {
  it("lets a 195 K species reach the matcher on a 199.5 K low-gravity CO2 body", () => {
    const capped = { id: "x", criteria: { surfaceTemperatureK: { min: 140, max: 195 } } } as unknown as SpeciesEntry;
    const plain = { id: "y", criteria: { surfaceTemperatureK: { min: 140, max: 180 } } } as unknown as SpeciesEntry;
    expect(cheapGateFor([capped]).tMax).toBeGreaterThan(200);
    expect(cheapGateFor([plain]).tMax).toBeCloseTo(183.6, 5);
  });
});
