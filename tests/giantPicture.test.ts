/** What a gas giant's picture says (src/server/giantPicture.ts): its colours, green or not, and whose it is. */
import { describe, expect, it } from "vitest";
import { pictureNumber, readGiantPalette } from "../src/server/giantPicture.js";
import { BROWN, GREEN, giantPalette, type Rgb } from "./helpers/giantPalette.js";

/** The largest difference between two sets of seven colours. */
const apart = (got: readonly (readonly number[])[], want: readonly (readonly number[])[]) =>
  Math.max(...want.flatMap((c, i) => c.map((v, ch) => Math.abs(v - got[i]![ch]!))));

describe("the seven colours", () => {
  it("come back from the palette, lowest layer first, one decimal", () => {
    const p = readGiantPalette(giantPalette(BROWN))!;
    expect(p.colours).toHaveLength(7);
    expect(apart(p.colours, BROWN)).toBeLessThan(0.4);
    for (const v of p.colours.flat()) expect(Math.round(v * 10) / 10).toBe(v);
    expect(p.green).toBe(false);
  });

  it("are right where a colour runs past 0 or 255 between two layers", () => {
    // Red falls to 2 and climbs to 250: the curve dips under 0 on the way, where the palette can only hold 0.
    const red = [96, 60, 2, 250, 141, 160, 171];
    const steep = BROWN.map(([, g, b], i): Rgb => [red[i]!, g, b]);
    const palette = giantPalette(steep);
    expect([...palette]).toContain(0);
    expect(apart(readGiantPalette(palette)!.colours, steep)).toBeLessThan(0.6);
  });

  it("a layer left in the game's default green makes it a green gas giant", () => {
    expect(readGiantPalette(giantPalette(GREEN))?.green).toBe(true);
    // Greenish clouds are not it: the most any other giant showed was 4 over red and blue.
    expect(readGiantPalette(giantPalette(BROWN.map(([r, , b]): Rgb => [r, r + 6, b])))?.green).toBe(false);
  });

  it("anything that is not a gas giant's palette is refused", () => {
    const ramp = new Uint8Array(768).map((_, i) => (Math.floor(i / 3) % 32) * 8);
    expect(readGiantPalette(ramp)).toBeNull();
    const noisy = giantPalette(BROWN).map((v, i) => v + (i % 7 === 0 ? 4 : 0));
    expect(readGiantPalette(noisy)).toBeNull();
    expect(readGiantPalette(new Uint8Array(12))).toBeNull();
  });
});

describe("whose picture it is", () => {
  /** Worked out apart from the code, in Python. */
  it("a body's number, from its system's address and its BodyID", () => {
    expect(pictureNumber(1, 0)).toBe(0x15515fbc);
    expect(pictureNumber(10_477_373_803, 5)).toBe(0x2d9a9b8f);
    expect(pictureNumber(1_234_567_890_123, 13)).toBe(0x3dbc03c3);
    expect(pictureNumber(1_234_567_890_123, 14)).toBe(0xc137f1b4);
    expect(pictureNumber(9_007_199_254_740_991, 511)).toBe(0x6af95d3f);
  });
});
