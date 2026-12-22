/** The stations a checkout found, each with what it sells of the basket: what the plan's station catalogue starts from. */
import type { CheckoutStationCatalogEntry } from "../../shared/colonize/types";
import { matchesDockedStation, type DockedStationRef } from "../../shared/colonize/stationFilter";
import { compareLy, toLy } from "../../shared/colonize/systemDistanceLy";
import type { Unified } from "./checkoutStationMap";
import { marketRowForCommodity, stationHasProvenCommodity, stationSellsNeed } from "./checkoutStationMap";

/** One material of the basket, and the name it goes by at a seller (`spansh`). */
export type NeedRow = { id: string; label: string; spansh: string; quantityTons: number };

/** The materials at least one station sells; `labels` names those already known, else the first seller's name is used. */
export function soldNeeds(
  needs: Array<{ id: string; label: string; quantityTons: number }>,
  stationByKey: Map<string, Unified>,
  labels?: Map<string, string>,
): NeedRow[] {
  const out: NeedRow[] = [];
  for (const need of needs) {
    let spansh = labels?.get(need.id);
    if (spansh === undefined) {
      for (const st of stationByKey.values()) {
        spansh = stationSellsNeed(st, need)?.spansh;
        if (spansh !== undefined) break;
      }
    }
    if (spansh !== undefined) out.push({ id: need.id, label: need.label, spansh, quantityTons: need.quantityTons });
  }
  return out;
}

export function buildCatalogFromStationMap(
  stationByKey: Map<string, Unified>,
  sold: NeedRow[],
  dockedStation: DockedStationRef | null,
): CheckoutStationCatalogEntry[] {
  const out: CheckoutStationCatalogEntry[] = [];
  for (const st of stationByKey.values()) {
    const commodities: CheckoutStationCatalogEntry["commodities"] = [];
    const docked = matchesDockedStation(st, dockedStation);
    for (const row of sold) {
      if (!stationHasProvenCommodity(st, row.spansh)) continue;
      const offer = marketRowForCommodity(st.market, row);
      // Where the commander is docked, a material known to be sold there stays listed without a price.
      if (!docked && (!offer || !stationSellsNeed(st, row, row.spansh))) continue;
      commodities.push({
        id: row.id,
        label: row.label,
        spanshCommodity: row.spansh,
        quantityNeeded: row.quantityTons,
        buyPrice: offer?.buyPrice ?? null,
        supply: offer ? offer.supply : row.quantityTons,
        dataSource: st.commoditySources.get(row.spansh) ?? (offer ? "spansh" : "journal"),
      });
    }
    if (!commodities.length) continue;
    out.push({
      systemName: st.systemName || "—",
      stationName: st.stationName || "—",
      marketId: st.marketId,
      distanceLy: toLy(st.distanceLy),
      isPlanetaryOrGround: st.isPlanetaryOrGround,
      stationType: st.stationType,
      bodyName: st.bodyName,
      commodities,
    });
  }
  return out.sort((a, b) => compareLy(a.distanceLy, b.distanceLy) || a.stationName.localeCompare(b.stationName));
}
