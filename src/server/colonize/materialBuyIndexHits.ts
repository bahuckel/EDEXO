/*
  The buy index's per-reference view and the checks on one saved seller (materialBuyIndex.ts): does a row or hit match
  a need, does the station sell to the commander, and the hits under a set of rows. Moved out of materialBuyIndex.ts
  unchanged (1.4.4 class refactor).
*/
import { buyStationHitMatchesNeed } from "../../shared/colonize/buyStationHitMatch";
import { commodityIdsEquivalent, commodityNeedMatchesLabel } from "../../shared/colonize/commodityKey";
import { lyOrLast } from "../../shared/colonize/systemDistanceLy";
import { isCommanderBuyOffer } from "../../shared/colonize/stationSellOffer";
import { buyStationPlaceKey, mergeBuyStationHits } from "../../shared/colonize/buyStationMerge";
import type { MaterialBuyIndexRow, MaterialBuyStationHit } from "../../shared/colonize/materialBuyIndexTypes";

export type IndexedStationHit = { hit: MaterialBuyStationHit; commodityId: string };

export type RefSnapshot = {
  rows: MaterialBuyIndexRow[];
  rowById: Map<string, MaterialBuyIndexRow>;
  hitsByStation: Map<string, IndexedStationHit[]>;
};

export function sortHits(a: MaterialBuyStationHit, b: MaterialBuyStationHit): number {
  const da = lyOrLast(a.distanceLy);
  const db = lyOrLast(b.distanceLy);
  if (da !== db) return da - db;
  return a.stationName.localeCompare(b.stationName);
}

export function rowMatchesNeed(row: MaterialBuyIndexRow, commodityId: string, label: string): boolean {
  if (commodityId && (row.commodityId === commodityId || commodityIdsEquivalent(row.commodityId, commodityId))) {
    return true;
  }
  return commodityNeedMatchesLabel(commodityId, label, row.label);
}

/** Hit must match this SKU by spansh/journal label — never trust row bucket alone. */
export function hitMatchesNeed(hit: MaterialBuyStationHit, commodityId: string, label: string): boolean {
  return buyStationHitMatchesNeed(commodityId, label, hit);
}

export function rowIdsForNeed(snap: RefSnapshot, commodityId: string, label: string): Set<string> {
  const rowIds = new Set<string>();
  if (commodityId) {
    rowIds.add(commodityId);
    if (snap.rowById.has(commodityId)) return rowIds;
  }
  for (const row of snap.rows) {
    if (rowMatchesNeed(row, commodityId, label)) rowIds.add(row.commodityId);
  }
  return rowIds;
}

/** Station sells to commander — reject demand-only rows (supply without a sell price). */
export function isValidSellHit(h: MaterialBuyStationHit): boolean {
  if (!h.stationName?.trim() || !h.systemName?.trim()) return false;
  return isCommanderBuyOffer(h.supply, h.buyPrice);
}

function rememberLocalHit(h: MaterialBuyStationHit): MaterialBuyStationHit | null {
  return isValidSellHit(h) ? h : null;
}

export function collectHitsForRowIds(
  snap: RefSnapshot,
  rowIds: Set<string>,
  commodityId: string,
  label: string,
): MaterialBuyStationHit[] {
  if (!rowIds.size) return [];
  const hits = new Map<string, MaterialBuyStationHit>();
  for (const rowId of rowIds) {
    const row = snap.rowById.get(rowId);
    if (!row || !rowMatchesNeed(row, commodityId, label)) continue;
    for (const raw of row.stations) {
      if (!hitMatchesNeed(raw, commodityId, label)) continue;
      const h = rememberLocalHit(raw);
      if (!h) continue;
      const k = buyStationPlaceKey(h);
      const prev = hits.get(k);
      hits.set(k, prev ? mergeBuyStationHits(prev, h) : h);
    }
  }
  return [...hits.values()].sort(sortHits);
}
