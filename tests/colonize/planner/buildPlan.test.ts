import { describe, expect, it } from "vitest";
import { buildLogisticsPlan } from "../../../src/shared/colonize/planner/buildPlan";
import { galaxyDistancePairKey } from "../../../src/shared/colonize/systemDistanceLy";
import type { ShopHistoryEntry } from "../../../src/shared/colonize/shopHistory";
import type { DepotSnapshot, ResourceRow } from "../../../src/shared/colonize/types";
import type { MaterialBuyListing, MaterialBuyStationHit } from "../../../src/shared/colonize/materialBuyIndexTypes";

const SITE_SYSTEM = "Examplia AB-C d1-2";
const SELLER_SYSTEM = "Nervi";
const SELLER_TWO = "Tarach Tor";

function row(name: string, required: number, provided = 0): ResourceRow {
  return { name, nameLocalised: name, required, provided, payment: null };
}

function depot(marketId: string, label: string, resources: ResourceRow[], system = SITE_SYSTEM): DepotSnapshot {
  return {
    marketId,
    starSystem: system,
    systemAddress: null,
    stationName: label,
    constructionSiteLabel: label,
    progress: 0,
    complete: false,
    failed: false,
    lastTimestamp: null,
    resources,
    contributions: [],
  };
}

function hit(over: Partial<MaterialBuyStationHit> = {}): MaterialBuyStationHit {
  return {
    systemName: SELLER_SYSTEM,
    stationName: "Seller Coriolis",
    marketId: "100",
    distanceLy: 12,
    buyPrice: 100,
    supply: 10_000,
    spanshCommodity: "Steel",
    dataSource: "spansh",
    stationType: "Coriolis Starport",
    isPlanetaryOrGround: false,
    pad: "L",
    foundAtIso: "2026-09-01T10:00:00Z",
    ...over,
  };
}

function listing(id: string, label: string, qty: number, stations: MaterialBuyStationHit[]): MaterialBuyListing {
  return { id, label, quantityNeeded: qty, servedFromCache: true, stations };
}

/** Distances are keyed site → seller; without them every seller reads as unknown. */
function distances(pairs: [string, string, number][]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [from, to, ly] of pairs) out[galaxyDistancePairKey(from, to)] = ly;
  return out;
}

function plan(over: Partial<Parameters<typeof buildLogisticsPlan>[0]> = {}) {
  return buildLogisticsPlan({
    checkouts: [],
    activeDepots: [depot("a", "Site A", [row("Steel", 100)])],
    cargoByKey: new Map(),
    cargoCapacity: 200,
    wing: [],
    shopHistory: [],
    homeSystem: SITE_SYSTEM,
    constructionDistanceSystems: [SITE_SYSTEM],
    systemDistanceLy: distances([[SITE_SYSTEM, SELLER_SYSTEM, 12]]),
    buyListings: [listing("steel", "Steel", 100, [hit()])],
    ...over,
  });
}

describe("buildLogisticsPlan", () => {
  it("buys what two sites need and delivers to both", () => {
    const p = plan({
      activeDepots: [
        depot("a", "Site A", [row("Steel", 100)]),
        depot("b", "Site B", [row("Steel", 100)]),
      ],
      buyListings: [listing("steel", "Steel", 200, [hit()])],
    });

    expect(p.trips.length).toBeGreaterThan(0);
    expect(p.totalRemainingTons).toBe(0);

    const bought = p.trips
      .flatMap((t) => t.stops)
      .filter((s) => s.kind === "buy")
      .flatMap((s) => s.buys)
      .reduce((sum, b) => sum + b.buyTons, 0);
    expect(bought).toBe(200);

    const deliveredTo = new Set(
      p.trips
        .flatMap((t) => t.stops)
        .filter((s) => s.kind === "deliver")
        .flatMap((s) => s.deliveries ?? [])
        .map((d) => d.depotLabel),
    );
    expect([...deliveredTo].sort()).toEqual(["Site A", "Site B"]);
  });

  const boughtAt = (p: ReturnType<typeof plan>) =>
    p.trips.flatMap((t) => t.stops).filter((s) => s.kind === "buy").map((s) => s.stationName);
  const carrier = (over: Partial<MaterialBuyStationHit>) => hit({ stationName: "K7Q-1HT", marketId: "3700", pad: null, buyPrice: 10, distanceLy: 1, ...over });

  it("without fleet carriers buys at none, whatever a source calls them", () => {
    for (const stationType of ["Drake-Class Carrier", "FleetCarrier", "Fleet Carrier", "Squadron Carrier"]) {
      const buyListings = [listing("steel", "Steel", 100, [carrier({ stationType }), hit()])];
      for (const order of ["nearest", "cheapest"] as const) {
        expect(boughtAt(plan({ buyListings, order, excludeFleetCarriers: true })), stationType).toEqual(["Seller Coriolis"]);
      }
      // With them, one is good enough for a big ship: it has large pads.
      expect(boughtAt(plan({ buyListings, minLandingPad: "L" })), stationType).toEqual(["K7Q-1HT"]);
    }
  });

  it("goes to the next seller when one row of a station hides what another row says it is", () => {
    const buyListings = [
      listing("steel", "Steel", 100, [carrier({ stationType: null }), hit()]),
      listing("titanium", "Titanium", 50, [carrier({ stationType: "Fleet Carrier", spanshCommodity: "Titanium" }), hit({ spanshCommodity: "Titanium" })]),
    ];
    const activeDepots = [depot("a", "Site A", [row("Steel", 100), row("Titanium", 50)])];
    const p = plan({ buyListings, activeDepots, order: "cheapest", excludeFleetCarriers: true });
    expect([...new Set(boughtAt(p))]).toEqual(["Seller Coriolis"]);
    const tons = p.trips.flatMap((t) => t.stops).flatMap((s) => s.buys).reduce((a, b) => a + b.buyTons, 0);
    expect(tons).toBe(150);
  });

  it("with a small hold, stops at the trip limit and says what is left, without calling it unsellable (owner, 2026-10-22)", () => {
    const p = plan({
      activeDepots: [depot("a", "Site A", [row("Steel", 9_000), row("Aluminium", 3_000)])],
      cargoCapacity: 80,
      buyListings: [
        listing("steel", "Steel", 9_000, [hit()]),
        listing("aluminium", "Aluminium", 3_000, [hit({ spanshCommodity: "Aluminium" })]),
      ],
    });
    expect(p.trips.length).toBe(80);
    expect(p.missingTripEligible).toEqual([]);
    expect(p.missingBuyIndexed).toEqual([]);
    expect(p.afterTripsTons).toBe(12_000 - 80 * 80);
  });

  it("counts what nobody sells as missing only, not as tons for later trips too", () => {
    const p = plan({
      activeDepots: [depot("a", "Site A", [row("Steel", 9_000), row("Aluminium", 3_000)])],
      cargoCapacity: 80,
      buyListings: [listing("steel", "Steel", 9_000, [hit()])],
    });
    expect([...p.missingBuyIndexed, ...p.missingTripEligible].map((m) => [m.id, m.quantityTons])).toEqual([["aluminium", 3_000]]);
    expect(p.afterTripsTons).toBe(9_000 - 80 * 80);
  });

  it("fills each trip from the biggest batches, and a small shelf only once (owner, 2026-10-22)", () => {
    // A colony market in the site's own system with 5 t of each of eight things, and a seller 20 ly out with plenty.
    const small = ["Water", "Beer", "Tea", "Wine", "Coffee", "Fish", "Liquor", "Tobacco"];
    const near = (label: string) =>
      hit({ systemName: SITE_SYSTEM, stationName: "Beer Gateway", marketId: "7", distanceLy: 0, supply: 5, spanshCommodity: label });
    const far = (label: string) => hit({ systemName: SELLER_TWO, stationName: "Big Depot", marketId: "8", distanceLy: 20, supply: 50_000, spanshCommodity: label });
    const p = plan({
      activeDepots: [depot("a", "Site A", small.map((l) => row(l, 400)))],
      cargoCapacity: 80,
      systemDistanceLy: distances([
        [SITE_SYSTEM, SITE_SYSTEM, 0],
        [SITE_SYSTEM, SELLER_TWO, 20],
      ]),
      buyListings: small.map((l) => listing(l.toLowerCase(), l, 400, [near(l), far(l)])),
    });
    const buys = p.trips.map((t) => t.stops.filter((s) => s.kind === "buy").flatMap((s) => s.buys.map((b) => `${s.stationName}:${b.buyTons}`)));
    // 8 × 400 t over an 80 t hold: 40 full trips, no more.
    expect(p.trips).toHaveLength(40);
    expect(p.trips.every((t) => t.loadTons === 80)).toBe(true);
    // The shelf of 5 t is bought at most once per commodity: 40 t from Beer Gateway in the whole plan.
    const fromSmall = p.trips.flatMap((t) => t.stops).filter((s) => s.stationName === "Beer Gateway").flatMap((s) => s.buys);
    expect(fromSmall.reduce((a, b) => a + b.buyTons, 0)).toBeLessThanOrEqual(40);
    // Big batches: most trips carry one commodity.
    const single = buys.filter((b) => b.length === 1).length;
    expect(single, JSON.stringify(buys.slice(0, 6))).toBeGreaterThanOrEqual(30);
  });

  it("never loads more than the hold takes in one trip", () => {
    const p = plan({
      activeDepots: [depot("a", "Site A", [row("Steel", 500)])],
      cargoCapacity: 200,
      buyListings: [listing("steel", "Steel", 500, [hit()])],
    });

    for (const trip of p.trips) {
      const loaded = trip.stops
        .filter((s) => s.kind === "buy")
        .flatMap((s) => s.buys)
        .reduce((sum, b) => sum + b.buyTons, 0);
      expect(loaded).toBeLessThanOrEqual(200);
    }
  });

  it("counts cargo already aboard instead of buying it again", () => {
    const p = plan({
      activeDepots: [depot("a", "Site A", [row("Steel", 200)])],
      cargoByKey: new Map([["steel", 120]]),
      cargoCapacity: 200,
      buyListings: [listing("steel", "Steel", 200, [hit()])],
    });

    const bought = p.trips
      .flatMap((t) => t.stops)
      .filter((s) => s.kind === "buy")
      .flatMap((s) => s.buys)
      .reduce((sum, b) => sum + b.buyTons, 0);
    expect(bought).toBe(80);
    expect(p.cargoOnHand).toBe(120);
  });

  it("gives each construction system its own delivery stop", () => {
    // One stop used to be emitted for everything, labelled with the first site's system.
    const p = plan({
      activeDepots: [
        depot("a", "Site A", [row("Steel", 50)], SITE_SYSTEM),
        depot("b", "Site B", [row("Steel", 50)], "Hutton"),
      ],
      constructionDistanceSystems: [SITE_SYSTEM, "Hutton"],
      systemDistanceLy: distances([
        [SITE_SYSTEM, SELLER_SYSTEM, 12],
        ["Hutton", SELLER_SYSTEM, 20],
      ]),
      buyListings: [listing("steel", "Steel", 100, [hit()])],
    });

    const deliverSystems = p.trips
      .flatMap((t) => t.stops)
      .filter((s) => s.kind === "deliver")
      .map((s) => s.systemName);
    expect(new Set(deliverSystems)).toEqual(new Set([SITE_SYSTEM, "Hutton"]));
  });

  it("reports a material no station sells", () => {
    const p = plan({
      activeDepots: [depot("a", "Site A", [row("Steel", 100), row("Titanium", 40)])],
      buyListings: [listing("steel", "Steel", 100, [hit()])],
    });

    const reported = [...p.missingBuyIndexed, ...p.missingTripEligible].map((m) => m.label);
    expect(reported).toContain("Titanium");
  });

  it("reports a material whose only seller the filters exclude", () => {
    // The seller exists, so it is not "missing from the index" — but nothing can buy there,
    // and a material that silently vanishes from both lists is the worst outcome.
    const p = plan({
      activeDepots: [depot("a", "Site A", [row("Steel", 100)])],
      minLandingPad: "L",
      buyListings: [
        listing("steel", "Steel", 100, [
          hit({ stationName: "Tiny Outpost", stationType: "Outpost", pad: "S" }),
        ]),
      ],
    });

    const reported = [...p.missingBuyIndexed, ...p.missingTripEligible].map((m) => m.id);
    expect(reported).toContain("steel");
    expect(p.totalRemainingTons).toBeGreaterThan(0);
  });

  it("keeps a banned station out of the trips", () => {
    const p = plan({
      bannedStations: [
        { systemName: SELLER_SYSTEM, stationName: "Seller Coriolis" },
      ],
    });

    const visited = p.trips
      .flatMap((t) => t.stops)
      .filter((s) => s.kind === "buy")
      .map((s) => s.stationName);
    expect(visited).not.toContain("Seller Coriolis");
  });

  it("prefers the nearer of two sellers", () => {
    const p = plan({
      systemDistanceLy: distances([
        [SITE_SYSTEM, SELLER_SYSTEM, 60],
        [SITE_SYSTEM, SELLER_TWO, 8],
      ]),
      buyListings: [
        listing("steel", "Steel", 100, [
          hit({ distanceLy: 60 }),
          hit({ systemName: SELLER_TWO, stationName: "Near Orbis", marketId: "200", distanceLy: 8 }),
        ]),
      ],
    });

    const firstBuy = p.trips.flatMap((t) => t.stops).find((s) => s.kind === "buy");
    expect(firstBuy?.stationName).toBe("Near Orbis");
  });

  it("returns an empty plan rather than throwing when there is nothing to do", () => {
    const p = plan({ activeDepots: [depot("a", "Site A", [row("Steel", 100, 100)])] });
    expect(p.trips).toEqual([]);
    expect(p.totalRemainingTons).toBe(0);
  });
});

describe("the plan's Order", () => {
  /** Steel near and dear, or far and cheap. */
  const twoPrices = (nearSupply = 10_000) => ({
    systemDistanceLy: distances([
      [SITE_SYSTEM, SELLER_SYSTEM, 12],
      [SITE_SYSTEM, SELLER_TWO, 60],
    ]),
    buyListings: [
      listing("steel", "Steel", 100, [
        hit({ buyPrice: 900, supply: nearSupply }),
        hit({ systemName: SELLER_TWO, stationName: "Cheap Orbis", marketId: "200", distanceLy: 60, buyPrice: 300 }),
      ]),
    ],
  });
  const buysOf = (p: ReturnType<typeof plan>) =>
    p.trips.flatMap((t) => t.stops.filter((s) => s.kind === "buy").flatMap((s) => s.buys.map((b) => [s.stationName, b.label, b.buyTons])));

  it("Cheapest buys at the lowest price, the others at the nearest seller", () => {
    expect(buysOf(plan({ ...twoPrices(), order: "cheapest" }))).toEqual([["Cheap Orbis", "Steel", 100]]);
    expect(buysOf(plan({ ...twoPrices(), order: "nearest" }))).toEqual([["Seller Coriolis", "Steel", 100]]);
    expect(buysOf(plan({ ...twoPrices(), order: "fewest_stops" }))).toEqual([["Seller Coriolis", "Steel", 100]]);
  });

  it("Cheapest goes on to the next price when a shelf is empty, and leaves an unknown price for last", () => {
    const p = plan({
      order: "cheapest",
      systemDistanceLy: distances([
        [SITE_SYSTEM, SELLER_SYSTEM, 12],
        [SITE_SYSTEM, SELLER_TWO, 60],
        [SITE_SYSTEM, "Far Away", 70],
      ]),
      buyListings: [
        listing("steel", "Steel", 100, [
          hit({ stationName: "No Price", marketId: "1", buyPrice: null, purchaseProven: true }),
          hit({ stationName: "Dear Port", marketId: "2", buyPrice: 900 }),
          hit({ systemName: SELLER_TWO, stationName: "Cheap Orbis", marketId: "3", distanceLy: 60, buyPrice: 300, supply: 60 }),
          hit({ systemName: "Far Away", stationName: "Middle Hub", marketId: "4", distanceLy: 70, buyPrice: 500, supply: 1_000 }),
        ]),
      ],
    });
    expect(buysOf(p).sort()).toEqual([
      ["Cheap Orbis", "Steel", 60],
      ["Middle Hub", "Steel", 40],
    ]);
  });

  it("Cheapest does not fill the hold with a dearer material at the same stop", () => {
    const at = (over: Partial<MaterialBuyStationHit>) => hit({ systemName: SELLER_TWO, stationName: "Cheap Orbis", marketId: "200", distanceLy: 60, ...over });
    const p = plan({
      ...twoPrices(),
      order: "cheapest",
      activeDepots: [depot("a", "Site A", [row("Steel", 100), row("Aluminium", 50)])],
      buyListings: [
        listing("steel", "Steel", 100, [at({ buyPrice: 300 })]),
        listing("aluminium", "Aluminium", 50, [
          at({ buyPrice: 800, spanshCommodity: "Aluminium" }),
          hit({ buyPrice: 200, spanshCommodity: "Aluminium" }),
        ]),
      ],
    });
    expect(buysOf(p).sort()).toEqual([
      ["Cheap Orbis", "Steel", 100],
      ["Seller Coriolis", "Aluminium", 50],
    ]);
  });

  it("Cheapest takes the closer of two sellers whose prices are 2 % apart or less", () => {
    const at = (dear: number) => ({
      ...twoPrices(),
      order: "cheapest" as const,
      buyListings: [
        listing("steel", "Steel", 100, [
          hit({ buyPrice: dear }),
          hit({ systemName: SELLER_TWO, stationName: "Cheap Orbis", marketId: "200", distanceLy: 60, buyPrice: 1_000 }),
        ]),
      ],
    });
    expect(buysOf(plan(at(1_015)))[0]![0]).toBe("Seller Coriolis");
    expect(buysOf(plan(at(1_030)))[0]![0]).toBe("Cheap Orbis");
  });

  it("Cheapest stays within the distance set, also with a shop the commander knows beyond it", () => {
    const known: ShopHistoryEntry = {
      systemName: SELLER_TWO,
      stationName: "Cheap Orbis",
      marketId: "200",
      visitedAt: "2026-09-01T10:00:00Z",
      commodityIds: ["steel"],
      purchases: [{ commodityId: "steel", label: "Steel", count: 10, buyPrice: 300 }],
    };
    const shopHistory = [known];
    const p = plan({ ...twoPrices(60), shopHistory, order: "cheapest", maxDistanceLy: 40 });
    // The near shelf first; the known shop beyond 40 ly only for what is still missing then.
    expect(buysOf(p).sort()).toEqual([
      ["Cheap Orbis", "Steel", 40],
      ["Seller Coriolis", "Steel", 60],
    ]);
    expect(buysOf(plan({ ...twoPrices(), shopHistory, order: "cheapest", maxDistanceLy: 40 }))).toEqual([["Seller Coriolis", "Steel", 100]]);
    // Without the limit the known shop is simply the cheapest.
    expect(buysOf(plan({ ...twoPrices(), shopHistory, order: "cheapest" }))).toEqual([["Cheap Orbis", "Steel", 100]]);
  });

  it("Nearest flies to the closest seller first, Fewest stops to the biggest batch", () => {
    const both = {
      cargoCapacity: 100,
      activeDepots: [depot("a", "Site A", [row("Steel", 100), row("Aluminium", 40)])],
      systemDistanceLy: twoPrices().systemDistanceLy,
      buyListings: [
        listing("steel", "Steel", 100, [hit({ systemName: SELLER_TWO, stationName: "Far Orbis", marketId: "200", distanceLy: 60 })]),
        listing("aluminium", "Aluminium", 40, [hit({ spanshCommodity: "Aluminium" })]),
      ],
    };
    expect(buysOf(plan({ ...both, order: "fewest_stops" }))[0]).toEqual(["Far Orbis", "Steel", 100]);
    expect(buysOf(plan({ ...both, order: "nearest" }))[0]).toEqual(["Seller Coriolis", "Aluminium", 40]);
    expect(plan({ ...both, order: "nearest" }).totalRemainingTons).toBe(0);
  });

  it("without an order the plan is the one of Fewest stops", () => {
    expect(plan(twoPrices())).toEqual(plan({ ...twoPrices(), order: "fewest_stops" }));
  });
});

const oneSite = [depot("a", "Site A", [row("Steel", 1000), row("Aluminium", 300, 60)])];
const twoSites = [
  depot("a", "Site A", [row("Steel", 1000), row("Aluminium", 300, 60)]),
  depot("b", "Site B", [row("Steel", 500, 100), row("Titanium", 90)], SELLER_TWO),
];
const allSellers = [
  listing("steel", "Steel", 1000, [hit()]),
  listing("aluminium", "Aluminium", 240, [hit({ spanshCommodity: "Aluminium", stationName: "Second Orbis", marketId: "101" })]),
  listing("titanium", "Titanium", 90, [hit({ spanshCommodity: "Titanium" })]),
];

/** Tons by commodity of one kind of line, over all trips. */
function tons(lines: { commodityId: string; tons: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines) out[l.commodityId] = (out[l.commodityId] ?? 0) + l.tons;
  return out;
}

describe("the plan adds up: bought + aboard + on the carrier = what the sites need", () => {
  it.each<{ name: string; sites: DepotSnapshot[]; aboard?: Record<string, number>; carrier?: Record<string, number>; hold?: number }>([
    { name: "an empty hold", sites: oneSite },
    { name: "a hold half full", sites: oneSite, aboard: { steel: 392 } },
    { name: "a full hold", sites: oneSite, aboard: { steel: 600, aluminium: 184 } },
    { name: "a hold full of more than one site needs of it", sites: oneSite, aboard: { aluminium: 784 } },
    { name: "a hold full of something no site needs", sites: oneSite, aboard: { gold: 784 } },
    { name: "something no site needs in part of the hold", sites: oneSite, aboard: { gold: 100, steel: 50 } },
    { name: "the last load aboard", sites: [depot("a", "Site A", [row("Steel", 1000, 800)])], aboard: { steel: 200 } },
    { name: "a carrier on, the hold empty", sites: oneSite, carrier: { steel: 700, aluminium: 500, gold: 90 } },
    { name: "a carrier on, the hold half full", sites: oneSite, aboard: { steel: 392 }, carrier: { steel: 300 } },
    { name: "a carrier that has it all", sites: oneSite, carrier: { steel: 5000, aluminium: 5000 } },
    { name: "two sites, an empty hold", sites: twoSites },
    { name: "two sites, a hold half full", sites: twoSites, aboard: { steel: 300, titanium: 90 } },
    { name: "two sites, a full hold and a carrier on", sites: twoSites, aboard: { steel: 784 }, carrier: { steel: 350, titanium: 40 } },
    { name: "two sites, a small hold", sites: twoSites, aboard: { aluminium: 10 }, carrier: { aluminium: 30 }, hold: 64 },
  ])("$name", ({ sites, aboard = {}, carrier = {}, hold = 784 }) => {
    const p = plan({
      activeDepots: sites,
      cargoCapacity: hold,
      cargoByKey: new Map(Object.entries(aboard)),
      carrierByKey: new Map(Object.entries(carrier)),
      constructionDistanceSystems: [...new Set(sites.map((s) => s.starSystem!))],
      buyListings: allSellers,
    });
    const need = tons(sites.flatMap((s) => s.resources.map((r) => ({ commodityId: r.name.toLowerCase(), tons: r.required - r.provided }))));
    const stops = p.trips.flatMap((t) => t.stops);
    const bought = tons(stops.flatMap((s) => s.buys.map((b) => ({ commodityId: b.commodityId, tons: b.buyTons }))));
    const fetched = tons(p.trips.flatMap((t) => t.carrierLoads ?? []));
    const delivered = tons(stops.flatMap((s) => (s.deliveries ?? []).flatMap((d) => d.materials)));

    expect(delivered).toEqual(need);
    for (const [id, n] of Object.entries(need)) {
      expect({ id, tons: (bought[id] ?? 0) + Math.min(n, aboard[id] ?? 0) + (fetched[id] ?? 0) }).toEqual({ id, tons: n });
    }
    // Each site gets its own share, and no trip carries more than the hold takes.
    for (const s of sites) {
      const drops = stops.flatMap((x) => x.deliveries ?? []).filter((d) => d.depotMarketId === s.marketId).flatMap((d) => d.materials);
      expect(tons(drops)).toEqual(tons(s.resources.map((r) => ({ commodityId: r.name.toLowerCase(), tons: r.required - r.provided }))));
    }
    for (const t of p.trips) expect(t.loadTons).toBeLessThanOrEqual(hold);
    expect(p.cargoFree).toBe(hold - Object.values(aboard).reduce((a, n) => a + n, 0));
    expect(p.totalRemainingTons).toBe(0);
    expect([...p.missingBuyIndexed, ...p.missingTripEligible]).toEqual([]);
  });

  it("with what comes after the last listed trip, when the hold is too small for all of it", () => {
    const p = plan({
      activeDepots: [depot("a", "Site A", [row("Steel", 9000)])],
      cargoCapacity: 80,
      cargoByKey: new Map([["steel", 30]]),
      carrierByKey: new Map([["steel", 500]]),
      buyListings: allSellers,
    });
    const delivered = p.trips.flatMap((t) => t.stops).flatMap((s) => s.deliveries ?? []).flatMap((d) => d.materials);
    expect(p.trips).toHaveLength(80);
    expect((tons(delivered).steel ?? 0) + p.afterTripsTons!).toBe(9000);
  });
});

describe("Buy here now", () => {
  const docked = { stationName: "Seller Coriolis", systemName: SELLER_SYSTEM };
  const dock = (over: Parameters<typeof plan>[0]) =>
    plan({ cargoCapacity: 784, dockedStation: docked, buyListings: allSellers, activeDepots: [depot("a", "Site A", [row("Steel", 1000)])], ...over }).dockBuys.map(
      (b) => ({ label: b.label, buy: b.buyTons, aboard: b.aboardTons }),
    );

  it("asks for what still fits, beside what is aboard", () => {
    expect(dock({})).toEqual([{ label: "Steel", buy: 784, aboard: 0 }]);
    expect(dock({ cargoByKey: new Map([["steel", 392]]) })).toEqual([{ label: "Steel", buy: 392, aboard: 392 }]);
  });

  it("has nothing more to buy only once the hold is full or the need is covered", () => {
    expect(dock({ cargoByKey: new Map([["steel", 784]]) })).toEqual([{ label: "Steel", buy: 0, aboard: 784 }]);
    expect(dock({ activeDepots: [depot("a", "Site A", [row("Steel", 200)])], cargoByKey: new Map([["steel", 200]]) })).toEqual([
      { label: "Steel", buy: 0, aboard: 200 },
    ]);
  });

  it("still fills the hold when the rest waits on a carrier", () => {
    expect(dock({ activeDepots: [depot("a", "Site A", [row("Steel", 6000)])], carrierByKey: new Map([["steel", 5000]]) })).toEqual([
      { label: "Steel", buy: 784, aboard: 0 },
    ]);
  });
});

describe("a seller near one of two sites", () => {
  const FAR_SITE = "Examplia AB-C d3-4";
  const near = [depot("a", "Site A", [row("Steel", 100)]), depot("b", "Site B", [row("Water", 50)], FAR_SITE)];
  const ly = distances([
    [SITE_SYSTEM, SELLER_SYSTEM, 12],
    [FAR_SITE, SELLER_SYSTEM, 90],
  ]);
  const p = (over: Parameters<typeof plan>[0] = {}) =>
    plan({ activeDepots: near, constructionDistanceSystems: [FAR_SITE, SITE_SYSTEM], systemDistanceLy: ly, maxDistanceLy: 20, ...over });

  it("is measured from the site that needs its goods, whichever site was docked at last", () => {
    for (const order of [[FAR_SITE, SITE_SYSTEM], [SITE_SYSTEM, FAR_SITE]]) {
      const buy = p({ constructionDistanceSystems: order }).trips[0]!.stops[0]!;
      expect([buy.stationName, buy.distanceLy]).toEqual(["Seller Coriolis", 12]);
    }
  });

  it("is too far for goods only the other site needs", () => {
    const water = p({ buyListings: [listing("water", "Water", 50, [hit({ spanshCommodity: "Water" })]), ...allSellers] });
    expect(water.missingTripEligible.map((m) => m.label)).toEqual(["Water"]);
    expect(water.trips.flatMap((t) => t.stops).flatMap((s) => s.buys.map((b) => b.label))).toEqual(["Steel"]);
  });

  it("is still found while only its way from the other site is known", () => {
    const only = distances([[FAR_SITE, SELLER_SYSTEM, 18]]);
    expect(p({ systemDistanceLy: only }).trips[0]!.stops[0]!.distanceLy).toBe(18);
  });
});
