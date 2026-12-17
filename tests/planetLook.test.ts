/**
 * The System map's planet looks (plan-1.4.8 item 20, owner 2026-12-18): one per type, varied per body, seamless left to
 * right so the turning picture has no seam.
 */
import { describe, expect, it } from "vitest";
import { PLANET_TEXTURE_H, PLANET_TEXTURE_W, planetKindOf, planetSeed, planetTurnSeconds, renderPlanetTexture, type PlanetKind } from "../src/shared/planetLook.js";

const KINDS: PlanetKind[] = ["rocky", "hmc", "metal", "icy", "rockyIce", "water", "ammonia", "earthlike", "waterGiant"];

function mean(t: Uint8ClampedArray): [number, number, number] {
  const s = [0, 0, 0];
  for (let i = 0; i < t.length; i += 4) for (let c = 0; c < 3; c++) s[c]! += t[i + c]!;
  const n = t.length / 4;
  return [s[0]! / n, s[1]! / n, s[2]! / n];
}

describe("planet looks", () => {
  it("knows the map's labels; stars, gas giants and unknowns get none", () => {
    expect(["R", "HMC", "MR", "I", "RI", "WW", "AW", "ELW", "WG", "ELW+", "*R"].map(planetKindOf)).toEqual([
      "rocky",
      "hmc",
      "metal",
      "icy",
      "rockyIce",
      "water",
      "ammonia",
      "earthlike",
      "waterGiant",
      "earthlike",
      "rocky",
    ]);
    expect(["GG3", "GG", "K", "?", ""].map(planetKindOf)).toEqual([null, null, null, null, null]);
  });

  it("draws the same picture for the same body, another for another body, opaque, 2:1", () => {
    const a = renderPlanetTexture("rocky", planetSeed("Sys A 1"));
    expect(a.length).toBe(PLANET_TEXTURE_W * PLANET_TEXTURE_H * 4);
    expect(renderPlanetTexture("rocky", planetSeed("Sys A 1"))).toEqual(a);
    const b = renderPlanetTexture("rocky", planetSeed("Sys A 2"));
    let differ = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i]! - b[i]!) > 8) differ++;
    expect(differ / (a.length / 4)).toBeGreaterThan(0.3);
    for (let i = 3; i < a.length; i += 4) expect(a[i]).toBe(255);
  });

  it("has no seam where the picture meets itself as the body turns", () => {
    for (const k of KINDS) {
      const t = renderPlanetTexture(k, planetSeed(`seam ${k}`));
      const W = PLANET_TEXTURE_W;
      let seam = 0;
      let inner = 0;
      for (let y = 0; y < PLANET_TEXTURE_H; y++) {
        for (let c = 0; c < 3; c++) {
          seam += Math.abs(t[(y * W + W - 1) * 4 + c]! - t[(y * W) * 4 + c]!);
          inner += Math.abs(t[(y * W + 10) * 4 + c]! - t[(y * W + 11) * 4 + c]!);
        }
      }
      // neighbours across the seam differ no more than neighbours anywhere else
      expect(seam).toBeLessThan(inner * 2 + PLANET_TEXTURE_H * 3 * 6);
    }
  });

  it("tells the types apart by colour: water worlds blue, ammonia worlds yellow-brown, icy bodies bright", () => {
    const m = Object.fromEntries(KINDS.map((k) => [k, mean(renderPlanetTexture(k, planetSeed(`colour ${k}`)))]));
    const [wr, , wb] = m.water!;
    expect(wb).toBeGreaterThan(wr + 40);
    const [ar, ag, ab] = m.ammonia!;
    expect(ar).toBeGreaterThan(ab + 40);
    expect(ag).toBeGreaterThan(ab + 20);
    expect(m.icy!.reduce((a, b) => a + b)).toBeGreaterThan(m.rocky!.reduce((a, b) => a + b) + 150);
    expect(m.metal!.reduce((a, b) => a + b)).toBeLessThan(m.hmc!.reduce((a, b) => a + b));
  });

  it("turns each body at its own pace", () => {
    const s = new Set(["a", "b", "c", "d", "e"].map((n) => planetTurnSeconds(planetSeed(n))));
    expect(s.size).toBeGreaterThan(2);
    for (const v of s) expect(v).toBeGreaterThanOrEqual(50);
  });
});
