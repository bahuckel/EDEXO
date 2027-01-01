/**
 * No jump out of the ship's reach (owner, 2026-11-30, after a 484 ly stop on ×4 was read as one jump: "some kind of
 * protection against that"):
 *   A. the plan's own check: every hop fits in its jumps, or the plan is refused (neutronRoute.ts hopJumpProblems);
 *   B. the route being flown re-plots when the ship's range falls under the one planned (neutronJumpGuard.ts);
 *   C. the HUD says when the game plots more jumps to the next stop than the plan has.
 */
import { describe, expect, it, vi } from "vitest";
import {
  applyJumponium,
  assertHopsFit,
  hopJumpProblems,
  planNeutronRoute,
  superchargeReach,
  type NeutronRoute,
} from "../src/server/neutronRoute.js";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import { createNeutronLive, type LiveHop } from "../src/server/neutronLive.js";
import { createJumpGuard, rangeWhy } from "../src/server/neutronJumpGuard.js";
import { createNeutronReplanner } from "../src/server/neutronReplan.js";
import { GameStateStore } from "../src/server/gameState.js";
import type { NavRouteWaypointDTO } from "../src/server/navRouteFuel.js";
import type { JournalLine } from "../src/shared/types.js";

const at = (name: string, x: number, jumps: number, boosted: number, o: Record<string, unknown> = {}) => ({
  name,
  x,
  y: 0,
  z: 0,
  jumps,
  boosted,
  ...o,
});

describe("A: every hop fits in its jumps", () => {
  // The owner's hop: Synuefue OO-X d2-10 to PSR J1752-2806, 484 ly on ×4.
  it("passes 484 ly as a supercharge and 3 full jumps at 70 ly, refuses it as one jump (from star to star it takes 4)", () => {
    expect(hopJumpProblems([at("Synuefue", 0, 0, 0), at("PSR J1752-2806", 484, 4, 1)], 70)).toEqual([]);
    const p = hopJumpProblems([at("Synuefue", 0, 0, 0), at("PSR J1752-2806", 484, 1, 1)], 70);
    expect(p).toEqual([{ index: 1, name: "PSR J1752-2806", distanceLy: 484, jumps: 1, boosted: 1, needs: 5, rangeLy: 70 }]);
    expect(() => assertHopsFit([at("Synuefue", 0, 0, 0), at("PSR J1752-2806", 484, 1, 1)], 70)).toThrow(
      "Route check failed: PSR J1752-2806 is 484 ly from the stop before, which takes 5 jumps at 70 ly; the plan gave it 1.",
    );
  });

  it("holds a supercharge to its reach less the margin, and normal jumps to the range", () => {
    const reach = superchargeReach(50, 4); // 196 ly
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", reach, 1, 1)], 50)).toEqual([]);
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", reach + 1, 1, 1)], 50)).toHaveLength(1);
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 150, 3, 0)], 50)).toEqual([]);
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 151, 3, 0)], 50)).toHaveLength(1);
    // ×6.
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 290, 1, 1)], 50, 6)).toEqual([]);
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 295, 1, 1)], 50, 6)).toHaveLength(1);
  });

  it("goes by each hop's own range (a part tank reaches further), allowing for its rounding to 0.1 ly", () => {
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 230, 1, 1, { rangeLy: 58.7 })], 50)).toEqual([]);
    // Planned at 58.74 ly, shown as 58.7: a hop at the true reach still passes.
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", superchargeReach(58.74, 4), 1, 1, { rangeLy: 58.7 })], 50)).toEqual([]);
  });

  it("refuses a supercharge without a jump, or more than one", () => {
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 0.01, 0, 1)], 50)).toHaveLength(1);
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 100, 2, 2)], 50)).toHaveLength(1);
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 10, 0, 0)], 50)).toHaveLength(1);
  });

  it("counts an FSD injection's bonus on one normal jump", () => {
    // 120 ly in 2 normal jumps at 50: one Premium (+100 %) covers it, one Basic (+25 %) does not.
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 120, 2, 0, { inject: { tier: "premium", count: 1 } })], 50)).toEqual([]);
    expect(hopJumpProblems([at("a", 0, 0, 0), at("b", 120, 2, 0, { inject: { tier: "basic", count: 1 } })], 50)).toHaveLength(1);
  });

  it("is what applyJumponium checks too: a route it would break is refused", () => {
    const route = {
      hops: [
        { ...at("a", 0, 0, 0), kind: "start", distanceLy: 0, refuel: false, scoopOnWay: false, scoopLs: null, jumpsLeft: 5, fsdHealth: null },
        // 400 ly as one jump at 50: the planner never makes it; the check stops it here too.
        { ...at("b", 400, 1, 0), kind: "waypoint", distanceLy: 400, refuel: false, scoopOnWay: false, scoopLs: null, jumpsLeft: 4, fsdHealth: null },
      ],
      jumps: 1,
      boosted: 0,
      distanceLy: 400,
      plainJumps: 8,
      refuels: 0,
      repairBefore: null,
      unsafeLegs: [],
    } as NeutronRoute;
    expect(() => applyJumponium(route, 50, 4)).toThrow("Route check failed");
  });

  /** mulberry32, seeded: a failure names its case. */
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

  it.each(Array.from({ length: 30 }, (_, i) => 7000 + i))(
    "case %i: random star fields, ×4 and ×6, with and without injections, never plan a hop out of reach",
    async (seed) => {
      const r = rng(seed);
      const length = 300 + r() * 2500;
      const stars: NeutronStar[] = Array.from({ length: 15 + Math.floor(r() * 60) }, (_, i) => ({
        i,
        x: r() * length,
        y: (r() - 0.5) * 120,
        z: (r() - 0.5) * 120,
        scoopLs: r() < 0.5 ? Math.round(50 + r() * 4000) : null,
      }));
      const index = {
        within: (p: { x: number; y: number; z: number }, rad: number) =>
          stars.filter((s) => Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) <= rad),
        nameOf: (i: number) => `N${i}`,
      };
      const rangeLy = 15 + r() * 80;
      const boost = r() < 0.5 ? 4 : 6;
      const jumpsPerTank = 3 + Math.floor(r() * 6);
      const ship = {
        rangeLy,
        boost,
        jumpsPerTank,
        jumpsNow: jumpsPerTank,
        // Half the ships jump further on a lighter tank.
        rangeByFuel: r() < 0.5 ? Array.from({ length: 21 }, (_, k) => 1 + 0.2 * (1 - k / 20)) : null,
      };
      const plan = await planNeutronRoute(index, [{ name: "A", x: 0, y: 0, z: 0 }, { name: "B", x: length, y: 20, z: -20 }], ship, 15);
      expect(hopJumpProblems(plan.hops, rangeLy, boost)).toEqual([]);
      const injected = applyJumponium(plan, rangeLy, boost).route;
      expect(hopJumpProblems(injected.hops, rangeLy, boost)).toEqual([]);
    },
  );
});

const hop = (name: string, x: number, kind: LiveHop["kind"], jumps: number, boosted: number, o: Partial<LiveHop> = {}): LiveHop => ({
  name,
  x,
  y: 0,
  z: 0,
  kind,
  jumps,
  boosted,
  refuel: false,
  scoopLs: null,
  scoopOnWay: false,
  ...o,
});

const SOL = { name: "Sol", pos: { x: 0, y: 0, z: 0 } };
const ROUTE: LiveHop[] = [
  hop("Sol", 0, "start", 0, 0, { address: 10 }),
  hop("PSR A", 250, "neutron", 2, 0, { address: 11 }),
  hop("PSR B", 640, "neutron", 2, 1, { address: 12 }),
  hop("Colonia", 900, "waypoint", 1, 1, { address: 13 }),
];
const PLAN = { targets: [{ name: "Colonia", x: 900, y: 0, z: 0 }], rangeLy: 64 };
const line = (event: string, o: Record<string, unknown> = {}) => ({ event, timestamp: "2026-11-30T03:00:00Z", ...o }) as unknown as JournalLine;
const wp = (systemAddress: number, starSystem: string, x: number): NavRouteWaypointDTO => ({ systemAddress, starSystem, starPos: [x, 0, 0] });

function guardSetup(o: { follow?: "ship" | "carrier"; exact?: boolean } = {}) {
  const live = createNeutronLive({ filePath: null, deliver: () => undefined });
  live.start(ROUTE, SOL, PLAN, o.follow);
  let here = SOL as { name: string | null; pos: { x: number; y: number; z: number } | null };
  let address: number | null = 10;
  let shipRange: number | null = 64;
  let nav: NavRouteWaypointDTO[] | null = null;
  const replan = vi.fn(async () => undefined);
  const guard = createJumpGuard({
    neutronLive: live,
    replanner: { replan },
    shipHere: () => here,
    currentAddress: () => address,
    shipRangeLy: () => shipRange,
    exactRange: () => o.exact === true,
    navRoute: () => nav,
  });
  return {
    live,
    guard,
    replan,
    setRange: (r: number | null) => (shipRange = r),
    setNav: (n: NavRouteWaypointDTO[] | null) => (nav = n),
    moveTo: (h: typeof here, a: number | null) => {
      here = h;
      address = a;
    },
    view: () => live.view(here),
  };
}

describe("B: the ship's range under the route's", () => {
  it("re-plots with the ship's range when it falls more than 1 % under the one planned", () => {
    const t = guardSetup();
    t.guard.onLine(line("Loadout"));
    t.setRange(63.5);
    t.guard.onLine(line("Cargo"));
    expect(t.replan).not.toHaveBeenCalled();
    t.setRange(60.04);
    t.guard.onLine(line("Cargo"));
    expect(t.replan).toHaveBeenCalledTimes(1);
    expect(t.replan).toHaveBeenCalledWith({ why: "jump range now 60.04 ly, the route was planned for 64.00 ly", again: true });
    expect(t.live.remaining()?.rangeLy).toBe(60.04);
    // The route goes by the new range now: the same range again changes nothing.
    t.guard.onLine(line("FSDJump"));
    expect(t.replan).toHaveBeenCalledTimes(1);
  });

  it("re-plots sooner where the drive's law gives the range: its routes are planned closer to it", () => {
    const t = guardSetup({ exact: true });
    t.setRange(63.95);
    t.guard.onLine(line("Cargo"));
    expect(t.replan).not.toHaveBeenCalled();
    t.setRange(63.85);
    t.guard.onLine(line("Cargo"));
    expect(t.replan).toHaveBeenCalledTimes(1);
  });

  it("leaves a range that grew, one not known, and the lines that do not change it", () => {
    const t = guardSetup();
    t.setRange(80);
    t.guard.onLine(line("Loadout"));
    t.setRange(null);
    t.guard.onLine(line("Loadout"));
    t.setRange(40);
    t.guard.onLine(line("Scan"));
    expect(t.replan).not.toHaveBeenCalled();
    expect(t.live.remaining()?.rangeLy).toBe(64);
  });

  it("leaves a carrier route alone", () => {
    const t = guardSetup({ follow: "carrier" });
    t.setRange(30);
    t.guard.onLine(line("Loadout"));
    expect(t.replan).not.toHaveBeenCalled();
  });

  it("says why on the HUD", () => {
    expect(rangeWhy(64, 59.96)).toBe("jump range now 59.96 ly, the route was planned for 64.00 ly");
  });
});

describe("C: the game's plot against the plan's jumps", () => {
  it("warns when the game plots more jumps to the next stop than planned, until the next jump", () => {
    const t = guardSetup();
    // Sol → PSR A: 2 normal jumps planned; the game plots 3.
    t.setNav([wp(10, "Sol", 0), wp(20, "X", 90), wp(21, "Y", 170), wp(11, "PSR A", 250)]);
    t.guard.onLine(line("NavRoute"));
    expect(t.view()?.plotTooLong).toEqual({ name: "PSR A", game: 3, planned: 2 });
    // Plotted again, in 2: gone.
    t.setNav([wp(10, "Sol", 0), wp(20, "X", 125), wp(11, "PSR A", 250)]);
    t.guard.onLine(line("FSDTarget"));
    expect(t.view()?.plotTooLong).toBeUndefined();
    t.setNav([wp(10, "Sol", 0), wp(20, "X", 90), wp(21, "Y", 170), wp(11, "PSR A", 250)]);
    t.guard.onLine(line("NavRoute"));
    expect(t.view()?.plotTooLong).toBeDefined();
    t.live.onJump({ name: "X", pos: { x: 90, y: 0, z: 0 } });
    expect(t.view()?.plotTooLong).toBeUndefined();
  });

  it("compares a supercharged hop only once the FSD is supercharged", () => {
    const t = guardSetup();
    t.moveTo({ name: "PSR A", pos: { x: 250, y: 0, z: 0 } }, 11);
    t.live.onJump({ name: "PSR A", pos: { x: 250, y: 0, z: 0 } });
    // PSR A → PSR B: a supercharge and a jump planned. Plotted before supercharging: the game counts 3, says nothing.
    const long = [wp(11, "PSR A", 250), wp(30, "P", 380), wp(31, "Q", 510), wp(12, "PSR B", 640)];
    t.setNav(long);
    t.guard.onLine(line("NavRoute"));
    expect(t.view()?.plotTooLong).toBeUndefined();
    t.guard.onLine(line("JetConeBoost"));
    t.guard.onLine(line("NavRoute"));
    expect(t.view()?.plotTooLong).toEqual({ name: "PSR B", game: 3, planned: 2 });
    // The jump spends the supercharge (the live line handler hands it to the route first, then to the guard).
    t.live.onJump({ name: "P", pos: { x: 380, y: 0, z: 0 } });
    t.guard.onLine(line("FSDJump"));
    t.guard.onLine(line("NavRoute"));
    expect(t.view()?.plotTooLong).toBeUndefined();
  });

  it("allows one jump more where an injection is planned, not yet made", () => {
    const t = guardSetup();
    t.live.replace(
      [ROUTE[0]!, { ...ROUTE[1]!, jumps: 2, inject: { tier: "basic", count: 1 } }, ...ROUTE.slice(2)],
      PLAN.targets,
    );
    t.setNav([wp(10, "Sol", 0), wp(20, "X", 90), wp(21, "Y", 170), wp(11, "PSR A", 250)]);
    t.guard.onLine(line("NavRoute"));
    expect(t.view()?.plotTooLong).toBeUndefined();
  });

  it("says nothing for a plot to somewhere else, from somewhere else, or between stops", () => {
    const t = guardSetup();
    t.setNav([wp(10, "Sol", 0), wp(20, "X", 90), wp(21, "Y", 170), wp(99, "Elsewhere", 260)]);
    t.guard.onLine(line("NavRoute"));
    t.setNav([wp(77, "Old start", 0), wp(20, "X", 90), wp(21, "Y", 170), wp(11, "PSR A", 250)]);
    t.guard.onLine(line("NavRoute"));
    t.moveTo({ name: "X", pos: { x: 90, y: 0, z: 0 } }, 20);
    t.setNav([wp(20, "X", 90), wp(21, "Y", 170), wp(22, "Z", 200), wp(11, "PSR A", 250)]);
    t.guard.onLine(line("NavRoute"));
    expect(t.view()?.plotTooLong).toBeUndefined();
  });
});

describe("a re-plot asked for again while one runs", () => {
  it("runs once more after it; a plain one is still ignored", async () => {
    const store = new GameStateStore();
    const live = createNeutronLive({ filePath: null, deliver: () => undefined });
    live.start(ROUTE, SOL, PLAN);
    const here = { name: "Somewhere", pos: { x: 300, y: 400, z: 0 } };
    let release: () => void = () => undefined;
    const planned = (): NeutronRoute => ({
      hops: [
        { name: "Somewhere", x: 300, y: 400, z: 0, kind: "start", jumps: 0, boosted: 0, distanceLy: 0, refuel: false, scoopOnWay: false, scoopLs: null, jumpsLeft: 4, fsdHealth: null },
        { name: "Colonia", x: 900, y: 0, z: 0, kind: "waypoint", jumps: 12, boosted: 0, distanceLy: 720, refuel: false, scoopOnWay: false, scoopLs: null, jumpsLeft: 2, fsdHealth: null },
      ],
      jumps: 12,
      boosted: 0,
      distanceLy: 720,
      plainJumps: 12,
      refuels: 0,
      repairBefore: null,
      unsafeLegs: [],
    });
    const planRoute = vi
      .fn()
      .mockImplementationOnce(() => new Promise<NeutronRoute>((res) => (release = () => res(planned()))))
      .mockImplementation(async () => planned());
    const replanner = createNeutronReplanner({
      store,
      neutronLive: live,
      push: () => undefined,
      shipHere: () => here,
      loadIndex: () => ({ within: () => [], nameOf: () => "" }) as never,
      planRoute: planRoute as never,
    });
    const first = replanner.replan();
    await vi.waitFor(() => expect(planRoute).toHaveBeenCalledTimes(1));
    await replanner.replan();
    await replanner.replan({ why: "jump range now 60.0 ly", again: true });
    release();
    await first;
    await vi.waitFor(() => expect(planRoute).toHaveBeenCalledTimes(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(planRoute).toHaveBeenCalledTimes(2);
  });
});

describe("review R10, R12, R13: predicted stops on the route being flown", () => {
  const PREDICTED: LiveHop[] = [
    hop("Sol", 0, "start", 0, 0, { address: 10 }),
    hop("Pred A", 250, "neutron", 2, 0, { address: 21, chance: 0.9 }),
    hop("Pred B", 640, "neutron", 2, 1, { address: 22, chance: 0.85 }),
    hop("Colonia", 900, "waypoint", 1, 1, { address: 13 }),
  ];

  it("a ✗ asks for its re-plot with `again`, so a running one does not swallow it (R10)", async () => {
    const { flagPredictedStop } = await import("../src/server/neutronPredictedCheck.js");
    const live = createNeutronLive({ filePath: null, deliver: () => undefined });
    live.start(PREDICTED, SOL, PLAN);
    const replan = vi.fn(async () => undefined);
    expect(flagPredictedStop(22, { neutronLive: live, replanner: { replan }, log: () => true })).toBe(true);
    expect(replan).toHaveBeenCalledWith(expect.objectContaining({ again: true }));
  });

  it("a ✓ after a ✗ takes the system off the left-out list (R13)", () => {
    const live = createNeutronLive({ filePath: null, deliver: () => undefined });
    live.start(PREDICTED, SOL, PLAN);
    live.flagWrong(21);
    expect(live.notNeutron()).toContain("21");
    live.confirm(21);
    expect(live.notNeutron()).not.toContain("21");
  });

  it("re-plots plan without predicted stars once Star predictions is None (R12)", async () => {
    const store = new GameStateStore();
    store.starPredictions = "off";
    const live = createNeutronLive({ filePath: null, deliver: () => undefined });
    live.start(PREDICTED, SOL, { ...PLAN, predicted: { minChance: 0.8 } } as never);
    const indexFor = vi.fn(() => null);
    const replanner = createNeutronReplanner({
      store,
      neutronLive: live,
      push: () => undefined,
      shipHere: () => ({ name: "Somewhere", pos: { x: 300, y: 400, z: 0 } }),
      loadIndex: () => ({ within: () => [], nameOf: () => "" }) as never,
      plannerIndexFor: indexFor as never,
    });
    await replanner.replan();
    expect(indexFor).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ predicted: null }));
  });
});
