/*
  The buy index's clean-up passes (materialBuyIndex.ts): dropping sellers that do not sell to the commander or do not
  match their row, and construction depots, which accept deliveries and never sell. Moved out of MaterialBuyIndex
  unchanged (1.4.4 class refactor); the class keeps one-line methods that call these.
*/
import { dedupeBuyStationHits } from "../../shared/colonize/buyStationMerge";
import { isConstructionDepotStation, type ConstructionDepotRef } from "../../shared/colonize/constructionDepot";
import type { MaterialBuyIndex } from "./materialBuyIndex";
import { hitMatchesNeed, isValidSellHit, sortHits } from "./materialBuyIndexHits";

/** Drop invalid rows from disk (demand mis-tagged as supply, commodity mismatches). */
export function sanitizeSellHits(idx: MaterialBuyIndex): number {
  // Result can't change unless new rows were merged or the file was reloaded.
  if (idx.sanitized) return 0;
  idx.sanitized = true;
  let removed = 0;
  for (const ref of Object.keys(idx.data.systems)) {
    const sys = idx.data.systems[ref];
    if (!sys) continue;
    for (const rowId of Object.keys(sys)) {
      const row = sys[rowId];
      if (!row) continue;
      const kept = row.stations.filter((h) => {
        const drop = !isValidSellHit(h) || !hitMatchesNeed(h, row.commodityId, row.label);
        if (drop) removed += 1;
        return !drop;
      });
      const deduped = dedupeBuyStationHits(kept).sort(sortHits);
      removed += Math.max(0, kept.length - deduped.length);
      // Not a scan: the row keeps its scan time, or weeks-old data looks fresh and the next look waits 14 days.
      if (deduped.length !== row.stations.length) row.stations = deduped;
      if (!row.stations.length) delete sys[rowId];
    }
  }
  if (removed > 0) {
    idx.dropDerived();
    idx.queueSave();
  }
  return removed;
}

export function purgeSig(depots: ConstructionDepotRef[]): string {
  return depots
    .map((d) => `${d.marketId ?? ""}|${d.starSystem ?? d.systemName ?? ""}|${d.stationName ?? ""}|${d.constructionSiteLabel ?? d.label ?? ""}`)
    .sort()
    .join("\n");
}

/** Remove construction depots from saved index — they accept deliveries, never sell. */
export function purgeConstructionDepotStations(idx: MaterialBuyIndex, depots: ConstructionDepotRef[]): number {
  if (!depots.length) return 0;
  // Idempotent for unchanged data + depots — skip the full-index pass on repeat checkouts.
  const sig = purgeSig(depots);
  if (sig === idx.lastPurgeSig) return 0;
  let removed = 0;
  for (const ref of Object.keys(idx.data.systems)) {
    const sys = idx.data.systems[ref];
    if (!sys) continue;
    for (const rowId of Object.keys(sys)) {
      const row = sys[rowId];
      if (!row) continue;
      const kept = row.stations.filter((h) => {
        const drop =
          isConstructionDepotStation(depots, {
            systemName: h.systemName,
            stationName: h.stationName,
            marketId: h.marketId,
          }) || !hitMatchesNeed(h, row.commodityId, row.label);
        if (drop) removed += 1;
        return !drop;
      });
      if (kept.length !== row.stations.length) row.stations = kept; // keeps its scan time (sanitizeSellHits)
      if (!row.stations.length) delete sys[rowId];
    }
  }
  idx.lastPurgeSig = sig;
  if (removed > 0) {
    idx.dropDerived();
    idx.queueSave();
  }
  return removed;
}
