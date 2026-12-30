/**
 * The neutron plan's speed with predicted neutron stars (1.4.7, plan-1.4.6 §103: 30 s on the owner's 22,500 ly route):
 * the boxels that cannot give a star at the chance asked are not rolled, the predicted stars' grid answers as a look
 * at every star would, and the first passes' picks are kept per star and range. Each must change nothing the plan
 * gets; these check that against the plain way of working it out.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearPredictedCache,
  heightOnlyMost,
  predictNeutronsAlong,
  type BoxelFact,
} from "../src/server/predictedNeutrons.js";
import { predictedGrid } from "../src/server/starGrid.js";
import { firstPickKey, legCandidates, type Picked } from "../src/server/neutronLegCandidates.js";
import { TopByGain, type Kept, type Node } from "../src/server/neutronSearchParts.js";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";
import { SECTOR_ORIGIN } from "../src/shared/sectorName.js";

afterEach(() => clearPredictedCache());

/** mulberry32: a small seeded generator, the same numbers on every run. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type P = { x: number; y: number; z: number };
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// The real wide-window boxel of tests/fixtures/stellar-class-golden.json (as tests/predictedNeutrons.test.ts uses it).
const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "stellar-class-golden.json"), "utf8")) as {
  aged: { boxels: { kind: string; systems: { address: string; n: number; path: string; age: number }[] }[] };
};
const wide = golden.aged.boxels.find((b) => b.kind === "wide")!;
const wideFrame = boxelFrame(BigInt(wide.systems[0]!.address))!;
const wideTop = Math.max(...wide.systems.map((s) => s.n));
const wideReadings = wide.systems.filter((s) => s.path === "a").slice(0, 3).map((s) => ({ n: s.n, age: s.age }));
const wideCell = wideFrame.origin.map((o, i) =>
  Math.floor(Math.round((o - [SECTOR_ORIGIN.x, SECTOR_ORIGIN.y, SECTOR_ORIGIN.z][i]!) / wideFrame.cubeLy) / 16),
) as [number, number, number];

describe("boxels the chance asked rules out", () => {
  it("from the height alone a star's chance is at most 72 % (d) or 70 % (e)", () => {
    expect(heightOnlyMost("d")).toBe(0.72);
    expect(heightOnlyMost("e")).toBe(0.7);
  });

  it("are not rolled (their catalogue not even asked) above it; below it, and with EDDN readings, they are", async () => {
    const fact = (readings: BoxelFact["readings"]): BoxelFact => ({ code: "d", base: wideFrame.base, top: wideTop, readings, skip: new Set() });
    const o = wideFrame.origin;
    const a = { x: o[0] - 300, y: o[1] + 40, z: o[2] + 40 };
    const b = { x: o[0] + 400, y: o[1] + 40, z: o[2] + 40 };
    const along = async (readings: BoxelFact["readings"], minChance: number) => {
      clearPredictedCache();
      let asked = 0;
      const facts = { cell: (x: number, y: number, z: number) => (x === wideCell[0] && y === wideCell[1] && z === wideCell[2] ? [fact(readings)] : []) };
      const found = await predictNeutronsAlong(facts, [a, b], { reachLy: 200, minChance, catalogue: () => (asked++, new Map()) });
      return { found, asked };
    };
    const high = await along([], 0.8);
    expect(high).toEqual({ found: [], asked: 0 });
    const low = await along([], 0.5);
    expect(low.found.length).toBeGreaterThan(0);
    expect(low.asked).toBe(1);
    expect(Math.max(...low.found.map((p) => p.chance))).toBeLessThanOrEqual(heightOnlyMost("d"));
    // EDDN readings narrow the window: nearly sure calls, kept at 80 %.
    const read = await along(wideReadings, 0.8);
    expect(read.asked).toBe(1);
    expect(read.found.length).toBeGreaterThan(0);
    expect(read.found.every((p) => p.chance >= 0.8)).toBe(true);
  });
});

describe("the predicted stars' grid", () => {
  // A corridor of stars along a 6,000 ly leg, off the plane and on both sides of zero, with a dense knot.
  const r = rng(1031);
  const stars: (P & { i: number })[] = [];
  for (let i = 0; i < 3000; i++) {
    const t = r();
    stars.push({ i, x: -2500 + 6000 * t + (r() - 0.5) * 900, y: -1100 + (r() - 0.5) * 900, z: 300 - 4000 * t + (r() - 0.5) * 900 });
  }
  for (let i = 3000; i < 3400; i++) stars.push({ i, x: 100 + r() * 60, y: -1000 + r() * 60, z: -200 + r() * 60 });
  const grid = predictedGrid(stars, 80);
  const points: P[] = [
    { x: 0, y: -1100, z: 0 },
    { x: 130, y: -970, z: -170 },
    { x: -2500, y: -1100, z: 300 },
    { x: 3400, y: -1050, z: -3600 },
    { x: 20_000, y: 0, z: 20_000 },
  ];
  const radii = [50, 357.8, 715.6, 1500];

  it("finds every star within a radius, and only those, with its distance", () => {
    for (const p of points)
      for (const rad of radii) {
        const got = new Map<number, number>();
        grid.within(p, rad, (s, d) => got.set(s.i, d));
        const want = stars.filter((s) => dist(s, p) <= rad);
        expect(got.size, `${JSON.stringify(p)} r ${rad}`).toBe(want.length);
        for (const s of want) expect(got.get(s.i)).toBeCloseTo(dist(s, p), 9);
      }
  });

  it("visits the stars that gain more than the floor asks, toward the end, with their gain", () => {
    const to = { x: 3500, y: -1100, z: -3700 };
    for (const p of points.slice(0, 4))
      for (const rad of radii)
        for (const f of [-Infinity, 0, 150, 400]) {
          const got = new Map<number, { gain: number; d: number }>();
          grid.eachToward(p, rad, to, (s, gain, d) => got.set(s.i, { gain, d }), () => f);
          const left = dist(p, to);
          const want = stars.filter((s) => dist(s, p) <= rad && left - dist(s, to) > Math.max(0, f));
          expect(got.size, `${JSON.stringify(p)} r ${rad} floor ${f}`).toBe(want.length);
          for (const s of want) {
            expect(got.get(s.i)!.gain).toBeCloseTo(left - dist(s, to), 9);
            expect(got.get(s.i)!.d).toBeCloseTo(dist(s, p), 9);
          }
        }
  });

  it("with the planner's own floor (the best 32 so far, more kept close by), keeps what a look at every star keeps", () => {
    const to = { x: 3500, y: -1100, z: -3700 };
    for (const p of points.slice(0, 4))
      for (const rad of radii) {
        const near = new TopByGain<{ i: number; gain: number }>(32);
        const all = new TopByGain<{ i: number; gain: number }>(32);
        const hop = rad / 2;
        grid.eachToward(
          p,
          rad,
          to,
          (s, gain, d) => {
            all.add({ i: s.i, gain });
            if (d <= hop) near.add({ i: s.i, gain });
          },
          (n) => (n <= hop ? Math.min(near.floor(), all.floor()) : all.floor()),
        );
        const left = dist(p, to);
        const ranked = stars
          .filter((s) => dist(s, p) <= rad && left - dist(s, to) > 0)
          .sort((a, b) => dist(a, to) - dist(b, to));
        const ids = (t: TopByGain<{ i: number; gain: number }>) => t.items.map((c) => c.i).sort((a, b) => a - b);
        expect(ids(all)).toEqual(ranked.slice(0, 32).map((s) => s.i).sort((a, b) => a - b));
        expect(ids(near)).toEqual(ranked.filter((s) => dist(s, p) <= hop).slice(0, 32).map((s) => s.i).sort((a, b) => a - b));
      }
  });
});

describe("the first passes' picks, kept per star and range", () => {
  const r = rng(77);
  const stars: NeutronStar[] = [];
  for (let i = 0; i < 400; i++)
    stars.push({ i, x: r() * 3000, y: (r() - 0.5) * 300, z: (r() - 0.5) * 300, scoopLs: r() < 0.4 ? Math.round(r() * 6000) : null });
  let calls = 0;
  const index = {
    within(p: P, rad: number) {
      calls++;
      return stars.filter((s) => dist(s, p) <= rad);
    },
  };
  const to = { x: 3200, y: 0, z: 0 };
  const env = (firstLists?: Map<string, Picked>) =>
    legCandidates({ index, to, lists: new Map<string, Kept>(), firstLists, boost: 4, maxR: 60, minR: 60, bound: Infinity });
  const nodeAt = (s: NeutronStar): Node => ({
    key: `n${s.i}`,
    star: s,
    pos: s,
    g: 3,
    f: 3,
    fuel: 4,
    arrive: 4,
    prev: null,
    jumps: 1,
    boosted: 1,
    refuel: false,
    onWay: false,
  });

  it("are the picks worked out afresh, and a star's second look at the same range reads no stars", () => {
    const kept = new Map<string, Picked>();
    const cached = env(kept);
    const fresh = env();
    for (const s of stars.slice(0, 60))
      for (const range of [60, 55.5]) {
        const u = nodeAt(s);
        const left = dist(s, to);
        const reach = 4 * range * 0.98;
        const want = fresh(u, left, range, reach, true);
        const first = cached(u, left, range, reach, true);
        expect(first.stars.map((n) => n.i), `n${s.i} at ${range}`).toEqual(want.stars.map((n) => n.i));
        expect(first.anyNear).toBe(want.anyNear);
        const before = calls;
        expect(cached(u, left, range, reach, true)).toBe(first);
        expect(calls).toBe(before);
        expect(kept.get(firstPickKey(u.key, range))).toBe(first);
      }
    // One entry per star and range.
    expect(kept.size).toBe(120);
  });

  it("not kept for a leg's start (its picks add the stars a normal jump away) nor for the refining passes", () => {
    const kept = new Map<string, Picked>();
    const start = { ...nodeAt(stars[0]!), key: "start" };
    env(kept)(start, dist(stars[0]!, to), 60, 4 * 60 * 0.98, true);
    expect(kept.size).toBe(0);
    const refining = legCandidates({ index, to, lists: new Map(), firstLists: kept, boost: 4, maxR: 60, minR: 60, bound: 50 });
    refining(nodeAt(stars[1]!), dist(stars[1]!, to), 60, 4 * 60 * 0.98, true);
    expect(kept.size).toBe(0);
  });

  it("are told apart by the range: another range is another look", () => {
    expect(firstPickKey("n5", 91.5)).not.toBe(firstPickKey("n5", 91.50000001));
    expect(firstPickKey("n5", 91.5)).not.toBe(firstPickKey("n50", 91.5));
  });
});
