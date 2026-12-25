/**
 * A Stars hunt counted by the star predictor where it covers the boxel (owner 2026-12-04, "Predictor first";
 * plan-1.4.5.md §4a3). The tables ranked Whambeia AA-A h first for Wolf-Rayets ("≈77") while the predictor reads its
 * known stars as young (≈0); Dryoea Flyao AA-A h, with 58 names of 50 %+ in the Wolf-Rayet list, was outside the top
 * 500. Now an h boxel's count is the sum of its unlogged numbers' own shares.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { clearHuntStarPredictor, hPredictedCount, hPredictorCovers, serialBoxelSize } from "../src/server/huntStarPredictor.js";
import { predictedWolfRayets } from "../src/server/wolfRayetList.js";
import { visitShareOf } from "../src/server/expeditionService.js";

const root = path.resolve(__dirname, "..");

describe("which targets the h odds can count", () => {
  it.each([
    [["W"], true],
    [["H"], true],
    [["N", "H"], false],
    [["TTS", "AeBe"], true],
    [["O"], true],
    [["SG"], false],
    [["W", "SG"], false],
    [[], false],
  ])("%j -> %s", (keys, yes) => {
    expect(hPredictorCovers(keys)).toBe(yes);
  });
});

describe("an h boxel's Wolf-Rayet count", () => {
  it("is the Wolf-Rayet list's sum where the list reaches (Dryoea Flyao AA-A h)", () => {
    clearHuntStarPredictor();
    const list = (predictedWolfRayets(root) ?? []).filter((s) => s.name.startsWith("Dryoea Flyao AA-A h"));
    const listSum = list.reduce((a, s) => a + s.share, 0);
    const r = hPredictedCount(root, "Dryoea Flyao AA-A h", ["W"], 255)!;
    // The list keeps shares of 10 % and more; the count adds the smaller ones too.
    expect(r.count).toBeGreaterThanOrEqual(listSum - 0.01);
    expect(r.count).toBeLessThan(listSum + 5);
  });

  it("is about none where the known stars say young (Whambeia AA-A h)", () => {
    expect(hPredictedCount(root, "Whambeia AA-A h", ["W"], 255)!.count).toBeLessThan(0.5);
  });

  it("leaves known numbers and nebulae out, and counts the numbers it ran over (the hunt's jumps)", () => {
    const all = hPredictedCount(root, "Dryoea Flyao AA-A h", ["W"], 255)!;
    const less = hPredictedCount(root, "Dryoea Flyao AA-A h", ["W"], 255, { known: new Set([0]), nebulae: new Set([1]) })!;
    expect(all.count - less.count).toBeGreaterThan(0.5);
    expect(all.numbers - less.numbers).toBe(2);
    expect(all.numbers).toBeGreaterThan(0);
  });

  it("covers only h boxels", () => {
    expect(hPredictedCount(root, "Dryoea Flyao AA-A g", ["W"], 255)).toBeNull();
    expect(hPredictedCount(root, "Dryoea Flyao AA-A h", ["SG"], 255)).toBeNull();
  });
});

describe("a boxel's size from its own known numbers (plan-1.4.5 §4h, 2026-12-04)", () => {
  it("is the serial estimate from 5 numbers known, never under the highest + 1", () => {
    expect(serialBoxelSize(111, 111)).toBe(112);
    expect(serialBoxelSize(8, 9)).toBe(9);
    expect(serialBoxelSize(872, 667)).toBe(873);
    expect(serialBoxelSize(99, 5)).toBe(119);
    expect(serialBoxelSize(177, 3)).toBeNull();
    expect(serialBoxelSize(-1, 0)).toBeNull();
  });

  it("stops the count at a boxel known to its end, not at the tables' size (Eor Auscs AA-A h, Eor Aug AA-A h)", () => {
    clearHuntStarPredictor();
    // Every number up to the highest is logged: the Wolf-Rayets the tables' 256 would add past it are not there.
    const auscs = hPredictedCount(root, "Eor Auscs AA-A h", ["W"], 255)!;
    expect(auscs.count).toBeLessThan(1);
    expect(auscs.numbers).toBeLessThanOrEqual(2);
    expect(hPredictedCount(root, "Eor Aug AA-A h", ["W"], 255)!.numbers).toBe(0);
    // Few numbers known: the tables' size still sets the end.
    expect(hPredictedCount(root, "Leami AA-A h", ["W"], 255)!.numbers).toBeGreaterThan(200);
  });
});

describe("the hunt's Visit setting (owner 2026-12-04: whole boxel or names of n % or more)", () => {
  it("counts only the names of the share or more, and fewer numbers to fly", () => {
    const all = hPredictedCount(root, "Dryoea Flyao AA-A h", ["W"], 255)!;
    const likely = hPredictedCount(root, "Dryoea Flyao AA-A h", ["W"], 255, { minShare: 0.25 })!;
    expect(likely.numbers).toBeLessThan(all.numbers);
    expect(likely.numbers).toBeGreaterThan(0);
    // The others carry about none: about the same count over far fewer numbers (that is the point).
    expect(likely.count).toBeLessThanOrEqual(all.count);
    expect(likely.count).toBeGreaterThan(0.9 * all.count);
    // Every number left carries a quarter or more.
    expect(likely.count).toBeGreaterThanOrEqual(0.25 * likely.numbers);
    // 0 is the whole boxel.
    expect(hPredictedCount(root, "Dryoea Flyao AA-A h", ["W"], 255, { minShare: 0 })).toEqual(all);
  });

  it("reads 1 % to 100 % as a share, anything else as the whole boxel", () => {
    expect(visitShareOf(0.1)).toBe(0.1);
    expect(visitShareOf("0.25")).toBe(0.25);
    expect(visitShareOf(1)).toBe(1);
    expect(visitShareOf(0)).toBe(0);
    expect(visitShareOf(0.001)).toBe(0);
    expect(visitShareOf(5)).toBe(0);
    expect(visitShareOf("x")).toBe(0);
    expect(visitShareOf(undefined)).toBe(0);
  });
});
