/**
 * Supercruise seconds to a station `ls` from the arrival star (EDEXO Trader, plan-1.4.8 item 21): ~35 s at 100 Ls,
 * ~75 s at 1,000, ~3 min at 10,000, ~6.5 min at 100,000. The server times routes with it (traderPace.ts), the Trader
 * window shows the same figure in a route's breakdown.
 */
export function supercruiseSeconds(ls: number | null | undefined): number {
  const d = typeof ls === "number" && Number.isFinite(ls) && ls > 1 ? ls : 1;
  return 7 * d ** 0.35;
}
