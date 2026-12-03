/*
  The Spansh side of a basket checkout (spanshCheckout.ts): finding the name Spansh sells a commodity under, taking its
  buy-station answer into the station map, and the background scan that saves every seller in that answer to the buy
  index. Moved out of spanshCheckout.ts unchanged (1.4.4 split); spanshCheckout.ts re-exports scanAndPersistMaterialHits.
*/
import { parseMarketId } from "../../shared/colonize/marketId";
import { basketItemId, itemLabel } from "../../shared/colonize/commodityKey";
import { spanshPrimaryStationSearchFilters } from "../../shared/colonize/spanshCommodity";
import type { MaterialBuyIndex } from "./materialBuyIndex";
import type { BasketCheckoutItem, CheckoutFilters } from "../../shared/colonize/types";
import { isConstructionDepotStation } from "../../shared/colonize/constructionDepot";
import {
  normalizeSpanshMarketArray,
  pickSpanshCommodityFromSearchResults,
  searchSpanshBuyStations,
  spanshSearchToBuyPayload,
} from "./spanshStationBuySearch";
import { enrichHitsWithBodyNames } from "./spanshStationBody";
import { stationMarketSellsNeed } from "../../shared/colonize/stationSellOffer";
import type { NearestHit, SpanshBuyPayload, SpanshStationResult, Unified } from "./checkoutStationMap";
import { SPANSH_RESULTS_INGEST_MAX, isKnownShopStation, mergeStation, noteNearestHit, stationKey, stationSellsNeed } from "./checkoutStationMap";
import { filterHitsForBuyIndex, hitsFromBuyPayload } from "./checkoutIndexBridge";

export function spanshSearchHitCount(search: { count?: number; results?: unknown[] } | null): number {
  if (!search) return 0;
  if (typeof search.count === "number" && search.count > 0) return search.count;
  return Array.isArray(search.results) ? search.results.length : 0;
}

export async function resolveSpanshCommodityName(
  referenceSystem: string,
  id: string,
  name: string,
  nameLocalised: string,
): Promise<{ spansh: string | null; tried: string[]; buyPayload: SpanshBuyPayload | null }> {
  const tried: string[] = [];

  for (const filter of spanshPrimaryStationSearchFilters(name, nameLocalised, id)) {
    tried.push(`search:${filter.field}:${filter.value}`);
    const search = await searchSpanshBuyStations({
      referenceSystem,
      commodityFilterName: filter.value,
      commodityFilterField: filter.field,
    });
    if (spanshSearchHitCount(search) <= 0) continue;
    const spansh =
      pickSpanshCommodityFromSearchResults(search!, filter.value) ??
      (filter.field === "name" ? filter.value : null) ??
      search!.results?.[0]?.market?.find((m) => (m.supply ?? 0) > 0)?.commodity ??
      null;
    return {
      spansh,
      tried,
      buyPayload: spanshSearchToBuyPayload(search!) as SpanshBuyPayload,
    };
  }

  return { spansh: null, tried, buyPayload: null };
}

export function needHasBuySeller(
  need: { id: string; label: string },
  stationByKey: Map<string, Unified>,
  nearestHitByNeed: Map<string, NearestHit>,
): boolean {
  const recorded = nearestHitByNeed.get(need.id);
  if (recorded) {
    const st = stationByKey.get(recorded.stationKey);
    if (st && stationSellsNeed(st, need, recorded.spansh)) return true;
  }
  for (const st of stationByKey.values()) {
    if (stationSellsNeed(st, need)) return true;
  }
  return false;
}

export function ingestSpanshBuyResults(
  spanshResolved: Array<{
    id: string;
    label: string;
    spansh: string;
    buyPayload: SpanshBuyPayload | null;
  }>,
  stationByKey: Map<string, Unified>,
  nearestHitByNeed: Map<string, NearestHit>,
  searchFilters: CheckoutFilters,
  filters: CheckoutFilters,
): void {
  for (const row of spanshResolved) {
    if (!row.buyPayload || !row.id) continue;
    const results = Array.isArray(row.buyPayload.results) ? row.buyPayload.results.slice(0, SPANSH_RESULTS_INGEST_MAX) : [];
    let nearestRecorded = false;
    for (const r of results) {
      const normR: SpanshStationResult = { ...r, market: normalizeSpanshMarketArray(r.market) };
      if (!passesBuyGatherFilters(normR, searchFilters)) continue;
      if (!stationMarketSellsNeed(normR.market, { id: row.id, label: row.label }, row.spansh)) continue;
      const k = stationKey(normR);
      if (!nearestRecorded) {
        noteNearestHit(
          nearestHitByNeed,
          row.id,
          k,
          row.spansh,
          typeof normR.distance === "number" ? normR.distance : undefined,
          "spansh",
        );
        nearestRecorded = true;
      }
      stationByKey.set(k, mergeStation(stationByKey.get(k), normR, row.spansh, "spansh", row.id));
    }
    for (const r of results) {
      const normR: SpanshStationResult = { ...r, market: normalizeSpanshMarketArray(r.market) };
      if (!passesBuyGatherFilters(normR, searchFilters)) continue;
      if (!stationMarketSellsNeed(normR.market, { id: row.id, label: row.label }, row.spansh)) continue;
      const systemName = typeof normR.system_name === "string" ? normR.system_name : "";
      const stationName = typeof normR.name === "string" ? normR.name : "";
      if (!isKnownShopStation(filters, systemName, stationName)) continue;
      const k = stationKey(normR);
      stationByKey.set(k, mergeStation(stationByKey.get(k), normR, row.spansh, "spansh", row.id));
    }
  }
}

function stationResultDepotArgs(r: SpanshStationResult): {
  systemName: string;
  stationName: string;
  marketId: string;
  stationType: string | null;
} {
  return {
    systemName: typeof r.system_name === "string" ? r.system_name : "",
    stationName: typeof r.name === "string" ? r.name : "",
    marketId: parseMarketId(r.market_id) ?? "",
    stationType: typeof r.type === "string" ? r.type : null,
  };
}

/** Buy gather: only exclude construction depots — not pad/fleet/surface user prefs. */
function passesBuyGatherFilters(r: SpanshStationResult, filters: CheckoutFilters): boolean {
  const args = stationResultDepotArgs(r);
  if (!args.stationName.trim()) return false;
  return !isConstructionDepotStation(filters.constructionDepots ?? [], args);
}

/**
 * Background / warmup: one commodity Spansh scan → persist all station hits.
 *
 * Every station in Spansh's answer comes with its whole market (about 60 commodities on sale of 365 rows), so the
 * sellers of everything in `alsoFor` are saved from the same answer, not only the commodity searched for (owner,
 * 2026-10-23: "you check one station, instead of getting just Aluminium, when they obviously sell Titanium and Steel
 * too, you get those things as well"). It used to keep one row of each market and search again for the next material.
 */
export async function scanAndPersistMaterialHits(args: {
  index: MaterialBuyIndex;
  referenceSystem: string;
  item: BasketCheckoutItem;
  constructionDepots?: CheckoutFilters["constructionDepots"];
  alsoFor?: BasketCheckoutItem[];
}): Promise<number> {
  const id = basketItemId(args.item);
  const label = itemLabel(args.item);
  if (!id) return 0;
  const { spansh, buyPayload } = await resolveSpanshCommodityName(
    args.referenceSystem,
    id,
    args.item.name,
    args.item.nameLocalised,
  );
  if (!buyPayload || spanshSearchHitCount(buyPayload) <= 0) return 0;
  let hits = hitsFromBuyPayload(args.referenceSystem, { id, label }, buyPayload, "spansh", spansh);
  hits = await enrichHitsWithBodyNames(hits, 5);
  hits = filterHitsForBuyIndex(hits, args.constructionDepots);
  if (hits.length) args.index.mergeStations(args.referenceSystem, id, label, hits);
  let saved = hits.length;
  for (const other of args.alsoFor ?? []) {
    const oid = basketItemId(other);
    if (!oid || oid === id) continue;
    const olabel = itemLabel(other);
    const more = filterHitsForBuyIndex(
      hitsFromBuyPayload(args.referenceSystem, { id: oid, label: olabel }, buyPayload, "spansh", olabel),
      args.constructionDepots,
    );
    if (more.length) {
      args.index.mergeStations(args.referenceSystem, oid, olabel, more);
      saved += more.length;
    }
  }
  return saved;
}
