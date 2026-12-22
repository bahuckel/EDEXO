import { readMarketJson } from "./marketJson";
import { parseMarketId } from "../../shared/colonize/marketId";
import { commodityMergeBucket } from "../../shared/colonize/commodityKey";
import { isConstructionDepotStation, type ConstructionDepotRef } from "../../shared/colonize/constructionDepot";
import type { BasketCheckoutItem } from "../../shared/colonize/types";
import { playerBuyPriceOf } from "../../shared/colonize/marketPrice";

type MarketJsonRow = {
  Name?: string;
  Name_Localised?: string;
  Stock?: number;
  BuyPrice?: number;
  SellPrice?: number;
};

/** Stock and price for sale at the station (`Stock` > 0 in Market.json`). */
export function marketStockMap(items: unknown): Map<string, { stock: number; buyPrice: number | null }> {
  const m = new Map<string, { stock: number; buyPrice: number | null }>();
  if (!Array.isArray(items)) return m;
  for (const row of items) {
    if (!row || typeof row !== "object") continue;
    const r = row as MarketJsonRow;
    const nl = typeof r.Name_Localised === "string" ? r.Name_Localised : "";
    const n = typeof r.Name === "string" ? r.Name : "";
    const stock = typeof r.Stock === "number" ? r.Stock : 0;
    if (stock <= 0) continue;
    const bucket = commodityMergeBucket(nl) || commodityMergeBucket(n);
    if (!bucket) continue;
    // BuyPrice is what the commander pays (with Stock); SellPrice is what the market pays (with Demand).
    const buyPrice = playerBuyPriceOf(r);
    if (buyPrice == null) continue;
    const prev = m.get(bucket);
    if (!prev || stock > prev.stock) m.set(bucket, { stock, buyPrice });
  }
  return m;
}

/**
 * Whether the latest `Market.json` lists every basket commodity with enough stock for what is needed, in
 * `referenceSystem` (the system the plan is measured from): then nothing has to be looked up. Before, any stock above
 * zero was enough and the market could be anywhere (review 2026-11-10 B10).
 */
export async function dockedMarketCoversBasket(
  journalDir: string,
  uniqueItems: BasketCheckoutItem[],
  constructionDepots: ConstructionDepotRef[],
  referenceSystem: string,
): Promise<boolean> {
  if (uniqueItems.length === 0) return false;
  const read = await readMarketJson(journalDir);
  if (!read.ok) return false;
  const j = read.market;

  const stockMap = marketStockMap(j.Items);
  const needed = (it: BasketCheckoutItem) => Math.max(1, Math.ceil(it.quantityTons || 1));
  for (const it of uniqueItems) {
    const row = stockMap.get(it.id);
    if (!row || row.stock < needed(it)) return false;
  }

  const stationName = typeof j.StationName === "string" ? j.StationName : "";
  const starSystem = typeof j.StarSystem === "string" ? j.StarSystem : "";
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!referenceSystem.trim() || !same(starSystem, referenceSystem)) return false;
  // A construction site takes deliveries and never sells.
  return !isConstructionDepotStation(constructionDepots, {
    systemName: starSystem,
    stationName,
    marketId: parseMarketId(j.MarketID) ?? "",
    stationType: typeof j.StationType === "string" ? j.StationType : null,
  });
}
