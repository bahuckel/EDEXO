/**
 * Predicted first-discovery Wolf-Rayets across the galaxy (src/server/wolfRayetList.ts): every sector's h boxel, its unknown system numbers up to the highest known, each with
 * the app's h odds.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { readFileSync } from "node:fs";
import { hExplored, hYoungGone } from "../src/shared/stellarTypes.js";
import { checkWolfRayets, H_WITHIN_LY, nearestWolfRayets, parseHBoxels, predictedWolfRayets } from "../src/server/wolfRayetList.js";

const root = path.resolve(__dirname, "..");

describe("the h boxel table", () => {
  it("holds every sector's h boxel with its highest number, the known numbers and its window verdict", () => {
    const { meta, boxels } = parseHBoxels(readFileSync(path.join(root, "data", "boxel", "h-boxels.bin")));
    expect(boxels).toHaveLength(4836);
    expect(meta.unknownNumbers).toBe(147_870);
    // Aaesoa AA-A h0 is known (Spansh: a Wolf-Rayet O star): its bit is set.
    const aaesoa = boxels.find((b) => b.sector === "Aaesoa")!;
    expect(aaesoa.base).toBe(1734887n);
    expect(aaesoa.known[0]! & 1).toBe(1);
    expect(boxels.every((b) => b.known.length === Math.ceil((b.highest + 1) / 8))).toBe(true);
  });

  it("rejects a file that is not one", () => {
    expect(() => parseHBoxels(Buffer.from("NOTAFILE0000000000000"))).toThrow("not an h-boxels file");
  });
});

describe("the predicted Wolf-Rayets", () => {
  it("lists unknown numbers only, each with its share and subtype", () => {
    const all = predictedWolfRayets(root)!;
    expect(all.length).toBeGreaterThan(50_000);
    expect(all.some((s) => s.name === "Aaesoa AA-A h0")).toBe(false);
    expect(all.every((s) => s.share >= 0.1 && s.share < 0.6)).toBe(true);
    expect(all.filter((s) => s.share >= 0.5).length).toBe(21_922);
    expect(all.every((s) => s.sub == null || ["WO", "WC", "WN", "WNC"].includes(s.sub))).toBe(true);
  });

  it("gives the nearest sectors first, measured to the sector's centre, each with its likeliest few", () => {
    const near = nearestWolfRayets(root, [0, 0, 0], 0.5, 5)!;
    expect(near.total).toBe(21_922);
    expect(near.sectors).toHaveLength(5);
    expect(near.sectors[0]!.distanceLy).toBeGreaterThan(1000);
    for (let i = 1; i < near.sectors.length; i++) expect(near.sectors[i]!.distanceLy).toBeGreaterThanOrEqual(near.sectors[i - 1]!.distanceLy);
    for (const g of near.sectors) {
      expect(g.systems.length).toBeLessThanOrEqual(4);
      expect(g.count).toBeGreaterThanOrEqual(g.systems.length);
      expect(g.systems.every((s) => s.name.startsWith(`${g.sector} AA-A h`) && s.share >= 0.5)).toBe(true);
    }
    expect(H_WITHIN_LY).toBe(1109);
  });
});

describe("numbers that are no system", () => {
  it("takes what is left of an explored sector for gaps", () => {
    // Nobody there: the game's own one in eight. Everything else logged: nearly surely a gap.
    expect(hYoungGone(0)).toBeCloseTo(0.13, 5);
    expect(hYoungGone(0.5)).toBeCloseTo(0.23, 2);
    expect(hYoungGone(1)).toBeGreaterThan(0.9);
    // The highest number is known by definition: one of a hundred known says nothing yet.
    expect(hExplored(1, 99)).toBe(0);
    expect(hExplored(100, 99)).toBe(1);
    expect(hExplored(0, 0)).toBe(0);
  });

  it("gives them a small chance in the list (Hypio Blou AA-A h: 197 of 218 logged)", () => {
    const blou = predictedWolfRayets(root)!.filter((s) => s.name.startsWith("Hypio Blou AA-A h"));
    expect(blou.length).toBeGreaterThan(10);
    expect(Math.max(...blou.map((s) => s.share))).toBeLessThan(0.25);
  });
});

describe("what the game has told him", () => {
  // Half logged and young: from its centre it is the first of the list.
  const [first, second, third] = predictedWolfRayets(root)!.filter((s) => s.name.startsWith("Schienau AA-A h") && s.share >= 0.4);
  const from = first!.centre;
  const near = (seen: { name: string; starClass: string }[], visited?: (a: number) => boolean) =>
    nearestWolfRayets(root, from, 0.4, 1, { seen, visited })!.sectors[0]!;

  it("puts a Wolf-Rayet he targeted first and drops a star that is something else, or one he has been to", () => {
    const g = near([
      { name: third!.name, starClass: "WC" },
      { name: first!.name.toUpperCase(), starClass: "O" },
    ]);
    expect(g.systems[0]).toMatchObject({ name: third!.name, seen: "WC", share: 1 });
    expect(g.systems.some((s) => s.name === first!.name)).toBe(false);
    expect(near([], (a) => a === Number(second!.address)).systems.some((s) => s.name === second!.name)).toBe(false);
  });

  it("scores the predictions he checked: only where a Wolf-Rayet was the likeliest", () => {
    const seen = [
      { name: first!.name, starClass: "O" },
      { name: second!.name, starClass: "WNC" },
      { name: second!.name, starClass: "WNC" },
      { name: "Whambeia AA-A h1", starClass: "TTS" },
      { name: "Nowhere Sector AA-A h1", starClass: "W" },
      { name: "Sol", starClass: "G" },
      // The one system known of its sector: the sector's verdict is this star's own.
      { name: "Assairts AA-A h0", starClass: "O" },
      { name: third!.name, starClass: "" },
    ];
    expect(checkWolfRayets(root, seen)).toEqual([
      { name: second!.name, starClass: "WNC", right: true },
      { name: first!.name, starClass: "O", right: false },
    ]);
  });
});
