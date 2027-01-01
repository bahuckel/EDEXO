/** A carrier checked live: its distance is from the point the list beside it is measured from. */
import express from "express";
import type { AddressInfo } from "node:net";
import { expect, it, vi } from "vitest";
import type { HttpServerOptions } from "../src/server/httpServer.js";
import { registerCarriersPoiRoutes } from "../src/server/routes/carriersPoiRoutes.js";

vi.mock("../src/server/edastroGalmap.js", async (original) => ({
  ...(await original<typeof import("../src/server/edastroGalmap.js")>()),
  lookupCarrierOnGalmap: async () => ({ callsign: "ABC-12D", system: "New Place", x: 300, y: 0, z: 0, network: null }),
}));

it("measures from the system looked around when one is named, else from the ship", async () => {
  const app = express();
  const opts = { getCommanderPosition: () => ({ x: 0, y: 0, z: 0 }) } as unknown as HttpServerOptions;
  registerCarriersPoiRoutes(app, opts, {} as Parameters<typeof registerCarriersPoiRoutes>[2]);
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise((r) => server.once("listening", r));
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/carriers/live?callsign=ABC-12D&system=Old`;
    const away = async (from: string) => ((await (await fetch(at + from)).json()) as { fix: { distanceLy: number } }).fix.distanceLy;
    expect(await away("&x=50.0&y=0.0&z=0.0")).toBe(250);
    expect(await away("")).toBe(300);
  } finally {
    server.close();
  }
});
