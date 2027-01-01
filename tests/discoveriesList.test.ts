import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listenLocal } from "./helpers/listenLocal.js";
import { registerDiscoveriesRoutes } from "../src/server/routes/discoveriesRoutes.js";

// My discoveries asks for the list its tab shows (1.4.4 plan §1a, target 3): the three together were 31.5 MB.
const all = {
  generatedAt: "2026-12-02T00:00:00.000Z",
  systems: [{ systemAddress: 1 }],
  bodies: [{ key: "1:2" }, { key: "1:3" }],
  stars: [{ key: "1:0" }],
};

let server: Server;
let base: string;
beforeAll(async () => {
  const app = express();
  registerDiscoveriesRoutes(app, { getDiscoveries: () => all } as never, { watchTopic: () => {} } as never);
  ({ server, base } = await listenLocal(app));
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const get = async (q: string) => (await fetch(`${base}/api/discoveries${q}`)).json();

describe("/api/discoveries", () => {
  it("answers one list with ?list=, the others empty", async () => {
    expect(await get("?list=bodies")).toEqual({ ...all, systems: [], stars: [] });
    expect(await get("?list=stars")).toEqual({ ...all, systems: [], bodies: [] });
    expect(await get("?list=systems")).toEqual({ ...all, bodies: [], stars: [] });
  });
  it("answers all three without it, or with a list it does not know", async () => {
    expect(await get("")).toEqual(all);
    expect(await get("?list=planets")).toEqual(all);
  });
});
