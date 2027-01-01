/**
 * The neutron route planner (plan 8.3/8.4) on a made-up galaxy: neutron stars on a line, some with a scoopable star,
 * a ship whose range and tank are known. Supercharged hops, refuel stops before the tank runs dry, the plain plot
 * where no neutron star helps, waypoints in order or optimised, and the FSD's wear from the journal.
 */
import { describe, expect, it } from "vitest";
import { optimiseOrder, planLeg, planNeutronRoute, rangeAt, replayOnLaw } from "../src/server/neutronRoute.js";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import {
  DEFAULT_WEAR,
  DEFAULT_WEAR_MK2,
  DEFAULT_WEAR_SCO,
  fsdWearAfmu,
  fsdWearEstimate,
  fsdWearJump,
  fsdWearLoadout,
  fsdWearRepair,
  hydrateFsdWear,
  newFsdWear,
  superchargeFor,
  superchargeForShip,
} from "../src/shared/fsdWear.js";
import { parseLivePlan } from "../src/server/neutronLive.js";

/** Neutron stars every `step` ly along +x from x0 to x1; every `scoopEvery`-th has a scoopable star. */
function line(x0: number, x1: number, step: number, scoopEvery = 0) {
  const stars: NeutronStar[] = [];
  for (let x = x0, i = 0; x <= x1; x += step, i++)
    stars.push({ i, x, y: 0, z: 0, scoopLs: scoopEvery && i % scoopEvery === 0 ? 500 : null });
  return {
    stars,
    within: (p: { x: number; y: number; z: number }, r: number) =>
      stars.filter((s) => Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) <= r),
    nameOf: (i: number) => `N${i}`,
  };
}
const A = { name: "A", x: 0, y: 0, z: 0 };

describe("neutron route", () => {
  it("supercharges from neutron star to neutron star, four times the range a jump", async () => {
    // Range 51.1: a supercharge is planned to 200.3 ly (4 × 51.1 less the 2 % margin); neutron stars every 200 ly
    // from 50 to 1,850, the end at 2,050.
    const idx = line(50, 1850, 200);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 2050, y: 0, z: 0 }], {
      rangeLy: 51.1,
      jumpsPerTank: 100,
      jumpsNow: 100,
    });
    expect(r.plainJumps).toBe(42); // 2,050 ly at 51.1: 40.1 full jumps, two more from star to star
    // 1 normal jump to the first, 9 supercharges along, 1 to the end.
    expect(r.boosted).toBe(10);
    expect(r.jumps).toBe(11);
    expect(r.hops.at(-1)!.name).toBe("B");
    expect(r.unsafeLegs).toEqual([]);
  });

  it("keeps the neutron stars in a supercharge's reach when it looks further out (a 905 ly hop, 2026-10-28)", async () => {
    // A Caspian: 95 ly, ×6 less 2 % = 558.6 ly a supercharge. One neutron star in reach every 550 ly, and a crowd further out
    // (gain ~900 ly each) that filled the 32 neighbours once the search widened: hops of 1 supercharge + 4 jumps.
    const chain = line(0, 5500, 550).stars;
    const crowd: NeutronStar[] = [];
    for (let k = 0; k < 40; k++)
      for (let x = 900; x < 5500; x += 550)
        crowd.push({ i: 1000 + crowd.length, x: x + (k % 5), y: 20 + k, z: 0, scoopLs: null });
    const stars = [...chain, ...crowd];
    const idx = {
      stars,
      within: (p: { x: number; y: number; z: number }, r: number) =>
        stars.filter((s) => Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) <= r),
      nameOf: (i: number) => `N${i}`,
    };
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 5600, y: 0, z: 0 }], {
      rangeLy: 95,
      boost: 6,
      jumpsPerTank: 100,
      jumpsNow: 100,
    });
    const overReach = r.hops.filter((h) => h.kind === "neutron" && h.boosted && h.jumps > 1);
    expect(overReach).toEqual([]);
    expect(r.jumps).toBeLessThanOrEqual(11); // a supercharge a neutron star along the chain, then the end
  });

  it("gives the destination its address when the stop came with one (its worth in the drawer, 2026-10-31)", async () => {
    const idx = line(50, 1850, 200);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 2050, y: 0, z: 0, address: 123456789 }], {
      rangeLy: 51.1,
      jumpsPerTank: 100,
      jumpsNow: 100,
    });
    expect(r.hops.at(-1)).toMatchObject({ name: "B", address: 123456789 });
  });

  it("reads the range by the fuel aboard between its entries", () => {
    const ship = { rangeLy: 50, rangeByFuel: [1.2, 1.1, 1] };
    expect(rangeAt(ship, 6, 6)).toBeCloseTo(50);
    expect(rangeAt(ship, 3, 6)).toBeCloseTo(55);
    expect(rangeAt(ship, 0, 6)).toBeCloseTo(60);
    expect(rangeAt(ship, 9, 6)).toBeCloseTo(50);
    expect(rangeAt({ rangeLy: 50 }, 1, 6)).toBe(50);
  });

  it("jumps further on a lighter tank, and scoops to half where that is what reaches (Spansh's way, 2026-10-28)", async () => {
    // Range 50 full (a supercharge 200 ly), 55 on half a tank or less (220 ly); neutron stars every 210 ly, each
    // with a scoopable star. Full tank: every hop is a supercharge and a normal jump. Lighter: one supercharge.
    const idx = line(0, 2100, 210, 1);
    const ship = { rangeLy: 50, jumpsPerTank: 6, jumpsNow: 3, halfTank: true };
    const byFuel = [1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.08, 1.06, 1.04, 1.02, 1, 1, 1, 1, 1, 1];
    const B = { name: "B", x: 2150, y: 0, z: 0 };
    const fixed = await planNeutronRoute(idx, [A, B], ship);
    const lighter = await planNeutronRoute(idx, [A, B], { ...ship, rangeByFuel: byFuel });
    expect(lighter.jumps).toBeLessThan(fixed.jumps);
    expect(lighter.hops.filter((h) => h.kind === "neutron" && h.jumps > 1)).toEqual([]);
    // Every refuel it makes is to half: a full tank would not reach the next neutron star in one supercharge.
    const refuels = lighter.hops.filter((h) => h.refuel);
    expect(refuels.length).toBeGreaterThan(0);
    expect(refuels.every((h) => h.refuelHalf)).toBe(true);
  });

  it("never plans more jumps with half tanks allowed than without (2026-10-28 test round: 94 for 93)", async () => {
    // Neutron stars every 205 ly, a scoopable star on every third: half a tank sometimes reaches, sometimes not.
    const idx = line(0, 4100, 205, 3);
    const byFuel = [1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.08, 1.06, 1.04, 1.02, 1, 1, 1, 1, 1, 1];
    const ship = { rangeLy: 50, jumpsPerTank: 5, jumpsNow: 5, rangeByFuel: byFuel };
    const B = { name: "B", x: 4150, y: 0, z: 0 };
    const full = await planNeutronRoute(idx, [A, B], ship, 200);
    const half = await planNeutronRoute(idx, [A, B], { ...ship, halfTank: true }, 200);
    expect(half.jumps).toBeLessThanOrEqual(full.jumps);
  });

  it("says each hop's range, so a hop past the full tank's ×4 reads as the lighter tank's (2026-10-28 test round)", async () => {
    const idx = line(0, 2100, 210, 1);
    const byFuel = [1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.1, 1.08, 1.06, 1.04, 1.02, 1, 1, 1, 1, 1, 1];
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 2150, y: 0, z: 0 }], {
      rangeLy: 50,
      jumpsPerTank: 6,
      jumpsNow: 3,
      halfTank: true,
      rangeByFuel: byFuel,
    });
    const single = r.hops.filter((h) => h.boosted && h.jumps === 1);
    expect(single.some((h) => h.distanceLy > 200)).toBe(true); // past 50 ly × 4
    for (const h of single) {
      expect(h.rangeLy).toBeGreaterThanOrEqual(50);
      // Within the range it says it was planned with, give or take the rounding to whole light years.
      expect(h.distanceLy).toBeLessThanOrEqual(h.rangeLy! * 4 + 0.5);
    }
  });

  it("goes by a neutron star with a scoopable star before the tank runs dry, and says to scoop there", async () => {
    // Tank: 3 jumps. Every third neutron star has a scoopable star.
    const idx = line(50, 1850, 200, 3);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 2050, y: 0, z: 0 }], {
      rangeLy: 50,
      jumpsPerTank: 3,
      jumpsNow: 3,
    });
    expect(r.unsafeLegs).toEqual([]);
    expect(r.refuels).toBeGreaterThan(0);
    for (const h of r.hops) expect(h.jumpsLeft).toBeGreaterThanOrEqual(0);
    for (const h of r.hops.filter((x) => x.refuel)) expect(h.scoopLs).toBe(500);
  });

  it("supercharges at the start when the ship sits at a neutron star (review 1.2.16)", async () => {
    // The start is the first neutron star itself: its first jump reaches 200 ly (51.1 × 4 less 2 %), not 51.
    const idx = line(0, 1800, 200);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 2000, y: 0, z: 0 }], {
      rangeLy: 51.1,
      jumpsPerTank: 100,
      jumpsNow: 100,
    });
    expect(r.hops[1]!.boosted).toBe(1);
    expect(r.boosted).toBe(10);
    expect(r.jumps).toBe(10);
  });

  it("takes the neutron star next to the start, though it brings the end no nearer (a guild mate, 2026-11-08)", async () => {
    // One 5 ly behind the start, then one every 200 ly: the gain rule alone went 4 normal jumps to the one at 195.
    const idx = line(-5, 1795, 200);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 1995, y: 0, z: 0 }], {
      rangeLy: 51.1,
      jumpsPerTank: 100,
      jumpsNow: 100,
    });
    expect(r.hops[1]).toMatchObject({ name: "N0", jumps: 1, boosted: 0 });
    // 1 jump to it, then 10 supercharges.
    expect(r.jumps).toBe(11);
  });

  it("goes back to a refuel stop from a neutron star with one jump of fuel left (a refuel missed, 2026-11-08)", async () => {
    // Neutron stars every 200 ly, every third scoopable (0, 600, 1200 ...); the ship sits at the one at 800 with fuel
    // for one supercharge. Forward it would arrive dry at 1000, or need two jumps to reach 1200: only 600 behind works.
    const idx = line(0, 1800, 200, 3);
    const r = await planNeutronRoute(idx, [{ name: "N4", x: 800, y: 0, z: 0 }, { name: "B", x: 2000, y: 0, z: 0 }], {
      rangeLy: 51.1,
      jumpsPerTank: 3,
      jumpsNow: 1,
    });
    expect(r.unsafeLegs).toEqual([]);
    expect(r.hops[1]).toMatchObject({ name: "N3", jumps: 1, boosted: 1, refuel: true });
  });

  it("says the fuel it plans aboard at each stop, on arrival and on leaving (plan 1.3.4 S-9)", async () => {
    // Tank: 3 jumps, counted in whole jumps (no drive law): each hop burns its jumps, a refuel fills the tank.
    const idx = line(50, 1850, 200, 3);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 2050, y: 0, z: 0 }], {
      rangeLy: 50,
      jumpsPerTank: 3,
      jumpsNow: 2,
    });
    expect(r.hops[0]).toMatchObject({ fuelArrive: 2, fuelLeave: 2 });
    for (let i = 1; i < r.hops.length; i++) {
      const h = r.hops[i]!;
      if (!h.scoopOnWay) expect(h.fuelArrive).toBe(r.hops[i - 1]!.fuelLeave! - h.jumps);
      expect(h.fuelLeave).toBe(h.refuel ? 3 : h.fuelArrive);
    }
  });

  it("scoops at the start when it is a neutron star with its own scoopable star and the tank is low (plan 1.3.4 S-9)", async () => {
    // The ship sits at the first neutron star, scoopable, with no jump of fuel: a re-plot made on a refuel stop.
    const idx = line(0, 1850, 200, 3);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 2050, y: 0, z: 0 }], {
      rangeLy: 50,
      jumpsPerTank: 3,
      jumpsNow: 0,
    });
    expect(r.unsafeLegs).toEqual([]);
    expect(r.hops[0]).toMatchObject({ refuel: true, scoopLs: 500, fuelArrive: 0, fuelLeave: 3, jumpsLeft: 3 });
    expect(r.hops[1]!.boosted).toBe(1);
  });

  it("keeps the reserve asked for: no hop arrives under it, and it scoops sooner for it (plan 1.3.4 S-7)", async () => {
    // Every neutron star scoopable, hops of a supercharge and a jump (2 jumps of fuel), a 6-jump tank: the fast plan
    // arrives at its refuels with nothing left, a 30 % reserve (1.8 jumps) every second hop with 2.
    const idx = line(50, 1850, 200, 1);
    const ship = { rangeLy: 50, jumpsPerTank: 6, jumpsNow: 6 };
    const fast = await planNeutronRoute(idx, [A, { name: "B", x: 2050, y: 0, z: 0 }], ship);
    const calm = await planNeutronRoute(idx, [A, { name: "B", x: 2050, y: 0, z: 0 }], { ...ship, reserve: 0.3 });
    expect(Math.min(...fast.hops.slice(1).map((h) => h.fuelArrive!))).toBe(0);
    for (const h of calm.hops.slice(1)) expect(h.fuelArrive).toBeGreaterThanOrEqual(1.8);
    expect(calm.refuels).toBeGreaterThan(fast.refuels);
    expect(calm.reserveDropped).toBeUndefined();
    // No reserve is the plan as before, hop for hop.
    expect(await planNeutronRoute(idx, [A, { name: "B", x: 2050, y: 0, z: 0 }], { ...ship, reserve: 0 })).toEqual(fast);
  });

  it("plans without the reserve where no way keeps it, and says on which leg (plan 1.3.4 S-7)", async () => {
    // One jump of fuel aboard, the end one jump away, half a tank asked for: that jump arrives empty, and nothing on
    // the way can be scooped. The plan without the reserve, and the leg named.
    const idx = line(100_000, 100_000, 1);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 40, y: 0, z: 0 }], {
      rangeLy: 50,
      jumpsPerTank: 3,
      jumpsNow: 1,
      reserve: 0.5,
    });
    expect(r.reserveDropped).toEqual([1]);
    expect(r.unsafeLegs).toEqual([]);
  });

  it("never plans to scoop on the way with an empty tank (review 1.2.16)", async () => {
    // Nothing aboard and no neutron star near: the only way is the plain plot, flagged unsafe.
    const idx = line(100_000, 100_000, 1);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 1000, y: 0, z: 0 }], {
      rangeLy: 50,
      jumpsPerTank: 5,
      jumpsNow: 0,
    });
    expect(r.unsafeLegs).toEqual([1]);
    // 20 jumps on a tank of 5: scooped on the way, so about full after (not 0).
    expect(r.hops[1]).toMatchObject({ scoopOnWay: true, jumpsLeft: 4 });
  });

  it("counts the way with almost nothing aboard as it is flown once scooped, not at the last drops' range", async () => {
    // 50 ly with a full tank; under a jump's fuel (4 t) the drive reaches as far as what is left takes it.
    const law = {
      tankT: 32,
      perJumpT: 4,
      rangeLy: (t: number) => ((50 * 332) / (300 + t)) * Math.min(1, t / 4) ** (1 / 2.45),
      fuelT: (ly: number, t: number) => 4 * Math.min(1, (ly * (300 + t)) / (50 * 332)) ** 2.45,
    };
    const plan = (fuelNowT: number, starAt = 100_000) =>
      planNeutronRoute(line(starAt, starAt, 1), [A, { name: "B", x: 1000, y: 0, z: 0 }], {
        rangeLy: 50, jumpsPerTank: 8, jumpsNow: Math.floor(fuelNowT / 4), fuelNowT, law, fsdHealth: 0.004, wearPerBoost: 0.01,
      });
    const jumps = async (fuelNowT: number, starAt?: number) => (await plan(fuelNowT, starAt)).jumps;
    const full = await jumps(32);
    expect(full).toBe(21);
    expect([await jumps(2), await jumps(0.2), await jumps(0)]).toEqual([full, full, full]);
    // At a neutron star: the supercharge and the rest, and the drive's health stops at nothing.
    expect(await jumps(0, 0)).toBe(await jumps(32, 0));
    expect((await plan(0, 0)).hops[1]).toMatchObject({ boosted: 1, scoopOnWay: true, fsdHealth: 0 });
  });

  it("takes the plain plot where no neutron star helps", async () => {
    const idx = line(100_000, 100_000, 1);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 1000, y: 0, z: 0 }], {
      rangeLy: 50,
      jumpsPerTank: 100,
      jumpsNow: 100,
    });
    expect(r.boosted).toBe(0);
    expect(r.jumps).toBe(21); // 20 full jumps, one more from star to star
  });

  it("chains the stops in order, and wears the FSD a supercharge at a time", async () => {
    const idx = line(50, 3850, 200);
    const r = await planNeutronRoute(
      idx,
      [A, { name: "B", x: 2050, y: 0, z: 0 }, { name: "C", x: 4050, y: 0, z: 0 }],
      { rangeLy: 50, jumpsPerTank: 100, jumpsNow: 100, fsdHealth: 0.9, wearPerBoost: 0.01 },
    );
    expect(r.hops.filter((h) => h.kind === "waypoint").map((h) => h.name)).toEqual(["B", "C"]);
    // 0.9 less 1 % a supercharge: under 80 % after the 11th.
    const at = r.repairBefore!;
    expect(r.hops[at]!.fsdHealth!).toBeLessThan(0.8);
    expect(r.hops.slice(0, at).every((h) => h.fsdHealth == null || h.fsdHealth >= 0.8)).toBe(true);
  });

  it("optimises the order of the stops between the first and the last", () => {
    const pts = [
      { name: "start", x: 0, y: 0, z: 0 },
      { name: "far", x: 300, y: 0, z: 0 },
      { name: "near", x: 100, y: 0, z: 0 },
      { name: "end", x: 400, y: 0, z: 0 },
    ];
    expect(optimiseOrder(pts).map((p) => p.name)).toEqual(["start", "near", "far", "end"]);
  });

  // The time after the first route goes to a shorter one (tests/neutronLegParts.test.ts), never to a longer.
  it("finds the fewest jumps at once, and no more with time to look on", async () => {
    const field = (seed: number) => {
      let s = seed >>> 0;
      const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
      const stars: NeutronStar[] = Array.from({ length: 1500 }, (_, i) => ({
        i,
        x: rnd() * 4000,
        y: (rnd() - 0.5) * 600,
        z: (rnd() - 0.5) * 600,
        scoopLs: rnd() < 0.4 ? 500 : null,
      }));
      return {
        within: (p: { x: number; y: number; z: number }, r: number) =>
          stars.filter((n) => Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z) <= r),
      };
    };
    const ship = { rangeLy: 50, boost: 4, jumpsPerTank: 6, jumpsNow: 6 };
    const from = { pos: { x: 0, y: 0, z: 0 }, star: null };
    const to = { x: 4000, y: 0, z: 0 };
    const jumps = (leg: { nodes: { jumps: number }[] } | null) => leg!.nodes.reduce((a, n) => a + n.jumps, 0);
    for (const seed of [1, 5, 8]) {
      // 26 is the fewest any search has found in these fields.
      expect(jumps(await planLeg(field(seed), from, to, ship, 6, 0))).toBe(26);
      expect(jumps(await planLeg(field(seed), from, to, ship, 6, 500))).toBe(26);
    }
  });
});

describe("FSD wear from the journal", () => {
  const loadout = (health: number, ship = 7, item = "int_hyperdrive_size5_class5", type = "asp") => ({
    event: "Loadout",
    ShipID: ship,
    Ship: type,
    Modules: [{ Item: item, Health: health }],
  });
  const boost = (st: ReturnType<typeof newFsdWear>, n: number) => {
    for (let i = 0; i < n; i++) fsdWearJump(st, { event: "FSDJump", BoostUsed: 4 });
  };

  it("takes health from Loadout, counts supercharges since, and learns the wear once there are enough", () => {
    const st = newFsdWear();
    fsdWearLoadout(st, loadout(1));
    boost(st, 2);
    fsdWearJump(st, { event: "FSDJump", BoostUsed: 2 }); // synthesis: no wear
    expect(fsdWearEstimate(st)).toMatchObject({ boostsSince: 2, wearIsDefault: true, wearFrom: "default" });
    expect(fsdWearEstimate(st).health).toBeCloseTo(1 - 2 * DEFAULT_WEAR, 6);
    fsdWearLoadout(st, loadout(0.98));
    // Two measured: not yet this ship's own.
    expect(fsdWearEstimate(st).wearFrom).toBe("default");
    boost(st, 2);
    fsdWearLoadout(st, loadout(0.96));
    // Four supercharges, 4 % lost: 1 % each, learned.
    const e = fsdWearEstimate(st);
    expect(e).toMatchObject({ wearIsDefault: false, wearFrom: "ship", boostFactor: 4 });
    expect(e.wearPerBoost).toBeCloseTo(0.01, 6);
    expect(e.health).toBeCloseTo(0.96, 6);
  });

  it("keeps each ship's wear apart: a Caspian learns its own, and supercharges six times", () => {
    const st = newFsdWear();
    const mk2 = "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii";
    fsdWearLoadout(st, loadout(1));
    boost(st, 4);
    fsdWearLoadout(st, loadout(0.96));
    // Another ship: the Asp's 1 % is not its own, and its supercharges do not wear the Asp.
    fsdWearLoadout(st, loadout(1, 9, mk2, "explorer_nx"));
    expect(fsdWearEstimate(st)).toMatchObject({ wearFrom: "default", boostFactor: 6, ship: "explorer_nx" });
    boost(st, 5);
    fsdWearLoadout(st, loadout(0.98, 9, mk2, "explorer_nx"));
    expect(fsdWearEstimate(st).wearPerBoost).toBeCloseTo(0.004, 6);
    fsdWearLoadout(st, loadout(0.96));
    expect(fsdWearEstimate(st)).toMatchObject({ wearFrom: "ship", health: 0.96, boostFactor: 4 });
    expect(fsdWearEstimate(st).wearPerBoost).toBeCloseTo(0.01, 6);
  });

  /*
    Owner, 2026-10-15: "detects ship from LoadGame Ship ... auto pick 4x, if ship is not recognized (game update) keep at
    4x but remember the option". Since 2026-10-20 the drive decides: the Mk II SCO is sold on its own, and the Anaconda
    Mk II (4.4.2.0) has a size 8 slot. The ship type only while no drive is known.
  */
  it("picks the supercharge from the ship type: ×6 the Caspian, ×4 every other ship, unknown for a new type", () => {
    expect(superchargeForShip("Mandalay")).toBe(4);
    expect(superchargeForShip("PantherMkII")).toBe(4);
    expect(superchargeForShip("AnacondaMkII")).toBe(4);
    expect(superchargeForShip("Explorer_NX")).toBe(6);
    expect(superchargeForShip("NewShip_2027")).toBeNull();
    expect(superchargeForShip(null)).toBeNull();
  });

  it("the drive decides over the ship type: ×6 with the Mk II SCO in any ship, ×4 with any other drive", () => {
    const mk2 = "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii";
    expect(superchargeFor("anacondamkii", mk2)).toBe(6);
    expect(superchargeFor("newship_2027", mk2)).toBe(6);
    // A Caspian refitted with an ordinary size 8 drive supercharges like any other ship.
    expect(superchargeFor("explorer_nx", "int_hyperdrive_size8_class3")).toBe(4);
    expect(superchargeFor("newship_2027", "int_hyperdrive_overcharge_size7_class5")).toBe(4);
    // No drive known: the ship type, else nothing.
    expect(superchargeFor("explorer_nx", null)).toBe(6);
    expect(superchargeFor("newship_2027", null)).toBeNull();

    const st = newFsdWear();
    fsdWearLoadout(st, loadout(1, 3, "int_hyperdrive_size5_class5", "mandalay"));
    expect(fsdWearEstimate(st)).toMatchObject({ boostFactor: 4, shipKnown: true, ship: "mandalay" });
    fsdWearLoadout(st, loadout(1, 4, mk2, "anacondamkii"));
    expect(fsdWearEstimate(st)).toMatchObject({ boostFactor: 6, shipKnown: true, ship: "anacondamkii" });
    // A new type with an ordinary drive is known by its drive now: ×4, not the commander's remembered pick.
    fsdWearLoadout(st, loadout(1, 5, "int_hyperdrive_size7_class5", "newship_2027"));
    expect(fsdWearEstimate(st)).toMatchObject({ boostFactor: 4, shipKnown: true });
    // A Loadout with no drive in it and a type the app does not know: neither says.
    fsdWearLoadout(st, { event: "Loadout", ShipID: 6, Ship: "newship_2028", Modules: [] });
    expect(fsdWearEstimate(st)).toMatchObject({ boostFactor: 4, shipKnown: false });
  });

  it("a flown plan keeps the supercharge it was planned with", () => {
    const targets = [{ name: "B", x: 1, y: 0, z: 0 }];
    expect(parseLivePlan({ targets, rangeLy: 60, boost: 6 })?.boost).toBe(6);
    expect(parseLivePlan({ targets, rangeLy: 60, boost: 5 })?.boost).toBeUndefined();
    expect(parseLivePlan({ targets, rangeLy: 60 })?.boost).toBeUndefined();
  });

  it("lends a drive's wear to another ship with the same drive, and forgets it when the drive changes", () => {
    const st = newFsdWear();
    fsdWearLoadout(st, loadout(1));
    boost(st, 4);
    fsdWearLoadout(st, loadout(0.96));
    fsdWearLoadout(st, loadout(1, 8));
    expect(fsdWearEstimate(st)).toMatchObject({ wearFrom: "drive" });
    fsdWearLoadout(st, loadout(1, 7, "int_hyperdrive_overcharge_size5_class5"));
    expect(fsdWearEstimate(st).wearFrom).toBe("default");
  });

  it("is full again after a repair of the drive, and does not learn across one", () => {
    const st = newFsdWear();
    fsdWearLoadout(st, loadout(0.85));
    boost(st, 3);
    fsdWearRepair(st, { event: "Repair", Items: ["int_hyperdrive_size5_class5"] });
    expect(fsdWearEstimate(st).health).toBe(1);
    fsdWearRepair(st, { event: "Repair", Items: ["hpt_pulselaser_fixed_small"] });
    fsdWearLoadout(st, loadout(1));
    expect(st.ships["7"]!.boosts).toBe(0);
  });

  it("reads an AFMU repair of the drive as a health reading, and learns from there (2026-12-04)", () => {
    const st = newFsdWear();
    const sco = "int_hyperdrive_overcharge_size5_class5";
    fsdWearLoadout(st, loadout(0.97, 12, sco, "mandalay"));
    boost(st, 3);
    // Mended mid-way: the old reading and the three supercharges before say nothing about the wear any more.
    fsdWearAfmu(st, { event: "AfmuRepairs", Module: "$int_hyperdrive_overcharge_size5_class5_name;", Health: 1, FullyRepaired: true });
    expect(fsdWearEstimate(st).health).toBe(1);
    boost(st, 4);
    fsdWearLoadout(st, loadout(0.968, 12, sco, "mandalay"));
    const e = fsdWearEstimate(st);
    expect(e.wearFrom).toBe("ship");
    expect(e.wearPerBoost).toBeCloseTo(0.008, 6);
    // Another module mended: nothing changes.
    fsdWearAfmu(st, { event: "AfmuRepairs", Module: "$int_powerdistributor_size5_class5_name;", Health: 1 });
    expect(fsdWearEstimate(st).health).toBeCloseTo(0.968, 6);
  });

  it("starts an SCO drive from the SCO's wear and the Mk II from its own, and says the Mk II's is one reading", () => {
    const st = newFsdWear();
    fsdWearLoadout(st, loadout(1, 12, "int_hyperdrive_overcharge_size5_class5", "mandalay"));
    expect(fsdWearEstimate(st)).toMatchObject({ wearPerBoost: DEFAULT_WEAR_SCO, wearFrom: "default" });
    expect(fsdWearEstimate(st).wearMk2Default).toBeUndefined();
    fsdWearLoadout(st, loadout(1, 17, "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii", "explorer_nx"));
    expect(fsdWearEstimate(st)).toMatchObject({ wearPerBoost: DEFAULT_WEAR_MK2, wearMk2Default: true, boostFactor: 6 });
    // His case (2026-12-04): 41 supercharges from full read 0.980744, not the 67 % the Mk I SCO figure gave.
    boost(st, 41);
    expect(fsdWearEstimate(st).health).toBeCloseTo(0.9807, 3);
    fsdWearRepair(st, { event: "RepairAll" });
    fsdWearLoadout(st, loadout(1, 17, "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii", "explorer_nx"));
    boost(st, 3);
    fsdWearLoadout(st, loadout(0.985, 17, "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii", "explorer_nx"));
    expect(fsdWearEstimate(st)).toMatchObject({ wearFrom: "ship" });
    expect(fsdWearEstimate(st).wearMk2Default).toBeUndefined();
    expect(fsdWearEstimate(st).wearPerBoost).toBeCloseTo(0.005, 6);
  });

  it("counts a repair of module wear as a repair of the drive", () => {
    const st = newFsdWear();
    fsdWearLoadout(st, loadout(0.9, 12, "int_hyperdrive_overcharge_size5_class5", "mandalay"));
    boost(st, 5);
    fsdWearRepair(st, { event: "Repair", Items: ["$explorer_nx_cockpit_name;", "Hull", "$modularcargobaydoor_name;", "Wear"] });
    expect(fsdWearEstimate(st)).toMatchObject({ health: 1, boostsSince: 0 });
    // The hull alone leaves the drive as it was.
    boost(st, 2);
    fsdWearRepair(st, { event: "Repair", Items: ["Hull"] });
    expect(fsdWearEstimate(st).boostsSince).toBe(2);
  });

  it("measures the wear from a station repair to the next Loadout (his Caspian, 2026-12-04)", () => {
    const st = newFsdWear();
    const mk2 = "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii";
    fsdWearLoadout(st, loadout(1, 17, mk2, "explorer_nx"));
    boost(st, 1);
    fsdWearRepair(st, { event: "Repair", Items: ["$explorer_nx_cockpit_name;", "Hull", "$modularcargobaydoor_name;", "Wear"] });
    boost(st, 41);
    fsdWearLoadout(st, loadout(0.980744, 17, mk2, "explorer_nx"));
    const e = fsdWearEstimate(st);
    expect(e.wearFrom).toBe("ship");
    expect(e.wearPerBoost).toBeCloseTo(0.019256 / 41, 8);
    expect(e.wearMk2Default).toBeUndefined();
  });

  it("reads back what it wrote, and nothing from the old single-ship shape", () => {
    const st = newFsdWear();
    fsdWearLoadout(st, loadout(0.9));
    boost(st, 1);
    expect(hydrateFsdWear(structuredClone(st))).toEqual(st);
    expect(hydrateFsdWear({ shipId: 7, health: 0.9, boostsSince: 1 })).toEqual(newFsdWear());
  });
});

describe("a leg found on the pessimistic model, replayed on the drive's law", () => {
  // 128 t in 16 units of 8 t; a plain jump costs its most (6.8 t), a supercharge by the law only 2 t.
  const law = { tankT: 128, perJumpT: 6.8, fuelT: () => 2, rangeLy: () => 60 };
  const ship = { rangeLy: 60, jumpsPerTank: 16, jumpsNow: 16, boost: 4, law } as Parameters<typeof replayOnLaw>[1];
  const node = (x: number, jumps: number, boosted: number, fuel: number) =>
    ({ key: String(x), star: null, pos: { x, y: 0, z: 0 }, g: 0, f: 0, fuel, arrive: fuel, prev: null, jumps, boosted, refuel: false, onWay: false });

  it("recounts each supercharge's fuel and hands the next leg the replayed tank (code review 2026-11-02)", () => {
    const perU = 6.8 / 8;
    // Pessimistic: every hop at the most per jump.
    const nodes = [node(0, 0, 0, 16), node(200, 1, 1, 16 - perU), node(400, 1, 1, 16 - 2 * perU)] as Parameters<typeof replayOnLaw>[0];
    const fuel = replayOnLaw(nodes, ship);
    // Two supercharges at 2 t (0.25 units) each, not 0.85.
    expect(fuel).toBeCloseTo(16 - 0.5, 6);
    expect(fuel).toBe(nodes[2]!.fuel);
    expect(fuel).toBeGreaterThan(16 - 2 * perU);
  });
});
