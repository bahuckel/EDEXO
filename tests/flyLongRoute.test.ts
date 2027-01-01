/** "Fly this route" with a route of a thousand stops: the whole app's server takes it, a neutron one and a Spansh one. */
import type { Server } from "node:http";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createHttpServer } from "../src/server/httpServer.js";
import { createNeutronLive } from "../src/server/neutronLive.js";
import type { AppSnapshot } from "../src/shared/types.js";
import { listenLocal } from "./helpers/listenLocal.js";

const STOPS = 1_000;
const live = createNeutronLive({ filePath: null, deliver: () => undefined });
let server: Server;
let base = "";
let close: () => void;
beforeAll(async () => {
  // listenLocal draws the port: the app's own server hands its requests over.
  const app = createHttpServer({
    port: 0,
    bindHost: "127.0.0.1",
    getSnapshot: () => ({ n: 1 }) as unknown as AppSnapshot,
    getStatus: () => ({ ok: true }) as never,
    getCommanderPosition: () => null,
    getCommanderSystem: () => null,
    neutronLive: live,
  });
  await app.listening;
  app.server.close();
  ({ server, base } = await listenLocal(app.server));
  close = app.closeConnections;
});
afterAll(() => {
  close();
  server.close();
});

const post = (path: string, body: unknown) => {
  const text = JSON.stringify(body);
  expect(text.length).toBeGreaterThan(48 * 1024);
  return fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: text });
};
const stop = (i: number) => ({ name: `Test Reach AB-C d1-${i}`, x: i * 50.5, y: 1.25, z: -i * 20.75, jumps: i ? 1 : 0, neutron: i % 2 === 1, refuel: false });

it("flies a neutron route", async () => {
  const hops = Array.from({ length: STOPS }, (_, i) => ({ ...stop(i), kind: i ? "waypoint" : "start", boosted: 0, scoopLs: null, scoopOnWay: false }));
  const r = await post("/api/neutron/live", { hops, plan: null });
  expect(r.status).toBe(200);
  expect(live.active()).toBe(true);
  expect(((await r.json()) as { hops: unknown[] }).hops).toHaveLength(STOPS);
});

it("flies a route from Spansh", async () => {
  const r = await post("/api/spansh-route/fly", { kind: "neutron", rangeLy: 60, keep: Array.from({ length: STOPS - 1 }, (_, i) => i + 1), stops: Array.from({ length: STOPS }, (_, i) => stop(i)) });
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ ok: true, stops: STOPS - 1 });
});
