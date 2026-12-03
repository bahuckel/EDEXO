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

/** Body keys of one system from the store's index (gameState.ts `bodyKeysBySystem` says how it is kept). */
function bodyKeysIn(s: GameStateStore, systemAddress: number): readonly string[] {
  if (!s.bodyKeysBySystem || s.bodyKeysIndexedAt !== s.bodies.size) {
    const idx = new Map<number, string[]>();
    for (const [k, b] of s.bodies) {
      const list = idx.get(b.systemAddress);
      if (list) list.push(k);
      else idx.set(b.systemAddress, [k]);
    }
    s.bodyKeysBySystem = idx;
    s.bodyKeysIndexedAt = s.bodies.size;
  }
  return s.bodyKeysBySystem.get(systemAddress) ?? [];
}

/** Every body the store holds for a system (the procgen checks' signal counts, server/procgenChecks.ts). */
export function bodiesOfSystem(s: GameStateStore, systemAddress: number): BodyExoState[] {
  const out: BodyExoState[] = [];
  for (const k of bodyKeysIn(s, systemAddress)) {
    const b = s.bodies.get(k);
    if (b && b.systemAddress === systemAddress) out.push(b);
  }
  return out;
}

/** A system's bio bodies from the journals (the bio tab list, the scan route), whichever system is in view. */
export function journalBioBodies(s: GameStateStore, focus: number): BodyExoState[] {
  const inSystem: BodyExoState[] = [];
  for (const k of bodyKeysIn(s, focus)) {
    const b = s.bodies.get(k);
    if (b) inSystem.push(b);
  }
  return inSystem.filter((b) => {
    if (b.systemAddress !== focus) return false;
    /** FSS `Biological` count 0: omit from bio body list even when DSS listed genera. */
    if (b.biologicalSignals === 0) return false;
    const hasBioCount = b.biologicalSignals !== null && b.biologicalSignals > 0;
    const hasHints = !!(b.genusHints && b.genusHints.length);
    const confirmed = b.confirmedVariants.length > 0;
    const organicLocks = b.organicGenusLocks.length > 0;
    return hasBioCount || hasHints || confirmed || organicLocks;
  });
}

/** Exo-Candidates overlay: prefer touchdown while on foot, else client-selected tab. */
export function resolveExoOverlayFocusBodyKey(s: GameStateStore): string | null {
  const posted = s.uiSelectedBodyKey;
  const td = s.overlayTouchdownBodyKey;
  const pick = s.footTravelOdometerTracking && td ? td : (posted ?? td);
  if (!pick) return null;
  const focus = s.viewingSystemAddress ?? s.currentSystemAddress;
  if (focus === null) return null;
  const raw = s.bodies.get(pick);
  if (!raw || raw.systemAddress !== focus) return null;
  if (systemAddressOfBodyKey(pick) !== focus) return null;
  return pick;
}
