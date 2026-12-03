import { TtlCache } from "../../shared/colonize/ttlCache";
import { mapPool } from "../../shared/colonize/mapPool";
import { basketItemId, commodityMergeBucket, itemLabel } from "../../shared/colonize/commodityKey";
import { MATERIAL_BUY_CACHE_TTL_MS, MaterialBuyIndex } from "./materialBuyIndex";
import type {
  BasketCheckoutItem,
  BasketCheckoutResult,
  CheckoutFilters,
  CheckoutRoutingMode,
  CheckoutStationGroup,
} from "../../shared/colonize/types";
import { hasBuyStationWithinLy } from "../../shared/colonize/buyStationNearby";
import { isConstructionDepotStation } from "../../shared/colonize/constructionDepot";
import { tryCheckoutFromMarketJson } from "./localMarketCheckout";
import { exhaustiveEdsmBuySearch } from "./edsmMarket";
import {
  resolveSpanshReferenceSystem,
  resolveSpanshReferenceSystemLocal,
  resolveSystemDistanceMap,
} from "./galaxySystemCoords";
import { constructionHopLy } from "../../shared/colonize/systemDistanceLy";

import { enrichHitsWithBodyNames, enrichRecordsWithBodyNames } from "./spanshStationBody";
import type { MarketRow, NearestHit, SpanshBuyPayload, SpanshStationResult, Unified } from "./checkoutStationMap";
import { inferSpanshLabelFromPayload, mergeStation, noteNearestHit, stationSellsNeed } from "./checkoutStationMap";
import type { NeedRow } from "./checkoutRouting";
import {
  appendNearestStopsForMissing,
  buildCatalogFromStationMap,
  buildNearestStopPerItem,
  routeStations,
} from "./checkoutRouting";
import {
  enrichKnownShopDistances,
  enrichStationMapFromDockMarket,
  injectShopMarketSnapshots,
} from "./checkoutEnrich";
import {
  filterHitsForBuyIndex,
  hitsFromBuyPayload,
  hydrateStationMapFromIndex,
  persistStationHitsToIndex,
  buildMaterialListings,
} from "./checkoutIndexBridge";
// The Spansh look-ups and the index-only checkout are files of their own (1.4.4 split).
import { ingestSpanshBuyResults, needHasBuySeller, resolveSpanshCommodityName, spanshSearchHitCount } from "./spanshCheckoutSpansh";
import { buildCacheOnlyCheckoutResult } from "./spanshCheckoutCacheOnly";

export { scanAndPersistMaterialHits } from "./spanshCheckoutSpansh";

const RESOLVE_COMMODITY_CONCURRENCY = 2;

const EDSM_CHECKOUT_MARKET_BUDGET = 48;

const CHECKOUT_MEMO_TTL_MS = 30 * 60 * 1000;

const CHECKOUT_MEMO_MAX = 32;

const checkoutMemo = new TtlCache<string, BasketCheckoutResult>({
  max: CHECKOUT_MEMO_MAX,
  ttlMs: CHECKOUT_MEMO_TTL_MS,
});

const DEFAULT_FILTERS: CheckoutFilters = {
  includePlanetaryAndGround: false,
  maxDistanceLy: null,
  minSupply: null,
  largePadOnly: false,
  minLandingPad: "any",
  stationKind: "any",
  excludeFleetCarriers: false,
  constructionSystems: [],
};

function filtersForMemo(filters: CheckoutFilters): Omit<CheckoutFilters, "shopMarketSnapshots" | "knownShopStations"> {
  const { shopMarketSnapshots: _s, knownShopStations: _k, ...rest } = filters;
  return rest;
}

function memoKeyCheckout(args: {
  referenceSystem: string;
  /** Distances are measured from the construction site, which two depots can differ on. */
  distanceRef: string;
  constructionSiteSystem: string;
  filters: CheckoutFilters;
  routingMode: CheckoutRoutingMode;
  journalDir: string | null;
  items: BasketCheckoutItem[];
  cacheOnly: boolean;
  forceLiveScan: boolean;
  /** Buy-index merge generation — a scan that lands new stations must not hit a stale memo. */
  indexGen: number;
}): string {
  const ids = args.items
    .map((i) => `${i.id || commodityMergeBucket(i.name) || i.name}:${Math.max(1, Math.ceil(i.quantityTons || 1))}`)
    .sort();
  return JSON.stringify({
    ref: args.referenceSystem.trim().toLowerCase(),
    dref: args.distanceRef.trim().toLowerCase(),
    site: args.constructionSiteSystem.trim().toLowerCase(),
    f: filtersForMemo(args.filters),
    mode: args.routingMode,
    j: args.journalDir?.trim() ?? "",
    ids,
    co: args.cacheOnly,
    fls: args.forceLiveScan,
    gen: args.indexGen,
  });
}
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

export async function runBasketCheckout(args: {
  referenceSystem: string;
  items: BasketCheckoutItem[];
  journalDir?: string | null;
  filters?: Partial<CheckoutFilters>;
  routingMode?: CheckoutRoutingMode;
  depotLabel?: string | null;
  /** Journal construction star for 3D Ly (defaults to referenceSystem). */
  constructionSiteSystem?: string | null;
  /** Bypass checkout memo + Spansh buy-list cache (live planner scans). */
  skipCache?: boolean;
  materialIndex?: MaterialBuyIndex;
  /** Force live Spansh even when index rows are fresh. */
  forceLiveScan?: boolean;
  /** Serve from buy index only — no live Spansh/EDSM (instant UI). */
  cacheOnly?: boolean;
}): Promise<BasketCheckoutResult> {
  const filters: CheckoutFilters = { ...DEFAULT_FILTERS, ...args.filters };
  const routingMode = args.routingMode ?? "fewest_stops";
  const journalDir = args.journalDir?.trim() ? args.journalDir.trim() : null;
  const refInput = args.referenceSystem.trim();
  const siteInput = (args.constructionSiteSystem?.trim() || refInput).trim();
  const cacheOnly = args.cacheOnly === true;
  const ref = refInput
    ? cacheOnly
      ? resolveSpanshReferenceSystemLocal(refInput)
      : await resolveSpanshReferenceSystem(refInput)
    : "";
  const distanceRef = siteInput
    ? cacheOnly
      ? resolveSpanshReferenceSystemLocal(siteInput)
      : await resolveSpanshReferenceSystem(siteInput)
    : ref;
  const uniqueItems = dedupeBasketItems(args.items);
  const skipMemo = args.skipCache === true;

  const memoArgs = {
    referenceSystem: ref,
    distanceRef,
    constructionSiteSystem: siteInput,
    filters,
    routingMode,
    journalDir,
    items: uniqueItems,
    cacheOnly,
    forceLiveScan: args.forceLiveScan === true,
    indexGen: args.materialIndex?.mergeGeneration() ?? 0,
  };
  const mk = memoKeyCheckout(memoArgs);
  if (!skipMemo) {
    const memHit = checkoutMemo.get(mk);
    if (memHit) return memHit;
  }

  if (uniqueItems.length === 0) {
    return { referenceSystem: ref, groups: [], unresolved: [], dataSource: "edsm", routingMode, depotLabel: args.depotLabel ?? null };
  }

  const preNeeds = uniqueItems.map((it) => ({
    id: basketItemId(it),
    label: itemLabel(it),
    quantityTons: it.quantityTons,
  }));

  const index = args.materialIndex ?? null;
  if (index) {
    await index.load();
    index.sanitizeSellHits();
    if (filters.constructionDepots?.length) index.purgeConstructionDepotStations(filters.constructionDepots);
  }

  const searchFilters: CheckoutFilters = {
    ...filters,
    includePlanetaryAndGround: true,
    maxDistanceLy: null,
    minSupply: null,
    largePadOnly: false,
    minLandingPad: "any",
    stationKind: "any",
    excludeFleetCarriers: false,
  };

  if (cacheOnly && index && ref) {
    const fast = await buildCacheOnlyCheckoutResult({
      ref,
      distanceRef,
      preNeeds,
      index,
      filters,
      searchFilters,
      routingMode,
      depotLabel: args.depotLabel ?? null,
      journalDir,
      uniqueItems,
      constructionSiteSystem: siteInput || ref,
    });
    return fast;
  }

  const indexCoversBasket =
    Boolean(ref) &&
    preNeeds.length > 0 &&
    preNeeds.every(
      (need) => Boolean(need.id) && (index?.hasCheckoutDataAnyRef(need.id, need.label) ?? false),
    );

  if (journalDir && !cacheOnly && !indexCoversBasket) {
    const local = await tryCheckoutFromMarketJson(journalDir, uniqueItems, filters, ref);
    if (local) return { ...local, routingMode, depotLabel: args.depotLabel ?? null };
  }

  type Resolved = {
    id: string;
    label: string;
    spansh: string;
    quantityTons: number;
    tried: string[];
    buyPayload: SpanshBuyPayload | null;
  };

  const stationByKey = new Map<string, Unified>();
  const triedById = new Map<string, string[]>();
  const nearestHitByNeed = new Map<string, NearestHit>();
  const liveScannedIds = new Set<string>();
  let usedEdsm = false;
  const forceLive = args.forceLiveScan === true && !cacheOnly;

  if (index) {
    hydrateStationMapFromIndex(index, ref, preNeeds, stationByKey, nearestHitByNeed, filters.constructionDepots);
  }

  const itemsNeedingLive = cacheOnly
    ? []
    : uniqueItems.filter((it) => {
        const id = basketItemId(it);
        const label = itemLabel(it);
        if (!id) return true;
        if (forceLive) return true;
        if (!index) return true;
        const savedHits = index.getAllStationsForNeed(
          ref,
          id,
          label,
          {},
          distanceRef,
          filters.constructionDepots,
        );
        if (hasBuyStationWithinLy(savedHits, undefined, {}, distanceRef)) return false;
        return index.needsPassiveScan(
          ref,
          id,
          MATERIAL_BUY_CACHE_TTL_MS,
          filters.maxSystemsPerMaterial ?? null,
          label,
          filters.constructionDepots,
        );
      });

  const resolvePass = await mapPool(itemsNeedingLive, RESOLVE_COMMODITY_CONCURRENCY, async (it) => {
    const label = itemLabel(it);
    const { spansh, tried, buyPayload } = await resolveSpanshCommodityName(
      ref,
      it.id,
      it.name,
      it.nameLocalised,
    );
    return { it, label, spansh, tried, buyPayload };
  });

  const spanshResolved: Resolved[] = [];
  for (const row of resolvePass) {
    const id = basketItemId(row.it);
    const prev = triedById.get(id) ?? [];
    triedById.set(id, [...new Set([...prev, ...row.tried, "spansh"])]);
    if (!row.buyPayload || spanshSearchHitCount(row.buyPayload) <= 0) continue;
    const spanshLabel = row.spansh || inferSpanshLabelFromPayload(row.buyPayload) || row.label;
    liveScannedIds.add(id || row.it.id);
    spanshResolved.push({
      id: id || row.it.id,
      label: row.label,
      spansh: spanshLabel,
      quantityTons: row.it.quantityTons,
      tried: row.tried,
      buyPayload: row.buyPayload,
    });
    if (index && id) {
      const hits = filterHitsForBuyIndex(
        hitsFromBuyPayload(ref, { id, label: row.label }, row.buyPayload, "spansh", row.spansh),
        filters.constructionDepots,
      );
      if (hits.length) index.mergeStations(ref, id, row.label, hits);
    }
  }

  ingestSpanshBuyResults(spanshResolved, stationByKey, nearestHitByNeed, searchFilters, filters);

  const edsmNeeds = cacheOnly
    ? []
    : preNeeds.filter((need) => {
        const savedHits =
          index?.getAllStationsForNeed(
            ref,
            need.id,
            need.label,
            {},
            distanceRef,
            filters.constructionDepots,
          ) ?? [];
        if (savedHits.length > 0) return false;
        return !needHasBuySeller(need, stationByKey, nearestHitByNeed);
      });
  if (edsmNeeds.length > 0) {
    const edsmResult = await exhaustiveEdsmBuySearch({
      referenceSystem: ref,
      needs: edsmNeeds,
      filters: searchFilters,
      maxMarketFetches: EDSM_CHECKOUT_MARKET_BUDGET,
    });
    for (const hit of edsmResult.hits) {
      if (
        isConstructionDepotStation(filters.constructionDepots ?? [], {
          systemName: hit.systemName,
          stationName: hit.stationName,
          marketId: hit.marketId,
          stationType: hit.stationType,
        })
      ) {
        continue;
      }
      usedEdsm = true;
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
      for (const [bucket, offer] of hit.offers) {
        const prev = triedById.get(bucket) ?? [];
        if (!prev.includes("edsm")) triedById.set(bucket, [...prev, "edsm"]);
        const k = `m:${hit.marketId}`;
        noteNearestHit(nearestHitByNeed, bucket, k, offer.edsmCommodity, hit.distanceLy, "edsm");
        stationByKey.set(k, mergeStation(stationByKey.get(k), pseudo, offer.edsmCommodity, "edsm", bucket));
      }
    }
  }

  const resolved: NeedRow[] = [];
  for (const need of preNeeds) {
    if (!need.id) continue;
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

  if (journalDir && !cacheOnly) {
    await enrichStationMapFromDockMarket(journalDir, stationByKey, resolved, searchFilters);
  }
  if (!cacheOnly) {
    await injectShopMarketSnapshots(stationByKey, resolved, searchFilters, ref);
    await enrichKnownShopDistances(stationByKey, ref, filters);
  }

  if (!cacheOnly && (forceLive || liveScannedIds.size > 0)) {
    await enrichRecordsWithBodyNames(stationByKey.values(), 8);
  }

  const sellerSystems = [
    ...new Set(
      [...stationByKey.values()]
        .map((st) => st.systemName.trim())
        .filter(Boolean),
    ),
  ];
  const distanceMap = await resolveSystemDistanceMap([distanceRef], sellerSystems);
  for (const st of stationByKey.values()) {
    st.distanceLy = constructionHopLy(distanceRef, st.systemName, distanceMap);
  }

  const needRows: NeedRow[] = [];
  for (const need of preNeeds) {
    if (!need.id) continue;
    const recorded = nearestHitByNeed.get(need.id);
    if (recorded) {
      needRows.push({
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
      needRows.push({
        id: need.id,
        label: need.label,
        spansh: sell.spansh,
        quantityTons: need.quantityTons,
      });
      break;
    }
  }

  let groups: CheckoutStationGroup[];
  let unresolved: BasketCheckoutResult["unresolved"];
  if (routingMode === "nearest") {
    ({ groups, unresolved } = buildNearestStopPerItem(
      stationByKey,
      preNeeds,
      filters,
      triedById,
      nearestHitByNeed,
    ));
  } else {
    groups = routeStations(routingMode, stationByKey, needRows, filters);
    groups = appendNearestStopsForMissing(groups, stationByKey, needRows, filters, needRows.map((n) => n.id));
    const covered = new Set<string>();
    for (const g of groups) for (const id of g.commodityIds) covered.add(id);
    unresolved = [];
    for (const need of preNeeds) {
      if (!need.id || covered.has(need.id)) continue;
      unresolved.push({
        id: need.id,
        label: need.label,
        quantityNeeded: need.quantityTons,
        tried: triedById.get(need.id) ?? ["edsm", "spansh"],
      });
    }
  }

  const catalogStations = buildCatalogFromStationMap(stationByKey, resolved, searchFilters);
  if (index && !cacheOnly) {
    persistStationHitsToIndex(index, ref, preNeeds, stationByKey, filters.constructionDepots);
    await index.flush();
  }
  let materialListings = buildMaterialListings(
    index,
    ref,
    preNeeds,
    stationByKey,
    liveScannedIds,
    distanceMap,
    distanceRef,
    filters.constructionDepots,
  );
  if (!cacheOnly && liveScannedIds.size > 0) {
    materialListings = await Promise.all(
      materialListings.map(async (mat) => {
        if (!liveScannedIds.has(mat.id)) return mat;
        return {
          ...mat,
          stations: await enrichHitsWithBodyNames(mat.stations.slice(0, 3), 3),
        };
      }),
    );
  }
  const listedIds = new Set(materialListings.map((m) => m.id));
  const finalUnresolved = unresolved.filter((u) => !listedIds.has(u.id));

  const result: BasketCheckoutResult = {
    referenceSystem: ref,
    constructionSiteSystem: siteInput || ref,
    groups,
    catalogStations,
    materialListings,
    unresolved: finalUnresolved,
    /** EDSM wins when it contributed, since its rows carry the market timestamps. */
    dataSource: usedEdsm ? "edsm" : "spansh",
    routingMode,
    depotLabel: args.depotLabel ?? null,
  };
  // A forced live look is asked for again on purpose: never answer the next one from memory.
  if (!skipMemo && !memoArgs.forceLiveScan) {
    /*
      A live checkout merges what it found into the index, which moves the generation on: keyed by the generation it
      started from, the result could never be served again (audit 2026-10-22). Key it by the index it was built from;
      older generations' entries are dead, so they go.
    */
    const genNow = args.materialIndex?.mergeGeneration() ?? 0;
    if (genNow !== memoArgs.indexGen) checkoutMemo.clear();
    checkoutMemo.set(genNow === memoArgs.indexGen ? mk : memoKeyCheckout({ ...memoArgs, indexGen: genNow }), result);
  }

  return result;
}
