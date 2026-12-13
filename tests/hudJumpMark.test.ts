/**
 * The HUD's jump mark (owner 2026-12-13: "not just 6 sides, but multiple smaller ones that vary in brightness and still
 * go in a circle"): a flat-topped hexagon tiled exactly with 6·n² small triangles, each with its own brightness and its
 * place in the wave going round.
 */
import { describe, expect, it } from "vitest";
import { jumpTriangles } from "../src/client/hud/sections/fss";

const parse = (p: string) => p.split(" ").map((xy) => xy.split(",").map(Number) as [number, number]);
const area = (t: [number, number][]) => Math.abs((t[1]![0] - t[0]![0]) * (t[2]![1] - t[0]![1]) - (t[2]![0] - t[0]![0]) * (t[1]![1] - t[0]![1])) / 2;

describe("the jump mark", () => {
  it("tiles a flat-topped hexagon with 6·n² triangles and nothing outside it", () => {
    for (const n of [2, 3, 4]) {
      const R = 46;
      const tris = jumpTriangles(n, R);
      expect(tris).toHaveLength(6 * n * n);
      // Shrunk by 0.84 each: together 0.84² of the hexagon (3√3/2 R²), so none is missing or doubled.
      const total = tris.reduce((s, t) => s + area(parse(t.points)), 0);
      expect(total / (((3 * Math.sqrt(3)) / 2) * R * R)).toBeCloseTo(0.84 ** 2, 3);
      const top = (R * Math.sqrt(3)) / 2;
      for (const t of tris) for (const [x, y] of parse(t.points)) expect(Math.abs(y) <= top + 1e-6 && Math.abs(x) <= R - Math.abs(y) / Math.sqrt(3) + 1e-6).toBe(true);
      expect(new Set(tris.map((t) => t.points)).size).toBe(tris.length);
    }
  });

  it("is 24 triangles, each with its own slight brightness, a place round the circle and a way in from outside", () => {
    const tris = jumpTriangles();
    expect(tris).toHaveLength(24);
    expect(tris.every((t) => t.base >= 0.7 && t.base <= 1 && t.turn >= 0 && t.turn < 1)).toBe(true);
    expect(new Set(tris.map((t) => t.base)).size).toBeGreaterThan(8);
    // Every one flies in from outside, the outer ring from farther.
    const far = tris.map((t) => Math.hypot(t.dx, t.dy));
    expect(Math.min(...far)).toBeGreaterThan(0);
    expect(new Set(far.map((x) => Math.round(x))).size).toBe(2);
    // The head covers the whole turn.
    expect(Math.min(...tris.map((t) => t.turn))).toBeLessThan(0.1);
    expect(Math.max(...tris.map((t) => t.turn))).toBeGreaterThan(0.9);
  });
});
