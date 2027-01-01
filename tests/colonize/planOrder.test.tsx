/**
 * @vitest-environment jsdom
 *
 * The Haul plan's Order list (2026-12-22): it was saved and shown in the plan's summary, but the plan never read it.
 * Another order now makes another plan, and saves it under a key of its own.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useLogisticsPlan, type LogisticsPlanArgs } from "../../src/client/colonize/planner/hooks/useLogisticsPlan";
import { clearTripPlanSnapshot, loadTripPlanSnapshot } from "../../src/shared/colonize/tripPlanProgress";
import { galaxyDistancePairKey } from "../../src/shared/colonize/systemDistanceLy";
import type { MaterialBuyStationHit } from "../../src/shared/colonize/materialBuyIndexTypes";
import type { CheckoutRoutingMode, DepotSnapshot } from "../../src/shared/colonize/types";

const SITE = "Examplia AB-C d1-2";

const seller = (systemName: string, stationName: string, marketId: string, distanceLy: number, buyPrice: number): MaterialBuyStationHit => ({
  systemName,
  stationName,
  marketId,
  distanceLy,
  buyPrice,
  supply: 10_000,
  spanshCommodity: "Steel",
  dataSource: "spansh",
  stationType: "Coriolis Starport",
  isPlanetaryOrGround: false,
  pad: "L",
  foundAtIso: "2026-09-01T10:00:00Z",
});

const site: DepotSnapshot = {
  marketId: "a",
  starSystem: SITE,
  systemAddress: null,
  stationName: "Site A",
  constructionSiteLabel: "Site A",
  progress: 0,
  complete: false,
  failed: false,
  lastTimestamp: null,
  resources: [{ name: "Steel", nameLocalised: "Steel", required: 100, provided: 0, payment: null }],
  contributions: [],
};

const args: Omit<LogisticsPlanArgs, "order"> = {
  deferred: {
    checkouts: [],
    buyListings: [
      {
        id: "steel",
        label: "Steel",
        quantityNeeded: 100,
        servedFromCache: true,
        stations: [seller("Nervi", "Near Port", "1", 12, 900), seller("Tarach Tor", "Cheap Port", "2", 60, 300)],
      },
    ],
    shipCargoByKey: new Map(),
    carrierByKey: new Map(),
    haulingCarrierIds: new Set(),
    shopHistory: [],
    systemDistanceLy: { [galaxyDistancePairKey(SITE, "Nervi")]: 12, [galaxyDistancePairKey(SITE, "Tarach Tor")]: 60 },
  },
  listingsReady: true,
  systemCoords: {},
  coordsReady: true,
  activeDepots: [site],
  docked: null,
  dockMarketSystem: undefined,
  effectiveCapacity: 200,
  wing: [],
  bannedStations: [],
  homeSystem: SITE,
  includeAllPlanetaryAndGround: true,
  largePadOnly: false,
  minLandingPad: "any",
  stationKind: "any",
  excludeFleetCarriers: false,
  maxDistanceLy: null,
  constructionSiteSystems: [SITE],
  buyIndexRefreshToken: 0,
};

let root: Root;
let seen: ReturnType<typeof useLogisticsPlan>;
function Probe({ order, over }: { order: CheckoutRoutingMode; over?: Partial<LogisticsPlanArgs> }) {
  seen = useLogisticsPlan({ ...args, ...over, order });
  return null;
}
const show = (order: CheckoutRoutingMode, over?: Partial<LogisticsPlanArgs>) =>
  act(async () => root.render(<Probe order={order} over={over} />));
const firstShop = () => seen.displayPlan?.trips[0]?.stops[0]?.stationName;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  clearTripPlanSnapshot();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  clearTripPlanSnapshot();
});

describe("the Order list of the Haul plan", () => {
  it("changes the plan shown and the plan saved", async () => {
    await show("fewest_stops");
    expect(firstShop()).toBe("Near Port");
    // The usual order adds nothing to the key: a plan saved before keeps its ticks.
    const usual = loadTripPlanSnapshot()!.planRefreshKey;
    expect(usual).not.toContain("order:");

    await show("cheapest");
    expect(firstShop()).toBe("Cheap Port");
    expect(loadTripPlanSnapshot()!.planRefreshKey).toContain("order:cheapest");
    expect(loadTripPlanSnapshot()!.plan.trips[0]!.stops[0]!.stationName).toBe("Cheap Port");

    await show("fewest_stops");
    expect(firstShop()).toBe("Near Port");
    expect(loadTripPlanSnapshot()!.planRefreshKey).toBe(usual);
  });
});

describe("a material nobody was known to sell", () => {
  const needsTwo: DepotSnapshot = {
    ...site,
    resources: [
      ...site.resources,
      { name: "Titanium", nameLocalised: "Titanium", required: 50, provided: 0, payment: null },
    ],
  };
  const titanium = { ...args.deferred.buyListings[0]!, id: "titanium", label: "Titanium", quantityNeeded: 50 };
  const withTitanium = (stations: MaterialBuyStationHit[]): Partial<LogisticsPlanArgs> => ({
    activeDepots: [needsTwo],
    deferred: { ...args.deferred, buyListings: [...args.deferred.buyListings, { ...titanium, stations }] },
  });
  const bought = () => seen.displayPlan!.trips.flatMap((t) => t.stops.flatMap((s) => s.buys.map((b) => `${b.label} ${b.buyTons}`)));

  it("moves from the missing list into the trips shown once a market sells it", async () => {
    await show("fewest_stops", withTitanium([]));
    expect(seen.displayPlan!.missingBuyIndexed.map((m) => m.label)).toEqual(["Titanium"]);
    expect(bought()).toEqual(["Steel 100"]);

    await show("fewest_stops", withTitanium([{ ...seller("Nervi", "Near Port", "1", 12, 500), spanshCommodity: "Titanium" }]));
    expect(seen.displayPlan!.missingBuyIndexed).toEqual([]);
    expect(bought().sort()).toEqual(["Steel 100", "Titanium 50"]);
    expect(loadTripPlanSnapshot()!.plan.missingBuyIndexed).toEqual([]);
  });
});

describe("a carrier switched on", () => {
  it("makes another plan: its cargo is fetched, not bought, and not counted as aboard", async () => {
    await show("fewest_stops");
    expect(seen.displayPlan!.trips[0]!.stops[0]!.buys[0]!.buyTons).toBe(100);

    await show("fewest_stops", {
      deferred: { ...args.deferred, carrierByKey: new Map([["steel", 60]]), haulingCarrierIds: new Set(["3700000001"]) },
    });
    const trip = seen.displayPlan!.trips[0]!;
    expect(seen.displayPlan!.cargoFree).toBe(200);
    expect(trip.stops[0]!.buys.map((b) => b.buyTons)).toEqual([40]);
    expect(trip.carrierLoads).toMatchObject([{ label: "Steel", tons: 60 }]);
    expect(trip.loadTons).toBe(100);
    // The 60 t on the carrier are not 60 of the 40 t to buy.
    expect(seen.completedLineIds.size).toBe(0);
  });
});
