/*
  The instant checkout (spanshCheckout.ts, `cacheOnly`): the basket answered from the buy index alone, no live Spansh or
  EDSM. Moved out of spanshCheckout.ts unchanged (1.4.4 split).
*/
import { buyStationPlaceKey } from "../../shared/colonize/buyStationMerge";
import type { MaterialBuyStationHit } from "../../shared/colonize/materialBuyIndexTypes";
import type { MaterialBuyIndex } from "./materialBuyIndex";
import type {
  BasketCheckoutItem,
  BasketCheckoutResult,
  CheckoutFilters,
  CheckoutRoutingMode,
} from "../../shared/colonize/types";
import { resolveSystemDistanceMap } from "./galaxySystemCoords";
import { constructionHopLy } from "../../shared/colonize/systemDistanceLy";
import { assignNearestStationPerCommodity } from "../../shared/colonize/dijkstraStationReach";
import type { NearestHit, Unified } from "./checkoutStationMap";
import { mergeStation, noteNearestHit, noteNearestHitsForNeeds, pseudoFromIndexedHit, stationSellsNeed } from "./checkoutStationMap";
import type { NeedRow } from "./checkoutRouting";
import { buildCatalogFromStationMap, buildNearestStopPerItem } from "./checkoutRouting";
import { enrichStationMapFromDockMarket } from "./checkoutEnrich";
import { buildMaterialListings, isConstructionDepotHit } from "./checkoutIndexBridge";

const CHECKOUT_YIELD_EVERY = 10;

async function yieldMainThread(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

export async function buildCacheOnlyCheckoutResult(args: {
  ref: string;
  distanceRef: string;
  preNeeds: Array<{ id: string; label: string; quantityTons: number }>;
  index: MaterialBuyIndex;
  filters: CheckoutFilters;
  searchFilters: CheckoutFilters;
  routingMode: CheckoutRoutingMode;
  depotLabel: string | null;
  journalDir: string | null;
  uniqueItems: BasketCheckoutItem[];
  constructionSiteSystem: string;
}): Promise<BasketCheckoutResult> {
  const stationByKey = new Map<string, Unified>();
  const nearestHitByNeed = new Map<string, NearestHit>();
  const triedById = new Map<string, string[]>();

  let processed = 0;
  for (const need of args.preNeeds) {
    if (!need.id) continue;
    const cached = args.index.getAllStationsForNeed(
      args.ref,
      need.id,
      need.label,
      {},
      args.distanceRef,
      args.filters.constructionDepots,
    );
    if (!cached.length) continue;
    for (const hit of cached) {
      if (isConstructionDepotHit(args.filters.constructionDepots, hit)) continue;
      const k = buyStationPlaceKey(hit);
      stationByKey.set(
        k,
        mergeStation(
          stationByKey.get(k),
          pseudoFromIndexedHit(hit),
          hit.spanshCommodity,
          hit.dataSource,
          need.id,
        ),
      );
    }
    const assigned = assignNearestStationPerCommodity({
      originSystem: args.ref,
      needs: [need],
      hitsByCommodity: new Map([[need.id, cached]]),
    });
    for (const [needId, hit] of assigned) {
      noteNearestHit(
        nearestHitByNeed,
        needId,
        buyStationPlaceKey(hit),
        hit.spanshCommodity,
        hit.distanceLy,
        hit.dataSource,
      );
    }
    processed += 1;
    if (processed % CHECKOUT_YIELD_EVERY === 0) await yieldMainThread();
  }
  noteNearestHitsForNeeds(args.preNeeds, stationByKey, nearestHitByNeed);

  const resolved: NeedRow[] = [];
  for (const need of args.preNeeds) {
    if (!need.id) continue;
    const recorded = nearestHitByNeed.get(need.id);
    if (recorded) {
      resolved.push({
        id: need.id,
        label: need.label,
        spansh: recorded.spansh,
        quantityTons: need.quantityTons,
      });
      continue;
    }
    for (const st of stationByKey.values()) {
      const sell = stationSellsNeed(st, need);
      if (!sell) continue;
      resolved.push({
        id: need.id,
        label: need.label,
        spansh: sell.spansh,
        quantityTons: need.quantityTons,
      });
      break;
    }
  }

  if (args.journalDir) {
    await enrichStationMapFromDockMarket(args.journalDir, stationByKey, resolved, args.searchFilters);
  }

  const sellerSystems = [
    ...new Set(
      [...stationByKey.values()]
        .map((st) => st.systemName.trim())
        .filter(Boolean),
    ),
  ];
  const distanceMap = await resolveSystemDistanceMap([args.distanceRef], sellerSystems);
  for (const st of stationByKey.values()) {
    st.distanceLy = constructionHopLy(args.distanceRef, st.systemName, distanceMap);
  }

  const hitsByCommodity = new Map<string, MaterialBuyStationHit[]>();
  processed = 0;
  for (const need of args.preNeeds) {
    if (!need.id) continue;
    const hits = args.index.getAllStationsForNeed(
      args.ref,
      need.id,
      need.label,
      distanceMap,
      args.distanceRef,
      args.filters.constructionDepots,
    );
    if (hits.length) hitsByCommodity.set(need.id, hits);
    processed += 1;
    if (processed % CHECKOUT_YIELD_EVERY === 0) await yieldMainThread();
  }
  const reassigned = assignNearestStationPerCommodity({
    originSystem: args.distanceRef,
    needs: args.preNeeds,
    hitsByCommodity,
    distanceBySystem: distanceMap,
  });
  for (const [needId, hit] of reassigned) {
    noteNearestHit(
      nearestHitByNeed,
      needId,
      buyStationPlaceKey(hit),
      hit.spanshCommodity,
      hit.distanceLy,
      hit.dataSource,
    );
  }

  await yieldMainThread();
  const materialListings = buildMaterialListings(
    args.index,
    args.ref,
    args.preNeeds,
    stationByKey,
    new Set(),
    distanceMap,
    args.distanceRef,
    args.filters.constructionDepots,
    hitsByCommodity,
  );
  const { groups, unresolved } = buildNearestStopPerItem(
    stationByKey,
    args.preNeeds,
    args.filters,
    triedById,
    nearestHitByNeed,
  );
  const listedIds = new Set(materialListings.map((m) => m.id));

  return {
    referenceSystem: args.ref,
    groups,
    catalogStations: buildCatalogFromStationMap(stationByKey, resolved, args.searchFilters),
    materialListings,
    unresolved: unresolved.filter((u) => !listedIds.has(u.id)),
    dataSource: "spansh",
    routingMode: args.routingMode,
    depotLabel: args.depotLabel,
    /**
     * The live path reports this and the window measures against it. Omitting it here left
     * every cache-only checkout — which is the default — without a site to measure from.
     */
    constructionSiteSystem: args.constructionSiteSystem,
  };
}
