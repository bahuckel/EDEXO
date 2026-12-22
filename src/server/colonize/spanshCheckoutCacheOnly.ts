/*
  The instant checkout (spanshCheckout.ts, `live: false`): the basket answered from the buy index alone, no Spansh or
  EDSM.
*/
import { buyStationPlaceKey } from "../../shared/colonize/buyStationMerge";
import { orderHitsNearestFirst } from "../../shared/colonize/buyStationSort";
import type { ConstructionDepotRef } from "../../shared/colonize/constructionDepot";
import type { MaterialBuyStationHit } from "../../shared/colonize/materialBuyIndexTypes";
import type { DockedStationRef } from "../../shared/colonize/stationFilter";
import type { BasketCheckoutResult } from "../../shared/colonize/types";
import type { MaterialBuyIndex } from "./materialBuyIndex";
import type { Unified } from "./checkoutStationMap";
import { mergeStation, pseudoFromIndexedHit } from "./checkoutStationMap";
import { buildCatalogFromStationMap, soldNeeds } from "./checkoutCatalog";
import { enrichStationMapFromDockMarket, measureStations } from "./checkoutEnrich";
import { buildMaterialListings, isConstructionDepotHit } from "./checkoutIndexBridge";

const CHECKOUT_YIELD_EVERY = 10;

async function yieldMainThread(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

export async function buildCacheOnlyCheckoutResult(args: {
  ref: string;
  needs: Array<{ id: string; label: string; quantityTons: number }>;
  index: MaterialBuyIndex;
  journalDir: string | null;
  dockedStation: DockedStationRef | null;
  constructionDepots: ConstructionDepotRef[];
}): Promise<BasketCheckoutResult> {
  const { ref, needs, index, constructionDepots } = args;
  const stationByKey = new Map<string, Unified>();
  /** The name each material goes by at its nearest seller. */
  const nearestLabels = new Map<string, string>();

  let processed = 0;
  for (const need of needs) {
    const cached = index.getAllStationsForNeed(ref, need.id, need.label, {}, ref, constructionDepots);
    if (!cached.length) continue;
    for (const hit of cached) {
      if (isConstructionDepotHit(constructionDepots, hit)) continue;
      const k = buyStationPlaceKey(hit);
      stationByKey.set(k, mergeStation(stationByKey.get(k), pseudoFromIndexedHit(hit), hit.spanshCommodity, hit.dataSource, need.id));
    }
    nearestLabels.set(need.id, orderHitsNearestFirst(ref, cached)[0]!.spanshCommodity);
    processed += 1;
    if (processed % CHECKOUT_YIELD_EVERY === 0) await yieldMainThread();
  }

  const sold = soldNeeds(needs, stationByKey, nearestLabels);
  if (args.journalDir) {
    await enrichStationMapFromDockMarket(args.journalDir, stationByKey, sold, args.dockedStation, constructionDepots);
  }
  const distanceMap = await measureStations(ref, stationByKey);

  const hitsByCommodity = new Map<string, MaterialBuyStationHit[]>();
  processed = 0;
  for (const need of needs) {
    const hits = index.getAllStationsForNeed(ref, need.id, need.label, distanceMap, ref, constructionDepots);
    if (hits.length) hitsByCommodity.set(need.id, hits);
    processed += 1;
    if (processed % CHECKOUT_YIELD_EVERY === 0) await yieldMainThread();
  }

  await yieldMainThread();
  return {
    referenceSystem: ref,
    catalogStations: buildCatalogFromStationMap(stationByKey, sold, args.dockedStation),
    materialListings: buildMaterialListings(
      index,
      ref,
      needs,
      stationByKey,
      new Set(),
      distanceMap,
      constructionDepots,
      hitsByCommodity,
    ),
  };
}
