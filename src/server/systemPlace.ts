import { id64Boxel } from "../shared/id64.js";
import type { GameStateStore } from "./gameState.js";

/** Where a system is: its StarPos from the journals, else its boxel's centre (`exact` false); null when neither is known. */
export function systemPlace(
  store: Pick<GameStateStore, "systemPositions">,
  addr: number,
): { x: number; y: number; z: number; exact: boolean } | null {
  const p = store.systemPositions.get(addr);
  if (p) return { x: p.x, y: p.y, z: p.z, exact: true };
  // Above 2^53 the journal's number has lost the low bits the mass code is in: no guess.
  const b = Number.isSafeInteger(addr) ? id64Boxel(addr) : null;
  return b ? { ...b.center, exact: false } : null;
}
