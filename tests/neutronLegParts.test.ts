/** A leg planned in parts, and its stretches made shorter (server/neutronLegParts.ts). */
import { describe, expect, it, vi } from "vitest";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import { legInParts, legLists, shorterStretches } from "../src/server/neutronLegParts.js";
import { searchLeg } from "../src/server/neutronLegSearch.js";
import { dist, jumpsFrom, ON_WAY_COST, PAST_REACH_COST, REFUEL_COST, secondStarCost, type NeutronShip } from "../src/server/neutronRouteModel.js";
import { tankModel, type Leg, type Node } from "../src/server/neutronSearchParts.js";

/** 2,400 neutron stars in a long box, two in five with a star to scoop at; `second`: those are away from arrival. */
function field(seed: number, second = false) {
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const stars: NeutronStar[] = Array.from({ length: 2400 }, (_, i) => ({
    i,
    x: rnd() * 8000,
    y: (rnd() - 0.5) * 500,
    z: (rnd() - 0.5) * 500,
    scoopLs: rnd() < 0.4 ? 500 : null,
  })).map((n) => (second && n.scoopLs != null ? { ...n, second: { ls: 450, body: "B" } } : n));
  return { within: (p: { x: number; y: number; z: number }, r: number) => stars.filter((n) => dist(n, p) <= r) };
}
const ship: NeutronShip = { rangeLy: 50, boost: 4, jumpsPerTank: 5, jumpsNow: 5 };
const from = { pos: { x: 0, y: 0, z: 0 }, star: null };
const to = { x: 8000, y: 0, z: 0 };
const jumps = (leg: Leg) => leg.nodes.reduce((sum, n) => sum + n.jumps, 0);

/** Every hop in the jumps it says, on the fuel aboard, from the start to the end. */
function expectFlyable(leg: Leg) {
  const { tank, rangeWith, burn } = tankModel(ship);
  const nodes: Node[] = leg.nodes;
  expect(nodes[0]!.pos).toEqual(from.pos);
  expect(nodes[nodes.length - 1]!.pos).toMatchObject(to);
  for (let k = 1; k < nodes.length; k++) {
    const [a, b] = [nodes[k - 1]!, nodes[k]!];
    const d = dist(a.pos, b.pos);
    const need = jumpsFrom(a.star != null, d, rangeWith(a.fuel), 4);
    expect([b.jumps, b.boosted]).toEqual([need.jumps, need.boosted]);
    if (!b.onWay) expect(b.arrive).toBeCloseTo(a.fuel - burn(need, d, a.fuel, rangeWith(a.fuel)), 6);
    expect(b.arrive).toBeGreaterThanOrEqual(0);
    expect(b.fuel).toBeCloseTo(b.refuel ? tank : b.arrive, 6);
    const extra = b.g - a.g - b.jumps - (b.refuel ? REFUEL_COST : 0) - (b.onWay ? ON_WAY_COST : 0) - (b.star ? secondStarCost(b.star) : 0);
    expect([0, PAST_REACH_COST].some((x) => Math.abs(extra - x) < 1e-6)).toBe(true);
  }
  expect(leg.g).toBe(nodes[nodes.length - 1]!.g);
  expect(leg.fuel).toBe(nodes[nodes.length - 1]!.fuel);
}

describe("a leg in parts", () => {
  it("gets there on steps the whole leg runs out of, every hop flyable", async () => {
    for (const seed of [1, 2, 3]) {
      const idx = field(seed);
      const pace = { weight: 1.2, steps: 60 };
      expect(await searchLeg(idx, from, to, ship, 5, pace.weight, pace.steps, legLists())).toBeNull();
      const leg = await legInParts(idx, from, to, ship, 5, pace);
      expectFlyable(leg!);
    }
  });

  it("is nothing where no part can get on: out of fuel, or out of time", async () => {
    expect(await legInParts({ within: () => [] }, from, to, { ...ship, jumpsNow: 0 }, 0, { weight: 1.2, steps: 60 })).toBeNull();
    expect(await legInParts(field(1), from, to, ship, 5, { weight: 1.2, steps: 60 }, Date.now() - 1)).toBeNull();
  });
});

describe("the server while a leg is planned", () => {
  it("gets its turns though every part is over in no time", async () => {
    // A clock of its own: 1 ms at each look, so a part of 60 steps is over before 15 ms are.
    let clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => ++clock);
    let turns = 0;
    let done = false;
    const others = () => void (done || (turns++, setImmediate(others)));
    try {
      setImmediate(others);
      await legInParts(field(1), from, to, ship, 5, { weight: 1.2, steps: 40 });
      done = true;
      expect(turns).toBeGreaterThan(2);
    } finally {
      done = true;
      now.mockRestore();
    }
  });
});

describe("shorter stretches", () => {
  it("take jumps out of a route and leave it flyable", async () => {
    let saved = 0;
    for (const seed of [1, 2, 3]) {
      const idx = field(seed);
      const leg = (await legInParts(idx, from, to, ship, 5, { weight: 3, steps: 60 }))!;
      const before = structuredClone(leg.nodes.map((n) => [n.key, n.g, n.fuel]));
      const better = await shorterStretches(idx, leg, to, ship, Date.now() + 500);
      expectFlyable(better);
      expect(better.g).toBeLessThanOrEqual(leg.g);
      saved += jumps(leg) - jumps(better);
      // The route it was given stays as it was.
      expect(leg.nodes.map((n) => [n.key, n.g, n.fuel])).toEqual(before);
    }
    expect(saved).toBeGreaterThan(0);
  });

  it("count what a stop away from arrival costs: no jump more for the same way", async () => {
    let shorter = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const idx = field(seed, true);
      const leg = (await legInParts(idx, from, to, ship, 5, { weight: 3, steps: 60 }))!;
      const better = await shorterStretches(idx, leg, to, ship, Date.now() + 500);
      expectFlyable(better);
      shorter += leg.g - better.g;
    }
    expect(shorter).toBeGreaterThan(0);
  });

  it("are not looked for without time", async () => {
    const idx = field(1);
    const leg = (await legInParts(idx, from, to, ship, 5, { weight: 3, steps: 60 }))!;
    const same = await shorterStretches(idx, leg, to, ship, Date.now() - 1);
    expect(same.nodes).toBe(leg.nodes);
    expect([same.g, same.fuel]).toEqual([leg.g, leg.fuel]);
  });
});
