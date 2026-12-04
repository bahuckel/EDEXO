/**
 * Predicted first-discovery Wolf-Rayets across the galaxy (owner 2026-12-01, docs/plan-01122026-queue.md item 7;
 * src/server/wolfRayetList.ts): every sector's h boxel, its unknown system numbers up to the highest known, each with
 * the app's h odds.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { readFileSync } from "node:fs";
import { H_WITHIN_LY, nearestWolfRayets, parseHBoxels, predictedWolfRayets } from "../src/server/wolfRayetList.js";

const root = path.resolve(__dirname, "..");

describe("the h boxel table", () => {
  it("holds every sector's h boxel with its highest number, the known numbers and its window verdict", () => {
    const { meta, boxels } = parseHBoxels(readFileSync(path.join(root, "data", "boxel", "h-boxels.bin")));
    expect(boxels).toHaveLength(4835);
    expect(meta.unknownNumbers).toBe(148_267);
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
    // 30,614 before 2026-12-04; 54 of them were nebulae taking a system number (Dryi Aoc AA-A h60 …), now left out.
    expect(all.filter((s) => s.share >= 0.5).length).toBe(30_560);
    expect(all.every((s) => s.sub == null || ["WO", "WC", "WN", "WNC"].includes(s.sub))).toBe(true);
  });

  it("gives the nearest sectors first, measured to the sector's centre, each with its likeliest few", () => {
    const near = nearestWolfRayets(root, [0, 0, 0], 0.5, 5)!;
    expect(near.total).toBe(30_560);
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
