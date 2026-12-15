/**
 * A system the journals know nothing about, shown from Spansh (owner, 2026-09-25), and the gate both galaxy sources
 * pass before they fill a system's map. Moved out of edexoBootstrap.ts (2026-10-27, size cap); unchanged.
 */
import type { GameStateStore } from "./gameState.js";
import { fetchRemoteSystem, fetchSpanshRemoteSystem, hasDeepFields, readRemoteSystemsCache, withDeepFields, writeRemoteSystemToCache } from "./remoteSystems.js";
import type { RemoteSystemRecord } from "../shared/dto/remote.js";
import { explorationRecordCountsTowardDScanFound } from "./snapshotSystemInfo.js";
import { deepFieldsFromSpansh, edexoApiFirst } from "./lookupPolicy.js";
import { edexoApiSystemRevalidate } from "./edexoApiRemoteSystem.js";
import { DEEP_RETRY_MS, remoteDeepFailed, remoteDeepPending } from "./remoteDeepFill.js";

/** A failed Spansh fetch is not tried again for this long (the snapshot asks on every push). */
const RETRY_MS = 10 * 60_000;
/** A kept EDEXO-API copy older than this asks "anything new?" when shown (once a run; a 304 costs a few bytes). */
export const REVALIDATE_MS = 60 * 60_000;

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

export function createRemoteSystemView({
  store,
  push,
  spansh = fetchSpanshRemoteSystem,
  revalidate = edexoApiSystemRevalidate,
  refetch = fetchRemoteSystem,
}: {
  store: GameStateStore;
  push: () => void;
  /** Tests: stands in for Spansh's record. */
  spansh?: (id: number, name: string) => Promise<{ ok: true; system: RemoteSystemRecord } | { ok: false; error: string }>;
  /** Tests: stands in for EDEXO-API's "anything new?" (edexoApiSystemRevalidate). */
  revalidate?: (id: number, etag: string) => Promise<"same" | "changed" | undefined>;
  /** Tests: stands in for fetchRemoteSystem (the record built again from a changed answer). */
  refetch?: (id: number, name: string) => Promise<{ ok: true; system: RemoteSystemRecord } | { ok: false; error: string }>;
}) {
  const deepAsked = new Set<number>();
  const revalidated = new Set<number>();

  /**
   * A kept EDEXO-API copy (the 30-day cache) asks the service whether its answer changed (Fable review 2026-12-13 P4:
   * kept look-ups were blind, or fetched whole): a 304 keeps it and starts its 30 days again; a new answer replaces it
   * (the Spansh fields filled into the old copy fill the new one's gaps). Once a run, and only past REVALIDATE_MS.
   */
  function askIfChanged(rec: RemoteSystemRecord, nowMs: number): void {
    const id = rec.systemAddress;
    if (rec.source !== "edexo-api" || !rec.etag || !edexoApiFirst("bodies") || revalidated.has(id)) return;
    const age = nowMs - Date.parse(rec.fetchedAt);
    if (!(age >= REVALIDATE_MS)) return;
    revalidated.add(id);
    void revalidate(id, rec.etag)
      .then(async (said) => {
        if (said === "same") {
          const cur = store.remoteSystems.get(id) ?? rec;
          const kept = { ...cur, fetchedAt: new Date(nowMs).toISOString() };
          store.remoteSystems.set(id, kept);
          writeRemoteSystemToCache(kept);
          push();
          return;
        }
        if (said !== "changed") return;
        const r = await refetch(id, rec.starSystem);
        if (!r.ok || r.system.source !== "edexo-api") return;
        const old = store.remoteSystems.get(id) ?? rec;
        const next = old.deepFromSpansh ? withDeepFields(r.system, old) : fillDeepFields(r.system, undefined);
        store.remoteSystems.set(id, next);
        writeRemoteSystemToCache(next);
        push();
      })
      .catch(() => {});
  }
  /**
   * The "basic" bodies front (review 2026-12-11 §1.5): an EDEXO-API record the user opens gets the fields EDEXO-API
   * does not keep from Spansh, in the background, once per system and run: from a copy Spansh gave earlier when there
   * is one (A3: it was replaced on disk by the thinner copy), else asked. Its own values win (withDeepFields).
   */
  function fillDeepFields(rec: RemoteSystemRecord, older: RemoteSystemRecord | undefined): RemoteSystemRecord {
    if (rec.source !== "edexo-api" || rec.deepFromSpansh || !deepFieldsFromSpansh()) return rec;
    // Spansh only for what EDEXO-API does not have (owner 2026-12-12): a record whose bodies carry it is not filled.
    if (hasDeepFields(rec)) return rec;
    if (older && older.source !== "edexo-api") return withDeepFields(rec, older);
    if (deepAsked.has(rec.systemAddress)) {
      // Once per run, but a fill that failed is asked again after a while (review 2026-12-15).
      const failedAt = remoteDeepFailed.get(rec.systemAddress);
      if (failedAt == null || Date.now() - failedAt < DEEP_RETRY_MS) return rec;
    }
    deepAsked.add(rec.systemAddress);
    // The System card says "filling in" meanwhile, where a species field is still missing (remoteDeepFill.ts, P2).
    remoteDeepPending.add(rec.systemAddress);
    void spansh(rec.systemAddress, rec.starSystem)
      .then((r) => {
        if (!r.ok) {
          remoteDeepFailed.set(rec.systemAddress, Date.now());
          return;
        }
        remoteDeepFailed.delete(rec.systemAddress);
        const now = store.remoteSystems.get(rec.systemAddress);
        if (!now || now.source !== "edexo-api" || now.deepFromSpansh) return;
        const merged = withDeepFields(now, r.system);
        store.remoteSystems.set(rec.systemAddress, merged);
        writeRemoteSystemToCache(merged);
      })
      .catch(() => {
        remoteDeepFailed.set(rec.systemAddress, Date.now());
      })
      .finally(() => {
        remoteDeepPending.delete(rec.systemAddress);
        push();
      });
    return rec;
  }

  /**
   * Show a system the journals know nothing about, from Spansh (owner, 2026-09-25), and fill in the bodies his own
   * scans lack (owner 2026-12-05: "systems from Spansh to get filled in with bodies"; his own records always come
   * first, systemMapParts.ts). The 30-day cache answers first; a fetch is marked "loading" so the screen can say so, a
   * failure says why and is not tried again for 10 minutes. Not fetched when his own scans cover every body the
   * discovery scan counted.
   */
  async function ensureRemoteSystem(systemAddress: number, starSystem: string, nowMs = Date.now()): Promise<void> {
    if (ownScansCoverSystem(store, systemAddress)) return;
    const have = store.remoteSystems.get(systemAddress);
    if (have) {
      // Kept from the jump's look-up (communityUploads.ts): its deep fields are still filled once (§1.5 "basic").
      fillDeepFields(have, undefined);
      return;
    }
    const lookup = store.remoteLookups.get(systemAddress);
    if (lookup?.state === "loading") return;
    if (lookup?.state === "error" && lookup.at != null && nowMs - lookup.at < RETRY_MS) return;
    const cached = readRemoteSystemsCache().find((r) => r.systemAddress === systemAddress);
    // While EDEXO-API is online (lookupPolicy.ts) a copy Spansh gave is asked of it again, and kept if it has nothing.
    if (cached && (!edexoApiFirst("bodies") || cached.source === "edexo-api")) {
      store.remoteSystems.set(systemAddress, fillDeepFields(cached, undefined));
      push();
      askIfChanged(cached, nowMs);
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
      const rec = fillDeepFields(r.system, cached);
      store.remoteSystems.set(systemAddress, rec);
      store.remoteLookups.delete(systemAddress);
      writeRemoteSystemToCache(rec);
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
