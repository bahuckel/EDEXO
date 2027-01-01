/** Which states the sweep over a leg goes on with (server/neutronLegBeam.ts): the ones with the fewest jumps left by its look ahead. */
import { describe, expect, it, vi } from "vitest";
import { beamLeg } from "../src/server/neutronLegBeam.js";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import { dist, MS_PER_LY, type Pt } from "../src/server/neutronRouteModel.js";
import { planLeg } from "../src/server/neutronRouteSearch.js";
import { CLOSE_READING } from "../src/server/neutronDensity.js";

const to = { x: 6000, y: 0, z: 0 };
const asked: unknown[] = [];
vi.mock("../src/server/neutronDensity.js", async (real) => ({
  ...(await real<typeof import("../src/server/neutronDensity.js")>()),
  // Stars everywhere, but by this map the half with z below 0 is 50 jumps further.
  lookAhead: async (...args: unknown[]) => {
    asked.push(args);
    return { jumpsLeft: (p: Pt) => dist(p, to) / 200 + (p.z < 0 ? 50 : 0), aim: () => to };
  },
}));

describe("the sweep's look ahead", () => {
  it("decides which states go on, for the reach and range of a tank half full", async () => {
    const stars: NeutronStar[] = [];
    for (let x = 50; x < 6000; x += 100) for (let z = -1500; z <= 1500; z += 100) stars.push({ i: stars.length, x: x + (z % 70), y: 0, z, scoopLs: 500 });
    const looks: Pt[] = [];
    const counts = { x0: 0, y0: 0, z0: 0, nx: 1, ny: 1, nz: 1, n: new Uint16Array(1) };
    const index = {
      within: (p: Pt, r: number) => (looks.push(p), stars.filter((n) => dist(n, p) <= r)),
      starCounts: async () => counts,
    };
    const ship = { rangeLy: 50, boost: 4, jumpsPerTank: 4, jumpsNow: 4, rangeByFuel: [1.2, 1.15, 1.1, 1.05, 1] };
    const start = { pos: { x: 0, y: 0, z: 0 }, star: null };
    const leg = (await beamLeg(index, start, to, ship, 4, Date.now() - 1))!;
    expect(leg.nodes.every((n) => n.pos.z >= 0)).toBe(true);
    // The first jumps look round on both sides; after them hardly any state is on the far one.
    const later = looks.filter((p) => p.x > 1000);
    expect(later.length).toBeGreaterThan(100);
    expect(later.filter((p) => p.z < 0).length / later.length).toBeLessThan(0.1);
    expect(asked).toHaveLength(1);
    const [c, from, end, reach, range] = asked[0] as [unknown, Pt, Pt, number, number];
    expect([c, from, end]).toEqual([counts, start.pos, to]);
    expect(range).toBeCloseTo(55, 6);
    expect(reach).toBeCloseTo(4 * 55 * 0.98, 6);
  });

  it("is read a second way by a plan with the time for two sweeps", async () => {
    const stars: NeutronStar[] = [];
    for (let x = 50; x < 6000; x += 100) for (let z = 0; z <= 300; z += 100) stars.push({ i: stars.length, x, y: 0, z, scoopLs: 500 });
    const index = {
      within: (p: Pt, r: number) => stars.filter((n) => dist(n, p) <= r),
      starCounts: async () => ({ x0: 0, y0: 0, z0: 0, nx: 1, ny: 1, nz: 1, n: new Uint16Array(1) }),
    };
    const ship = { rangeLy: 50, boost: 4, jumpsPerTank: 4, jumpsNow: 4 };
    const readings = async (ms: number) => {
      asked.length = 0;
      await planLeg(index, { pos: { x: 0, y: 0, z: 0 }, star: null }, to, ship, 4, ms);
      return (asked as unknown[][]).map((args) => args[6]);
    };
    expect(await readings(6000 * MS_PER_LY)).toEqual([undefined, CLOSE_READING]);
    // A re-plot in flight.
    expect(await readings(700)).toEqual([undefined]);
  });

  it("is left out on a leg that sees its end", async () => {
    asked.length = 0;
    const index = { within: () => [], starCounts: () => Promise.reject(new Error("not needed")) };
    const leg = await beamLeg(index, { pos: { x: 3000, y: 0, z: 0 }, star: null }, to, { rangeLy: 50, jumpsPerTank: 100, jumpsNow: 100 }, 100, Date.now());
    expect(leg!.nodes).toHaveLength(2);
    expect(asked).toHaveLength(0);
  });
});
