/** A whole leg in one sweep (server/neutronLegBeam.ts), and how planLeg goes by it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import { countsWith } from "../src/server/neutronDensity.js";
import { beamLeg } from "../src/server/neutronLegBeam.js";
import { legInParts, legLists } from "../src/server/neutronLegParts.js";
import { searchLeg } from "../src/server/neutronLegSearch.js";
import { dist, jumpsFrom, ON_WAY_COST, PAST_REACH_COST, REFUEL_COST, type NeutronShip, type Pt } from "../src/server/neutronRouteModel.js";
import { planLeg } from "../src/server/neutronRouteSearch.js";
import { tankModel, type Node } from "../src/server/neutronSearchParts.js";

function random(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const indexOf = (stars: NeutronStar[], counted = false) => ({
  within: (p: Pt, r: number) => stars.filter((n) => dist(n, p) <= r),
  ...(counted ? { starCounts: async () => countsWith(null, stars) } : {}),
});
/** So many neutron stars in a box, two in five with a star to scoop at. */
function box(seed: number, count: number, x: number, side: number): NeutronStar[] {
  const rnd = random(seed);
  return Array.from({ length: count }, (_, i) => ({
    i,
    x: rnd() * x,
    y: (rnd() - 0.5) * side,
    z: (rnd() - 0.5) * side,
    scoopLs: rnd() < 0.4 ? 500 : null,
  }));
}
const ship: NeutronShip = { rangeLy: 50, boost: 4, jumpsPerTank: 5, jumpsNow: 5 };
const start = { pos: { x: 0, y: 0, z: 0 }, star: null };
const soon = () => Date.now() + 2000;
const jumps = (leg: { nodes: Node[] }) => leg.nodes.reduce((sum, n) => sum + n.jumps, 0);

/** Every hop in the jumps it says, on the fuel aboard, from the start to the end. */
function expectFlyable(nodes: Node[], s: NeutronShip, to: Pt, keep = 0) {
  const { tank, rangeWith, burn } = tankModel(s);
  expect(nodes[0]!.pos).toEqual(start.pos);
  expect(nodes[nodes.length - 1]!.pos).toMatchObject(to);
  for (let k = 1; k < nodes.length; k++) {
    const [a, b] = [nodes[k - 1]!, nodes[k]!];
    const d = dist(a.pos, b.pos);
    const need = jumpsFrom(a.star != null, d, rangeWith(a.fuel), s.boost ?? 4);
    expect([b.jumps, b.boosted]).toEqual([need.jumps, need.boosted]);
    if (!b.onWay) expect(b.arrive).toBeCloseTo(a.fuel - burn(need, d, a.fuel, rangeWith(a.fuel)), 6);
    expect(b.arrive).toBeGreaterThanOrEqual(keep - 1e-9);
    if (b.refuel) expect(b.star?.scoopLs).toBe(500);
    if (!b.half) expect(b.fuel).toBeCloseTo(b.refuel ? tank : b.arrive, 6);
  }
}

/**
 * Straight on, neutron stars for 2,400 ly and then none for 6,000; 1,900 ly to the side a line of them the whole way. The
 * searches in parts run up the first and fly the gap on normal jumps.
 */
function gap() {
  const stars: NeutronStar[] = [];
  const put = (x: number, z: number) => stars.push({ i: stars.length, x, y: 0, z, scoopLs: 500 });
  for (let x = 100; x <= 2400; x += 90) for (const z of [-60, 0, 60]) put(x, z);
  for (let z = 150; z <= 1900; z += 90) for (const x of [100, 160, 9900, 9960]) put(x, z);
  for (let x = 100; x <= 9900; x += 90) for (const z of [1840, 1900, 1960]) put(x, z);
  return { stars, to: { x: 10_000, y: 0, z: 0 } };
}

describe("the sweep over a whole leg", () => {
  it("finds the fewest jumps there are where every way can be looked at, every hop flyable", async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const to = { x: 2500, y: 0, z: 0 };
      const idx = indexOf(box(seed, 220, 2500, 400));
      const leg = (await beamLeg(idx, start, to, ship, 5, soon()))!;
      expectFlyable(leg.nodes, ship, to);
      expect(leg.g).toBe(leg.nodes[leg.nodes.length - 1]!.g);
      expect(leg.fuel).toBe(leg.nodes[leg.nodes.length - 1]!.fuel);
      // Weight 1 with a bound looks at everything that could be cheaper: the fewest there are.
      const best = (await searchLeg(idx, start, to, ship, 5, 1, 2_000_000, legLists(), 1000))!;
      expect(leg.g, `seed ${seed}`).toBeCloseTo(best.g, 9);
    }
  });

  it("counts each hop's costs as the searches in parts do", async () => {
    const to = { x: 4000, y: 0, z: 0 };
    const leg = (await beamLeg(indexOf(box(3, 500, 4000, 500)), start, to, ship, 5, soon()))!;
    for (let k = 1; k < leg.nodes.length; k++) {
      const [a, b] = [leg.nodes[k - 1]!, leg.nodes[k]!];
      const extra = b.g - a.g - b.jumps - (b.refuel ? REFUEL_COST : 0) - (b.onWay ? ON_WAY_COST : 0);
      expect([0, PAST_REACH_COST].some((x) => Math.abs(extra - x) < 1e-6)).toBe(true);
    }
  });

  it("takes the longer way round a gap where that is fewer jumps, which the straight distance hides", async () => {
    const { stars, to } = gap();
    const idx = indexOf(stars, true);
    const leg = (await beamLeg(idx, start, to, ship, 5, soon()))!;
    expectFlyable(leg.nodes, ship, to);
    expect(Math.max(...leg.nodes.map((n) => n.pos.z))).toBeGreaterThan(1800);
    // Also at its narrowest, where only the states with the fewest jumps to go by the map go on.
    expect(jumps((await beamLeg(idx, start, to, ship, 5, Date.now() - 1))!)).toBeLessThan(jumps(leg) * 1.1);
    const parts = (await legInParts(idx, start, to, ship, 5, { weight: 1.2, steps: 1000 }))!;
    expect(jumps(leg)).toBeLessThan(jumps(parts) * 0.7);
    // Without the map it goes the same wrong way.
    expect(jumps((await beamLeg(indexOf(stars), start, to, ship, 5, soon()))!)).toBeGreaterThan(jumps(leg));
  });

  it("keeps the reserve, and leaves a jump of fuel where the next leg needs one", async () => {
    const to = { x: 2500, y: 0, z: 0 };
    const stars = box(5, 300, 2500, 400);
    const kept = { ...ship, jumpsPerTank: 10, jumpsNow: 10, reserve: 0.3 };
    expectFlyable((await beamLeg(indexOf(stars), start, to, kept, 10, soon()))!.nodes, kept, to, 3);
    const none = stars.map((n) => ({ ...n, scoopLs: null }));
    const far = { ...ship, jumpsPerTank: 40, jumpsNow: 40 };
    const dry = (await beamLeg(indexOf(none), start, to, far, 40, soon()))!;
    const used = 40 - dry.fuel;
    expect((await beamLeg(indexOf(none), start, to, far, used, soon()))!.fuel).toBeCloseTo(0, 6);
    const left = (await beamLeg(indexOf(none), start, { ...to, arriveWith: 1 }, far, used, soon()))?.fuel ?? 1;
    expect(left).toBeGreaterThanOrEqual(1);
  });

  it("is nothing where no state gets there", async () => {
    expect(await beamLeg(indexOf([]), start, { x: 500, y: 0, z: 0 }, ship, 0, soon())).toBeNull();
  });

  it("goes on past its time, only narrower", async () => {
    const to = { x: 6000, y: 0, z: 0 };
    let looks = 0;
    const idx = indexOf(box(2, 1500, 6000, 700));
    const counting = { within: (p: Pt, r: number) => (looks++, idx.within(p, r)) };
    const wide = (await beamLeg(counting, start, to, ship, 5, Date.now() + 1e9))!;
    const many = looks;
    looks = 0;
    const late = (await beamLeg(counting, start, to, ship, 5, Date.now() - 1))!;
    expectFlyable(late.nodes, ship, to);
    expect(looks).toBeLessThan(many);
    expect(late.g).toBeGreaterThanOrEqual(wide.g - 1);
  });

  it.each([true, false])("gives the server its turns, and stops when the plan is called off (map: %s)", async (counted) => {
    const to = { x: 6000, y: 0, z: 0 };
    const idx = indexOf(box(4, 900, 6000, 500), counted);
    // A clock of its own: 1 ms at each look.
    let clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => ++clock);
    try {
      const gone = new AbortController();
      let turns = 0;
      const others = () => void (++turns === 3 ? gone.abort() : setImmediate(others));
      setImmediate(others);
      await expect(beamLeg(idx, start, to, ship, 5, clock + 1e6, gone.signal)).rejects.toMatchObject({ name: "AbortError" });
      expect(turns).toBe(3);
    } finally {
      now.mockRestore();
    }
  });
});

describe("a leg planned", () => {
  afterEach(() => void vi.restoreAllMocks());
  const to = { x: 3000, y: 0, z: 0 };

  it("is never longer than by the searches in parts, and flyable", async () => {
    for (const seed of [1, 2, 3, 4]) {
      const idx = indexOf(box(seed, 260, 3000, 450));
      const planned = (await planLeg(idx, start, to, ship, 5, 600))!;
      expectFlyable(planned.nodes, ship, to);
      const parts = (await legInParts(idx, start, to, ship, 5, { weight: 1.2, steps: 3000 }))!;
      expect(planned.nodes[planned.nodes.length - 1]!.g).toBeLessThanOrEqual(parts.g + 1e-9);
    }
  });

  it("keeps the sweep's way where the searches in parts find a longer one", async () => {
    const { stars, to: end } = gap();
    const idx = indexOf(stars, true);
    const swept = (await beamLeg(idx, start, end, ship, 5, soon()))!;
    // Time enough that both are looked for.
    expect(jumps((await planLeg(idx, start, end, ship, 5, 4000))!)).toBeLessThanOrEqual(jumps(swept));
  });

  it("goes by parts alone without time for more", async () => {
    const idx = indexOf(box(1, 260, 3000, 450));
    const parts = (await legInParts(idx, start, to, ship, 5, { weight: 1.2, steps: 3000 }))!;
    const quick = (await planLeg(idx, start, to, ship, 5, 0))!;
    expect(quick.nodes.map((n) => n.key)).toEqual(parts.nodes.map((n) => n.key));
  });

  it("with half a tank asked for keeps half stops to where they save something", async () => {
    const half: NeutronShip = { ...ship, halfTank: true, jumpsPerTank: 8, jumpsNow: 8, rangeByFuel: [1.3, 1.25, 1.2, 1.15, 1.1, 1.07, 1.04, 1.02, 1] };
    const idx = indexOf(box(7, 400, 3000, 450));
    const full = (await planLeg(idx, start, to, { ...half, halfTank: false }, 8, 600))!;
    const some = (await planLeg(idx, start, to, half, 8, 600))!;
    expectFlyable(some.nodes, half, to);
    expect(jumps(some)).toBeLessThanOrEqual(jumps(full));
  });
});
