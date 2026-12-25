import type { HoldShares, SystemHolds } from "../../src/shared/systemHolds.js";

/** What a system holds for the Boxels table's tests: `bio` on average, `more` on top. */
export function holdsWith(bio: number, more: Partial<SystemHolds> = {}): SystemHolds {
  const average: HoldShares = { bio, landAtm: 0.35, valuable: 0.1, tectonicas: 0.04, elw: 0.01, ww: 0.08, aw: 0.01, terra: 0.15, gg: 0.3 };
  return { ...average, average, ...more };
}
