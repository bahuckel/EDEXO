import { readMarketJson } from "./marketJson";
import { parseMarketId } from "../../shared/colonize/marketId";

import { isConstructionDepotStation, type ConstructionDepotRef } from "../../shared/colonize/constructionDepot";
import { matchesDockedStation, type DockedStationRef } from "../../shared/colonize/stationFilter";
import { constructionHopLy, toLy } from "../../shared/colonize/systemDistanceLy";
import { resolveSystemDistanceMap } from "./galaxySystemCoords";
import { marketStockMap } from "./localMarketCheckout";
import type { MarketRow, SpanshStationResult, Unified } from "./checkoutStationMap";
import { mergeStation, stationKey } from "./checkoutStationMap";
import type { NeedRow } from "./checkoutCatalog";

/** Merge live `Market.json` into the docked station so planner sees what you have on screen. */
export async function enrichStationMapFromDockMarket(
  journalDir: string,
  stationByKey: Map<string, Unified>,
  resolved: NeedRow[],
  docked: DockedStationRef | null,
  constructionDepots: ConstructionDepotRef[],
): Promise<void> {
  if (!docked?.stationName?.trim() || !docked.systemName?.trim()) return;

  const read = await readMarketJson(journalDir);
  if (!read.ok) return;
  const j = read.market;

  const stationName = typeof j.StationName === "string" ? j.StationName : "";
  const starSystem = typeof j.StarSystem === "string" ? j.StarSystem : "";
  if (!matchesDockedStation({ systemName: starSystem, stationName }, docked)) return;

  const marketId = parseMarketId(j.MarketID) ?? "";
  const stationType = typeof j.StationType === "string" ? j.StationType : null;
  if (
    isConstructionDepotStation(constructionDepots, {
      systemName: starSystem,
      stationName,
      marketId,
      stationType,
    })
  ) {
    return;
  }
  const stockMap = marketStockMap(j.Items);

  const market: MarketRow[] = [];
  const provenSpansh = new Set<string>();
  for (const row of resolved) {
    const stock = stockMap.get(row.id);
    if (!stock || stock.stock <= 0) continue;
    provenSpansh.add(row.spansh);
    market.push({ commodity: row.spansh, supply: stock.stock, buy_price: stock.buyPrice ?? undefined });
  }
  if (!provenSpansh.size) return;

  const prevKey = [...stationByKey.values()].find((st) =>
    matchesDockedStation({ systemName: st.systemName, stationName: st.stationName }, docked),
  )?.key;
  const constructionDist = prevKey ? stationByKey.get(prevKey)?.distanceLy : null;
  const pseudo: SpanshStationResult = {
    name: stationName,
    system_name: starSystem,
    market_id: marketId,
    distance: toLy(constructionDist) ?? undefined,
    market,
    type: typeof j.StationType === "string" ? j.StationType : undefined,
  };
  const k = prevKey ?? stationKey(pseudo);
  let merged = prevKey ? stationByKey.get(prevKey) : undefined;
  for (const sp of provenSpansh) {
    merged = mergeStation(merged, pseudo, sp, "journal");
  }
  if (merged) {
    stationByKey.set(k, merged);
  }
}

/** Sets every station's distance from the reference system; returns the distances by system pair. */
export async function measureStations(ref: string, stationByKey: Map<string, Unified>): Promise<Record<string, number>> {
  const systems = [...new Set([...stationByKey.values()].map((st) => st.systemName.trim()).filter(Boolean))];
  const distanceMap = await resolveSystemDistanceMap([ref], systems);
  for (const st of stationByKey.values()) st.distanceLy = constructionHopLy(ref, st.systemName, distanceMap);
  return distanceMap;
}
