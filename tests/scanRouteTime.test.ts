/**
 * The scan route's minutes (owner 2026-12-19): the work times learnt from his journals, his live pace, the planetary
 * system by name, and the route flown family by family past the exact limit.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_WORK, paceOf, planetarySystemOf, stopWorkSeconds, travelSeconds, type ScanDone } from "../src/shared/scanRouteTime.js";
import { doneSinceArrival, quickMedian, workModelOf, type PaceLine } from "../src/server/scanPace.js";
import { EXACT_MAX, shortestScanRoute } from "../src/shared/scanRoute.js";
import { distLs, type Vec3 } from "../src/shared/orbitPositions.js";

const T0 = Date.parse("2026-12-19T10:00:00Z");
const at = (s: number) => T0 + s * 1000;

describe("the planetary system by name", () => {
  it("is everything before the first lone lower-case letter", () => {
    expect(planetarySystemOf("AB 1 c")).toBe("AB 1");
    expect(planetarySystemOf("2 a")).toBe("2");
    expect(planetarySystemOf("B 3 c a")).toBe("B 3");
    expect(planetarySystemOf("A")).toBe("A");
    expect(planetarySystemOf("12")).toBe("12");
    expect(planetarySystemOf("Earth")).toBe("Earth");
  });
});

describe("the work at a stop", () => {
  it("is mapping for a DSS stop, landing + each species + take-off for biology, both for both", () => {
    const m = DEFAULT_WORK;
    expect(stopWorkSeconds("dss", null, m)).toBe(m.dssS);
    expect(stopWorkSeconds("bio", 3, m)).toBe(m.landS + 3 * m.speciesS + m.liftS);
    expect(stopWorkSeconds("both", 2, m)).toBe(m.dssS + m.landS + 2 * m.speciesS + m.liftS);
    // Unknown species count: one.
    expect(stopWorkSeconds("codex", null, m)).toBe(m.landS + m.speciesS + m.liftS);
    expect(stopWorkSeconds(null, 4, m)).toBe(0);
  });
});

describe("his pace", () => {
  const pos = new Map<number, Vec3>([
    [1, { x: 0, y: 0, z: 0 }],
    [2, { x: 1000, y: 0, z: 0 }],
    [3, { x: 1000, y: 10, z: 0 }],
    [4, { x: 5000, y: 10, z: 0 }],
  ]);
  const plannedDss = (ls: number) => travelSeconds(ls) + DEFAULT_WORK.dssS;

  it("needs two finished legs", () => {
    const done: ScanDone[] = [
      { bodyId: 1, atMs: at(0), kind: "dss" },
      { bodyId: 2, atMs: at(200), kind: "dss" },
    ];
    expect(paceOf(done, (id) => pos.get(id), DEFAULT_WORK)).toBeNull();
  });

  it("is the median of actual over planned, one odd leg not deciding it", () => {
    const l12 = plannedDss(1000);
    const l23 = plannedDss(10);
    const l34 = plannedDss(4000);
    const done: ScanDone[] = [
      { bodyId: 1, atMs: at(0), kind: "dss" },
      { bodyId: 2, atMs: at(1.5 * l12), kind: "dss" },
      { bodyId: 3, atMs: at(1.5 * l12 + 1.5 * l23), kind: "dss" },
      // A long repair on the way: 10x.
      { bodyId: 4, atMs: at(1.5 * l12 + 1.5 * l23 + 10 * l34), kind: "dss" },
    ];
    const p = paceOf(done, (id) => pos.get(id), DEFAULT_WORK)!;
    expect(p.legs).toBe(3);
    expect(p.ratio).toBeCloseTo(1.5, 6);
  });

  it("counts a bio stop's species, landing and take-off as its work", () => {
    const m = DEFAULT_WORK;
    const bio = travelSeconds(10) + m.landS + 2 * m.speciesS + m.liftS;
    const done: ScanDone[] = [
      { bodyId: 1, atMs: at(0), kind: "dss" },
      { bodyId: 2, atMs: at(plannedDss(1000)), kind: "dss" },
      { bodyId: 3, atMs: at(plannedDss(1000) + bio / 2), kind: "species" },
      { bodyId: 3, atMs: at(plannedDss(1000) + bio), kind: "species" },
    ];
    expect(paceOf(done, (id) => pos.get(id), m)!.ratio).toBeCloseTo(1, 6);
  });
});

describe("work times from his journals", () => {
  const sys = "Test Sector AB-C d1-2";
  const jump: PaceLine = { event: "FSDJump", ms: at(0), addr: 7, system: sys };
  const scan = (id: number, ls: number, s: number): PaceLine => ({ event: "Scan", ms: at(s), addr: 7, bodyId: id, distLs: ls });
  const map = (id: number, name: string, s: number): PaceLine => ({ event: "SAAScanComplete", ms: at(s), addr: 7, bodyId: id, bodyName: `${sys} ${name}` });

  it("takes mapping from neighbours in one planetary system, not from a hop to another planet", () => {
    const lines: PaceLine[] = [jump, scan(1, 1000, 1), scan(2, 1002, 1), scan(3, 1003, 1), scan(9, 5000, 1)];
    let t = 10;
    for (let k = 0; k < 6; k++) {
      lines.push(map(1, "3", t), map(2, "3 a", t + 100), map(3, "3 b", t + 200));
      t += 2000;
      // A hop to another planet: its gap is no mapping case.
      lines.push(map(9, "7", t));
      t += 2000;
      lines.push({ event: "LoadGame", ms: at(t) });
      t += 10;
    }
    const m = workModelOf(lines);
    expect(m.n.dss).toBe(12);
    // 100 s gaps, minus the supercruise over 2 ls (six cases) and 1 ls (six): the quick 80 % keeps six of 2 ls and four.
    expect(m.dssS).toBe(Math.round(100 - travelSeconds(2)));
  });

  it("takes a species from Log to Analyse, landing from ApproachBody to Touchdown, take-off to supercruise", () => {
    const lines: PaceLine[] = [jump];
    let t = 10;
    for (let k = 0; k < 5; k++) {
      lines.push(
        { event: "ApproachBody", ms: at(t), addr: 7, bodyId: 4 },
        { event: "Touchdown", ms: at(t + 90), addr: 7, bodyId: 4, player: true },
        { event: "ScanOrganic", ms: at(t + 100), addr: 7, bodyId: 4, scanType: "Log", species: `S${k}` },
        { event: "ScanOrganic", ms: at(t + 200), addr: 7, bodyId: 4, scanType: "Sample", species: `S${k}` },
        { event: "ScanOrganic", ms: at(t + 340), addr: 7, bodyId: 4, scanType: "Analyse", species: `S${k}` },
        { event: "Liftoff", ms: at(t + 400), addr: 7, bodyId: 4, player: true },
        { event: "SupercruiseEntry", ms: at(t + 445), addr: 7 },
      );
      t += 1000;
    }
    const m = workModelOf(lines);
    expect([m.speciesS, m.landS, m.liftS]).toEqual([240, 90, 45]);
    expect([m.n.species, m.n.land, m.n.lift]).toEqual([5, 5, 5]);
    // Too few mapping cases: the default, marked as such.
    expect(m.dssS).toBe(DEFAULT_WORK.dssS);
    expect(m.n.dss).toBe(0);
  });

  it("keeps the default below five cases, and the quick end of the cases", () => {
    expect(workModelOf([jump]).speciesS).toBe(DEFAULT_WORK.speciesS);
    // One walk-away (3,000 s) among quick cases does not move it.
    expect(quickMedian([100, 110, 120, 130, 3000])).toBe(115);
  });

  it("knows what was done here since arriving, and nothing after a jump elsewhere", () => {
    const lines: PaceLine[] = [
      { event: "FSDJump", ms: at(0), addr: 5 },
      map(1, "1", 5),
      { event: "FSDJump", ms: at(100), addr: 7 },
      map(1, "1", 150),
      { event: "ScanOrganic", ms: at(300), addr: 7, bodyId: 2, scanType: "Analyse", species: "S" },
      { event: "ScanOrganic", ms: at(250), addr: 7, bodyId: 2, scanType: "Log", species: "S" },
    ];
    expect(doneSinceArrival(lines, 7).map((d) => [d.bodyId, d.kind])).toEqual([
      [1, "dss"],
      [2, "species"],
    ]);
    expect(doneSinceArrival([...lines, { event: "FSDJump", ms: at(400), addr: 9 }], 7)).toEqual([]);
  });
});

describe("the route family by family", () => {
  const p = (x: number, y: number): Vec3 => ({ x, y, z: 0 });

  it("past the exact limit, flies each planet with its moons in one go and is never longer than 2-opt alone", () => {
    // Five planets in a row, each with three moons a few ls round it, listed shuffled.
    const stops: { item: string; pos: Vec3; group: string }[] = [];
    for (let k = 0; k < 5; k++) {
      const c = p(1000 * (k + 1), (k % 2) * 400);
      stops.push({ item: `${k}`, pos: c, group: `${k}` });
      for (const [j, m] of ["a", "b", "c"].entries()) stops.push({ item: `${k} ${m}`, pos: p(c.x + 3 * Math.cos(j * 2), c.y + 3 * Math.sin(j * 2)), group: `${k}` });
    }
    stops.sort((a, b) => a.item.split("").reverse().join("").localeCompare(b.item.split("").reverse().join("")));
    expect(stops.length).toBeGreaterThan(EXACT_MAX);
    const r = shortestScanRoute(p(0, 0), stops);
    const groups = r.order.map((s) => s.group);
    // Each family in one run.
    const runs = groups.filter((g, i) => i === 0 || groups[i - 1] !== g);
    expect(new Set(runs).size).toBe(runs.length);
    expect(runs).toEqual(["0", "1", "2", "3", "4"]);
    // The same stops without families: no shorter.
    const plain = shortestScanRoute(p(0, 0), stops.map(({ item, pos }) => ({ item, pos })));
    expect(r.totalLs).toBeLessThanOrEqual(plain.totalLs + 1e-9);
    let len = 0;
    let from = p(0, 0);
    for (const s of r.order) {
      len += distLs(from, s.pos);
      from = s.pos;
    }
    expect(r.totalLs).toBeCloseTo(len, 9);
  });
});
