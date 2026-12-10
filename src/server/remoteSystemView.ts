/**
 * A system the journals know nothing about, shown from Spansh (owner, 2026-09-25), and the gate both galaxy sources
 * pass before they fill a system's map. Moved out of edexoBootstrap.ts (2026-10-27, size cap); unchanged.
 */
import type { GameStateStore } from "./gameState.js";
import { fetchRemoteSystem, readRemoteSystemsCache, writeRemoteSystemToCache } from "./remoteSystems.js";
import { explorationRecordCountsTowardDScanFound } from "./snapshotSystemInfo.js";
import { edexoApiFirst } from "./lookupPolicy.js";

/** A failed Spansh fetch is not tried again for this long (the snapshot asks on every push). */
const RETRY_MS = 10 * 60_000;

/** His own scans hold every body the system's discovery scan counted (nothing for Spansh to add). */
export function ownScansCoverSystem(store: GameStateStore, systemAddress: number): boolean {
  const ids = new Set<number>();
  for (const r of [...store.liveScansInSystem(systemAddress), ...store.soldScansInSystem(systemAddress)]) {
    // The bodies the honk counts: not belt clusters or rings (review 2026-12-05 night), not synthetic or barycentre rows.
    if (!r.edsmHydrated && explorationRecordCountsTowardDScanFound(r)) ids.add(r.bodyId);
  }
  const total = Math.max(
    store.systemBodyCount(systemAddress) ?? 0,
    store.fssAllBodiesFoundCountBySystem.get(systemAddress) ?? 0,
  );
  return total > 0 && ids.size >= total;
}

export function createRemoteSystemView({ store, push }: { store: GameStateStore; push: () => void }) {
  /**
   * Show a system the journals know nothing about, from Spansh (owner, 2026-09-25), and fill in the bodies his own
   * scans lack (owner 2026-12-05: "systems from Spansh to get filled in with bodies"; his own records always come
   * first, systemMapParts.ts). The 30-day cache answers first; a fetch is marked "loading" so the screen can say so, a
   * failure says why and is not tried again for 10 minutes. Not fetched when his own scans cover every body the
   * discovery scan counted.
   */
  async function ensureRemoteSystem(systemAddress: number, starSystem: string, nowMs = Date.now()): Promise<void> {
    if (ownScansCoverSystem(store, systemAddress)) return;
    if (store.remoteSystems.has(systemAddress)) return;
    const lookup = store.remoteLookups.get(systemAddress);
    if (lookup?.state === "loading") return;
    if (lookup?.state === "error" && lookup.at != null && nowMs - lookup.at < RETRY_MS) return;
    const cached = readRemoteSystemsCache().find((r) => r.systemAddress === systemAddress);
    // While EDEXO-API is online (lookupPolicy.ts) a copy Spansh gave is asked of it again, and kept if it has nothing.
    if (cached && (!edexoApiFirst() || cached.source === "edexo-api")) {
      store.remoteSystems.set(systemAddress, cached);
      push();
      return;
    }
    store.remoteLookups.set(systemAddress, { starSystem, state: "loading" });
    push();
    const r = await fetchRemoteSystem(systemAddress, starSystem);
    if (!r.ok && cached) {
      store.remoteSystems.set(systemAddress, cached);
      store.remoteLookups.delete(systemAddress);
      push();
      return;
    }
    if (r.ok) {
      store.remoteSystems.set(systemAddress, r.system);
      store.remoteLookups.delete(systemAddress);
      writeRemoteSystemToCache(r.system);
    } else {
      store.remoteLookups.set(systemAddress, { starSystem, state: "error", error: r.error, at: Date.now() });
    }
    push();
  }

  /** The same two rules before either galaxy source fills a system's map. */
  function hydrateGate(systemAddress: number, source: string): { ok: false; error: string } | null {
    if (!store.isKnownJournalSystem(systemAddress)) {
      return { ok: false, error: "That system is not present in merged journal data." };
    }
    if (store.hasMappableJournalExplorationForSystem(systemAddress)) {
      return {
        ok: false,
        error: `Journal already has mappable scan data for this system — no ${source} supplement needed.`,
      };
    }
    return null;
  }

  return { ensureRemoteSystem, hydrateGate };
}
