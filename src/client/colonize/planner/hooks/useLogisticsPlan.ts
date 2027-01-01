import { startTransition, useEffect, useMemo, useRef, useState } from "react";
import { mergeAvailability } from "../../../../shared/colonize/carrierStock";
import type { SystemCoordsByNorm } from "../../../../shared/colonize/galaxyDistanceCompute";
import { buildLogisticsPlan, type LogisticsPlan } from "../../../../shared/colonize/logisticsPlanner";
import type { BannedStation } from "../../../../shared/colonize/stationBans";
import type { MinLandingPad, StationKindFilter } from "../../../../shared/colonize/stationFilter";
import { formatHopLy } from "../../../../shared/colonize/systemDistanceLy";
import {
  createTripPlanSnapshot,
  isPlanOutdated,
  loadTripPlanSnapshot,
  planRefreshFingerprint,
  resolveDisplayLogisticsPlan,
  scheduleSaveTripPlanSnapshot,
  syncTripLineCompletions,
  type TripPlanSnapshot,
} from "../../../../shared/colonize/tripPlanProgress";
import type { CheckoutRoutingMode, DepotSnapshot, LiveDockedInfo } from "../../../../shared/colonize/types";
import type { WingMember } from "../../../../shared/colonize/wingManifest";
import type { PlannerInputs } from "./useDeferredPlannerInputs";

export type LogisticsPlanArgs = {
  /** Already deferred — see useDeferredPlannerInputs. */
  deferred: PlannerInputs;
  listingsReady: boolean;
  /** S-13 seller coordinates, and whether the first plan may be built yet — see usePlannerSystemCoords. */
  systemCoords: SystemCoordsByNorm;
  coordsReady: boolean;
  activeDepots: DepotSnapshot[] | undefined;
  docked: LiveDockedInfo;
  dockMarketSystem: string | undefined;
  effectiveCapacity: number | null;
  wing: WingMember[];
  bannedStations: BannedStation[];
  homeSystem: string;
  includeAllPlanetaryAndGround: boolean;
  largePadOnly: boolean;
  minLandingPad: MinLandingPad | undefined;
  stationKind: StationKindFilter;
  excludeFleetCarriers: boolean;
  maxDistanceLy: number | null;
  /** The Haul plan's Order list. */
  order: CheckoutRoutingMode;
  constructionSiteSystems: string[];
  /** Bump to re-read the pinned trip snapshot after Spansh / buy-index writes. */
  buyIndexRefreshToken: number;
};

export type LogisticsPlanState = {
  /** The freshly built plan — null while there is nothing to plan. */
  plan: LogisticsPlan | null;
  /** What the trips render from: the live plan, or the pinned snapshot when the live one is empty. */
  displayPlan: LogisticsPlan | null;
  completedLineIds: Set<string>;
};

/*
  Set by ColonizeScreen when it draws the window again because another window saved (review 2026-10-24): the first plan
  this mount makes is not saved over theirs. Two windows whose saved sellers differ make different plans; each saved
  its own, the other redrew and saved again, every few seconds for as long as both stayed open. A plan made after that
  (a delivery, a new seller) is saved as usual.
*/
let adoptOnNextMount = false;
export function adoptSavedPlanOnNextMount(): void {
  adoptOnNextMount = true;
}

/**
 * Builds the haul plan, keeps the pinned snapshot that survives a momentarily empty rebuild, and
 * owns the per-line "done" marks.
 */
export function useLogisticsPlan({
  deferred,
  listingsReady,
  systemCoords,
  coordsReady,
  activeDepots,
  docked,
  dockMarketSystem,
  effectiveCapacity,
  wing,
  bannedStations,
  homeSystem,
  includeAllPlanetaryAndGround,
  largePadOnly,
  minLandingPad,
  stationKind,
  excludeFleetCarriers,
  maxDistanceLy,
  order,
  constructionSiteSystems,
  buyIndexRefreshToken,
}: LogisticsPlanArgs): LogisticsPlanState {
  const [tripSnapshot, setTripSnapshot] = useState<TripPlanSnapshot | null>(() => loadTripPlanSnapshot());

  // Lets the trip-line toggle build the next snapshot outside the state updater, which must stay
  // pure: StrictMode double-invokes updaters and would schedule the localStorage save twice.
  const tripSnapshotRef = useRef(tripSnapshot);
  useEffect(() => {
    tripSnapshotRef.current = tripSnapshot;
  }, [tripSnapshot]);

  useEffect(() => {
    // The pinned plan was cleared on disk along with the buy index — drop our copy too, or the
    // trips would keep showing stations that no longer exist.
    if (!loadTripPlanSnapshot()) setTripSnapshot(null);
  }, [buyIndexRefreshToken]);

  const checkoutsSig = useMemo(
    () =>
      deferred.checkouts
        .map(
          (c) =>
            `${c.referenceSystem}:${(c.materialListings ?? [])
              .map((m) => {
                const top = m.stations[0];
                const topKey = top
                  ? `${top.systemName}:${top.stationName}:${top.marketId ?? ""}:${formatHopLy(top.distanceLy)}`
                  : "";
                return `${m.id}:${topKey}:${m.stations.length}`;
              })
              .sort()
              .join(",")}`,
        )
        .join("|"),
    [deferred.checkouts],
  );

  /**
   * Everything besides the depots and the checkouts that changes the shape of a plan.
   * Without it, changing a filter left the pinned snapshot in place — and a pinned plan is
   * preferred whenever the live one has no trips, so the screen could keep showing a plan
   * built under filters that no longer applied.
   */
  const planConstraintsSig = useMemo(
    () =>
      [
        `pad:${minLandingPad ?? ""}`,
        `kind:${stationKind ?? ""}`,
        `fc:${excludeFleetCarriers ? 1 : 0}`,
        `ground:${includeAllPlanetaryAndGround ? 1 : 0}`,
        `maxly:${maxDistanceLy ?? ""}`,
        `ban:${bannedStations
          .map((b) => `${b.systemName}/${b.stationName}`)
          .sort()
          .join(",")}`,
        `wing:${wing
          .flatMap((m) => m.claims.map((c) => `${c.commodityId}:${c.tons}:${c.targetDepotMarketId ?? ""}`))
          .sort()
          .join(",")}`,
        // Only when it is not the usual one: a plan saved before the order counted keeps its key, and its ticks.
        ...(order === "fewest_stops" ? [] : [`order:${order}`]),
        // Likewise: a carrier switched on or off changes what is left to buy.
        ...(deferred.haulingCarrierIds.size ? [`carriers:${[...deferred.haulingCarrierIds].sort().join(",")}`] : []),
      ].join("|"),
    [
      minLandingPad,
      stationKind,
      excludeFleetCarriers,
      includeAllPlanetaryAndGround,
      maxDistanceLy,
      bannedStations,
      wing,
      order,
      deferred.haulingCarrierIds,
    ],
  );

  const planRefreshKey = useMemo(() => {
    if (!activeDepots?.length) return "";
    return planRefreshFingerprint(activeDepots, effectiveCapacity, checkoutsSig, planConstraintsSig);
  }, [activeDepots, effectiveCapacity, checkoutsSig, planConstraintsSig]);

  const plan = useMemo(() => {
    if (!activeDepots?.length || !coordsReady) return null;
    return buildLogisticsPlan({
      checkouts: deferred.checkouts,
      buyListings: listingsReady ? deferred.buyListings : undefined,
      activeDepots,
      cargoByKey: deferred.shipCargoByKey,
      carrierByKey: deferred.carrierByKey,
      cargoCapacity: effectiveCapacity,
      wing,
      shopHistory: deferred.shopHistory,
      bannedStations,
      homeSystem,
      dockedStation: docked
        ? { stationName: docked.stationName, systemName: docked.starSystem?.trim() || dockMarketSystem || "" }
        : null,
      includeAllPlanetaryAndGround,
      largePadOnly,
      minLandingPad,
      stationKind,
      excludeFleetCarriers,
      maxDistanceLy,
      order,
      systemDistanceLy: deferred.systemDistanceLy,
      constructionDistanceSystems: constructionSiteSystems,
      systemCoords,
    });
  }, [
    coordsReady,
    systemCoords,
    activeDepots,
    dockMarketSystem,
    deferred,
    wing,
    constructionSiteSystems,
    bannedStations,
    homeSystem,
    docked,
    listingsReady,
    effectiveCapacity,
    includeAllPlanetaryAndGround,
    largePadOnly,
    minLandingPad,
    stationKind,
    excludeFleetCarriers,
    maxDistanceLy,
    order,
  ]);

  const displayPlan = useMemo(
    () =>
      resolveDisplayLogisticsPlan({
        live: plan,
        snapshot: tripSnapshot,
        planRefreshKey,
        hasActiveDepots: (activeDepots?.length ?? 0) > 0,
      }),
    [plan, tripSnapshot, planRefreshKey, activeDepots?.length],
  );

  const owned = useMemo(
    () => mergeAvailability(deferred.shipCargoByKey, deferred.carrierByKey),
    [deferred.shipCargoByKey, deferred.carrierByKey],
  );
  const completedLineIds = useMemo(() => {
    if (!tripSnapshot || !activeDepots?.length || !displayPlan) return new Set<string>();
    return new Set(syncTripLineCompletions({ ...tripSnapshot, plan: displayPlan }, activeDepots, owned));
  }, [tripSnapshot, activeDepots, owned, displayPlan]);

  const lastPersistedPlanKeyRef = useRef("");
  const [adopting] = useState(() => {
    const a = adoptOnNextMount;
    adoptOnNextMount = false;
    return a;
  });
  const adoptRef = useRef(adopting);
  useEffect(() => {
    if (!activeDepots?.length || !planRefreshKey || !plan) return;
    const saved = tripSnapshotRef.current?.planRefreshKey === planRefreshKey ? tripSnapshotRef.current : null;
    // Not before the saved sellers are in: until then everything looks as if nobody sells it.
    const outdated = saved != null && listingsReady && isPlanOutdated(saved.plan, plan);
    if (lastPersistedPlanKeyRef.current === planRefreshKey && !outdated) return;
    if (!plan.trips.length) return;
    lastPersistedPlanKeyRef.current = planRefreshKey;
    if (adoptRef.current) {
      adoptRef.current = false;
      return;
    }
    /**
     * The snapshot on disk is already this plan: keep it, and the ticks in it. The ref above
     * starts empty on every mount, so without this check each app start replaced the saved
     * snapshot with a fresh one and every manual tick was lost.
     */
    if (saved && !outdated) return;
    const fresh = createTripPlanSnapshot(plan, planRefreshKey, activeDepots, tripSnapshotRef.current);
    startTransition(() => {
      setTripSnapshot(fresh);
      scheduleSaveTripPlanSnapshot(fresh);
    });
  }, [planRefreshKey, plan, activeDepots, listingsReady]);


  return { plan, displayPlan, completedLineIds };
}
