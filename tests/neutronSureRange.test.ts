/**
 * Supercharges planned close to their full reach (shared/jumpRange.ts LAW_MARGIN) on the drive's own law: a plan counts
 * normal jumps at the drive's most fuel each, the ship burns less and stays heavier, and a heavier ship jumps less far.
 * Flown here with what the jumps really burn, every planned supercharge still gets there.
 */
import { describe, expect, it } from "vitest";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import { dist, marginOf, type DriveLaw, type NeutronShip, type Pt } from "../src/server/neutronRouteModel.js";
import { planNeutronRoute } from "../src/server/neutronRouteSearch.js";
import { tankModel } from "../src/server/neutronSearchParts.js";
import { jumpsFrom, LAW_MARGIN, SUPERCHARGE_MARGIN } from "../src/shared/jumpRange.js";

const HULL_T = 300;
const TANK_T = 64;
const JUMP_T = 8;
/** 50 ly with a full tank, more on a lighter one; a jump burns by its length and the mass. */
const law: DriveLaw = {
  tankT: TANK_T,
  perJumpT: JUMP_T,
  rangeLy: (t) => (50 * (HULL_T + TANK_T)) / (HULL_T + t),
  fuelT: (ly, t) => JUMP_T * Math.min(1, (ly * (HULL_T + t)) / (50 * (HULL_T + TANK_T))) ** 2.45,
};
const ship: NeutronShip = { rangeLy: 50, boost: 4, jumpsPerTank: 8, jumpsNow: 8, law, fuelNowT: TANK_T };

function field(seed: number): NeutronStar[] {
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  return Array.from({ length: 70 }, (_, i) => ({ i, x: rnd() * 6000, y: (rnd() - 0.5) * 120, z: (rnd() - 0.5) * 120, scoopLs: rnd() < 0.25 ? 500 : null }));
}

describe("supercharges planned close to their reach", () => {
  it("still get there on the tank the normal jumps before them really leave", async () => {
    let close = 0;
    let after = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const stars = field(seed);
      const index = { within: (p: Pt, r: number) => stars.filter((n) => dist(n, p) <= r), nameOf: (i: number) => `N${i}` };
      const { hops } = await planNeutronRoute(index, [{ name: "A", x: 0, y: 0, z: 0 }, { name: "B", x: 6000, y: 0, z: 0 }], ship, 60);
      let tank = TANK_T;
      let normalSince = false;
      for (let k = 1; k < hops.length; k++) {
        const d = dist(hops[k - 1]!, hops[k]!);
        const h = hops[k]!;
        const reach = 4 * law.rangeLy(tank);
        if (h.boosted && h.jumps === 1) {
          expect(d, `seed ${seed}, ${h.name}`).toBeLessThanOrEqual(reach);
          if (d > reach * (1 - SUPERCHARGE_MARGIN)) close++;
          if (normalSince) after++;
        }
        if (h.boosted) tank -= law.fuelT(Math.min(d, reach) / 4, tank);
        const normal = h.jumps - h.boosted;
        // The game's jumps of one length: the least they can burn.
        for (let n = 0; n < normal; n++) tank -= law.fuelT(Math.max(0, d - (h.boosted ? reach : 0)) / normal, tank);
        if (normal) normalSince = true;
        if (h.scoopOnWay || h.refuel) tank = TANK_T;
        if (h.refuel) normalSince = false;
      }
    }
    // Both happen in these fields: hops in the last 2 % of the reach, and supercharges with normal jumps behind them.
    expect(close).toBeGreaterThan(5);
    expect(after).toBeGreaterThan(20);
  });

  it("counts what normal jumps may leave unburnt, and nothing without the drive's law", () => {
    const m = tankModel(ship);
    // Two jumps for 60 ly: 30 ly each burns far less than two full ones.
    const over = m.unspent({ jumps: 2, boosted: 0 }, 60, 8);
    expect(over).toBeCloseTo((2 * (JUMP_T - law.fuelT(30, TANK_T - 2 * JUMP_T))) / 8, 9);
    expect(m.sureRange(4, over)).toBeCloseTo(law.rangeLy((4 + over) * 8), 9);
    expect(m.sureRange(8, over)).toBe(law.rangeLy(TANK_T));
    expect(m.unspent({ jumps: 1, boosted: 1 }, 190, 8)).toBe(0);
    expect(tankModel({ ...ship, law: null }).unspent({ jumps: 2, boosted: 0 }, 60, 8)).toBe(0);
  });

  it("leaves 2 % where the range is only typed in, and where normal jumps follow the supercharge", () => {
    expect([marginOf(ship), marginOf({ law: null })]).toEqual([LAW_MARGIN, SUPERCHARGE_MARGIN]);
    expect(jumpsFrom(true, 199, 50, 4, LAW_MARGIN)).toEqual({ jumps: 1, boosted: 1 });
    expect(jumpsFrom(true, 199, 50, 4)).toEqual({ jumps: 2, boosted: 1 });
    // 196 ly and a full jump of 50: the same count with either margin.
    for (const margin of [LAW_MARGIN, SUPERCHARGE_MARGIN])
      expect([245.9, 246.1].map((ly) => jumpsFrom(true, ly, 50, 4, margin).jumps)).toEqual([2, 3]);
  });
});
