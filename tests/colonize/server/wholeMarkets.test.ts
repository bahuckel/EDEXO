/**
 * Whole markets (owner, 2026-10-23): a station found or known once gives every material it sells, not just the one it
 * was looked up for; journal sellers with unknown stock are not one-ton shelves; "Look now" really looks.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MaterialBuyIndex } from "../../../src/server/colonize/materialBuyIndex";
import { journalMarketIdsForScan } from "../../../src/server/colonize/ipc/scanHandlers";
import { buildLogisticsPlan } from "../../../src/shared/colonize/planner/buildPlan";
import type { JournalShopRecord } from "../../../src/shared/colonize/journalShopHistory";
import type { DepotSnapshot } from "../../../src/shared/colonize/types";
import type { MaterialBuyListing, MaterialBuyStationHit } from "../../../src/shared/colonize/materialBuyIndexTypes";

const market = (rows: [string, number, number][]) =>
  // Spansh's buy_price is what the commander pays, with stock; sell_price is the station's, with demand (B1).
  rows.map(([commodity, supply, price]) => ({ commodity, supply, buy_price: price, sell_price: price - 10, demand: 0 }));

const station = (mid: string, name: string, rows: [string, number, number][]) => ({
  name,
  system_name: "Synuefue BY-D c1-13",
  market_id: Number(mid),
  type: "Coriolis Starport",
  is_planetary: false,
  large_pads: 4,
  system_x: 1,
  system_y: 2,
  system_z: 3,
  market: market(rows),
});

let dir: string;
let index: MaterialBuyIndex;
beforeEach(async () => {
  vi.resetModules();
  dir = await mkdtemp(path.join(tmpdir(), "whole-markets-"));
  index = new MaterialBuyIndex(dir);
  await index.load();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

const items = [
  { id: "titanium", name: "Titanium", nameLocalised: "Titanium", quantityTons: 5000 },
  { id: "steel", name: "Steel", nameLocalised: "Steel", quantityTons: 4000 },
  { id: "liquidoxygen", name: "Liquid oxygen", nameLocalised: "Liquid oxygen", quantityTons: 3000 },
];

describe("stations' whole markets by market id", () => {
  it("asks for every id in one search, saves every needed commodity they sell, and asks each market once", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/stations/search")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { filters?: { market_id?: { value?: string[] } } };
        bodies.push(body);
        const ids = body.filters?.market_id?.value ?? [];
        const results = ids.includes("4373462019")
          ? [station("4373462019", "Broot's Monolith", [["Titanium", 900, 1200], ["Steel", 4000, 300], ["Gold", 50, 9000], ["Liquid oxygen", 0, 500]])]
          : [];
        return new Response(JSON.stringify({ count: results.length, results }));
      }
      return new Response("not found", { status: 404 });
    });
    const { refreshMarketsById, resetMarketsAskedForTests } = await import("../../../src/server/colonize/spanshStationMarket");
    resetMarketsAskedForTests();
    const saved = await refreshMarketsById({ index, referenceSystem: "Synuefue KI-E b4-9", marketIds: ["4373462019", "999", "4373462019"], items });
    expect(saved).toBe(2);
    expect(bodies).toHaveLength(1);
    expect((bodies[0] as { filters: { market_id: { value: string[] } } }).filters.market_id.value).toEqual(["4373462019", "999"]);
    const ti = index.getRow("Synuefue KI-E b4-9", "titanium")!.stations[0]!;
    expect([ti.stationName, ti.supply, ti.buyPrice, ti.dataSource]).toEqual(["Broot's Monolith", 900, 1200, "spansh"]);
    expect(index.getRow("Synuefue KI-E b4-9", "steel")!.stations[0]!.supply).toBe(4000);
    // Sold out there: not a seller.
    expect(index.getRow("Synuefue KI-E b4-9", "liquidoxygen")).toBeNull();
    // Asked within the hour: not again.
    await refreshMarketsById({ index, referenceSystem: "Synuefue KI-E b4-9", marketIds: ["4373462019"], items });
    expect(bodies).toHaveLength(1);
  });

  it("finds the body names of many stations in one search", async () => {
    let searches = 0;
    vi.stubGlobal("fetch", async () => {
      searches += 1;
      return new Response(JSON.stringify({ results: [{ ...station("11", "On Ground", []), body_name: "X 3 d" }, station("12", "In Orbit", [])] }));
    });
    const { enrichHitsWithBodyNames } = await import("../../../src/server/colonize/spanshStationBody");
    const hit = (marketId: string) => ({ systemName: "X", stationName: marketId, marketId, distanceLy: 1, buyPrice: 1, supply: 1, spanshCommodity: "Steel", dataSource: "spansh" as const, foundAtIso: "" });
    const out = await enrichHitsWithBodyNames([hit("11"), hit("12"), hit("13")]);
    expect(out.map((h) => h.bodyName ?? null)).toEqual(["X 3 d", null, null]);
    expect(searches).toBe(1);
    await enrichHitsWithBodyNames([hit("11"), hit("12")]);
    expect(searches).toBe(1); // cached, the miss included
  });
});

describe("a trade party", () => {
  it("is looked up in one search, whatever its size", async () => {
    const asked: string[][] = [];
    vi.stubGlobal("fetch", async (_input: string | URL, init?: RequestInit) => {
      const names = (JSON.parse(String(init?.body)) as { filters: { name: { value: string[] } } }).filters.name.value;
      asked.push(names);
      return new Response(JSON.stringify({ results: [{ name: "Q0Q-00Q", system_name: "Col 285 Sector DR-C c13-20", market_id: 3707348992, distance: 12, market: [] }] }));
    });
    const { lookUpPartyCarriers } = await import("../../../src/server/colonize/tradeParty");
    const party = await lookUpPartyCarriers(["Q0Q-00Q", "k7q-n2t", "X9Z11A"], "Synuefue KI-E b4-9");
    expect(asked).toEqual([["Q0Q-00Q", "K7Q-N2T", "X9Z-11A"]]);
    expect(party.map((c) => [c.callsign, c.found, c.systemName])).toEqual([
      ["Q0Q-00Q", true, "Col 285 Sector DR-C c13-20"],
      ["K7Q-N2T", false, null],
      ["X9Z-11A", false, null],
    ]);
  });
});

describe("a commodity search", () => {
  it("keeps every needed commodity from the markets in its answer, not just the one searched", async () => {
    const answer = {
      count: 2,
      results: [
        station("1", "Alpha Hub", [["Titanium", 700, 1100], ["Steel", 300, 250]]),
        station("2", "Beta Port", [["Titanium", 50, 1150], ["Liquid oxygen", 2000, 400]]),
      ],
    };
    vi.stubGlobal("fetch", async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/api/stations/search")) return new Response(JSON.stringify(answer));
      return new Response(JSON.stringify({ min_max: [], values: [] }));
    });
    const { scanAndPersistMaterialHits } = await import("../../../src/server/colonize/spanshCheckout");
    const saved = await scanAndPersistMaterialHits({ index, referenceSystem: "Synuefue KI-E b4-9", item: items[0]!, alsoFor: items });
    expect(saved).toBe(4);
    expect(index.getRow("Synuefue KI-E b4-9", "titanium")!.stations).toHaveLength(2);
    expect(index.getRow("Synuefue KI-E b4-9", "steel")!.stations.map((s) => s.stationName)).toEqual(["Alpha Hub"]);
    expect(index.getRow("Synuefue KI-E b4-9", "liquidoxygen")!.stations[0]!.supply).toBe(2000);
  });
});

describe("a market normalised twice", () => {
  it("keeps its rows (the index writer normalises what the search already had, and dropped everything)", async () => {
    const { normalizeSpanshMarketArray } = await import("../../../src/server/colonize/spanshStationBuySearch");
    const once = normalizeSpanshMarketArray(market([["Steel", 300, 250], ["Gold", 0, 9000]]));
    expect(once).toHaveLength(1);
    expect(normalizeSpanshMarketArray(once)).toEqual(once);
  });
});

describe("which journal markets are read", () => {
  it("sellers of needed goods first, nearest first; construction sites never", () => {
    const shop = (marketId: string, ly: number, bought: string[], name = `S${marketId}`) =>
      ({ marketId, stationName: name, starSystem: "X", stationType: "Coriolis", visitedAt: "", purchases: bought.map((c) => ({ commodityId: c, label: c, count: 10, buyPrice: 1, boughtAt: "" })), constructionDistanceLy: ly }) as JournalShopRecord;
    const ids = journalMarketIdsForScan(
      [shop("1", 5, ["gold"]), shop("2", 40, ["titanium"]), shop("3", 10, ["steel"]), shop("4", 1, ["steel"], "Orbital Construction Site: Hub")],
      items,
      [{ marketId: "4", systemName: "X", stationName: "Orbital Construction Site: Hub" }] as never,
    );
    expect(ids).toEqual(["3", "2", "1"]);
  });
});

describe("a journal seller with unknown stock", () => {
  it("is not a one-ton shelf: the plan buys what is needed there and reports nothing as unfit", () => {
    const site: DepotSnapshot = {
      marketId: "site",
      starSystem: "Synuefue KI-E b4-9",
      systemAddress: null,
      stationName: "Site",
      constructionSiteLabel: "Site",
      progress: 0,
      complete: false,
      failed: false,
      lastTimestamp: null,
      resources: [{ name: "Titanium", nameLocalised: "Titanium", required: 400, provided: 0, payment: null }],
      contributions: [],
    };
    const proven: MaterialBuyStationHit = {
      systemName: "HIP 87696",
      stationName: "Nelson Reach",
      marketId: "4288787203",
      distanceLy: 23,
      buyPrice: null,
      supply: null,
      spanshCommodity: "Titanium",
      dataSource: "journal",
      stationType: "Coriolis",
      isPlanetaryOrGround: false,
      pad: "L",
      foundAtIso: "2026-06-13T21:23:43Z",
      purchaseProven: true,
    };
    const listings: MaterialBuyListing[] = [{ id: "titanium", label: "Titanium", quantityNeeded: 400, servedFromCache: true, stations: [proven] }];
    const p = buildLogisticsPlan({
      checkouts: [],
      buyListings: listings,
      activeDepots: [site],
      cargoByKey: new Map(),
      cargoCapacity: 200,
      wing: [],
      shopHistory: [],
      homeSystem: "Synuefue KI-E b4-9",
      constructionDistanceSystems: ["Synuefue KI-E b4-9"],
      stationKind: "space",
    });
    expect(p.missingTripEligible).toEqual([]);
    expect(p.trips).toHaveLength(2);
    expect(p.trips.reduce((a, t) => a + t.loadTons, 0)).toBe(400);
  });
});
