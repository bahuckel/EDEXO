/*
  The buy index's searches across every reference (materialBuyIndex.ts): stations that sell a set of materials, the
  stations in a system, and one station's whole catalogue. Moved out of MaterialBuyIndex unchanged (1.4.4 class
  refactor); the class keeps one-line methods that call these.
*/
import { mergeBuyStationHits, buyStationPlaceKey } from "../../shared/colonize/buyStationMerge";
import type { BuyIndexStationMaterial, BuyIndexStationResult } from "../../shared/colonize/buyIndexSearchTypes";
import { materialNeedsFromQuery } from "../../shared/colonize/buyIndexSearchQuery";
import { nearerLy, type Ly } from "../../shared/colonize/systemDistanceLy";
import { normSystemName } from "../../shared/colonize/stationFilter";
import { sortStationsByHop } from "../../shared/colonize/buyIndexSort";
import type { MaterialBuyStationHit } from "../../shared/colonize/materialBuyIndexTypes";
import type { MaterialBuyIndex } from "./materialBuyIndex";
import { hitMatchesNeed, isValidSellHit, rowMatchesNeed, sortHits } from "./materialBuyIndexHits";

/** Saved sellers for one depot SKU — same scan as Search (all refs, row label match). */
export function getMaterialHitsForNeed(idx: MaterialBuyIndex, commodityId: string, label = ""): MaterialBuyStationHit[] {
  const map = idx.collectStationsForMaterialNeed({ needId: commodityId, needLabel: label }, null);
  const out: MaterialBuyStationHit[] = [];
  for (const acc of map.values()) {
    if (!isValidSellHit(acc.hit)) continue;
    out.push(acc.hit);
  }
  return out.sort(sortHits);
}

/** Stations (optionally in one system) that sell every material in a comma-separated query. */
export function searchStationsForMaterials(idx: MaterialBuyIndex, materialQuery: string, systemName?: string): BuyIndexStationResult[] {
  const needs = materialNeedsFromQuery(materialQuery);
  if (!needs.length) return [];
  const sysNorm = systemName?.trim() ? normSystemName(systemName) : null;

  const maps = needs.map((need) => idx.collectStationsForMaterialNeed(need, sysNorm));
  if (!maps.length) return [];
  const keys = [...maps[0]!.keys()].filter((k) => maps.every((m) => m.has(k)));

  const out: BuyIndexStationResult[] = [];
  for (const k of keys) {
    const acc = maps[0]!.get(k)!;
    for (let i = 1; i < maps.length; i++) {
      const other = maps[i]!.get(k)!;
      for (const c of other.commodities) acc.commodities.add(c);
      acc.minLy = nearerLy(acc.minLy, other.hit.distanceLy);
    }
    out.push(idx.stationAccToResult(acc));
  }
  return out.sort(sortStationsByHop);
}

export function collectStationsForMaterialNeed(
  idx: MaterialBuyIndex,
  need: { needId: string; needLabel: string },
  sysNorm: string | null,
): Map<string, { hit: MaterialBuyStationHit; commodities: Set<string>; minLy: Ly }> {
  return collectStations(
    idx,
    (row) => rowMatchesNeed(row, need.needId, need.needLabel),
    (hit, row) =>
      (hitMatchesNeed(hit, need.needId, need.needLabel) || hitMatchesNeed(hit, row.commodityId, row.label)) &&
      (!sysNorm || normSystemName(hit.systemName) === sysNorm),
  );
}

type StationAcc = { hit: MaterialBuyStationHit; commodities: Set<string>; minLy: Ly };
type SnapshotRow = ReturnType<MaterialBuyIndex["snapshotForRefKey"]>["rows"][number];

/** The saved stations whose rows and hits pass, over every reference: once each, with what they sell of it. */
function collectStations(
  idx: MaterialBuyIndex,
  rowPasses: (row: SnapshotRow) => boolean,
  hitPasses: (hit: MaterialBuyStationHit, row: SnapshotRow) => boolean,
): Map<string, StationAcc> {
  const stations = new Map<string, StationAcc>();
  for (const ref of idx.allReferenceKeys()) {
    for (const row of idx.snapshotForRefKey(ref).rows) {
      if (!rowPasses(row)) continue;
      for (const raw of row.stations) {
        if (!isValidSellHit(raw) || !hitPasses(raw, row)) continue;
        const sk = buyStationPlaceKey(raw);
        let acc = stations.get(sk);
        if (!acc) {
          acc = { hit: raw, commodities: new Set(), minLy: null };
          stations.set(sk, acc);
        } else {
          acc.hit = mergeBuyStationHits(acc.hit, raw);
        }
        acc.commodities.add(row.commodityId);
        acc.minLy = nearerLy(acc.minLy, raw.distanceLy);
      }
    }
  }
  return stations;
}

export function stationAccToResult(acc: {
  hit: MaterialBuyStationHit;
  commodities: Set<string>;
  minLy: Ly;
}): BuyIndexStationResult {
  return {
    systemName: acc.hit.systemName,
    stationName: acc.hit.stationName,
    marketId: acc.hit.marketId,
    bodyName: acc.hit.bodyName ?? null,
    stationType: acc.hit.stationType ?? null,
    isPlanetaryOrGround: Boolean(acc.hit.isPlanetaryOrGround),
    materialCount: acc.commodities.size,
    minDistanceLy: acc.minLy,
  };
}

/** Saved stations in systems matching the query (partial name ok). */
export function searchStationsInSystem(idx: MaterialBuyIndex, systemQuery: string): BuyIndexStationResult[] {
  const q = systemQuery.trim();
  if (!q) return [];
  const qNorm = normSystemName(q);
  const qLower = q.toLowerCase();
  const systemMatches = (sys: string) => {
    const n = normSystemName(sys);
    if (qNorm && n === qNorm) return true;
    if (qNorm && n.includes(qNorm)) return true;
    return sys.toLowerCase().includes(qLower);
  };

  const stations = collectStations(
    idx,
    () => true,
    (hit, row) => {
      const sys = hit.systemName.trim();
      return hitMatchesNeed(hit, row.commodityId, row.label) && !!sys && systemMatches(sys);
    },
  );

  return [...stations.values()]
    .map((acc) => ({
      systemName: acc.hit.systemName,
      stationName: acc.hit.stationName,
      marketId: acc.hit.marketId,
      bodyName: acc.hit.bodyName ?? null,
      stationType: acc.hit.stationType ?? null,
      isPlanetaryOrGround: Boolean(acc.hit.isPlanetaryOrGround),
      materialCount: acc.commodities.size,
      /** Unknown used to become 0 here — "in this very system" — for any station nobody had measured. */
      minDistanceLy: acc.minLy,
    }))
    .sort((a, b) => a.stationName.localeCompare(b.stationName));
}

/** All commodities saved for a station (deduped across construction refs). */
export function getStationCatalog(
  idx: MaterialBuyIndex,
  systemName: string,
  stationName: string,
  marketId?: string | null,
): BuyIndexStationMaterial[] {
  const sys = systemName.trim();
  const st = stationName.trim();
  if (!sys || !st) return [];
  const keys = new Set<string>();
  const mid = marketId?.trim();
  if (mid) keys.add(`m:${mid}`);
  keys.add(`s:${normSystemName(sys)}:${st.toLowerCase()}`);

  const byCommodity = new Map<string, BuyIndexStationMaterial>();

  for (const ref of idx.allReferenceKeys()) {
    const snap = idx.snapshotForRefKey(ref);
    for (const key of keys) {
      const list = snap.hitsByStation.get(key);
      if (!list) continue;
      for (const { hit, commodityId } of list) {
        if (!isValidSellHit(hit)) continue;
        if (!hitMatchesNeed(hit, commodityId, snap.rowById.get(commodityId)?.label ?? commodityId)) continue;
        const row = snap.rowById.get(commodityId);
        const label = row?.label?.trim() || hit.spanshCommodity || commodityId;
        const prev = byCommodity.get(commodityId);
        if (!prev || (hit.buyPrice != null && (prev.buyPrice == null || hit.buyPrice < prev.buyPrice))) {
          byCommodity.set(commodityId, {
            commodityId,
            label,
            buyPrice: hit.buyPrice,
            supply: hit.supply,
            distanceLy: hit.distanceLy,
            hit,
          });
        }
      }
    }
  }

  return [...byCommodity.values()].sort((a, b) => a.label.localeCompare(b.label));
}
