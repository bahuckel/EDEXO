/** The map of where neutron stars are many or few, and a leg's look ahead by it (server/neutronDensity.ts). */
import { describe, expect, it } from "vitest";
import { CLOSE_READING, countStar, countsWith, CUBE_LY, emptyCounts, jumpsPerLy, lookAhead, type StarCounts } from "../src/server/neutronDensity.js";

type P = { x: number; y: number; z: number };
const REACH = 200;
const RANGE = 50;
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** 12,800 ly of galaxy a side and 1,600 high, each cube with as many stars as `of` says of its middle. */
function galaxy(of: (middle: P) => number): StarCounts {
  const c = emptyCounts([{ x: 0, y: 0, z: 0 }, { x: 12_799, y: 1599, z: 12_799 }]);
  for (let x = 0; x < c.nx; x++)
    for (let y = 0; y < c.ny; y++)
      for (let z = 0; z < c.nz; z++)
        c.n[(x * c.ny + y) * c.nz + z] = of({ x: (x + 0.5) * CUBE_LY, y: (y + 0.5) * CUBE_LY, z: (z + 0.5) * CUBE_LY });
  return c;
}

describe("the stars counted in cubes", () => {
  it("puts each star in its cube, from the lowest corner, and never starts over at nought", () => {
    const stars = [{ x: -500, y: 10, z: 7 }, { x: -181, y: 10, z: 7 }, { x: -179, y: 10, z: 7 }, { x: 140, y: 400, z: 7 }];
    const c = countsWith(null, stars);
    expect([c.x0, c.y0, c.z0, c.nx, c.ny, c.nz]).toEqual([-500, 10, 7, 3, 2, 1]);
    expect([...c.n]).toEqual([2, 0, 1, 0, 0, 1]);
    for (let k = 0; k < 300; k++) countStar(c, stars[0]!);
    expect(c.n[0]).toBe(302);
    c.n[0] = 65_535;
    countStar(c, stars[0]!);
    expect(c.n[0]).toBe(65_535);
  });

  it("adds to a copy, and leaves out a star outside the box", () => {
    const base = countsWith(null, [{ x: 0, y: 0, z: 0 }, { x: 400, y: 0, z: 0 }]);
    const more = countsWith(base, [{ x: 10, y: 0, z: 0 }, { x: -10, y: 0, z: 0 }, { x: 0, y: 330, z: 0 }]);
    expect([...more.n]).toEqual([2, 1]);
    expect([...base.n]).toEqual([1, 1]);
  });

  it("is one empty cube for no stars", () => {
    expect([...countsWith(null, []).n]).toEqual([0]);
  });
});

describe("the jumps a light year costs", () => {
  it("is a normal jump's without neutron stars, and nears a supercharge's the closer they stand", () => {
    expect(jumpsPerLy(0, REACH, RANGE)).toBe(1 / RANGE);
    const costs = [1e-10, 1e-8, 1e-7, 1e-6, 1e-4].map((rho) => jumpsPerLy(rho, REACH, RANGE));
    for (let k = 1; k < costs.length; k++) expect(costs[k]!).toBeLessThan(costs[k - 1]!);
    expect(costs[0]!).toBeLessThanOrEqual(1 / RANGE);
    expect(costs[4]!).toBeGreaterThan(1 / REACH);
    expect(costs[4]!).toBeLessThan(1.02 / REACH);
  });
});

describe("a leg's look ahead", () => {
  const from = { x: 1500, y: 800, z: 6400 };
  const to = { x: 11_300, y: 800, z: 6400 };

  it("counts normal jumps through empty space, and makes for the end", async () => {
    const look = await lookAhead(galaxy(() => 0), from, to, REACH, RANGE);
    for (const p of [from, { x: 5000, y: 800, z: 4000 }, { x: 8000, y: 300, z: 9000 }])
      expect(look.jumpsLeft(p) / (dist(p, to) / RANGE)).toBeCloseTo(1, 1);
    const at = look.aim(from);
    expect(at.x - from.x).toBeGreaterThan(1300);
    expect(Math.hypot(at.y - from.y, at.z - from.z)).toBeLessThan(1.25 * CUBE_LY);
  });

  it("counts alike in every direction where the stars stand alike", async () => {
    const look = await lookAhead(galaxy(() => 20), from, to, REACH, RANGE);
    const per = jumpsPerLy(20 / CUBE_LY ** 3, REACH, RANGE);
    // Along an axis, on a slant and between the two: 26 directions from cube to cube, taken out again.
    for (const p of [from, { x: 6000, y: 800, z: 9900 }, { x: 5000, y: 700, z: 4000 }, { x: 9000, y: 900, z: 3000 }]) {
      const ratio = look.jumpsLeft(p) / (dist(p, to) * per);
      expect(ratio).toBeGreaterThan(0.97);
      expect(ratio).toBeLessThan(1.1);
    }
  });

  it("goes round a gap: fewer jumps along the way with stars, and aims into it", async () => {
    // Nothing between the two ends but a band of stars 2,500 ly to the side, and stars round both ends.
    const stars = (p: P) => (p.z > 8300 && p.z < 9500) || dist(p, from) < 1200 || dist(p, to) < 1200 || (p.z > 6400 && p.z < 9500 && (p.x < 2700 || p.x > 10_100)) ? 40 : 0;
    const look = await lookAhead(galaxy(stars), from, to, REACH, RANGE);
    const straight = dist(from, to) / RANGE;
    expect(look.jumpsLeft(from)).toBeLessThan(straight * 0.5);
    // Half way along the band there is less to go than in the gap beside it, though the end is further.
    const [band, gap] = [{ x: 6400, y: 800, z: 8900 }, { x: 6400, y: 800, z: 6400 }];
    expect(dist(band, to)).toBeGreaterThan(dist(gap, to));
    expect(look.jumpsLeft(band)).toBeLessThan(look.jumpsLeft(gap));
    expect(look.aim({ x: 2300, y: 800, z: 7000 }).z).toBeGreaterThan(7700);
  });

  it("read closely goes by a cube's own stars, and counts a thin place dearer", async () => {
    // A line of cubes with 40 stars each through empty space: read wide, the 26 round each thin it out.
    const line = galaxy((m) => (Math.abs(m.y - 800) < CUBE_LY / 2 && Math.abs(m.z - 6560) < CUBE_LY / 2 ? 40 : 0));
    const [a, b] = [{ ...from, z: 6560 }, { ...to, z: 6560 }];
    const wide = (await lookAhead(line, a, b, REACH, RANGE)).jumpsLeft(a);
    const close = (await lookAhead(line, a, b, REACH, RANGE, undefined, CLOSE_READING)).jumpsLeft(a);
    expect(close).toBeLessThan(wide);
    const thin = galaxy(() => 3);
    expect((await lookAhead(thin, a, b, REACH, RANGE, undefined, CLOSE_READING)).jumpsLeft(a)).toBeGreaterThan(
      (await lookAhead(thin, a, b, REACH, RANGE)).jumpsLeft(a),
    );
  });

  it("makes for the end itself near it, and answers off the map too", async () => {
    const look = await lookAhead(galaxy(() => 5), from, to, REACH, RANGE);
    expect(look.aim({ x: 9500, y: 800, z: 6400 })).toBe(to);
    expect(look.jumpsLeft(to)).toBe(0);
    const away = { x: -60_000, y: 0, z: 0 };
    expect(look.jumpsLeft(away)).toBeCloseTo(dist(away, to) / RANGE, 6);
    expect(Number.isFinite(look.aim(away).x)).toBe(true);
  });

  it("stops when the plan is called off", async () => {
    const gone = new AbortController();
    gone.abort();
    await expect(lookAhead(galaxy(() => 5), from, to, REACH, RANGE, gone.signal)).rejects.toMatchObject({ name: "AbortError" });
  });
});
