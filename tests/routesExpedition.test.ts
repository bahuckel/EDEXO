/**
 * Route tests for the expedition planner (pre-release review, 2026-10-12): the async handlers answer a throw with a
 * 500 instead of an unhandled rejection (which ends the server process), validate their input, and the boxel card
 * builds the tile index without blocking. A real server on port 0 with stub options.
 */
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpServer, type HttpServerOptions } from "../src/server/httpServer.js";
import { systemPrefixOf } from "../src/server/expedition.js";
import { forgetHunt, setGalaxyHuntLookupService } from "../src/server/galaxyHuntLookups.js";

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) await c();
  forgetHunt();
});

async function start(extra: Partial<HttpServerOptions> = {}) {
  const { server, listening } = createHttpServer({
    port: 0,
    bindHost: "127.0.0.1",
    getSnapshot: () => ({}) as never,
    getStatus: () => ({}) as never,
    getCommanderPosition: () => null,
    getCommanderSystem: () => null,
    scheduleBroadcast: () => undefined,
    ...extra,
  } as HttpServerOptions);
  await listening;
  const port = (server.address() as AddressInfo).port;
  closers.push(() => new Promise((r) => server.close(() => r())));
  return async (path: string) => {
    const r = await fetch(`http://127.0.0.1:${port}${path}`);
    return { status: r.status, json: (await r.json().catch(() => null)) as Record<string, unknown> | null };
  };
}

describe("a search by helium and name", () => {
  it("answers it, looks its first boxels up, and hands a whole-galaxy one to the HUD", async () => {
    const get = await start({ getCommanderPosition: () => ({ x: 0, y: 0, z: 20000 }) } as Partial<HttpServerOptions>);
    // In place of the server's own look-ups, which would ask Spansh.
    const asked: string[] = [];
    setGalaxyHuntLookupService({ get: () => null, status: () => null, start: (p) => asked.push(p) < 0, stop() {}, highest: async () => null });
    const sphere = await get("/api/expedition/field?radius=2000&target=helium:29.5&open=1&limit=5");
    expect(sphere.status).toBe(200);
    expect(sphere.json).toMatchObject({ target: "helium:29.5", open: true, helium: { min: 29.5, first: "near" }, lookups: { queued: expect.any(Number) } });
    expect(`${asked[0]}1`).toBe(systemPrefixOf((sphere.json!.boxels as { name: string }[])[0]!.name) + "1");
    // A sphere is no hunt for the HUD, and the header's own light ask looks nothing up.
    expect((await get("/api/expedition/hunt")).json).toEqual({ hunt: null });
    expect((await get("/api/expedition/field?radius=2000&target=helium:29.5&limit=5&light=1")).json).not.toHaveProperty("lookups");
    const galaxy = await get("/api/expedition/field?galaxy=1&target=helium:29.5&name=gg-&first=high&limit=5");
    const first = (galaxy.json!.boxels as { name: string; helium: { pct: number } }[])[0]!;
    expect(first.name).toMatch(/ GG-[A-Z] /);
    expect((await get("/api/expedition/hunt")).json).toMatchObject({ hunt: { target: "helium:29.5", label: "helium", boxel: { name: first.name, helium: { pct: first.helium.pct } } } });
    // A sector that is none leaves the hunt as it was.
    expect((await get("/api/expedition/field?galaxy=1&target=helium:29.5&name=Nosuch")).json).toMatchObject({ noSector: "Nosuch", boxels: [] });
    expect((await get("/api/expedition/hunt")).json).toMatchObject({ hunt: { boxel: { name: first.name } } });
  });

  it("hands the known boxels' size on to the HUD's hunt", async () => {
    const get = await start({ getCommanderPosition: () => ({ x: 0, y: 0, z: 20000 }) } as Partial<HttpServerOptions>);
    setGalaxyHuntLookupService({ get: () => null, status: () => null, start: () => false, stop() {}, highest: async () => null });
    const f = await get("/api/expedition/field?galaxy=1&target=star:Wolf-Rayet&limit=5&known=1&sysFrom=10&sysTo=x");
    expect(f.json).toMatchObject({ known: true, systemsFrom: 10, knownAsk: "off" });
    expect(f.json).not.toHaveProperty("systemsTo");
    const rows = f.json!.boxels as { name: string; proven: { systems: number } }[];
    expect(rows.length && rows.every((b) => b.proven.systems >= 10)).toBe(true);
    expect((await get("/api/expedition/hunt")).json).toMatchObject({ hunt: { target: "star:Wolf-Rayet", boxel: { name: rows[0]!.name } } });
  });
});

describe("expedition routes", () => {
  it("ask for a position or stops before doing anything", async () => {
    const get = await start();
    expect((await get("/api/expedition/ends")).status).toBe(400);
    expect((await get("/api/expedition/plan?x=0&y=0&z=0")).status).toBe(400);
    expect((await get("/api/expedition/boxel?key=nonsense&x=0&y=0&z=0")).status).toBe(400);
  });

  it("answer a throw with a 500 and keep serving", async () => {
    const get = await start({
      getJournalStore: () => {
        throw new Error("journal store gone");
      },
    } as Partial<HttpServerOptions>);
    const r = await get("/api/expedition/boxel?key=d:39,31,19:0&x=0&y=0&z=0");
    expect(r.status).toBe(500);
    expect(String(r.json?.error)).toMatch(/journal store gone/);
    // Still up.
    expect((await get("/api/expedition/targets")).status).toBe(200);
  });
});
