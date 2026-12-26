import { mapPool } from "../../shared/colonize/mapPool";
import { basketItemId, itemLabel } from "../../shared/colonize/commodityKey";
import type { MaterialBuyIndex } from "./materialBuyIndex";
import type { BasketCheckoutItem, BasketCheckoutResult } from "../../shared/colonize/types";
import { isConstructionDepotStation, type ConstructionDepotRef } from "../../shared/colonize/constructionDepot";
import type { DockedStationRef } from "../../shared/colonize/stationFilter";
import { dockedMarketCoversBasket } from "./localMarketCheckout";
import { exhaustiveEdsmBuySearch } from "./edsmMarket";
import { edsmAllowed } from "../lookupPolicy.js";
import { resolveSpanshReferenceSystem, resolveSpanshReferenceSystemLocal } from "./galaxySystemCoords";
import { enrichHitsWithBodyNames, enrichRecordsWithBodyNames } from "./spanshStationBody";
import type { MarketRow, SpanshStationResult, Unified } from "./checkoutStationMap";
import { inferSpanshLabelFromPayload, mergeStation, stationSellsNeed } from "./checkoutStationMap";
import { buildCatalogFromStationMap, soldNeeds } from "./checkoutCatalog";
import { enrichStationMapFromDockMarket, measureStations } from "./checkoutEnrich";
import {
  filterHitsForBuyIndex,
  hitsFromBuyPayload,
  hydrateStationMapFromIndex,
  persistStationHitsToIndex,
  buildMaterialListings,
} from "./checkoutIndexBridge";
// The Spansh look-ups and the index-only checkout are files of their own (1.4.4 split).
import { ingestSpanshBuyResults, resolveSpanshCommodityName, spanshSearchHitCount, type SpanshBuyAnswer } from "./spanshCheckoutSpansh";
import { buildCacheOnlyCheckoutResult } from "./spanshCheckoutCacheOnly";

export { scanAndPersistMaterialHits } from "./spanshCheckoutSpansh";

const RESOLVE_COMMODITY_CONCURRENCY = 2;

const EDSM_CHECKOUT_MARKET_BUDGET = 48;

function dedupeBasketItems(items: BasketCheckoutItem[]): BasketCheckoutItem[] {
  const acc = new Map<string, BasketCheckoutItem>();
  for (const it of items) {
    const b = basketItemId(it);
    if (!b) continue;
    const qty = Math.max(1, Math.ceil(it.quantityTons || 1));
    const cur = acc.get(b);
    if (!cur) acc.set(b, { ...it, id: b, quantityTons: qty });
    else cur.quantityTons = Math.max(cur.quantityTons, qty);
  }
  return [...acc.values()];
}

/**
 * Who sells what the sites need, near one reference system: the sellers per material and the stations they are at.
 * Which of them the trips go to is the plan's work in the window (shared/colonize/planner).
 */
export async function runBasketCheckout(args: {
  referenceSystem: string;
  items: BasketCheckoutItem[];
  /** Where the docked market (`Market.json`) is read from; null without a journal folder. */
  journalDir: string | null;
  dockedStation: DockedStationRef | null;
  constructionDepots: ConstructionDepotRef[];
  index: MaterialBuyIndex;
  /** Ask Spansh and EDSM now; otherwise the answer comes from the buy index alone (instant). */
  live: boolean;
}): Promise<BasketCheckoutResult> {
  const { index, journalDir, dockedStation, constructionDepots } = args;
  const ref = args.live
    ? await resolveSpanshReferenceSystem(args.referenceSystem.trim())
    : resolveSpanshReferenceSystemLocal(args.referenceSystem.trim());
  const uniqueItems = dedupeBasketItems(args.items);
  if (uniqueItems.length === 0) return { referenceSystem: ref };

  const needs = uniqueItems.map((it) => ({ id: basketItemId(it), label: itemLabel(it), quantityTons: it.quantityTons }));

  await index.load();
  index.sanitizeSellHits();
  if (constructionDepots.length) index.purgeConstructionDepotStations(constructionDepots);

  if (!args.live) return buildCacheOnlyCheckoutResult({ ref, needs, index, journalDir, dockedStation, constructionDepots });

  // The market the commander is docked at sells all of it: nothing to look for.
  const indexCoversBasket = needs.every((need) => index.hasCheckoutDataAnyRef(need.id, need.label));
  if (journalDir && !indexCoversBasket && (await dockedMarketCoversBasket(journalDir, uniqueItems, constructionDepots, ref))) {
    return { referenceSystem: ref };
  }

  const stationByKey = new Map<string, Unified>();
  const liveScannedIds = new Set<string>();
  hydrateStationMapFromIndex(index, ref, needs, stationByKey, constructionDepots);

  const answers = await mapPool(uniqueItems, RESOLVE_COMMODITY_CONCURRENCY, async (it) => ({
    it,
    label: itemLabel(it),
    ...(await resolveSpanshCommodityName(ref, it.id, it.name, it.nameLocalised)),
  }));

  const spanshAnswers: SpanshBuyAnswer[] = [];
  for (const { it, label, spansh, buyPayload } of answers) {
    if (!buyPayload || spanshSearchHitCount(buyPayload) <= 0) continue;
    const id = basketItemId(it) || it.id;
    liveScannedIds.add(id);
    spanshAnswers.push({ id, label, spansh: spansh || inferSpanshLabelFromPayload(buyPayload) || label, buyPayload });
    const hits = filterHitsForBuyIndex(hitsFromBuyPayload(ref, { id, label }, buyPayload, "spansh", spansh), constructionDepots);
    if (hits.length) index.mergeStations(ref, id, label, hits);
  }
  ingestSpanshBuyResults(spanshAnswers, stationByKey, constructionDepots);

  const edsmNeeds = needs.filter(
    (need) =>
      !index.getAllStationsForNeed(ref, need.id, need.label, {}, ref, constructionDepots).length &&
      ![...stationByKey.values()].some((st) => stationSellsNeed(st, need)),
  );
  if (edsmNeeds.length > 0 && edsmAllowed()) {
    const hits = await exhaustiveEdsmBuySearch({
      referenceSystem: ref,
      needs: edsmNeeds,
      maxMarketFetches: EDSM_CHECKOUT_MARKET_BUDGET,
    });
    for (const hit of hits) {
      if (
        isConstructionDepotStation(constructionDepots, {
          systemName: hit.systemName,
          stationName: hit.stationName,
          marketId: hit.marketId,
          stationType: hit.stationType,
        })
      ) {
        continue;
      }
      const market: MarketRow[] = [];
      for (const offer of hit.offers.values()) {
        market.push({ commodity: offer.edsmCommodity, supply: offer.stock, buy_price: offer.buyPrice });
      }
      const pseudo: SpanshStationResult = {
        name: hit.stationName,
        system_name: hit.systemName,
        market_id: hit.marketId,
        distance: hit.distanceLy ?? undefined,
        type: hit.stationType ?? undefined,
        market,
      };
      const k = `m:${hit.marketId}`;
      for (const [bucket, offer] of hit.offers) {
        stationByKey.set(k, mergeStation(stationByKey.get(k), pseudo, offer.edsmCommodity, "edsm", bucket));
      }
    }
  }

  const sold = soldNeeds(needs, stationByKey);
  if (journalDir) await enrichStationMapFromDockMarket(journalDir, stationByKey, sold, dockedStation, constructionDepots);
  await enrichRecordsWithBodyNames(stationByKey.values(), 8);

  const distanceMap = await measureStations(ref, stationByKey);
  const catalogStations = buildCatalogFromStationMap(stationByKey, sold, dockedStation);
  persistStationHitsToIndex(index, ref, needs, stationByKey, constructionDepots);
  await index.flush();
  const materialListings = buildMaterialListings(index, ref, needs, stationByKey, liveScannedIds, distanceMap, constructionDepots);
  return {
    referenceSystem: ref,
    catalogStations,
    materialListings: await Promise.all(
      materialListings.map(async (mat) =>
        liveScannedIds.has(mat.id) ? { ...mat, stations: await enrichHitsWithBodyNames(mat.stations.slice(0, 3), 3) } : mat,
      ),
    ),
  };
}
