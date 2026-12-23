/**
 * A gas giant's disc in the colours the scanner read from the game (shared/giantRealLook.ts), for the System map and the
 * Scan route.
 */
import { describe, expect, it } from "vitest";
import { gasGiantStripes, predictGasGiantLook, renderGasGiantDisc, type Rgb } from "../src/shared/gasGiantLook";
import { cloudColourAt, giantDisc, giantStripes, onTheMap } from "../src/shared/giantRealLook";

const look = predictGasGiantLook({ planetClass: "Sudarsky class III gas giant", surfaceTempK: 480, massEM: 400, radiusM: 7e7, seed: "x" })!;
const grey = (v: number): Rgb => [v, v, v];
const flat = Array.from({ length: 7 }, () => [120, 60, 30] as Rgb);
/** Every opaque pixel's colour. */
const pixels = (px: Uint8ClampedArray): Rgb[] => {
  const out: Rgb[] = [];
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] === 255) out.push([px[i]!, px[i + 1]!, px[i + 2]!]);
  return out;
};
const greenOf = ([r, g, b]: Rgb) => g - Math.max(r, b) > 60;

describe("the colour between two layers", () => {
  it("is the layer's own on a layer, and held at the lowest and the highest", () => {
    const c = [0, 40, 10, 200, 90, 90, 5].map(grey);
    for (let k = 1; k <= 7; k++) expect(cloudColourAt(c, k)[0]).toBeCloseTo(c[k - 1]![0], 6);
    expect([cloudColourAt(c, -2)[0], cloudColourAt(c, 9)[0]]).toEqual([0, 5]);
  });
  it("swings past its neighbours beside a layer that stands out, as the game's palette does", () => {
    const c = [50, 50, 50, 100, 50, 50, 50].map(grey);
    expect([2.5, 3.5, 4.5, 5.5].map((s) => cloudColourAt(c, s)[1])).toEqual([43.75, 81.25, 81.25, 43.75]);
    expect(cloudColourAt(c, 1.5)[1]).toBe(50);
  });
});

describe("the map's light", () => {
  it("lifts dark colours more than light ones, a little to the warm side", () => {
    expect(onTheMap(grey(0), null)).toEqual([0, 0, 0]);
    const lift = (v: number) => onTheMap(grey(v), null)[1] / v;
    expect(lift(40)).toBeGreaterThan(1.3);
    expect(lift(200)).toBeLessThan(1.05);
    const [r, g, b] = onTheMap(grey(90), null);
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });
  it("carries the main star's tint, and holds what passes 255", () => {
    const [r, , b] = onTheMap(grey(90), [0.8, 1, 1.6]);
    const [r0, , b0] = onTheMap(grey(90), null);
    expect(r).toBeLessThan(r0);
    expect(b).toBeGreaterThan(b0);
    expect(onTheMap([-3, 300, 255], [1, 9, 9])).toEqual([0, 255, 255]);
  });
});

describe("the disc", () => {
  it("is the predicted one where nothing was read", () => {
    expect(giantDisc(look, null, 24)).toEqual(renderGasGiantDisc(look, 24));
    expect(giantDisc(look, undefined, 24)).toEqual(renderGasGiantDisc(look, 24));
    expect(giantStripes(look, null, 12)).toEqual(gasGiantStripes(look, 12));
  });
  it("is painted in the read colours, darker towards its rim, the same every time", () => {
    const px = giantDisc(look, flat, 32);
    expect(px).toEqual(giantDisc(look, flat, 32));
    const want = onTheMap([120, 60, 30], look.tintGain);
    const at = (x: number, y: number) => [...px.slice((y * 32 + x) * 4, (y * 32 + x) * 4 + 4)];
    expect(at(16, 16)).toEqual([...want, 255]);
    expect(at(16, 2)[0]).toBeLessThan(want[0]);
    expect(at(0, 0)).toEqual([0, 0, 0, 0]);
    expect(giantStripes(look, flat, 9).map((s) => s.rgb)).toEqual(Array(9).fill(want));
  });
  it("has the predicted disc's outline", () => {
    const real = giantDisc(look, [10, 40, 70, 100, 130, 160, 190].map(grey), 32);
    const predicted = renderGasGiantDisc(look, 32);
    for (let i = 3; i < real.length; i += 4) expect(real[i]).toBe(predicted[i]);
  });
  it("shows a class III's green fourth layer over most of it, and none of a green first one", () => {
    const withGreen = (k: number) => flat.map((c, i) => (i === k ? ([4, 200, 4] as Rgb) : c));
    const share = (k: number) => {
      const all = pixels(giantDisc(look, withGreen(k), 48));
      return all.filter(greenOf).length / all.length;
    };
    expect(share(3)).toBeGreaterThan(0.6);
    expect(share(0)).toBe(0);
    expect(share(6)).toBe(0);
  });
});
