/**
 * The Elite Style's turn on every HUD panel: one perspective depth for all (the screen's height), deep enough that a
 * short panel's edges close in only a little, so separate panels do not fan out.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sharedTiltDepthPx } from "../src/client/hud/tilt";

describe("the HUD's turn depth", () => {
  it("is what the stylesheet turns the panel with", () => {
    const css = readFileSync("public/hud.css", "utf8");
    expect(css).not.toContain("perspective(60rem)");
    expect(css.match(/perspective\(var\(--hud-tilt-depth, 60rem\)\)/g)).toHaveLength(1);
  });

  it("never goes under the floor, and survives nonsense", () => {
    expect(sharedTiltDepthPx(100)).toBe(240);
    expect(sharedTiltDepthPx(NaN)).toBe(240);
  });

  it("is the same for every panel, deep enough that short panels close in only a little", () => {
    expect(sharedTiltDepthPx(1440)).toBe(1440);
    // The far edge's inward pull for a 130 px panel, 404 px wide, turned 22 degrees: (h / 2) * (1 - d / (d + w sin t)).
    const pull = (d: number) => 65 * (1 - d / (d + 404 * Math.sin((22 * Math.PI) / 180)));
    expect(pull(sharedTiltDepthPx(1440))).toBeLessThan(7);
    // At the floor, about a short panel's own depth before: about four times that.
    expect(pull(240)).toBeGreaterThan(20);
  });
});
