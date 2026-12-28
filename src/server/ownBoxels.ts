/**
 * The commander's flown systems by boxel: worked out from the addresses in one pass and kept until he has been to
 * another system. A boxel's key is its system 0's address, as in the shipped boxel files.
 */
import type { GameStateStore } from "./gameState.js";
import { MASS_CODE_LETTERS, type MassCode } from "../shared/boxelAdvice.js";

export interface OwnBoxel {
  code: MassCode;
  /** Its systems: number in the boxel, address, name. */
  systems: { n: number; addr: number; name: string }[];
}

/** An address's boxel and its number there; null for one past what a number holds exactly (its low bits are gone). */
export function boxelOfAddress(addr: number): { base: number; code: MassCode; n: number } | null {
  if (!Number.isSafeInteger(addr) || addr <= 0) return null;
  const mc = addr % 8;
  const span = 2 ** (44 - 3 * mc);
  return { base: addr % span, code: MASS_CODE_LETTERS[mc]!, n: Math.floor(addr / span) };
}

let kept: { store: GameStateStore; visited: number; boxels: Map<number, OwnBoxel> } | null = null;

export function ownBoxels(store: GameStateStore): ReadonlyMap<number, OwnBoxel> {
  if (kept?.store === store && kept.visited === store.visitedSystems.size) return kept.boxels;
  const boxels = new Map<number, OwnBoxel>();
  for (const [addr, name] of store.visitedSystems) {
    const at = boxelOfAddress(addr);
    if (!at) continue;
    let b = boxels.get(at.base);
    if (!b) boxels.set(at.base, (b = { code: at.code, systems: [] }));
    b.systems.push({ n: at.n, addr, name });
  }
  kept = { store, visited: store.visitedSystems.size, boxels };
  return boxels;
}
