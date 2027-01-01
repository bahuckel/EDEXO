import { describe, expect, it } from "vitest";
import { parseTripPlanSnapshot, syncTripLineCompletions, tripBuyLineId, tripBuyProgress } from "../../src/shared/colonize/tripPlanProgress";
import type { TripPlanSnapshot } from "../../src/shared/colonize/tripPlanProgress";
import type { HaulTrip, LogisticsPlan, TripStop } from "../../src/shared/colonize/logisticsPlanner";
import type { DepotSnapshot } from "../../src/shared/colonize/types";

const DEPOT_LABEL = "Site A";

/** The site, with this much steel delivered since the plan was made. */
function depot(deliveredTons = 0): DepotSnapshot {
  return {
    marketId: "depot-a",
    starSystem: "Test System",
    systemAddress: null,
    stationName: DEPOT_LABEL,
    constructionSiteLabel: DEPOT_LABEL,
    progress: 0,
    complete: false,
    failed: false,
    lastTimestamp: null,
    resources: [{ name: "Steel", nameLocalised: "Steel", required: 200, provided: 0, payment: null }],
    contributions: deliveredTons ? [{ commodityId: "steel", name: "Steel", nameLocalised: "Steel", totalTons: deliveredTons, lastTimestamp: null }] : [],
  };
}

function buyStop(stopIndex: number, tons: number): TripStop {
  return {
    stopIndex,
    kind: "buy",
    systemName: "Seller",
    stationName: "Seller Station",
    distanceLy: 10,
    buys: [
      { commodityId: "steel", label: "Steel", buyTons: tons, buyPrice: 100, forDepots: [DEPOT_LABEL], stillNeedTotal: 0 },
    ],
    deliverTo: [DEPOT_LABEL],
    cargoLoaded: tons,
  };
}

function deliverStop(stopIndex: number, tons: number): TripStop {
  return {
    stopIndex,
    kind: "deliver",
    systemName: "Test System",
    stationName: DEPOT_LABEL,
    distanceLy: 0,
    buys: [],
    deliverTo: [DEPOT_LABEL],
    deliveries: [
      {
        depotMarketId: "depot-a",
        depotLabel: DEPOT_LABEL,
        systemName: "Test System",
        materials: [{ commodityId: "steel", label: "Steel", tons }],
      },
    ],
    cargoLoaded: 0,
  };
}

function trip(tripNumber: number, tons: number): HaulTrip {
  return {
    tripNumber,
    loadTons: tons,
    capacity: 100,
    buyRouteLy: 10,
    stops: [buyStop(1, tons), deliverStop(2, tons)],
  };
}

function snapshot(trips: HaulTrip[]): TripPlanSnapshot {
  const plan: LogisticsPlan = {
    homeSystem: "Test System",
    capacity: 100,
    cargoOnHand: 0,
    cargoFree: 100,
    totalRemainingTons: 200,
    trips,
    warnings: [],
    missingBuyIndexed: [],
    missingTripEligible: [],
    dockBuys: [],
  };
  return {
    planRefreshKey: "k",
    plan,
    baselineContributions: {},
    manualCompletedLineIds: [],
    createdAt: new Date().toISOString(),
  };
}

describe("syncTripLineCompletions", () => {
  it("auto-completes the next trip's buy once the previous trip has been delivered", () => {
    const snap = snapshot([trip(1, 100), trip(2, 100)]);

    // Trip 1 is done end to end: bought and delivered.
    // The hold now carries trip 2's 100 t.
    const cargo = new Map([["steel", 100]]);

    const completed = syncTripLineCompletions(snap, [depot(100)], cargo);

    // Trip 1's delivered cargo used to be subtracted from the current hold as well,
    // driving the pool to zero (and below), so trip 2's buy never ticked itself off.
    expect(completed).toContain(tripBuyLineId(2, 1, "steel"));
  });

  it("still holds back a trip whose goods are not aboard yet", () => {
    const snap = snapshot([trip(1, 100), trip(2, 100)]);
    const completed = syncTripLineCompletions(snap, [depot(100)], new Map());
    expect(completed).toContain(tripBuyLineId(1, 1, "steel"));
    expect(completed).not.toContain(tripBuyLineId(2, 1, "steel"));
  });

  it("does not credit a trip that was bought but not yet delivered twice over", () => {
    const snap = snapshot([trip(1, 100), trip(2, 100)]);
    // Bought trip 1, still carrying it, nothing delivered.
    const cargo = new Map([["steel", 100]]);

    const completed = syncTripLineCompletions(snap, [depot()], cargo);
    expect(completed).toContain(tripBuyLineId(1, 1, "steel"));

    // Those 100 t are spoken for by trip 1, so trip 2 must not claim them as well.
    expect(completed).not.toContain(tripBuyLineId(2, 1, "steel"));
  });
});

describe("cargo that was there when the plan was made", () => {
  // 30 t aboard: trip 1 buys 70 and brings 100, trip 2 buys and brings 100.
  const first: HaulTrip = { ...trip(1, 100), stops: [buyStop(1, 70), deliverStop(2, 100)], aboardTons: 30 };
  const made = (startCargo?: Record<string, number>): TripPlanSnapshot => {
    const s = snapshot([first, trip(2, 100)]);
    return { ...s, plan: { ...s.plan, startCargo } };
  };
  const have = (snap: TripPlanSnapshot, delivered: number, aboard: number) => {
    const p = tripBuyProgress(snap, [depot(delivered)], new Map([["steel", aboard]]));
    return [p.trip?.tripNumber ?? null, ...p.haveByLineId.values()];
  };

  it("is no purchase of the trip: the bar starts empty and fills with what is bought", () => {
    const snap = made({ steel: 30 });
    expect(have(snap, 0, 30)).toEqual([1, 0]);
    expect(have(snap, 0, 80)).toEqual([1, 50]);
    expect(have(snap, 0, 100)).toEqual([1, 70]);
    expect(syncTripLineCompletions(snap, [depot()], new Map([["steel", 99]]))).toEqual([]);
    expect(syncTripLineCompletions(snap, [depot()], new Map([["steel", 100]]))).toEqual([tripBuyLineId(1, 1, "steel")]);
  });

  it("stays bought while the site takes only part of it, and is gone once it has it all", () => {
    const snap = made({ steel: 30 });
    expect(have(snap, 40, 60)).toEqual([1, 70]);
    expect(have(snap, 100, 0)).toEqual([2, 0]);
    expect(have(snap, 100, 25)).toEqual([2, 25]);
  });

  it("a plan saved before this was kept still loads, as one made with an empty hold", () => {
    const old = parseTripPlanSnapshot(JSON.stringify(snapshot([trip(1, 100), trip(2, 100)])))!;
    expect(old.plan.trips).toHaveLength(2);
    expect(have(old, 0, 30)).toEqual([1, 30]);
    expect(have(old, 100, 30)).toEqual([2, 30]);
  });
});
