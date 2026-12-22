import type { MaterialBuyStationHit } from "./materialBuyIndexTypes";
import { hasBoughtFromStation, isRecentShopStation, type ShopHistoryEntry } from "./shopHistory";
import { constructionHopLy, galaxyLyFromSite, lyOrLast } from "./systemDistanceLy";

/**
 * One material's sellers, nearest to `originSystem` first by the measured distances; at the same distance a market the
 * commander docked at comes first, then by name. A seller nobody has measured comes after every measured one.
 */
export function orderHitsNearestFirst(
  originSystem: string,
  hits: MaterialBuyStationHit[],
  distanceBySystem: Record<string, number> = {},
): MaterialBuyStationHit[] {
  const lyBySystem = new Map<string, number>();
  for (const h of hits) {
    if (!lyBySystem.has(h.systemName)) {
      lyBySystem.set(h.systemName, lyOrLast(constructionHopLy(originSystem, h.systemName, distanceBySystem)));
    }
  }
  return [...hits].sort((a, b) => {
    const da = lyBySystem.get(a.systemName)!;
    const db = lyBySystem.get(b.systemName)!;
    if (da !== db) return da - db;
    if (a.dataSource === "journal" && b.dataSource !== "journal") return -1;
    if (b.dataSource === "journal" && a.dataSource !== "journal") return 1;
    return a.stationName.localeCompare(b.stationName);
  });
}

/** 0 = bought here before, 1 = recent visit, 2 = unknown. */
function shopHistoryStationTier(
  shopHistory: ShopHistoryEntry[],
  systemName: string,
  stationName: string,
): number {
  if (hasBoughtFromStation(shopHistory, systemName, stationName)) return 0;
  if (isRecentShopStation(shopHistory, systemName, stationName)) return 1;
  return 2;
}

/** Closest first from the construction site, then visited shops, then name. */
export function compareBuyStationHits(
  a: MaterialBuyStationHit,
  b: MaterialBuyStationHit,
  shopHistory: ShopHistoryEntry[],
  constructionSite: string,
  distanceMap: Record<string, number>,
): number {
  const da =
    galaxyLyFromSite(a.systemName, constructionSite, distanceMap) ?? lyOrLast(a.distanceLy);
  const db =
    galaxyLyFromSite(b.systemName, constructionSite, distanceMap) ?? lyOrLast(b.distanceLy);
  if (da !== db) return da - db;

  const ta = shopHistoryStationTier(shopHistory, a.systemName, a.stationName);
  const tb = shopHistoryStationTier(shopHistory, b.systemName, b.stationName);
  if (ta !== tb) return ta - tb;

  return a.stationName.localeCompare(b.stationName);
}
