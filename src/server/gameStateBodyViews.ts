/*
  The store's views of bio bodies by system (gameState.ts), as functions over the store (1.4.4 class refactor: moved
  out of GameStateStore unchanged; the class keeps one-line methods that call these).
*/
import type { BodyExoState } from "../shared/types.js";
import { systemAddressOfBodyKey } from "../shared/bodyKey.js";
import { remoteBodyStates } from "./remoteSystems.js";
import type { GameStateStore } from "./gameState.js";

export function listBioBodies(s: GameStateStore): BodyExoState[] {
  const focus = s.viewingSystemAddress ?? s.currentSystemAddress;
  if (focus === null) return [];
  const own = journalBioBodies(s, focus);
  if (own.length > 0) return own;
  return remoteBodies(s, focus);
}

/** The bodies of a Spansh lookup, built once per fetch. */
function remoteBodies(s: GameStateStore, systemAddress: number): BodyExoState[] {
  const sys = s.remoteSystems.get(systemAddress);
  if (!sys) return [];
  const hit = s.remoteBodyCache.get(systemAddress);
  if (hit && hit.fetchedAt === sys.fetchedAt) return hit.bodies;
  const bodies = remoteBodyStates(sys);
  s.remoteBodyCache.set(systemAddress, { fetchedAt: sys.fetchedAt, bodies });
  return bodies;
}

/**
 * A bio body by key: the journal's, or — for a looked-up system the journals know nothing about —
 * the Spansh one. For readers that go by key (the system map), so a remote system reads the same.
 */
export function bioBodyState(s: GameStateStore, key: string): BodyExoState | undefined {
  const own = s.bodies.get(key);
  if (own) return own;
  const addr = systemAddressOfBodyKey(key);
  if (!Number.isFinite(addr) || !isShowingRemoteSystem(s, addr)) return undefined;
  return remoteBodies(s, addr).find((b) => b.key === key);
}

/** True when the journals hold no bio bodies for this system and a Spansh lookup is showing instead. */
export function isShowingRemoteSystem(s: GameStateStore, systemAddress: number): boolean {
  return s.remoteSystems.has(systemAddress) && journalBioBodies(s, systemAddress).length === 0;
}

/** Every body the store holds for a system (the procgen checks' signal counts, server/procgenChecks.ts). */
export function bodiesOfSystem(s: GameStateStore, systemAddress: number): readonly BodyExoState[] {
  return s.bodies.inSystem(systemAddress);
}

/** A system's bio bodies from the journals (the bio tab list, the scan route), whichever system is in view. */
export function journalBioBodies(s: GameStateStore, focus: number): BodyExoState[] {
  return s.bodies.inSystem(focus).filter((b) => {
    /** FSS `Biological` count 0: omit from bio body list even when DSS listed genera. */
    if (b.biologicalSignals === 0) return false;
    const hasBioCount = b.biologicalSignals !== null && b.biologicalSignals > 0;
    const hasHints = !!(b.genusHints && b.genusHints.length);
    const confirmed = b.confirmedVariants.length > 0;
    const organicLocks = b.organicGenusLocks.length > 0;
    return hasBioCount || hasHints || confirmed || organicLocks;
  });
}

/** Whether this body is one of the system on show. */
export function bodyIsHere(s: GameStateStore, key: string | null): key is string {
  const focus = s.viewingSystemAddress ?? s.currentSystemAddress;
  return key !== null && focus !== null && systemAddressOfBodyKey(key) === focus && s.bodies.get(key)?.systemAddress === focus;
}

/** The HUD's species list: the body that is open (server/bodyFocus.ts), else the one landed on; neither from a system left behind. */
export function resolveExoOverlayFocusBodyKey(s: GameStateStore): string | null {
  return [s.uiSelectedBodyKey, s.overlayTouchdownBodyKey].find((k) => bodyIsHere(s, k)) ?? null;
}
