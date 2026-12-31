/**
 * Every jump between two stops of a neutron route (server/neutronBetween.ts): the plan's number of jumps, each within
 * reach, by name where a known system fits; and the game's own plot in their place.
 */
import express from "express";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { BetweenAskDTO } from "../src/shared/dto/neutron";
import { BETWEEN_PART, betweenFromPlot, betweenStops, parseBetweenAsk } from "../src/server/neutronBetween";
import { superchargeReach } from "../src/server/neutronRouteModel";
import { GameStateStore } from "../src/server/gameState";
import { registerNeutronRoutes } from "../src/server/routes/neutronRoutes";

type Sys = { name: string; x: number; y: number; z: number; mainStar?: string | null };
const ask = (o: Partial<BetweenAskDTO> = {}): BetweenAskDTO => ({
  from: { x: 0, y: 0, z: 0 },
  to: { name: "End", x: 750, y: 0, z: 0 },
  jumps: 10,
  boosted: false,
  rangeLy: 78.8,
  boost: 6,
  scoop: false,
  inject: null,
  ...o,
});
/** The service over a list of systems: the nearest within the radius, as /v1/near gives them. */
function service(systems: Sys[], fail = false) {
  const getJson = vi.fn(async (path: string) => {
    if (fail) return undefined;
    const q = new URL(`http://x${path}`).searchParams;
    const [x, y, z, r, limit] = ["x", "y", "z", "r", "limit"].map((k) => Number(q.get(k))) as [number, number, number, number, number];
    const d = (s: Sys) => Math.hypot(s.x - x, s.y - y, s.z - z);
    return { systems: systems.filter((s) => d(s) <= r).sort((a, b) => d(a) - d(b)).slice(0, limit) };
  });
  return { api: { getJson, usable: true } as never, getJson, allowed: () => true, apartMs: 0 };
}
/** Stars every 5 ly along the way, a little beside it. */
const DENSE: Sys[] = Array.from({ length: 1200 }, (_, i) => ({ name: `Star ${i}`, x: i * 5 + 1, y: (i % 5) - 2, z: (i % 3) - 1, mainStar: i % 2 ? "K (Yellow-Orange) Star" : "T (Brown dwarf) Star" }));
const jumpsOf = (a: BetweenAskDTO, stops: { x: number; y: number; z: number }[]) => {
  const way = [a.from, ...stops, a.to];
  return way.slice(1).map((p, i) => Math.hypot(p.x - way[i]!.x, p.y - way[i]!.y, p.z - way[i]!.z));
};

describe("the jumps between two stops", () => {
  it("are as many as the plan counts, by name, each within the ship's range", async () => {
    const r = await betweenStops(ask(), service(DENSE));
    expect(r.stops).toHaveLength(9);
    expect(r.stops.every((s) => s.name?.startsWith("Star "))).toBe(true);
    expect(new Set(r.stops.map((s) => s.name)).size).toBe(9);
    const ly = jumpsOf(ask(), r.stops);
    expect(ly).toHaveLength(10);
    expect(Math.max(...ly)).toBeLessThanOrEqual(78.8);
    r.stops.forEach((s, i) => expect(s.ly).toBeCloseTo(ly[i]!, 1));
    expect([r.more, r.asked]).toEqual([null, true]);
  });

  it("leaves a jump to the game where no known system fits, at its place on the line", async () => {
    const r = await betweenStops(ask(), service(DENSE.filter((s) => s.x < 280 || s.x > 420)));
    const unknown = r.stops.filter((s) => s.name == null);
    expect(unknown.length).toBeGreaterThan(0);
    expect(unknown.length).toBeLessThanOrEqual(2);
    for (const s of unknown) expect([s.y, s.z]).toEqual([0, 0]);
    expect(Math.max(...jumpsOf(ask(), r.stops))).toBeLessThanOrEqual(78.8);
  });

  it("never names a system out of reach, however near the line", async () => {
    // One star only, too far from every place the other jumps could start from.
    const r = await betweenStops(ask({ to: { name: "End", x: 160, y: 0, z: 0 }, jumps: 3, rangeLy: 54.8 }), service([{ name: "Aside", x: 80, y: 26, z: 0 }]));
    expect(r.stops.map((s) => s.name)).toEqual([null, null]);
  });

  it("starts with the supercharged jump", async () => {
    const a = ask({ to: { name: "End", x: 680, y: 0, z: 0 }, jumps: 4, boosted: true });
    const ly = jumpsOf(a, (await betweenStops(a, service(DENSE))).stops);
    expect(ly[0]).toBeGreaterThan(350);
    expect(ly[0]).toBeLessThanOrEqual(superchargeReach(78.8, 6));
    expect(Math.max(...ly.slice(1))).toBeLessThanOrEqual(78.8);
  });

  it("lets the injected jumps go further, and no other", async () => {
    // 3 jumps for 380 ly at 78.8: only with two premium injections (+100 %).
    const a = ask({ to: { name: "End", x: 380, y: 0, z: 0 }, jumps: 3, inject: { tier: "premium", count: 2 } });
    const ly = jumpsOf(a, (await betweenStops(a, service(DENSE))).stops);
    expect(ly[0]).toBeLessThanOrEqual(157.6);
    expect(ly[1]).toBeLessThanOrEqual(157.6);
    expect(ly[2]).toBeLessThanOrEqual(78.8);
    expect(ly[1]).toBeGreaterThan(78.8);
  });

  it("goes by stars to scoop where the plan needs one", async () => {
    const r = await betweenStops(ask({ to: { name: "End", x: 650, y: 0, z: 0 }, scoop: true }), service(DENSE));
    expect(r.stops.every((s) => s.star === "K" && s.scoop === true)).toBe(true);
    const plain = await betweenStops(ask({ to: { name: "End", x: 150, y: 0, z: 0 }, jumps: 2 }), service([{ name: "Brown", x: 75, y: 0, z: 0, mainStar: "T (Brown dwarf) Star" }, { name: "Dark", x: 76, y: 0, z: 0, mainStar: null }]));
    expect(plain.stops[0]).toMatchObject({ name: "Brown", star: "T", scoop: false });
  });

  it("goes to no star twice", async () => {
    const a = ask({ to: { name: "End", x: 30, y: 0, z: 0 }, jumps: 3, rangeLy: 30 });
    const { stops } = await betweenStops(a, service([{ name: "Only", x: 15, y: 0, z: 0 }]));
    expect(stops.filter((s) => s.name === "Only")).toHaveLength(1);
  });

  it("does not take the stop itself for a star on the way", async () => {
    const a = ask({ to: { name: "End", x: 20, y: 0, z: 0 }, jumps: 2, rangeLy: 30 });
    expect((await betweenStops(a, service([{ name: "End", x: 20, y: 0, z: 0 }]))).stops.map((s) => s.name)).toEqual([null]);
  });

  it("does a long stretch in parts that join up", async () => {
    const a = ask({ to: { name: "End", x: 5000, y: 0, z: 0 }, jumps: 67 });
    const one = await betweenStops(a, service(DENSE));
    expect(one.stops).toHaveLength(BETWEEN_PART);
    expect(one.more).toMatchObject({ jumps: 27, boosted: false, to: a.to, from: { x: one.stops.at(-1)!.x } });
    const two = await betweenStops(one.more!, service(DENSE));
    expect([two.stops.length, two.more]).toEqual([26, null]);
    const ly = jumpsOf(a, [...one.stops, ...two.stops]);
    expect(ly).toHaveLength(67);
    expect(Math.max(...ly)).toBeLessThanOrEqual(78.8);
  });

  it("supercharges the first jump only, not the next part's", async () => {
    const a = ask({ to: { name: "End", x: 5000, y: 0, z: 0 }, jumps: 62, boosted: true });
    expect((await betweenStops(a, service([]))).more).toMatchObject({ jumps: 22, boosted: false });
  });

  it("takes the injections used off the next part", async () => {
    const a = ask({ to: { name: "End", x: 5000, y: 0, z: 0 }, jumps: 67, inject: { tier: "basic", count: 45 } });
    expect((await betweenStops(a, service([]))).more!.inject).toEqual({ tier: "basic", count: 5 });
    expect((await betweenStops({ ...a, inject: { tier: "basic", count: 3 } }, service([]))).more!.inject).toBeNull();
  });

  it("without a range works with the one the stretch takes", async () => {
    const { stops } = await betweenStops(ask({ rangeLy: null }), service(DENSE));
    expect(stops.filter((s) => s.name).length).toBeGreaterThan(6);
    const ly = jumpsOf(ask(), stops);
    expect(ly).toHaveLength(10);
    expect(Math.max(...ly)).toBeLessThan(80);
  });

  it("asks nothing with EDEXO-API switched off, and stops asking when it does not answer", async () => {
    const off = service(DENSE);
    const r = await betweenStops(ask(), { ...off, allowed: () => false });
    expect(off.getJson).not.toHaveBeenCalled();
    expect([r.stops.length, r.asked, r.stops.some((s) => s.name)]).toEqual([9, false, false]);
    const down = service(DENSE, true);
    expect((await betweenStops(ask(), down)).asked).toBe(false);
    expect(down.getJson.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe("a request", () => {
  it("is taken with its numbers checked", () => {
    expect(parseBetweenAsk({ ...ask({ inject: { tier: "basic", count: 2 } }), extra: 1 })).toEqual(ask({ inject: { tier: "basic", count: 2 } }));
    expect(parseBetweenAsk({ ...ask(), rangeLy: "x", boost: 9, inject: { tier: "mega", count: 2 } })).toMatchObject({ rangeLy: null, boost: 4, inject: null });
    for (const bad of [null, {}, { ...ask(), jumps: 1 }, { ...ask(), jumps: 2.5 }, { ...ask(), jumps: 1e9 }, { ...ask(), from: { x: 0, y: 0 } }, { ...ask(), to: { name: "Here", x: 0, y: 0, z: 0 } }])
      expect(parseBetweenAsk(bad)).toBeNull();
  });
});

describe("the game's own plot", () => {
  const w = (starSystem: string, systemAddress: number, x: number, starClass = "K") => ({ starSystem, systemAddress, starPos: [x, 0, 0] as [number, number, number], starClass });
  const route = [w("A", 1, 0, "N"), w("Mid 1", 2, 70), w("Mid 2", 3, 140, "M_RedGiant"), w("B", 4, 200, "N"), w("C", 5, 260)];
  const at = (name: string, address?: number) => ({ name, x: 0, y: 0, z: 0, ...(address ? { address } : {}) });

  it("gives the stars from one stop to the next", () => {
    expect(betweenFromPlot(route, at("A", 1), at("B", 4))).toEqual([
      { name: "Mid 1", x: 70, y: 0, z: 0, ly: 70, star: "K", scoop: true },
      { name: "Mid 2", x: 140, y: 0, z: 0, ly: 70, star: "M", scoop: true },
    ]);
    expect(betweenFromPlot(route, at("b"), at("c"))).toEqual([]);
    // By its address where the stop has one: a name can be spelled another way.
    expect(betweenFromPlot(route, at("A", 1), at("B (named since)", 4))).toHaveLength(2);
  });

  it("starts where it was plotted when that is on the way, and says nothing without the stop", () => {
    expect(betweenFromPlot(route.slice(1), at("A", 1), at("B", 4))!.map((s) => s.name)).toEqual(["Mid 2"]);
    expect(betweenFromPlot(route, at("A", 1), at("Z", 99))).toBeNull();
    expect(betweenFromPlot(null, at("A", 1), at("B", 4))).toBeNull();
    expect(betweenFromPlot(route.slice(3), at("A", 1), at("B", 4))).toBeNull();
  });
});

describe("the server", () => {
  it("answers a stretch, turns a bad one down, and shows the game's plot with the route flown", async () => {
    const was = process.env.EDEXO_API_READ;
    process.env.EDEXO_API_READ = "0"; // asks nobody
    const hop = (name: string, x: number, jumps: number) => ({ name, x, y: 0, z: 0, kind: "neutron", jumps, boosted: 0, refuel: false, scoopLs: null, scoopOnWay: false });
    const hops = [hop("A", 0, 0), hop("B", 200, 3), hop("C", 260, 1)];
    const live = { active: () => true, hops: () => hops, position: () => ({ at: 0 }), view: () => null, version: () => 1, checked: () => [], notNeutron: () => [] };
    const waypoint = (starSystem: string, systemAddress: number, x: number) => ({ starSystem, systemAddress, starPos: [x, 0, 0] as [number, number, number], starClass: "K" });
    const store = new GameStateStore();
    store.liveNavRoute = [waypoint("A", 1, 0), waypoint("Mid", 2, 100), waypoint("B", 3, 200)];
    const app = express().use(express.json());
    registerNeutronRoutes(app, { neutronLive: live, getJournalStore: () => store } as never, { root: ".", watchTopic: () => undefined } as never);
    const server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/neutron`;
    try {
      const post = (body: unknown) => fetch(`${base}/between`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      expect((await post({ jumps: 3 })).status).toBe(400);
      const r = (await (await post(ask())).json()) as { stops: unknown[]; asked: boolean };
      expect([r.stops.length, r.asked]).toEqual([9, false]);
      const flown = async () => ((await (await fetch(`${base}/live`)).json()) as { plotted: unknown }).plotted;
      expect(await flown()).toEqual({ hop: 1, stops: [{ name: "Mid", x: 100, y: 0, z: 0, ly: 100, star: "K", scoop: true }] });
      store.liveNavRoute = null;
      expect(await flown()).toBeNull();
    } finally {
      if (was == null) delete process.env.EDEXO_API_READ;
      else process.env.EDEXO_API_READ = was;
      server.close();
    }
  });
});

describe("the pace of the requests", () => {
  it("is one for all lists that are loading, however many", async () => {
    vi.useFakeTimers();
    try {
      const { api, getJson } = service(DENSE);
      const at: number[] = [];
      getJson.mockImplementation(async () => (at.push(performance.now()), { systems: [] }));
      const all = Promise.all([1, 2, 3].map(() => betweenStops(ask(), { api, allowed: () => true })));
      await vi.advanceTimersByTimeAsync(10_000);
      expect((await all).map((r) => r.stops.length)).toEqual([9, 9, 9]);
      expect(at).toHaveLength(27);
      expect(Math.min(...at.slice(1).map((t, i) => t - at[i]!))).toBeGreaterThanOrEqual(119);
      expect(at.at(-1)! - at[0]!).toBeLessThan(3_500);
    } finally {
      vi.useRealTimers();
    }
  });
});
