/**
 * The strip EDEXO puts under a screenshot is on a species photo full-screen and nowhere else: the small versions are cut
 * above it (scripts/photoStrip.mjs, gen-image-derivatives.mjs).
 */
import { resolve } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain .mjs build script, no types
import { stripTop } from "../scripts/photoStrip.mjs";

const W = 640;
const H = 360;
type Rgb = [number, number, number];
/** A picture of `height` rows, each of one colour or of a noise that is never even. */
const picture = (height: number, row: (y: number) => Rgb | null) => {
  const px = Buffer.alloc(W * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < W; x++) {
      const c = row(y) ?? [40 + ((x * 7 + y * 13) % 90), 30 + ((x * 5) % 60), 20 + ((y * 11) % 50)];
      px.set(c, (y * W + x) * 3);
    }
  return sharp(px, { raw: { width: W, height, channels: 3 } }).jpeg({ quality: 82 }).toBuffer();
};
const withStrip = (line: Rgb, band: Rgb, at = H) => picture(at + 34, (y) => (y < at ? null : y < at + 2 ? line : band));

describe("the strip under a screenshot", () => {
  it.each<[string, Rgb, Rgb]>([
    ["EDEXO's orange", [139, 76, 17], [0, 0, 0]],
    ["a green HUD", [30, 140, 60], [6, 12, 8]],
  ])("is found in %s", async (_, line, band) => {
    // A JPEG works in blocks: the strip begins on the edge of one (1440 pixels high) or inside one (1080, 1050, 900).
    for (const at of [352, 360, 358, 365]) {
      const top = await stripTop(await withStrip(line, band, at));
      expect(top, `at ${at}`).toBeGreaterThanOrEqual(at - 3);
      expect(top, `at ${at}`).toBeLessThanOrEqual(at);
    }
  });

  it("is not seen in a picture without one, nor in a night sky or dark ground", async () => {
    expect(await stripTop(await picture(H, () => null))).toBeNull();
    expect(await stripTop(await picture(H, (y) => (y < H - 40 ? null : [0, 0, 0])))).toBeNull();
    // An even bright line with a picture under it.
    expect(await stripTop(await picture(H, (y) => (y === H - 40 || y === H - 39 ? [139, 76, 17] : null)))).toBeNull();
  });

  it("is off the small versions of a photo that has one, which keeps it itself", async () => {
    const dir = resolve("data/species/tussock/tussock_photos");
    const ratio = async (f: string) => {
      const m = await sharp(resolve(dir, f)).metadata();
      return m.width! / m.height!;
    };
    expect(await ratio("Tussock-caputus-Green.jpg")).toBeCloseTo(2560 / 1566, 2);
    for (const small of ["_cards", "_thumbs"]) expect(await ratio(`${small}/Tussock-caputus-Green.webp`)).toBeCloseTo(16 / 9, 1);
    // One whose details stand on the picture itself is shown whole.
    expect(await ratio("_cards/Tussock-ignis-Green.webp")).toBeCloseTo(3440 / 1440, 2);
  });
});
