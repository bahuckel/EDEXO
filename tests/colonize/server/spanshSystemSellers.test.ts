/**
 * Search → Ask Spansh about a system: every commodity its markets sell to commanders is saved with the other sellers,
 * under the system itself and under each place the plan looks from.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MaterialBuyIndex } from "../../../src/server/colonize/materialBuyIndex";
import { spanshSystemHandlers } from "../../../src/server/colonize/ipc/spanshSystemHandlers";
import type { IpcContext } from "../../../src/server/colonize/ipc/handlerTypes";

const DUMP = {
  system: {
    name: "Laso",
    stations: [
      {
        id: 3226,
        name: "Hammond Hub",
        type: "Coriolis Starport",
        landingPads: { large: 8, medium: 12, small: 6 },
        market: {
          updateTime: "2026-12-01T10:00:00Z",
          commodities: [
            { name: "Steel", symbol: "Steel", supply: 5000, buyPrice: 300, sellPrice: 250, demand: 0 },
            // Bought from commanders, not sold to them.
            { name: "Titanium", symbol: "Titanium", supply: 0, buyPrice: 0, sellPrice: 4000, demand: 900 },
          ],
        },
      },
      { name: "Orbital Construction Site: New Port", market: { commodities: [{ name: "Steel", symbol: "Steel", supply: 9, buyPrice: 1 }] } },
      { name: "No Market Port" },
    ],
    // Markets on a planet are listed under it.
    bodies: [
      { name: "Laso 1" },
      {
        name: "Laso 2",
        stations: [
          { id: 77, name: "Dirt Farm", type: "Planetary Outpost", landingPads: { large: 0, medium: 2, small: 4 }, market: { updateTime: "2026-12-02T10:00:00Z", commodities: [{ name: "Water", symbol: "Water", supply: 40, buyPrice: 90 }] } },
        ],
      },
    ],
  },
};

let dir: string;
let index: MaterialBuyIndex;
const asked: string[] = [];
let known = true;
let dumpStatus = 200;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "colonize-ask-system-"));
  index = new MaterialBuyIndex(dir);
  asked.length = 0;
  known = true;
  dumpStatus = 200;
  vi.stubGlobal("fetch", async (url: unknown) => {
    const u = String(url);
    asked.push(u);
    const body = u.includes("/system_names")
      ? { min_max: known ? [{ id64: 42, name: "Laso", x: 1, y: 2, z: 3 }] : [], values: known ? ["Laso"] : [] }
      : u.includes("/dump/42")
        ? DUMP
        : {};
    return new Response(JSON.stringify(body), { status: u.includes("/dump/") ? dumpStatus : 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

const ctx = () =>
  ({
    buyIndex: () => index,
    store: {
      getSnapshot: () => ({
        activeDepots: [
          { marketId: "9", starSystem: "Laso", stationName: "Orbital Construction Site: New Port" },
          { marketId: "10", starSystem: "Build Site", stationName: "Planetary Construction Site: Old Port" },
        ],
        liveDocked: null,
        navContext: { starSystem: "Here" },
      }),
    },
  }) as unknown as IpcContext;

const ask = (systemName: string) => spanshSystemHandlers(ctx()).askSpanshForSystem({ systemName });

describe("asking Spansh about one system", () => {
  it("saves what its markets sell, for the system and for each place the plan looks from", async () => {
    expect(await ask("laso")).toEqual({ ok: true, system: "Laso", saved: 6 });
    // Besides the name, one answer with every market.
    expect(asked.filter((u) => !u.includes("/system_names"))).toEqual(["https://spansh.co.uk/api/dump/42"]);
    expect(Object.keys(index.data.systems).sort()).toEqual(["build site", "here", "laso"]);
    for (const ref of ["laso", "build site", "here"]) {
      expect(Object.keys(index.data.systems[ref]!)).toEqual(["steel", "water"]);
      const { foundAtIso, ...row } = index.data.systems[ref]!.steel!.stations[0]!;
      expect(foundAtIso).toMatch(/^\d{4}-/);
      expect(row).toEqual({
        systemName: "Laso",
        stationName: "Hammond Hub",
        marketId: "3226",
        distanceLy: ref === "laso" ? 0 : null,
        buyPrice: 300,
        supply: 5000,
        spanshCommodity: "Steel",
        dataSource: "spansh",
        stationType: "Coriolis Starport",
        isPlanetaryOrGround: false,
        pad: "L",
        marketUpdatedAt: "2026-12-01T10:00:00Z", // when somebody last saw it, not today
      });
      expect(index.data.systems[ref]!.water!.stations[0]).toMatchObject({ stationName: "Dirt Farm", isPlanetaryOrGround: true, bodyName: "Laso 2", pad: "M", marketUpdatedAt: "2026-12-02T10:00:00Z" });
    }
  });

  it("says that Spansh could not be asked, not that the system has no market", async () => {
    dumpStatus = 400;
    expect(await ask("Laso")).toEqual({ ok: false, err: "Spansh did not answer. Try again in a moment." });
  });

  it("says when Spansh does not know the system, or none was named", async () => {
    known = false;
    const r = await ask("Nowhere");
    expect(r).toMatchObject({ ok: false, err: expect.stringMatching(/no system matching “Nowhere”/) });
    expect(await ask("  ")).toEqual({ ok: false, err: "Enter a star system name." });
  });
});
