/** What a gas giant's picture says (src/server/giantPicture.ts): its colours, green or not, and whose it is. */
import { describe, expect, it } from "vitest";
import {
  flatteningOf,
  indexGiants,
  matchGiant,
  readGiantPalette,
  systemOfPictures,
  type SpinningBody,
} from "../src/server/giantPicture.js";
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

// Scans of real gas giants, and how much the game flattened each in its picture.
const SEEN: [SpinningBody, number][] = [
  [{ planetClass: "Sudarsky class III gas giant", massEM: 1510.681885, radius: 75209448, rotationPeriod: 16533.049317 }, 0.0441465378],
  [{ planetClass: "Sudarsky class II gas giant", massEM: 634.423096, radius: 77225608, rotationPeriod: 38980.405942 }, 0.0202581882],
  [{ planetClass: "Gas giant with water based life", massEM: 19.921516, radius: 22995894, rotationPeriod: 65418.099398 }, 0.00594377518],
  [{ planetClass: "Gas giant with ammonia based life", massEM: 108.959602, radius: 60644736, rotationPeriod: 2752085.89794 }, 1.16825104e-5],
];

describe("whose picture it is", () => {
  it("the flattening worked out from the scan is the game's", () => {
    for (const [body, seen] of SEEN) {
      expect(Math.abs(flatteningOf(body)! / seen - 1)).toBeLessThan(0.006);
      expect(flatteningOf({ ...body, rotationPeriod: -body.rotationPeriod! })).toBe(flatteningOf(body));
    }
    for (const [body, seen] of SEEN.slice(0, 3)) expect(matchGiant(seen, SEEN.map((s) => s[0]))).toEqual({ sure: body });
  });

  it("no body without a spin, a radius, a mass, or that is no gas giant", () => {
    const b = SEEN[0]![0];
    expect(flatteningOf({ ...b, rotationPeriod: 0 })).toBeNull();
    expect(flatteningOf({ ...b, radius: undefined })).toBeNull();
    expect(flatteningOf({ ...b, massEM: undefined })).toBeNull();
    expect(flatteningOf({ ...b, planetClass: "Rocky body" })).toBeNull();
  });

  it("two that spin and flatten alike are both named, and one that is a little off is none", () => {
    const [a] = SEEN[1]!;
    const twin = { ...a, rotationPeriod: a.rotationPeriod! * 1.001 };
    const e = flatteningOf(a)!;
    expect(matchGiant(e, [a, twin, SEEN[0]![0]])).toEqual({ either: [a, twin] });
    expect(matchGiant(e * 1.01, [a])).toBeNull();
  });

  const giants = (system: number, periods: number[]) =>
    periods.map((p, i) => ({ ...SEEN[1]![0], rotationPeriod: p, systemAddress: system, bodyId: i + 1 }));

  it("three that fit one system's giants name its map; two, or two systems alike, do not", () => {
    const one = giants(10, [30000, 34000, 41000, 52000]);
    const other = giants(20, [31000, 35500, 43000, 60000]);
    const seen = one.map((b) => flatteningOf(b)!);
    const index = indexGiants([...one, ...other]);
    expect(systemOfPictures(seen.slice(0, 3), index)).toBe(10);
    expect(systemOfPictures(seen.slice(0, 2), index)).toBeNull();
    expect(systemOfPictures([seen[0]!, seen[0]!, seen[0]!], index)).toBeNull();
    expect(systemOfPictures(seen, indexGiants([...one, ...giants(30, [30000, 34000, 41000, 52000])]))).toBeNull();
  });
});
