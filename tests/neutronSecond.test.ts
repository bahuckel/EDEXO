/**
 * What made Spansh's route shorter (GitHub issue 5): a neutron star two jumps to the side of the start, passed over for
 * one seven jumps ahead, and neutron stars that are a second star near arrival (server/secondNeutrons.ts). And the
 * plan's fuel in tonnes.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import type { AddressInfo } from "node:net";
import express from "express";
import { describe, expect, it, vi } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import { cheapestStarts } from "../src/server/neutronLegCandidates.js";
import { createNeutronLive, parseLiveHops } from "../src/server/neutronLive.js";
import { inTonnes, planNeutronRoute } from "../src/server/neutronRoute.js";
import { secondStarCost } from "../src/server/neutronRouteModel.js";
import { countsWith } from "../src/server/neutronDensity.js";
import { readSecondNeutrons, secondNeutronsPath, SECOND_FROM, withSecond } from "../src/server/secondNeutrons.js";
import { plannerIndex, PREDICTED_FROM } from "../src/server/predictedNeutrons.js";
import { jumpsForLy } from "../src/shared/jumpRange.js";

const file = vi.hoisted(() => ({ index: null as unknown }));
vi.mock("../src/server/neutronIndex.js", async (own) => ({ ...(await own<object>()), loadNeutronIndex: () => file.index }));

type Pt = { x: number; y: number; z: number };
const ROOT = path.join(__dirname, "..");
const away = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const star = (i: number, x: number, y = 0, more: Partial<NeutronStar> = {}): NeutronStar => ({ i, x, y, z: 0, scoopLs: null, ...more });
const indexOf = (stars: NeutronStar[]) => ({
  stars,
  within: (p: Pt, r: number) => stars.filter((s) => away(s, p) <= r),
  nameOf: (i: number) => `N${i}`,
});
const A = { name: "A", x: 0, y: 0, z: 0 };
const ship = { rangeLy: 73.5, boost: 6, jumpsPerTank: 18, jumpsNow: 18 };

describe("the first neutron star of a route", () => {
  it("is the one the whole way is shortest by, also to the side of the start", async () => {
    // One 140 ly to the side, one 410 ly ahead: 2 jumps and a supercharge reach the second sooner than 6 jumps.
    const idx = indexOf([star(1, 10, 140), star(2, 410), star(3, 830), star(4, 1250)]);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 1670, y: 0, z: 0 }], ship, 300);
    expect(r.hops.map((h) => [h.name, h.jumps])).toEqual([["A", 0], ["N1", 2], ["N2", 1], ["N3", 1], ["N4", 1], ["B", 1]]);
  });

  it("is among the picks whatever the stars around: the same as looking at every one", () => {
    let a = 7;
    const rnd = () => ((a = (a * 48271) % 2147483647) / 2147483647);
    for (let k = 0; k < 40; k++) {
      const n = k % 2 ? 60 : 900;
      const stars = Array.from({ length: n }, (_, i) => ({ i, x: (rnd() - 0.5) * 2400, y: (rnd() - 0.5) * 600, z: (rnd() - 0.5) * 2400, scoopLs: null }));
      const to = { x: 200 + rnd() * 4000, y: 0, z: 0 };
      const jumps = (s: Pt) => jumpsForLy(away(A, s), 70) + away(s, to) / (6 * 70);
      const reach = Math.min(away(A, to), 6 * 70 * 2);
      const best = Math.min(...stars.filter((s) => away(A, s) <= reach).map(jumps));
      const got = cheapestStarts(indexOf(stars), A, to, 70, 6);
      expect(got.length).toBeLessThanOrEqual(16);
      if (Number.isFinite(best)) expect(jumps(got[0]!.n)).toBeCloseTo(best, 9);
    }
  });

  it("is looked for further out while a star there could still be better", () => {
    // Twenty behind the ship, two jumps each; one ahead, as many jumps and 230 ly nearer the end.
    const behind = Array.from({ length: 20 }, (_, i) => star(i, -90 - i));
    expect(cheapestStarts(indexOf([...behind, star(99, 130)]), A, { x: 3000, y: 0, z: 0 }, 70, 6)[0]!.n.i).toBe(99);
  });

  it("leaves out the star the ship is at", () => {
    expect(cheapestStarts(indexOf([star(1, 0), star(2, 50)]), A, { x: 900, y: 0, z: 0 }, 70, 6, 1).map((c) => c.n.i)).toEqual([2]);
  });
});

describe("a neutron star that is a second star of its system", () => {
  const second = { ls: 6, body: "B" };
  it("is taken where it saves jumps, and the stop says which star it is", async () => {
    const idx = indexOf([star(1, 60, 0, { second })]);
    const r = await planNeutronRoute(idx, [A, { name: "B", x: 480, y: 0, z: 0 }], ship, 300);
    expect(r.hops.map((h) => [h.name, h.jumps, h.second])).toEqual([
      ["A", 0, undefined],
      ["N1", 1, second],
      ["B", 1, undefined],
    ]);
  });

  it("gives way to one at arrival with as many jumps, and to the plain way that is as short", async () => {
    const both = indexOf([star(1, 60, 0, { second }), star(2, 60, 5)]);
    expect((await planNeutronRoute(both, [A, { name: "B", x: 480, y: 0, z: 0 }], ship, 300)).hops[1]!.name).toBe("N2");
    // 2 jumps by it, 2 without.
    const near = await planNeutronRoute(indexOf([star(1, 60, 0, { second })]), [A, { name: "B", x: 140, y: 0, z: 0 }], ship, 300);
    expect(near.hops.map((h) => h.name)).toEqual(["A", "B"]);
  });

  it("costs more the further it is from arrival", () => {
    expect(secondStarCost(star(1, 0))).toBe(0);
    expect(secondStarCost(star(1, 0, 0, { second: { ls: 5, body: "B" } }))).toBeLessThan(0.55);
    expect(secondStarCost(star(1, 0, 0, { second: { ls: 500, body: "B" } }))).toBe(1.5);
  });

  it("names the stop the ship starts at, and no stop it leaves without a supercharge", async () => {
    const from = await planNeutronRoute(indexOf([star(1, 0, 0, { second })]), [A, { name: "B", x: 400, y: 0, z: 0 }], ship, 300);
    expect(from.hops[0]!.second).toEqual(second);
    const end = await planNeutronRoute(indexOf([star(1, 70, 0, { second })]), [A, { name: "B", x: 70, y: 0, z: 0 }], ship, 300);
    expect(end.hops[1]!.second).toBeUndefined();
  });
});

describe("the list of them", () => {
  const rows = [
    ["9825677901", 3200, 64, -320, 6, "B", 0, "Some Star"],
    ["9825677909", 32000, 0, 0, 240, "AB 1", -1, "Far Star"],
  ];
  const list = readSecondNeutrons(gzipSync(JSON.stringify({ stars: rows })));
  const known = { within: () => [star(5, 1)], nameOf: (i: number) => `K${i}`, addressOf: (i: number) => i * 10 };

  it("stands beside the known neutron stars, by name, address and place", () => {
    const idx = withSecond(known, ROOT, list);
    const got = idx.within({ x: 100, y: 0, z: 0 }, 20);
    expect(got).toEqual([star(5, 1), { i: SECOND_FROM, x: 100, y: 2, z: -10, scoopLs: 0, second: { ls: 6, body: "B" } }]);
    expect([idx.nameOf(5), idx.nameOf(SECOND_FROM), idx.nameOf(SECOND_FROM + 1)]).toEqual(["K5", "Some Star", "Far Star"]);
    expect([idx.addressOf!(5), idx.addressOf!(SECOND_FROM)]).toEqual([50, 9825677901]);
    expect(idx.within({ x: 1000, y: 0, z: 0 }, 1)[1]!.scoopLs).toBeNull();
    // Without the known index's own walk the planner goes by `within`.
    expect(idx.eachToward).toBeUndefined();
  });

  it("is walked towards the end with them", () => {
    const seen: number[] = [];
    const idx = withSecond({ ...known, eachToward: (_p, _r, _to, visit) => visit(star(5, 1), 1, 1) }, ROOT, list);
    idx.eachToward!({ x: 0, y: 0, z: 0 }, 300, { x: 2000, y: 0, z: 0 }, (n) => seen.push(n.i), () => 0);
    expect(seen).toEqual([5, SECOND_FROM]);
  });

  it("leaves the count of the known ones as it is, where there is one", async () => {
    const counts = countsWith(null, [star(5, 1)]);
    expect(withSecond(known, ROOT, list).starCounts).toBeUndefined();
    const { signal } = new AbortController();
    const asked: unknown[] = [];
    const idx = withSecond({ ...known, starCounts: async (s) => (asked.push(s), counts) }, ROOT, list);
    expect(await idx.starCounts!(signal)).toBe(counts);
    expect(asked).toEqual([signal]);
  });

  it("ships with the app: every star near arrival, none twice, between the known and the predicted ones", async () => {
    const { rows: all } = readSecondNeutrons(readFileSync(secondNeutronsPath(ROOT)));
    expect(all.length).toBeGreaterThan(20_000);
    expect(SECOND_FROM + all.length).toBeLessThan(PREDICTED_FROM);
    expect(new Set(all.map((r) => r[0])).size).toBe(all.length);
    expect(all.every((r) => r[4] >= 0 && r[4] <= 500 && r[5].length > 0)).toBe(true);
    // The one of the issue's route, by its name and where it is.
    const planned = await plannerIndex({ within: () => [], nameOf: () => "" }, [], { rangeLy: 70, boost: 6, predicted: null, root: ROOT });
    const [hip] = planned!.index.within({ x: -523.375, y: -83.375, z: -445.75 }, 0.5);
    expect(hip).toMatchObject({ second: { ls: 6, body: "B" }, scoopLs: 0 });
    expect(planned!.index.nameOf(hip!.i)).toBe("HIP 7820");
  });
});

describe("the plan's fuel in tonnes", () => {
  const hop = (fuelArrive: number | undefined, fuelLeave: number | undefined, scoopOnWay = false) => ({ fuelArrive, fuelLeave, scoopOnWay });
  it("says what is left on arrival and what the way there took", () => {
    const got = inTonnes([hop(18, 18), hop(16, 18), hop(17.2, 17.2), hop(10, 10, true), hop(undefined, undefined)], 6.8);
    expect(got.map((h) => h.fuelT)).toEqual([
      { left: 122.4, used: 0, jump: 6.8 },
      { left: 108.8, used: 13.6, jump: 6.8 },
      { left: 117, used: 5.4, jump: 6.8 },
      { left: 68, used: 0, jump: 6.8 },
      undefined,
    ]);
    expect(inTonnes([hop(3, 3)], null)[0]).not.toHaveProperty("fuelT");
  });

  it("comes with the plan the drawer asks for, and the shipped second stars are planned with", async () => {
    const { registerNeutronRoutes } = await import("../src/server/routes/neutronRoutes.js");
    file.index = { within: () => [], nameOf: () => "", addressOf: () => 0 };
    const store = new GameStateStore();
    store.apply({
      timestamp: "2026-10-30T08:00:00Z",
      event: "Loadout",
      Ship: "explorer_nx",
      ShipID: 7,
      UnladenMass: 1181.245,
      MaxJumpRange: 93.138074,
      FuelCapacity: { Main: 128, Reserve: 1.14 },
      Modules: [
        { Slot: "FrameShiftDrive", Item: "int_hyperdrive_overcharge_size8_class5_overchargebooster_mkii", Engineering: { Modifiers: [{ Label: "Mass", Value: 208 }, { Label: "FSDOptimalMass", Value: 7528.04 }] } },
        { Slot: "Slot05_Size5", Item: "int_guardianfsdbooster_size5", On: true },
      ],
    } as never);
    const app = express().use(express.json());
    registerNeutronRoutes(app, { getJournalStore: () => store } as never, { root: ROOT, watchTopic: () => undefined } as never);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    try {
      // Past HIP 7820: a scoopable main star, its neutron star 6 ls further.
      const waypoints = [
        { name: "A", x: -470, y: -83, z: -445, address: 1 },
        { name: "B", x: -900, y: -83, z: -445, address: 2 },
      ];
      const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/neutron/plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ waypoints }),
      });
      const { hops } = (await r.json()) as { hops: { name: string; jumps: number; second?: object; fuelT?: { left: number; used: number; jump: number } }[] };
      expect(hops.map((h) => [h.name, h.jumps, h.second])).toEqual([["A", 0, undefined], ["HIP 7820", 1, { ls: 6, body: "B" }], ["B", 1, undefined]]);
      expect(hops[0]!.fuelT).toEqual({ left: 128, used: 0, jump: 6.8 });
      expect(hops[2]!.fuelT!.used).toBeGreaterThan(0);
      expect(hops[2]!.fuelT!.left).toBeCloseTo(hops[1]!.fuelT!.left - hops[2]!.fuelT!.used, 0);
    } finally {
      server.close();
    }
  });
});

describe("the route being flown", () => {
  const at = (name: string, x: number, more: object = {}) => ({ name, x, y: 0, z: 0, kind: "neutron", jumps: 1, boosted: 1, refuel: false, scoopLs: null, scoopOnWay: false, ...more });
  const fuelT = { left: 100, used: 6, jump: 6.8 };

  it("keeps the star to supercharge at and the tonnes, and drops broken ones", () => {
    const hops = parseLiveHops([
      at("a", 0, { second: { ls: 6, body: " B " }, fuelT }),
      at("b", 1, { second: { ls: -1, body: "B" }, fuelT: { ...fuelT, used: "6" } }),
      at("c", 2, { second: { ls: 6, body: "" }, fuelT: null }),
      at("d", 3, { fuelT: { ...fuelT, left: -4 } }),
    ])!;
    expect(hops[0]).toMatchObject({ second: { ls: 6, body: "B" }, fuelT });
    for (const h of hops.slice(1)) {
      expect(h).not.toHaveProperty("second");
      expect(h).not.toHaveProperty("fuelT");
    }
  });

  it("says on the HUD which star to supercharge at, at that stop only", () => {
    const live = createNeutronLive({ filePath: null, deliver: () => undefined });
    live.start(parseLiveHops([at("a", 0, { kind: "start" }), at("b", 100, { second: { ls: 6, body: "B" } }), at("c", 500, { kind: "waypoint" })])!, { name: "a", pos: { x: 0, y: 0, z: 0 } }, null);
    const here = (name: string, x: number) => ({ name, pos: { x, y: 0, z: 0 } });
    expect(live.view(here("a", 0))).not.toHaveProperty("superchargeAt");
    live.onJump(here("b", 100));
    expect(live.view(here("b", 100))).toMatchObject({ superchargeHere: true, superchargeAt: { ls: 6, body: "B" } });
    expect(live.view(here("elsewhere", 300))).not.toHaveProperty("superchargeAt");
  });
});
