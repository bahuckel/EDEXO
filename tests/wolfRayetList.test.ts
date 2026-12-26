/**
 * Predicted first-discovery Wolf-Rayets across the galaxy (src/server/wolfRayetList.ts): every sector's h boxel, its
 * unknown system numbers up to the highest known, each with its star and its place.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { readFileSync } from "node:fs";
import { boxelFrame, boxelKindFrom } from "../src/shared/stellarPlacement.js";
import { hExplored, hGone } from "../src/shared/stellarTypes.js";
import { hBoxels, hKindOfVerdict, hNumberKnown, parseHBoxels } from "../src/server/hBoxels.js";
import { checkWolfRayets, clearWolfRayets, nearestWolfRayets, predictedWolfRayets, prepareWolfRayets } from "../src/server/wolfRayetList.js";

const root = path.resolve(__dirname, "..");
const numberOf = (name: string) => Number(name.slice(name.lastIndexOf("h") + 1));

describe("the h boxel table", () => {
  it("holds every sector's h boxel with its highest number, the known numbers and whether it is living or dead", () => {
    const { meta, boxels } = parseHBoxels(readFileSync(path.join(root, "data", "boxel", "h-boxels.bin")));
    expect(boxels).toHaveLength(4836);
    expect(meta.unknownNumbers).toBe(147_869);
    // Aaesoa AA-A h0 is known (Spansh: a Wolf-Rayet O star): its bit is set.
    const aaesoa = boxels.find((b) => b.sector === "Aaesoa")!;
    expect(aaesoa.base).toBe(1734887n);
    expect(hNumberKnown(aaesoa, 0)).toBe(true);
    expect(hNumberKnown(aaesoa, aaesoa.highest + 1)).toBe(false);
    expect(boxels.every((b) => b.known.length === Math.ceil((b.highest + 1) / 8))).toBe(true);
    expect(boxels.filter((b) => hKindOfVerdict(b.verdict) == null).length).toBe(9);
    // The layer the galaxy's plane is in has no dead one.
    const plane = boxels.filter((b) => boxelFrame(b.base)!.origin[1] === -25);
    expect(plane.length).toBeGreaterThan(1500);
    expect(plane.some((b) => b.verdict === "dead")).toBe(false);
    expect(hBoxels(root)!.byBase.get(1734887n)!.sector).toBe("Aaesoa");
  });

  it("rejects a file that is not one", () => {
    expect(() => parseHBoxels(Buffer.from("NOTAFILE0000000000000"))).toThrow("not an h-boxels file");
  });
});

describe("the predicted Wolf-Rayets", () => {
  it("lists unknown numbers only, nearly all of them sure, each with its subtype", () => {
    const all = predictedWolfRayets(root)!;
    expect(all.length).toBeGreaterThan(12_000);
    expect(all.some((s) => s.name === "Aaesoa AA-A h0")).toBe(false);
    expect(all.every((s) => s.share >= 0.1 && s.share <= 0.99)).toBe(true);
    expect(all.filter((s) => s.share >= 0.95).length / all.length).toBeGreaterThan(0.9);
    expect(all.every((s) => s.sub === (s.birthMass < 15360 ? "WC" : "WO"))).toBe(true);
  });

  it("gives the nearest sectors first, each with its nearest few where the game has them", () => {
    const from = [3000, 0, 3000] as const;
    const near = nearestWolfRayets(root, [...from], 0.5, 5)!;
    expect(near.total).toBeGreaterThan(12_000);
    expect(near.sectors).toHaveLength(5);
    for (let i = 1; i < near.sectors.length; i++) expect(near.sectors[i]!.distanceLy).toBeGreaterThanOrEqual(near.sectors[i - 1]!.distanceLy);
    for (const g of near.sectors) {
      expect(g.systems.length).toBeLessThanOrEqual(4);
      expect(g.count).toBeGreaterThanOrEqual(g.systems.length);
      expect(g.distanceLy).toBe(g.systems[0]!.distanceLy);
      expect(g.systems.every((s) => s.name.startsWith(`${g.sector} AA-A h`) && s.share >= 0.5)).toBe(true);
      for (const s of g.systems) {
        const frame = boxelFrame(BigInt(s.address))!;
        expect(boxelKindFrom(frame, new Map([[numberOf(s.name), s.pos]])), s.name).toMatchObject({ hits: 1 });
        expect(s.distanceLy).toBe(Math.round(Math.hypot(...s.pos.map((p, i) => p - from[i]!))));
      }
    }
    // Nothing nearer is left out: every sector asked for gives the same nearest five.
    const whole = nearestWolfRayets(root, [...from], 0.5, 100_000)!;
    expect(whole.sectors.slice(0, 5)).toEqual(near.sectors);
  });
});

describe("the list made ready in slices", () => {
  it("is the same list, and leaves the event loop free while it is made", async () => {
    clearWolfRayets();
    const whole = predictedWolfRayets(root)!;
    clearWolfRayets();
    let turns = 0;
    let going = true;
    const count = () => {
      turns++;
      if (going) setImmediate(count);
    };
    setImmediate(count);
    // Two that ask at once share one pass.
    await Promise.all([prepareWolfRayets(root), prepareWolfRayets(root)]);
    going = false;
    expect(turns).toBeGreaterThan(5);
    const sliced = predictedWolfRayets(root)!;
    expect(sliced).not.toBe(whole);
    expect(sliced).toEqual(whole);
  });

  it("does not keep a pass that was cleared meanwhile", async () => {
    clearWolfRayets();
    const first = prepareWolfRayets(root);
    clearWolfRayets();
    const made = predictedWolfRayets(root);
    await first;
    expect(predictedWolfRayets(root)).toBe(made);
  });
});

describe("numbers that are no system", () => {
  it("takes what is left of an explored sector for gaps", () => {
    // Nobody there: the game's own share. Everything else logged: more and more likely a gap.
    expect(hGone(0.01, 0)).toBeCloseTo(0.01, 5);
    expect(hGone(0.01, 0.99)).toBeCloseTo(0.5, 1);
    expect(hGone(0.47, 1)).toBeGreaterThan(0.95);
    expect(hGone(0, 1)).toBe(0);
    // The highest number is known by definition: one of a hundred known says nothing yet.
    expect(hExplored(1, 99, "dead")).toBe(0);
    expect(hExplored(100, 99, "alive")).toBe(1);
    // In a dead boxel 7 % of the numbers are none: 93 known of 100 are all there are.
    expect(hExplored(94, 99, "dead")).toBe(1);
    expect(hExplored(94, 99, "alive")).toBeLessThan(0.95);
    expect(hExplored(0, 0, null)).toBe(0);
  });

  it("gives them a smaller chance in the list where a sector is nearly explored", () => {
    const boxels = hBoxels(root)!.bySector;
    const known = (sector: string) => {
      const b = boxels.get(sector.toLowerCase())!;
      let k = 0;
      for (let n = 0; n <= b.highest; n++) if (hNumberKnown(b, n)) k++;
      return { of: b.highest + 1, k };
    };
    const low = predictedWolfRayets(root)!.filter((s) => s.share < 0.7);
    expect(low.length).toBeGreaterThan(0);
    for (const s of low) {
      const { of, k } = known(s.name.slice(0, s.name.lastIndexOf(" AA-A h")));
      expect(k / of, s.name).toBeGreaterThan(0.85);
    }
  });
});

describe("what the game has told him", () => {
  const [group] = nearestWolfRayets(root, [3000, 0, 3000], 0.9, 1, { perSector: 50 })!.sectors;
  const [first, second, third] = group!.systems;
  const near = (seen: { name: string; starClass: string }[], visited?: (a: number) => boolean) =>
    nearestWolfRayets(root, first!.pos, 0.9, 1, { seen, visited })!.sectors[0]!;

  it("puts a Wolf-Rayet he targeted first and drops a star that is something else, or one he has been to", () => {
    const g = near([
      { name: third!.name, starClass: "WC" },
      { name: first!.name.toUpperCase(), starClass: "O" },
    ]);
    expect(g.systems[0]).toMatchObject({ name: third!.name, seen: "WC", share: 1 });
    expect(g.systems.some((s) => s.name === first!.name)).toBe(false);
    expect(near([], (a) => a === Number(second!.address)).systems.some((s) => s.name === second!.name)).toBe(false);
  });

  it("shows one that EDSM or Spansh has only while he has it plotted, and never counts it", () => {
    const seen = [{ name: first!.name, starClass: "WO" }];
    const at = { from: first!.pos, address: Number(first!.address) };
    const ask = (state: "known" | "none", plotted: boolean) =>
      nearestWolfRayets(root, at.from, 0.9, 1, {
        seen,
        logged: (a) => (a === first!.address ? { edsm: { state }, spansh: { state: "none" } } : undefined),
        plotted: (a) => plotted && a === at.address,
      })!;
    const free = ask("none", true);
    const taken = ask("known", true);
    const left = ask("known", false);
    expect(free.sectors[0]!.systems[0]!.name).toBe(first!.name);
    expect(taken.sectors[0]!.systems[0]!.name).toBe(first!.name);
    expect(left.sectors[0]!.systems.some((s) => s.name === first!.name)).toBe(false);
    expect(taken.sectors[0]!.count).toBe(free.sectors[0]!.count - 1);
    expect([taken.total, left.total]).toEqual([free.total - 1, free.total - 1]);
    // One the game has not named is not asked about, so an answer for it changes nothing.
    const unseen = nearestWolfRayets(root, at.from, 0.9, 1, { logged: () => ({ edsm: { state: "known" }, spansh: { state: "none" } }) })!;
    expect(unseen.total).toBe(nearestWolfRayets(root, at.from, 0.9, 1)!.total);
  });

  it("scores the predictions he checked: only the stars it calls a Wolf-Rayet", () => {
    const seen = [
      { name: first!.name, starClass: "O" },
      { name: second!.name, starClass: "WNC" },
      { name: second!.name, starClass: "WNC" },
      { name: "Whambeia AA-A h1", starClass: "TTS" },
      { name: "Nowhere Sector AA-A h1", starClass: "W" },
      { name: `${group!.sector} AA-A h999999`, starClass: "W" },
      { name: "Sol", starClass: "G" },
      { name: third!.name, starClass: "" },
      // The one system known of its sector: its place, not its star, says what the boxel is, so it counts.
      { name: "Aaesoa AA-A h0", starClass: "WO" },
    ];
    expect(checkWolfRayets(root, seen).map((c) => [c.name, c.starClass, c.right])).toEqual(
      expect.arrayContaining([
        [second!.name, "WNC", true],
        [first!.name, "O", false],
        ["Aaesoa AA-A h0", "WO", true],
      ]),
    );
    expect(checkWolfRayets(root, seen)).toHaveLength(3);
    expect(checkWolfRayets(root, seen).find((c) => c.name === second!.name)!.address).toBe(second!.address);
  });
});
