/**
 * Stations along a route (GitHub issue #2, 2026-12-02: "a list of service waypoints along a route, say within a
 * user-defined corridor of light years"): the corridor's sums (server/routeCorridor.ts), the index's search
 * (StationsIndex.alongRoute) and `/api/stations/along` over the game's plotted route and the neutron route flown.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { corridorOf, nearRoute, routeAhead } from "../src/server/routeCorridor.js";
import { StationsIndex } from "../src/server/stationsIndex.js";
import { encode, type Sys } from "./helpers/stationsFixture.js";

const SYSTEMS: Sys[] = [
  {
    name: "Near",
    x: 10,
    y: 20,
    z: 0,
    stations: [
      { name: "Near Outpost", services: ["Refuel", "Repair"], type: "Outpost", pad: 2, ls: 500 },
      { name: "Near Camp", services: ["Refuel", "Vista Genomics"], type: "Settlement", pad: 1, ls: 300 },
    ],
  },
  {
    name: "Middle",
    x: 50,
    y: 5,
    z: 0,
    stations: [
      {
        name: "Middle Port",
        services: ["Refuel", "Universal Cartographics", "Vista Genomics"],
        type: "Coriolis Starport",
        pad: 3,
        ls: 9000,
      },
    ],
  },
  {
    name: "Far",
    x: 200,
    y: -30,
    z: 0,
    stations: [
      { name: "Far Port", services: ["Universal Cartographics", "Vista Genomics"], type: "Coriolis Starport", pad: 3, ls: 20 },
    ],
  },
  {
    name: "Behind",
    x: -80,
    y: 0,
    z: 0,
    stations: [{ name: "Behind Port", services: ["Universal Cartographics"], type: "Coriolis Starport", pad: 3, ls: 20 }],
  },
];

const ROUTE = [
  { name: "Start", x: 0, y: 0, z: 0 },
  { name: "Mid", x: 100, y: 0, z: 0 },
  { name: "End", x: 300, y: 0, z: 0 },
];

describe("a route's corridor", () => {
  it("needs two points", () => {
    expect(corridorOf([ROUTE[0]!], 50)).toBeNull();
    expect(corridorOf(ROUTE, 50)!.lengthLy).toBe(300);
  });

  it("says how far off the line, how far along, the detour and the route system nearest", () => {
    const c = corridorOf(ROUTE, 25)!;
    const n = nearRoute(c, { x: 150, y: 20, z: 0 })!;
    expect(n.offLy).toBeCloseTo(20, 6);
    expect(n.alongLy).toBeCloseTo(150, 6);
    // Mid → it → End instead of Mid → End: hypot(50, 20) + hypot(150, 20) - 200.
    expect(n.detourLy).toBeCloseTo(Math.hypot(50, 20) + Math.hypot(150, 20) - 200, 6);
    expect(n.near).toBe("Mid");
    // Past the width, and before the route's start beyond it: out.
    expect(nearRoute(c, { x: 150, y: 30, z: 0 })).toBeNull();
    expect(nearRoute(c, { x: -30, y: 0, z: 0 })).toBeNull();
    // Round the ends within the width: in.
    expect(nearRoute(c, { x: -20, y: 0, z: 0 })!.alongLy).toBe(0);
  });

  it("starts from the ship's own system when the route passes through it", () => {
    expect(routeAhead(ROUTE, "mid").map((p) => p.name)).toEqual(["Mid", "End"]);
    expect(routeAhead(ROUTE, "Elsewhere").map((p) => p.name)).toEqual(["Start", "Mid", "End"]);
    expect(routeAhead(ROUTE, null)).toHaveLength(3);
  });
});

describe("the index's stations along a route", () => {
  const idx = new StationsIndex(encode(SYSTEMS));

  it("lists the stations within the corridor in the order the route reaches them", () => {
    const { rows, total } = idx.alongRoute({ corridor: corridorOf(ROUTE, 25)! });
    expect(rows.map((r) => r.name)).toEqual(["Near Outpost", "Middle Port"]);
    expect(total).toBe(2);
    expect(rows[0]).toMatchObject({ system: "Near", alongLy: 10, offRouteLy: 20, near: "Start" });
    expect(rows[1]).toMatchObject({ alongLy: 50, offRouteLy: 5 });
    // A wider corridor takes in Far (30 ly off); Behind stays out (80 ly before the start).
    expect(idx.alongRoute({ corridor: corridorOf(ROUTE, 50)! }).rows.map((r) => r.name)).toEqual([
      "Near Outpost",
      "Middle Port",
      "Far Port",
    ]);
  });

  it("keeps the nearest's filters, the limit with the total, and measures from the ship", () => {
    const c = corridorOf(ROUTE, 50)!;
    expect(idx.alongRoute({ corridor: c, services: ["Universal Cartographics"] }).rows.map((r) => r.name)).toEqual([
      "Middle Port",
      "Far Port",
    ]);
    expect(idx.alongRoute({ corridor: c, settlements: true }).rows.map((r) => r.name)).toContain("Near Camp");
    expect(idx.alongRoute({ corridor: c, maxDistanceLs: 1000, minPad: "L" }).rows.map((r) => r.name)).toEqual(["Far Port"]);
    expect(idx.alongRoute({ corridor: c, from: { x: 50, y: 5, z: 0 } }).rows[1]!.distanceLy).toBe(0);
  });

  it("spreads more stations than the limit along the whole route: the shortest detour of each stretch", () => {
    const c = corridorOf(ROUTE, 50)!;
    expect(idx.alongRoute({ corridor: c }).spread).toBe(false);
    // Detours: Near 14.6 ly, Middle 0.5, Far 8.8. One stretch: Middle; two of 150 ly: Middle, then Far.
    const one = idx.alongRoute({ corridor: c, limit: 1 });
    expect(one).toMatchObject({ total: 3, spread: true });
    expect(one.rows.map((r) => r.name)).toEqual(["Middle Port"]);
    expect(idx.alongRoute({ corridor: c, limit: 2 }).rows.map((r) => r.name)).toEqual(["Middle Port", "Far Port"]);
    // Slots left over go round again: the first stretch's second best (Near Camp, nearer its arrival star than the
    // Outpost at the same detour), shown in route order.
    expect(idx.alongRoute({ corridor: c, limit: 3, settlements: true }).rows.map((r) => r.name)).toEqual([
      "Near Camp",
      "Middle Port",
      "Far Port",
    ]);
  });
});

describe("/api/stations/along and /nearest", () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const c of closers.splice(0)) await c();
    vi.doUnmock("../src/server/stationsFile.js");
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function start(over: Record<string, unknown>) {
    vi.resetModules();
    // The index's loader lives in stationsFile.ts since the 1.4.5 split.
    vi.doMock("../src/server/stationsFile.js", async (orig) => {
      const real = await orig<typeof import("../src/server/stationsFile.js")>();
      const { StationsIndex: Index } = await import("../src/server/stationsIndex.js");
      const idx = new Index(encode(SYSTEMS));
      return { ...real, loadStationsIndex: () => idx };
    });
    const { createHttpServer } = await import("../src/server/httpServer.js");
    const { server, listening } = createHttpServer({
      port: 0,
      bindHost: "127.0.0.1",
      getSnapshot: () => ({ n: 1 }) as never,
      getStatus: () => ({ ok: true }) as never,
      getCommanderPosition: () => ({ x: 0, y: 0, z: 0 }),
      getCommanderSystem: () => null,
      ...over,
    });
    await listening;
    closers.push(() => new Promise((r) => server.close(() => r())));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  const navRoute = ROUTE.map((p, i) => ({ ...p, address: i + 1, starClass: "G", visited: false }));
  const session = (system: string | null, route = navRoute) => () =>
    ({ position: null, system, route: [], mineRev: "", navRoute: route }) as never;

  it("searches the game's plotted route from the ship's system on, with the filters", async () => {
    const base = await start({ getSessionRoute: session("Mid") });
    const j = await (await fetch(`${base}/api/stations/along?route=game&corridor=50&services=Universal%20Cartographics`)).json();
    expect(j.route).toMatchObject({ source: "game", from: "Mid", to: "End", systems: 2, lengthLy: 200 });
    // From Mid on: Middle lies 50.2 ly behind Mid, out of a 50 ly corridor; Far 30 ly off, in.
    expect(j.stations.map((s: { name: string }) => s.name)).toEqual(["Far Port"]);
    expect(j.corridorLy).toBe(50);
  });

  it("says when there is no route, or the ship is at its end", async () => {
    let base = await start({ getSessionRoute: session(null, []) });
    let r = await fetch(`${base}/api/stations/along?route=game`);
    // A state, not a failure: 200 with the words.
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ code: "no-route", stations: [] });
    base = await start({ getSessionRoute: session("End") });
    r = await fetch(`${base}/api/stations/along?route=game`);
    expect((await r.json()).code).toBe("route-end");
    base = await start({});
    r = await fetch(`${base}/api/stations/along?route=neutron`);
    expect((await r.json()).code).toBe("no-route");
  });

  it("follows the neutron route being flown from the stop reached", async () => {
    const hops = ROUTE.map((p) => ({ ...p, kind: "neutron", jumps: 1, boosted: 1, refuel: false, scoopLs: null, scoopOnWay: false }));
    const base = await start({
      neutronLive: { active: () => true, hops: () => hops, position: () => ({ at: 1 }) } as never,
      shipHere: () => ({ name: "Mid", pos: null }),
    });
    const j = await (await fetch(`${base}/api/stations/along?route=neutron&corridor=900`)).json();
    expect(j.route).toMatchObject({ source: "neutron", from: "Mid", to: "End" });
    // The corridor is held to 500 ly; the systems behind Mid sit at its start (along 0), nearer the line first.
    expect(j.corridorLy).toBe(500);
    expect(j.stations.map((s: { name: string }) => s.name)).toEqual(["Middle Port", "Near Outpost", "Behind Port", "Far Port"]);
  });

  it("answers the nearest from the file while EDEXO-API is not asked, and says so", async () => {
    const base = await start({});
    expect((await (await fetch(`${base}/api/stations/status`)).json()).live).toBe(false);
    const j = await (await fetch(`${base}/api/stations/nearest?services=Refuel&limit=2&settlements=1`)).json();
    expect(j.live).toBe(false);
    expect(j.stations.map((s: { name: string }) => s.name).sort()).toEqual(["Near Camp", "Near Outpost"]);
  });

  it("marks the new stations in deployment in every list, by EDEXO-API's word", async () => {
    const until = new Date(Date.now() + 86_400_000).toISOString();
    const listed = [{ name: "Near Outpost", system: "Near" }, { name: "Far Port", system: "Far" }];
    // A service that knows the list alone: the searches themselves fall back on the file.
    const service = createServer((req, res) => {
      const known = req.url === "/v1/stations/deploying";
      res.writeHead(known ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(known ? { until, stations: listed } : { error: "not found" }));
    });
    await new Promise<void>((r) => service.listen(0, "127.0.0.1", r));
    closers.push(() => new Promise((r) => service.close(() => r())));
    vi.stubEnv("EDEXO_API_URL", `http://127.0.0.1:${(service.address() as AddressInfo).port}`);
    vi.stubEnv("EDEXO_API_READ", "1");
    const base = await start({ getSessionRoute: session("Start") });
    const { loadEngStations, nearestEngStations } = await import("../src/server/engineeringStations.js");
    const [trader] = nearestEngStations(await loadEngStations(), { what: "trader", kind: null, from: { x: 0, y: 0, z: 0 }, limit: 1 });
    listed.push({ name: trader!.name, system: trader!.system });
    const marked = async (path: string) => {
      const { stations } = (await (await fetch(`${base}/api/${path}`)).json()) as { stations: { name: string; deployingUntil?: string }[] };
      expect(stations.length).toBeGreaterThan(1);
      return stations.filter((s) => s.deployingUntil === until).map((s) => s.name);
    };
    expect(await marked("stations/nearest?limit=2&settlements=1")).toEqual(["Near Outpost"]);
    expect(await marked("stations/search?q=port")).toEqual(["Far Port"]);
    expect(await marked("stations/at?x=10&y=20&z=0")).toEqual(["Near Outpost"]);
    expect(await marked("stations/along?route=game&corridor=100")).toEqual(["Near Outpost", "Far Port"]);
    expect(await marked("engineering/nearest?what=trader&limit=3")).toEqual([trader!.name]);
  });
});
