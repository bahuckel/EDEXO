/**
 * What the Neutron drawer asks the server (`/api/neutron/plan`): a plan on from a destination already reached, a list of
 * more stops than a route takes, what a plan was made with, and a page that goes away while its stops are looked up.
 */
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { registerNeutronRoutes } from "../src/server/routes/neutronRoutes.js";
import { listenLocal } from "./helpers/listenLocal.js";

/** The galaxy index's turn: a test can hold the look-up of the stops. */
const tiles = vi.hoisted(() => ({ wait: Promise.resolve() as Promise<void>, asked: 0 }));
const within = vi.hoisted(() => vi.fn((): unknown[] => []));
vi.mock("../src/server/neutronIndex.js", async (own) => ({ ...(await own<object>()), loadNeutronIndex: () => ({ within, nameOf: () => "", addressOf: () => 0 }) }));
vi.mock("../src/server/galaxyTiles.js", async (own) => ({ ...(await own<object>()), tileIndexAsync: () => (tiles.asked++, tiles.wait.then(() => null)) }));

let server: Server;
let base = "";
beforeAll(async () => {
  const store = new GameStateStore();
  store.apply({ timestamp: "2026-12-01T10:00:00Z", event: "FSDJump", StarSystem: "Test Haven", SystemAddress: 11, StarPos: [100, 0, 0] } as never);
  const app = express().use(express.json());
  registerNeutronRoutes(app, { getJournalStore: () => store } as never, { root: ".", watchTopic: () => undefined } as never);
  ({ server, base } = await listenLocal(app));
});
afterAll(() => void server.close());
beforeEach(() => {
  tiles.wait = Promise.resolve();
  tiles.asked = 0;
  within.mockClear();
});

const plan = (waypoints: object[], more: object = {}, signal?: AbortSignal) =>
  fetch(`${base}/api/neutron/plan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ waypoints, rangeLy: 60, jumpsPerTank: 6, ...more }),
    signal,
  });
type Answer = { hops: { name: string }[]; waypoints: { name: string }[]; ship: { rangeLy: number; boost?: number }; error?: string };
/** Where the ship is, as the drawer sends it: a name and a place. */
const here = { name: "Test Haven", x: 100, y: 0, z: 0 };
const stop = (i: number) => ({ name: `Test Reach AB-C d1-${i}`, x: 100 + i * 20, y: 0, z: 0, address: 100 + i });

describe("asking for a neutron plan", () => {
  it("goes on to the next stop from a destination still in the list", async () => {
    // The stop was put there by a station's place, a light year's fraction off: one system all the same.
    for (const reached of [{ ...here, address: 11 }, { ...here, x: 100.5, address: 11 }, here]) {
      const r = (await (await plan([here, reached, stop(4)])).json()) as Answer;
      expect(r.hops.map((h) => h.name)).toEqual(["Test Haven", stop(4).name]);
      expect(r.waypoints.map((w) => w.name)).toEqual(["Test Haven", stop(4).name]);
    }
  });

  it("keeps a stop that comes back to a system later on", async () => {
    const r = (await (await plan([here, stop(4), here])).json()) as Answer;
    expect(r.hops.map((h) => h.name)).toEqual(["Test Haven", stop(4).name, "Test Haven"]);
  });

  it("says so when the only stop is where the ship is", async () => {
    const r = await plan([here, { ...here, address: 11 }]);
    expect(r.status).toBe(400);
    expect(((await r.json()) as Answer).error).toBe("That is where the route starts: add another system to go to.");
  });

  it("says how many stops are too many, and drops none unseen", async () => {
    const all = Array.from({ length: 22 }, (_, i) => stop(i + 1));
    const r = await plan([here, ...all]);
    expect(r.status).toBe(400);
    expect(((await r.json()) as Answer).error).toBe("A route takes 20 systems at most, the start among them: take 3 stops out first.");
    const full = (await (await plan([here, ...all.slice(0, 19)])).json()) as Answer;
    expect(full.waypoints).toHaveLength(20);
  });

  it("says what it was planned with: the range, and the supercharge when one was picked", async () => {
    expect(((await (await plan([here, stop(4)], { rangeLy: 52.25, boost: 6 })).json()) as Answer).ship).toMatchObject({ rangeLy: 52.25, boost: 6 });
    expect(((await (await plan([here, stop(4)])).json()) as Answer).ship).not.toHaveProperty("boost");
  });

  it("plans nothing for a page that went away while its stops were looked up", async () => {
    let found = () => {};
    tiles.wait = new Promise<void>((r) => (found = r));
    const page = new AbortController();
    const asked = plan([here, stop(4)], {}, page.signal).catch((e: Error) => e.name);
    await vi.waitFor(() => expect(tiles.asked).toBe(1));
    page.abort();
    expect(await asked).toBe("AbortError");
    // The server hears of it a moment later.
    await new Promise((r) => setTimeout(r, 50));
    found();
    await new Promise((r) => setTimeout(r, 50));
    expect(within).not.toHaveBeenCalled();
  });
});
