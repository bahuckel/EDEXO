/**
 * "Open in EDSY" and "Open in Coriolis" at the server (engineeringRoutes.ts): a short local link answers with the site's
 * import link, for an owned ship and for a saved build the page sent.
 */
import type { Server } from "node:http";
import { gunzipSync } from "node:zlib";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { HttpServerOptions } from "../src/server/httpServerTypes";
import { registerEngineeringRoutes } from "../src/server/routes/engineeringRoutes";
import { keptBuilds } from "../src/server/shipLinks";
import { engineeringLine, newEngineering } from "../src/shared/engineeringState";
import { listenLocal } from "./helpers/listenLocal.js";

const event = (name: string) => ({ event: "Loadout", Ship: "mandalay", ShipName: name, ShipIdent: "T-01", Modules: [{ Slot: "Slot01_Size6", Item: "int_fuelscoop_size6_class5", On: true, Priority: 0 }] });
const engineering = newEngineering();
engineeringLine(engineering, { timestamp: "2026-01-01T00:00:00Z", ShipID: 7, ...event("Owned") });

let server: Server;
let base = "";
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  registerEngineeringRoutes(app, { getJournalStore: () => ({ engineering }) } as unknown as HttpServerOptions);
  ({ server, base } = await listenLocal(app));
});
afterAll(() => void server.close());

const open = async (query: string) => {
  const r = await fetch(`${base}/api/engineering/ship-link?${query}`, { redirect: "manual" });
  return { status: r.status, to: r.headers.get("location") ?? "" };
};
const send = (body: unknown) => fetch(`${base}/api/engineering/build-link`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const inside = (url: string) => JSON.parse(gunzipSync(Buffer.from(decodeURIComponent(url.split(/I=|data=/)[1]!), "base64url")).toString("utf8")) as { ShipName: string };

describe("the short link", () => {
  it.each([
    ["", "https://edsy.org/#/I="],
    ["&site=edsy", "https://edsy.org/#/I="],
    ["&site=coriolis", "https://coriolis.io/import?data="],
    ["&site=https://example.com", "https://edsy.org/#/I="],
  ])("opens a ship and a build (%s)", async (site, at) => {
    const ship = await open(`ship=7${site}`);
    expect(ship.status).toBe(302);
    expect(ship.to.startsWith(at)).toBe(true);
    expect(inside(ship.to).ShipName).toBe("Owned");
    const { id } = (await (await send({ loadout: event("Saved") })).json()) as { id: string };
    const build = await open(`build=${id}${site}`);
    expect(build.status).toBe(302);
    expect(build.to.startsWith(at)).toBe(true);
    expect(inside(build.to)).toEqual(event("Saved"));
  });

  it("gives the build's texts to copy too", async () => {
    const j = (await (await send({ loadout: event("Saved") })).json()) as { slef: string; edsyUrl: string };
    expect(inside(j.edsyUrl)).toEqual(event("Saved"));
    expect(JSON.parse(j.slef)).toMatchObject([{ header: { appName: "EDEXO Compare" }, data: event("Saved") }]);
  });

  it("knows no other ship or build, and takes nothing that is no build", async () => {
    expect((await open("ship=8")).status).toBe(404);
    expect((await open("build=nothing")).status).toBe(404);
    for (const body of [{}, { loadout: null }, { loadout: { Ship: "mandalay" } }, { loadout: { Ship: "mandalay", Modules: [] } }, { loadout: { Modules: [{}] } }]) expect((await send(body)).status).toBe(400);
  });
});

describe("the builds it keeps", () => {
  it("are the 50 shown last; the same build is one", () => {
    const { keep, get } = keptBuilds();
    const ids = Array.from({ length: 50 }, (_, i) => keep({ n: i }));
    expect(keep({ n: 0 })).toBe(ids[0]); // shown again: the newest
    keep({ n: 50 });
    expect(get(ids[0])).toEqual({ n: 0 });
    expect(get(ids[1])).toBeNull();
    expect(get(ids[2])).toEqual({ n: 2 });
    expect(get(["x"])).toBeNull();
  });
});
