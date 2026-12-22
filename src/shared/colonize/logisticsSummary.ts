import { itemLabel, resourceNeedId } from "./commodityKey";
import { getResourceTradeCategory } from "./commodityCategories";
import type { DepotSnapshot } from "./types";
import { makeCargoPool, tonsStillNeededWithPool } from "./basketGap";

export type LogisticsSkuRow = {
  id: string;
  label: string;
  category: string;
  totalTonsNeeded: number;
};

export type LogisticsSummary = {
  totalTonsOutstanding: number;
  rows: LogisticsSkuRow[];
};

export function buildLogisticsSummary(
  depots: DepotSnapshot[],
  cargoByKey: Map<string, number>,
): LogisticsSummary {
  const acc = new Map<
    string,
    { label: string; category: string; totalTonsNeeded: number }
  >();

  /**
   * One pool across every depot: a ton in the hold can only be delivered once, so
   * allocating it per row let the same cargo cancel out the same need at every depot
   * that wanted it, and this summary reported less outstanding than the planner did.
   */
  const cargoPool = makeCargoPool(cargoByKey);

  for (const d of depots) {
    for (const r of d.resources) {
      const need = tonsStillNeededWithPool(r, cargoPool);
      if (need <= 0) continue;
      const id = resourceNeedId(r);
      if (!id) continue;
      const rowLabel = itemLabel(r);
      let cur = acc.get(id);
      if (!cur) {
        cur = {
          label: rowLabel,
          category: getResourceTradeCategory(r),
          totalTonsNeeded: 0,
        };
        acc.set(id, cur);
      }
      cur.totalTonsNeeded += need;
    }
  }

  const rows: LogisticsSkuRow[] = [...acc.entries()]
    .map(([id, v]) => ({
      id,
      label: v.label,
      category: v.category,
      totalTonsNeeded: v.totalTonsNeeded,
    }))
    .sort((a, b) => b.totalTonsNeeded - a.totalTonsNeeded || a.label.localeCompare(b.label));

  const totalTonsOutstanding = rows.reduce((s, r) => s + r.totalTonsNeeded, 0);

  return { totalTonsOutstanding, rows };
}
