/**
 * "Known bodies, first footfall open" (plan-galaxy-search-11122026, 2026-12-13): the requests to EDEXO-API's galaxy
 * search and its route, the answer read (walked-on bodies never offered, "unknown" never "open"), the app's own
 * predictor over the systems, and the ranking per jump. The service is a mock: nothing here asks the real one.
 */
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { EdexoApiClient, type EdexoApiReply } from "../src/server/edexoApiClient.js";
import { edexoApiSystemAsSpanshDump } from "../src/server/edexoApiRemoteSystem.js";
import { GameStateStore } from "../src/server/gameState.js";
import { setLookupMode } from "../src/server/lookupPolicy.js";
import { createHttpServer, type HttpServerOptions } from "../src/server/httpServer.js";
import { forgetHunt, rememberKnownHunt } from "../src/server/galaxyHuntLookups.js";
import type { KnownBodiesDTO } from "../src/shared/dto/expedition.js";
import { knownSourceLine } from "../src/client/ExpeditionKnownBodies.js";
import {
  KNOWN_BODIES_FIRST_LY,
  KNOWN_BODIES_LIMIT,
  UNKNOWN_OPEN_SHARE,
  knownBodies,
  knownBodiesFilters,
  knownBodiesStatus,
  knownBodyHits,
  rankKnownSystems,
  rankedValue,
  resetKnownBodiesCache,
  type BodyPrediction,
  type KnownBodyHit,
} from "../src/server/galaxySearchKnownBodies.js";

const SHIP = { x: 100, y: -20, z: 30_000 };
const ON = () => ({ offered: true, why: null });

afterEach(() => {
  resetKnownBodiesCache();
  setLookupMode("api-then-others");
});

/** A body of EDEXO-API's galaxy answer (its resolveBodies shape). */
const apiBody = (id64: string, system: string, bodyId: number, over: Record<string, unknown> = {}) => ({
  system, id64, x: SHIP.x + 10, y: SHIP.y, z: SHIP.z, region: "Empyrean Straits", bodyId, name: String(bodyId), kind: 2,
  type: "Rocky body", landable: true, gravity: 0.15, temp: 180, pressure: 0.01, atmosphere: "Thin Carbon dioxide", volcanism: null,
  bio: 2, geo: 0, genera: null, distLs: 400 + bodyId, distanceLy: 10, ...over,
});

/** A client whose POSTs are answered in turn, each request kept. */
function mockApi(replies: Array<EdexoApiReply | ((path: string, body: unknown) => EdexoApiReply)>) {
  const asked: Array<{ path: string; body: unknown }> = [];
  const api = new EdexoApiClient({
    base: "http://api.test",
    isEnabled: () => true,
    get: async () => ({ status: 500, body: "" }),
    post: async (url, body) => {
      const path = url.replace("http://api.test", "");
      const parsed = JSON.parse(body) as unknown;
      asked.push({ path, body: parsed });
      const r = replies.length > 1 ? replies.shift()! : replies[0]!;
      return typeof r === "function" ? r(path, parsed) : r;
    },
  });
  return { api, asked };
}
const ok = (j: unknown): EdexoApiReply => ({ status: 200, body: JSON.stringify(j) });

describe("the galaxy search's requests", () => {
  it("asks for landable bodies with biology near the ship, the open ones first, then open-or-unknown", () => {
    const f = knownBodiesFilters({ from: SHIP, radiusLy: 1000, jumpRangeLy: 60, unknown: "include" });
    expect(f).toEqual([
      { landable: true, bioMin: 1, near: { ...SHIP, r: 1000 }, sort: "distance", limit: KNOWN_BODIES_LIMIT, footfall: "open" },
      { landable: true, bioMin: 1, near: { ...SHIP, r: 1000 }, sort: "distance", limit: KNOWN_BODIES_LIMIT, footfall: "open-or-unknown" },
    ]);
    expect(KNOWN_BODIES_LIMIT).toBe(200);
    // Unknown left out: one search; the radius held to the service's 5,000 ly.
    const one = knownBodiesFilters({ from: SHIP, radiusLy: 9000, jumpRangeLy: 60, unknown: "exclude" });
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ footfall: "open", near: { r: 5000 } });
  });
});

describe("the answer read", () => {
  it("never offers a body walked on, marks one without a flag unknown, and keeps one row per body", () => {
    const open = { bodies: [apiBody("7", "Sys A", 1, { footfalled: false, footfallAt: "2026-11-03T10:00:00.000Z" }), apiBody("7", "Sys A", 2, { footfalled: true })] };
    const both = {
      bodies: [
        apiBody("7", "Sys A", 1, { footfalled: false, footfallAt: "2026-11-03T10:00:00.000Z" }),
        apiBody("7", "Sys A", 3),
        apiBody("8", "Sys B", 0, { name: null }),
        { ...apiBody("9", "Sys C", 1), x: null },
        apiBody("not-a-number", "Sys D", 1),
      ],
    };
    const hits = knownBodyHits([open, both], SHIP);
    expect(hits.map((h) => [h.name, h.footfall, h.footfallAt])).toEqual([
      ["Sys A 1", "open", "2026-11-03T10:00:00.000Z"],
      ["Sys A 3", "unknown", null],
      ["Sys B", "unknown", null],
    ]);
  });
});

const hit = (id64: string, system: string, bodyId: number, distanceLy: number, footfall: "open" | "unknown"): KnownBodyHit => ({
  id64, system, x: 0, y: 0, z: 0, distanceLy, bodyId, name: `${system} ${bodyId}`, footfall, footfallAt: footfall === "open" ? "2026-11-03T10:00:00.000Z" : null,
  bioSignals: 2, type: "Rocky body", distLs: 100,
});
const pred = (baseCr: number): BodyPrediction => ({
  baseCr,
  species: [{ name: "Stratum Tectonicas", chancePct: 60, cr: 19_010_800 }],
  genera: ["Stratum"],
  loggedByOthers: false,
});

describe("the ranking", () => {
  it("values an open body at ×5 and an unknown one at the measured share still open", () => {
    expect(rankedValue(1_000_000, "open")).toBe(5_000_000);
    expect(UNKNOWN_OPEN_SHARE).toBe(0.5);
    expect(rankedValue(1_000_000, "unknown")).toBe(3_000_000);
  });

  it("ranks systems by their bodies' value per jump, as the boxel hunt ranks boxels", () => {
    const base = new Map([
      ["Near 1", 2_000_000], // 10 M open, 1 jump
      ["Far 1", 3_000_000], // 15 M open ...
      ["Far 2", 3_000_000], // ... + 9 M unknown = 24 M over 4 jumps: 6 M a jump
      ["Mid 1", 4_000_000], // 12 M unknown, 2 jumps: 6 M a jump, nearer than Far
    ]);
    const systems = rankKnownSystems(
      [hit("1", "Near", 1, 40, "open"), hit("2", "Far", 1, 200, "open"), hit("2", "Far", 2, 200, "unknown"), hit("3", "Mid", 1, 70, "unknown")],
      (h) => pred(base.get(h.name)!),
      60,
    );
    expect(systems.map((s) => [s.name, s.jumps, s.valueCr, s.valuePerJump])).toEqual([
      ["Near", 1, 10_000_000, 10_000_000],
      ["Mid", 2, 12_000_000, 6_000_000],
      ["Far", 4, 24_000_000, 6_000_000],
    ]);
    expect(systems[2]!.bodies.map((b) => [b.name, b.valueCr])).toEqual([["Far 1", 15_000_000], ["Far 2", 9_000_000]]);
    // A body the predictor has nothing for is listed at 0, never dropped.
    expect(rankKnownSystems([hit("4", "Blank", 1, 10, "open")], () => null, 60)[0]!.bodies[0]!.valueCr).toBe(0);
  });
});

describe("the whole question, against a mock EDEXO-API", () => {
  const dumpOf = (id64: string, name: string, bodies: Array<Record<string, unknown>>) =>
    edexoApiSystemAsSpanshDump({ system: { id64, name, x: SHIP.x + 10, y: SHIP.y, z: SHIP.z, fssBodies: bodies.length + 1 }, bodies: [
      { bodyId: 0, name: null, kind: 1, type: "K (Yellow-Orange) Star", main: true, mass: 0.8, radius: 0.9, distLs: 0 },
      ...bodies,
    ] });

  it("asks the galaxy search, then the systems' bodies; predicts and ranks; kept ten minutes", async () => {
    const { api, asked } = mockApi([
      ok({ store: "duckdb", asOf: "2026-12-12T20:00:00", more: false, bodies: [apiBody("7", "Sys A", 1, { footfalled: false, footfallAt: "2026-11-03T10:00:00.000Z" })] }),
      ok({ store: "duckdb", asOf: "2026-12-12T20:00:00", more: true, bodies: [apiBody("7", "Sys A", 1, { footfalled: false }), apiBody("7", "Sys A", 2)] }),
    ]);
    const fetched: number[][] = [];
    const r = await knownBodies({ from: SHIP, radiusLy: 1000, jumpRangeLy: 60, unknown: "include" }, null, {
      api,
      status: ON,
      fetchSystems: async (ids) => {
        fetched.push(ids);
        return new Map([[7, dumpOf("7", "Sys A", [apiBody("7", "Sys A", 1), apiBody("7", "Sys A", 2)])]]);
      },
      predict: (sys) => new Map([[1, pred(2_000_000)], [2, pred(1_000_000)]].filter(([id]) => sys.bio.some((b) => b.bodyId === id)) as Array<[number, BodyPrediction]>),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(asked.map((a) => a.path)).toEqual(["/v1/galaxy/bodies", "/v1/galaxy/bodies"]);
    expect((asked[0]!.body as { filter: { footfall: string } }).filter.footfall).toBe("open");
    expect(fetched).toEqual([[7]]);
    expect(r.dto).toMatchObject({ source: "edexo-api", store: "duckdb", asOf: "2026-12-12T20:00:00", unknown: "include", bodiesAsked: 2, more: true, missing: 0 });
    expect(r.dto.systems.map((s) => [s.name, s.valueCr, s.jumps])).toEqual([["Sys A", 13_000_000, 1]]);
    expect(r.dto.systems[0]!.bodies.map((b) => [b.name, b.footfall, b.footfallAt])).toEqual([
      ["Sys A 1", "open", "2026-11-03T10:00:00.000Z"],
      ["Sys A 2", "unknown", null],
    ]);
    // The same question within ten minutes: nothing asked again.
    const again = await knownBodies({ from: SHIP, radiusLy: 1000, jumpRangeLy: 60, unknown: "include" }, null, { api, status: ON, predict: () => new Map() });
    expect(again.ok && again.dto.systems[0]!.valueCr).toBe(13_000_000);
    expect(asked).toHaveLength(2);
  });

  it("asks the systems through one POST /v1/route with bodies; a system it no longer knows is left out", async () => {
    const { api, asked } = mockApi([
      ok({ store: "duckdb", asOf: null, bodies: [apiBody("7", "Sys A", 1, { footfalled: false }), apiBody("8", "Sys B", 1, { footfalled: false })] }),
      (path, body) => {
        expect(path).toBe("/v1/route");
        expect(body).toEqual({ ids: ["7", "8"], bodies: true });
        return ok({
          systems: { "7": { id64: "7", name: "Sys A", x: SHIP.x + 10, y: SHIP.y, z: SHIP.z, bodies: 2 }, "8": null },
          bodies: { "7": [{ bodyId: 0, name: null, kind: 1, type: "K (Yellow-Orange) Star", main: true }, apiBody("7", "Sys A", 1)] },
        });
      },
    ]);
    const r = await knownBodies({ from: SHIP, radiusLy: 500, jumpRangeLy: 60, unknown: "exclude" }, null, { api, status: ON, predict: () => new Map([[1, pred(1_000_000)]]) });
    expect(r.ok && r.dto.systems.map((s) => s.name)).toEqual(["Sys A"]);
    expect(r.ok && r.dto.missing).toBe(1);
    expect(asked.map((a) => a.path)).toEqual(["/v1/galaxy/bodies", "/v1/route"]);
  });

  it("leaves out a body his journals show walked on, whatever the service's older flag says (2026-12-16)", async () => {
    const { api } = mockApi([
      ok({ store: "duckdb", asOf: null, bodies: [apiBody("7", "Sys A", 1, { footfalled: false }), apiBody("7", "Sys A", 2, { footfalled: false })] }),
      () =>
        ok({
          systems: { "7": { id64: "7", name: "Sys A", x: SHIP.x + 10, y: SHIP.y, z: SHIP.z, bodies: 3 } },
          bodies: { "7": [{ bodyId: 0, name: null, kind: 1, type: "K (Yellow-Orange) Star", main: true }, apiBody("7", "Sys A", 1), apiBody("7", "Sys A", 2)] },
        }),
    ]);
    const store = new GameStateStore();
    // His own disembark on body 1 (gameStateEventsOrganic records every walk this way).
    store.observeFootfall("7:1", true, "journal", "2026-05-01T10:00:00Z");
    const r = await knownBodies({ from: SHIP, radiusLy: 500, jumpRangeLy: 60, unknown: "exclude" }, store, {
      api,
      status: ON,
      predict: () => new Map([[1, pred(1_000_000)], [2, pred(2_000_000)]]),
    });
    expect(r.ok && r.dto.systems[0]!.bodies.map((b) => b.bodyId)).toEqual([2]);
    expect(r.ok && r.dto.walkedByYou).toBe(1);
    expect(r.ok && knownSourceLine(r.dto)).toContain("1 body you already walked on left out");
  });

  it("asks 1,000 ly first for a bigger radius, and the whole radius only when that is not full (2026-12-13)", async () => {
    const radii = (asked: Array<{ path: string; body: unknown }>) =>
      asked.filter((a) => a.path === "/v1/galaxy/bodies").map((a) => (a.body as { filter: { near: { r: number } } }).filter.near.r);
    const noSystems = ok({ systems: {}, bodies: {} });
    // Full at 1,000 ly ("more"): the 5,000 ly sphere would bring the same nearest 200.
    const full = mockApi([(path) => (path === "/v1/galaxy/bodies" ? ok({ more: true, bodies: [] }) : noSystems)]);
    resetKnownBodiesCache();
    const r1 = await knownBodies({ from: SHIP, radiusLy: 5000, jumpRangeLy: 60, unknown: "exclude" }, null, { api: full.api, status: ON, predict: () => new Map() });
    expect(r1.ok).toBe(true);
    expect(radii(full.asked)).toEqual([KNOWN_BODIES_FIRST_LY]);
    // Not full: the whole radius, and its answer is the one kept.
    const sparse = mockApi([(path, body) => (path === "/v1/galaxy/bodies" ? ok({ more: (body as { filter: { near: { r: number } } }).filter.near.r === 5000, bodies: [] }) : noSystems)]);
    resetKnownBodiesCache();
    const r2 = await knownBodies({ from: SHIP, radiusLy: 5000, jumpRangeLy: 60, unknown: "include" }, null, { api: sparse.api, status: ON, predict: () => new Map() });
    expect(r2.ok && r2.dto.more).toBe(true);
    expect(radii(sparse.asked)).toEqual([1000, 5000, 1000, 5000]);
    // 1,000 ly and less: asked once.
    const small = mockApi([(path) => (path === "/v1/galaxy/bodies" ? ok({ more: false, bodies: [] }) : noSystems)]);
    resetKnownBodiesCache();
    await knownBodies({ from: SHIP, radiusLy: 500, jumpRangeLy: 60, unknown: "exclude" }, null, { api: small.api, status: ON, predict: () => new Map() });
    expect(radii(small.asked)).toEqual([500]);
  });

  it("the wider search failing keeps the 1,000 ly answer, said so and not kept for ten minutes (review 2026-12-15 L2)", async () => {
    const noSystems = ok({ systems: {}, bodies: {} });
    let wideFails = true;
    const m = mockApi([
      (path, body) => {
        if (path !== "/v1/galaxy/bodies") return noSystems;
        const r = (body as { filter: { near: { r: number } } }).filter.near.r;
        if (r === 5000 && wideFails) return { status: 503, body: JSON.stringify({ error: "stopped at 20 s" }) };
        return ok({ more: false, bodies: [] });
      },
    ]);
    resetKnownBodiesCache();
    const q = { from: SHIP, radiusLy: 5000, jumpRangeLy: 60, unknown: "exclude" as const };
    const r = await knownBodies(q, null, { api: m.api, status: ON, predict: () => new Map() });
    expect(r.ok).toBe(true);
    expect(r.ok && r.dto.narrowedToLy).toBe(KNOWN_BODIES_FIRST_LY);
    expect(r.ok && knownSourceLine(r.dto)).toContain("searched only to 1,000 ly: the wider search did not answer");
    // asked again: the whole radius is tried again (the narrowed answer was not kept)
    wideFails = false;
    const again = await knownBodies(q, null, { api: m.api, status: ON, predict: () => new Map() });
    expect(again.ok && again.dto.narrowedToLy).toBeUndefined();
  });

  it("says what the service said when it cannot search (no flags yet), and its 503 opens no breaker", async () => {
    const { api } = mockApi([{ status: 503, body: JSON.stringify({ error: "this galaxy file has no footfall flags yet" }) }]);
    const r = await knownBodies({ from: SHIP, radiusLy: 500, jumpRangeLy: 60, unknown: "exclude" }, null, { api, status: ON, predict: () => new Map() });
    expect(r).toEqual({ ok: false, status: 503, error: "EDEXO-API: this galaxy file has no footfall flags yet" });
    expect(api.usable).toBe(true);
    // An older service without the galaxy search answers 404.
    const old = mockApi([{ status: 404, body: "" }]);
    const r2 = await knownBodies({ from: SHIP, radiusLy: 500, jumpRangeLy: 60, unknown: "exclude" }, null, { api: old.api, status: ON, predict: () => new Map() });
    expect(r2.ok).toBe(false);
    expect(!r2.ok && r2.error).toContain("does not offer the galaxy search");
  });

  it("is not offered with EDEXO-API switched off, nor while EDEXO-API is offline", async () => {
    setLookupMode("others-only");
    expect(knownBodiesStatus()).toEqual({ offered: false, why: expect.stringContaining("EDEXO-API is switched off in Options → Online data") });
    const { api, asked } = mockApi([ok({ bodies: [] })]);
    const r = await knownBodies({ from: SHIP, radiusLy: 500, jumpRangeLy: 60, unknown: "include" }, null, { api, predict: () => new Map() });
    expect(r.ok).toBe(false);
    expect(asked).toHaveLength(0);
    setLookupMode("api-then-others");
    // Under the test runner EDEXO-API is not online (no EDEXO_API_URL).
    expect(knownBodiesStatus().offered).toBe(false);
  });

  it("runs the app's own species predictor over a system from EDEXO-API", async () => {
    const thin = apiBody("7", "Sys A", 1, { footfalled: false, footfallAt: "2026-11-03T10:00:00.000Z", genera: String(1 << 12) });
    const { api } = mockApi([ok({ store: "duckdb", asOf: null, bodies: [thin] })]);
    const r = await knownBodies({ from: SHIP, radiusLy: 500, jumpRangeLy: 60, unknown: "exclude" }, new GameStateStore(), {
      api,
      status: ON,
      fetchSystems: async () => new Map([[7, dumpOf("7", "Sys A", [thin])]]),
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = r.dto.systems[0]!.bodies[0]!;
    expect(b.species.length).toBeGreaterThan(0);
    expect(b.species.some((s) => /Stratum/.test(s.name))).toBe(true);
    expect(b.baseCr).toBeGreaterThan(0);
    expect(b.valueCr).toBe(rankedValue(b.baseCr, "open"));
  });
});

describe("the routes", () => {
  const closers: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const c of closers.splice(0)) await c();
  });

  it("say whether the mode is offered, and answer 503 with why when it is not", async () => {
    const { server, listening } = createHttpServer({
      port: 0,
      bindHost: "127.0.0.1",
      getSnapshot: () => ({}) as never,
      getStatus: () => ({}) as never,
      getCommanderPosition: () => null,
      getCommanderSystem: () => null,
      scheduleBroadcast: () => undefined,
    } as HttpServerOptions);
    await listening;
    closers.push(() => new Promise((res) => server.close(() => res())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    setLookupMode("others-only");
    const status = (await (await fetch(`${base}/api/expedition/known-bodies/status`)).json()) as { offered: boolean; why: string };
    expect(status.offered).toBe(false);
    expect(status.why).toContain("EDEXO-API is switched off");
    const r = await fetch(`${base}/api/expedition/known-bodies?x=0&y=0&z=0`);
    expect(r.status).toBe(503);
    expect(((await r.json()) as { error: string }).error).toContain("EDEXO-API is switched off");
    expect((await fetch(`${base}/api/expedition/known-bodies`)).status).toBe(400);
  });

  it("give the HUD's Hunt line the last answer's best body from the ship, by its genus, without asking EDEXO-API", async () => {
    const store = new GameStateStore();
    store.commanderPos = { x: 0, y: 0, z: 0 };
    store.currentSystemAddress = 3;
    store.visitedSystems.set(2, "Old");
    const { server, listening } = createHttpServer({
      port: 0,
      bindHost: "127.0.0.1",
      getSnapshot: () => ({}) as never,
      getStatus: () => ({}) as never,
      getCommanderPosition: () => null,
      getCommanderSystem: () => null,
      getJournalStore: () => store,
      scheduleBroadcast: () => undefined,
    } as HttpServerOptions);
    await listening;
    closers.push(() => new Promise((res) => server.close(() => res())));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const b = (bodyId: number, valueCr: number, genera: string[], footfall: "open" | "unknown" = "open") => ({
      bodyId, name: `B ${bodyId}`, footfall, footfallAt: null, bioSignals: 1, type: null, distLs: null, baseCr: valueCr / 5, valueCr, species: [], genera,
    });
    const s = (id64: string, x: number, bodies: ReturnType<typeof b>[]) => ({
      id64, name: `S ${id64}`, x, y: 0, z: 0, distanceLy: 0, jumps: 1, valueCr: 0, valuePerJump: 0, bodies,
    });
    const dto: KnownBodiesDTO = {
      source: "edexo-api", store: null, asOf: null, from: { x: 0, y: 0, z: 0 }, radiusLy: 1000, jumpRangeLy: 50, unknown: "include",
      unknownShare: 0.5, bodiesAsked: 4, more: false, missing: 0,
      systems: [s("1", 40, [b(1, 40_000_000, ["Stratum"])]), s("2", 10, [b(2, 90_000_000, ["Bacterium"])]), s("3", 500, [b(3, 30_000_000, ["Stratum"], "unknown")]), s("4", 10, [b(4, 5_000_000, ["Bacterium"])])],
    };
    const hunt = async () => ((await (await fetch(`${base}/api/expedition/hunt`)).json()) as { hunt: { label: string; body: { name: string; distanceLy: number; footfall: string } | null } | null }).hunt;
    // System 2 was flown to before the answer came: it stays in.
    rememberKnownHunt(dto, null, new Set(["2"]));
    expect((await hunt())!.body).toMatchObject({ name: "B 2", distanceLy: 10, footfall: "open" });
    // By genus: Stratum's best from here is system 1 (40 M in 1 jump) over 3 (30 M in 10).
    rememberKnownHunt(dto, "Stratum", new Set(["2"]));
    expect(await hunt()).toMatchObject({ label: "Stratum, first footfall", body: { name: "B 1" } });
    // Flown to since: system 1 drops off; the one the ship is in (3) stays, so the body to land on shows.
    store.visitedSystems.set(1, "S 1");
    store.visitedSystems.set(3, "S 3");
    expect((await hunt())!.body).toMatchObject({ name: "B 3", footfall: "unknown" });
    forgetHunt();
    expect(await hunt()).toBeNull();
  });
});
