/**
 * A route's systems many at once (owner 2026-12-10: a 150-system plotted route took 1.5 minutes one system at a time,
 * and every system EDEXO-API did not know was asked of Spansh too). EDEXO-API's batch reads (POST /v1/systems, then
 * /v1/bodies), its "no record" kept as the answer, and the systems it could not be asked about left to one at a time.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRouteSystemValues } from "../src/server/routeSystemValues.js";
import { edexoApiSystemAsSpanshDump, edexoApiSystemDumps } from "../src/server/edexoApiRemoteSystem.js";
import type { EdexoApiClient } from "../src/server/edexoApiClient.js";
import { GameStateStore } from "../src/server/gameState.js";

const online = () => vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");

afterEach(() => {
  vi.unstubAllEnvs();
});

const SYSTEM = { id64: "900000001", name: "Batch Test", x: 1, y: 2, z: 3, bodies: 2, fssBodies: 2, updated: "2026-12-01T00:00:00.000Z" };
const BODIES = [
  { bodyId: 0, name: null, kind: 1, type: "K (Yellow-Orange) Star", mass: 0.8, temp: 4800, main: true },
  { bodyId: 1, name: "1", kind: 2, type: "Earth-like world", mass: 1.1, radius: 6300, terraform: 0, distLs: 400 },
];

describe("EDEXO-API's batch reads", () => {
  it("one request on a service with /v1/route (review 2026-12-11 2b.2)", async () => {
    const postJson = vi.fn(async (path: string, body: { ids: string[]; bodies?: boolean }) => {
      expect(path).toBe("/v1/route");
      expect(body.bodies).toBe(true);
      return { ids: {}, systems: { "900000001": SYSTEM, "900000002": null }, bodies: { "900000001": BODIES }, bio: {} };
    });
    const api = { usable: true, postJson } as unknown as EdexoApiClient;
    const out = await edexoApiSystemDumps([900000001, 900000002], api);
    expect(postJson).toHaveBeenCalledTimes(1);
    expect(out!.get(900000001)).toEqual(edexoApiSystemAsSpanshDump({ system: SYSTEM, bodies: BODIES }));
    expect(out!.get(900000002)).toBeNull();
  });

  it("an older service (no /v1/route): asks which it knows, then their bodies", async () => {
    const postJson = vi.fn(async (path: string, body: { ids: string[] }) => {
      if (path === "/v1/route") return null;
      if (path === "/v1/systems") return { systems: { "900000001": SYSTEM, "900000002": null } };
      if (path === "/v1/bodies") {
        expect(body.ids).toEqual(["900000001"]);
        return { bodies: { "900000001": BODIES } };
      }
      return undefined;
    });
    const api = { usable: true, postJson } as unknown as EdexoApiClient;
    const out = await edexoApiSystemDumps([900000001, 900000002, 900000003, 900000001], api);
    expect(postJson).toHaveBeenCalledTimes(3);
    expect(postJson.mock.calls[1]![1]).toEqual({ ids: ["900000001", "900000002", "900000003"] });
    expect(out!.get(900000001)).toEqual(edexoApiSystemAsSpanshDump({ system: SYSTEM, bodies: BODIES }));
    expect(out!.get(900000002)).toBeNull();
    expect(out!.get(900000003)).toBeNull();
  });

  it("says it could not be asked when a request fails", async () => {
    const api = { usable: true, postJson: async () => undefined } as unknown as EdexoApiClient;
    expect(await edexoApiSystemDumps([900000001], api)).toBeUndefined();
  });
});

describe("a route's systems valued many at once", () => {
  const dumps = () =>
    new Map<number, Record<string, unknown> | null>([
      [900000001, edexoApiSystemAsSpanshDump({ system: SYSTEM, bodies: BODIES })],
      [900000002, null],
    ]);
  const list = [
    { addr: 900000001, name: "Batch Test" },
    { addr: 900000002, name: "Nobody's" },
    { addr: 900000003, name: "Not asked" },
  ];

  it("in one batch from EDEXO-API: its systems valued, its 'no record' the answer, Spansh never asked", async () => {
    online();
    const store = new GameStateStore();
    const fetchSystem = vi.fn();
    const fetchMany = vi.fn(async () => dumps());
    const v = createRouteSystemValues(() => store, fetchSystem as never, fetchMany);
    const out = await v.many(list);
    expect(fetchMany).toHaveBeenCalledTimes(1);
    expect(fetchMany).toHaveBeenCalledWith([900000001, 900000002, 900000003]);
    expect(fetchSystem).not.toHaveBeenCalled();
    expect(out.map((x) => [x.addr, x.state])).toEqual([
      ["900000001", "ok"],
      ["900000002", "none"],
    ]);
    expect(out[0]!.source).toBe("edexo-api");
    expect(out[0]!.bodies.map((b) => b.tag)).toEqual(["Earth-like"]);
    expect(out[1]!.error).toBe("EDEXO-API has no record of this system.");
    // Kept for the session: asked again, nothing new is fetched for the two it answered.
    fetchMany.mockClear();
    const again = await v.many(list.slice(0, 2));
    expect(fetchMany).not.toHaveBeenCalled();
    expect(again.map((x) => x.state)).toEqual(["ok", "none"]);
  });

  it("asks EDEXO-API nothing while it is not online: those systems are left to one at a time", async () => {
    const fetchMany = vi.fn(async () => dumps());
    const v = createRouteSystemValues(() => new GameStateStore(), vi.fn() as never, fetchMany);
    expect(await v.many(list)).toEqual([]);
    expect(fetchMany).not.toHaveBeenCalled();
  });

  it("leaves every system to one at a time when EDEXO-API could not be asked", async () => {
    online();
    const v = createRouteSystemValues(() => new GameStateStore(), vi.fn() as never, async () => undefined);
    expect(await v.many(list)).toEqual([]);
  });
});
