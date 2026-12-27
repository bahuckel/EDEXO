/*
  Selling data (split out of gameState.ts, discuss item 30, 1.3.1): organic and exploration sales, the sold tallies,
  and clearing the sold systems' scans so their value leaves the unsold total.
*/
import type { ExplorationScanRecord, JournalLine } from "../shared/types.js";
import { speciesKeyFromSellBio } from "./organicTracking.js";
import { bodyKey, systemAddressOfBodyKey } from "../shared/bodyKey.js";
import type { SoldTally } from "./journalMergePayload.js";
import type { GameStateStore } from "./gameState.js";

/** `SellOrganicData` — one of apply()'s event handlers. */
export function onSellOrganicData(store: GameStateStore, line: JournalLine): void {
  const bios = line.BioData;
  if (!Array.isArray(bios)) return;
  const ts = typeof line.timestamp === "string" ? line.timestamp : "";
  for (const raw of bios) {
    if (!raw || typeof raw !== "object") continue;
    const bio = raw as Record<string, unknown>;
    const sk = speciesKeyFromSellBio(bio);
    // The sale names the species, not the body: with several of it waiting, the one whose body says the same about the
    // first-footfall bonus (statistics.ts `withBonus` pairs them the same way), else the oldest.
    const paidFirst = Number(bio.Bonus) > 0;
    const same = store.pendingOrganicSales.findIndex((p) => p.speciesKey === sk && store.firstFootfallBodies.has(p.bodyKey) === paidFirst);
    const idx = same >= 0 ? same : store.pendingOrganicSales.findIndex((p) => p.speciesKey === sk);
    if (idx >= 0) {
      const [removed] = store.pendingOrganicSales.splice(idx, 1);
      if (removed) {
        store.organicAnalyseByKey.delete(removed.fullKey);
        /*
          The sale names a price but not a place, and the station is not the place: the
          credits belong to the system he walked on. The pending queue still knows which body
          the completed sample came from, and it is about to be dropped — so the attribution
          has to happen here or not at all.
        */
        const value = Number(bio.Value);
        const bonus = Number(bio.Bonus);
        const credits = (Number.isFinite(value) ? value : 0) + (Number.isFinite(bonus) ? bonus : 0);
        const addr = systemAddressOfBodyKey(removed.bodyKey);
        if (credits > 0 && Number.isFinite(addr)) {
          addSoldTally(store.soldOrganicBySystem, addr, credits, 1, ts);
        }
      }
    }
  }
  return;
}

/** `SellExplorationData` / `MultiSellExplorationData` — one of apply()'s event handlers. */
export function onSellExplorationDataEtc(store: GameStateStore, line: JournalLine, event: string): void {
  const o = line as Record<string, unknown>;
  // Recorded before the clear, which is what removes the rows this is attributed to.
  const sold = soldSystems(store, event === "MultiSellExplorationData" ? o.Discovered : o.Systems);
  recordExplorationSale(store, o, sold);
  clearExplorationDataForSystems(store, sold.flatMap((s) => s.addr ?? []));
  return;
}

/** The visited systems' addresses by name, the first of two with one name: made once, then kept up by the store. */
function visitedByName(store: GameStateStore): Map<string, number> {
  if (!store.visitedAddressByName) {
    const map = (store.visitedAddressByName = new Map<string, number>());
    for (const [addr, sys] of store.visitedSystems) {
      const k = sys.trim().toLowerCase();
      if (!map.has(k)) map.set(k, addr);
    }
  }
  return store.visitedAddressByName;
}

/**
 * Resolve journal `StarSystem` names to addresses (visited list first, then merged exploration rows), for one sale. The
 * rows are walked once per sale, and only when a sold system is not among the visited ones.
 */
export function systemAddressesByName(store: GameStateStore): (name: string) => number | null {
  let scanned: Map<string, number> | null = null;
  return (name) => {
    const n = name.trim().toLowerCase();
    if (!n) return null;
    const visited = visitedByName(store).get(n);
    if (visited != null) return visited;
    if (!scanned) {
      scanned = new Map();
      for (const rec of store.explorationScans.values()) {
        const k = rec.starSystem?.trim().toLowerCase();
        if (k && !scanned.has(k)) scanned.set(k, rec.systemAddress);
      }
    }
    return scanned.get(n) ?? null;
  };
}

/**
 * Drop merged exploration / DSS state for a system after a cartographic sale (journal replay order),
 * or after death with `sold = false` — the data is gone either way, but only sold bodies stay out of
 * the unsold total when scanned again.
 */
export function clearExplorationDataForSystems(store: GameStateStore, systemAddresses: Iterable<number>, sold = true): void {
  const systems = new Set(systemAddresses);
  if (systems.size === 0) return;
  for (const systemAddress of systems) {
    const prefix = `${systemAddress}:`;
    const fresh = store.scanIndexIsFresh();
    const moved: { rec: ExplorationScanRecord; drop: true }[] = [];
    // The system's own rows from the index when it is fresh, not a walk over every record.
    const rows = fresh
      ? [...store.liveScansInSystem(systemAddress)].map((r) => [bodyKey(r.systemAddress, r.bodyId), r] as const)
      : [...store.explorationScans.entries()].filter(([k]) => k.startsWith(prefix));
    for (const [k, rec] of rows) {
      if (sold) store.soldBodyKeys.add(k);
      // The value is sold; the physics is not. See soldExplorationScans.
      store.soldExplorationScans.set(k, rec);
      store.bodies.sold(k, rec);
      store.explorationScans.delete(k);
      store.explorationScansRevision += 1;
      moved.push({ rec, drop: true });
    }
    store.patchScanIndex(fresh, moved);
    store.fssAllBodiesCompleteSystems.delete(systemAddress);
    store.fssAllBodiesFoundCountBySystem.delete(systemAddress);
    store.fssDiscoveryScanBySystem.delete(systemAddress);
    const moons = store.orbitParentsInSystem(systemAddress);
    if (moons.size) {
      for (const bid of [...moons.keys()]) store.orbitParentPlanetByBody.delete(bodyKey(systemAddress, bid));
      store.orbitParentRevision += 1;
      // The index was fresh (just read): drop the system from it rather than rebuild it.
      const memo = store.orbitParentMemo!;
      memo.bySystem.delete(systemAddress);
      memo.key = store.orbitParentKey();
    }
  }
  /*
    The body-keyed sets, walked once for the whole sale (plan 2.3, Opus 21). They hold every body the
    commander ever mapped or resolved, and were walked once per sold system: a 50-system sale walked
    each of them 50 times.
  */
  const inSold = (k: string) => systems.has(Number(k.slice(0, k.indexOf(":"))));
  for (const k of [...store.dssMappedBodyKeys]) {
    if (inSold(k)) {
      store.dssMappedBodyKeys.delete(k);
      store.archivedDssMappedBodyKeys.add(k);
    }
  }
  for (const k of [...store.dssFirstMapperEligibleByBodyKey.keys()]) {
    if (inSold(k)) store.dssFirstMapperEligibleByBodyKey.delete(k);
  }
  for (const k of [...store.dssMappingEfficientByBodyKey.keys()]) {
    if (inSold(k)) store.dssMappingEfficientByBodyKey.delete(k);
  }
  for (const k of [...store.fssBodySignalsBodyKeys]) {
    if (inSold(k)) store.fssBodySignalsBodyKeys.delete(k);
  }
}

/**
 * Bodies he says are sold though no sale named them (manualSold.ts; owner, 2026-11-30: data the game left out of its
 * sale lists stayed "unsold" for good). As a sale leaves them: marked sold (a rescan stays sold), the row moved to the
 * sold archive, the mapping marks archived. A system all of whose unsold bodies are named goes as a sold system does.
 */
export function markBodiesSold(store: GameStateStore, keys: Iterable<string>): void {
  const bySystem = new Map<number, Set<string>>();
  for (const k of keys) {
    store.soldBodyKeys.add(k);
    const addr = systemAddressOfBodyKey(k);
    if (!Number.isFinite(addr)) continue;
    let set = bySystem.get(addr);
    if (!set) bySystem.set(addr, (set = new Set()));
    set.add(k);
  }
  const whole: number[] = [];
  for (const [addr, named] of bySystem) {
    const live = store.liveScansInSystem(addr);
    if (!live.length) continue;
    if (live.every((r) => named.has(bodyKey(r.systemAddress, r.bodyId)))) {
      whole.push(addr);
      continue;
    }
    const fresh = store.scanIndexIsFresh();
    const moved: { rec: ExplorationScanRecord; drop: true }[] = [];
    for (const k of named) {
      const rec = store.explorationScans.get(k);
      if (!rec) continue;
      store.soldExplorationScans.set(k, rec);
      store.bodies.sold(k, rec);
      store.explorationScans.delete(k);
      store.explorationScansRevision += 1;
      moved.push({ rec, drop: true });
      if (store.dssMappedBodyKeys.delete(k)) store.archivedDssMappedBodyKeys.add(k);
      store.dssFirstMapperEligibleByBodyKey.delete(k);
      store.dssMappingEfficientByBodyKey.delete(k);
      store.fssBodySignalsBodyKeys.delete(k);
    }
    store.patchScanIndex(fresh, moved);
  }
  if (whole.length) clearExplorationDataForSystems(store, whole);
}

/** Add to a per-system tally, keeping the latest timestamp. */
export function addSoldTally(
  map: Map<number, SoldTally>,
  systemAddress: number,
  credits: number,
  items: number,
  at: string,
): void {
  const cur = map.get(systemAddress) ?? { credits: 0, items: 0, sales: 0, lastAt: "" };
  cur.credits += credits;
  cur.items += items;
  cur.sales += 1;
  if (at > cur.lastAt) cur.lastAt = at;
  map.set(systemAddress, cur);
}

/**
 * The systems a sale lists, with their address and body count: `SellExplorationData.Systems` (names, or objects with
 * SystemAddress / SystemName) and `MultiSellExplorationData.Discovered` ({ SystemName, NumBodies }). One whose name no
 * visited or scanned system has carries no address.
 */
function soldSystems(store: GameStateStore, listed: unknown): { addr: number | null; bodies: number }[] {
  if (!Array.isArray(listed)) return [];
  const byName = systemAddressesByName(store);
  return listed.map((item: unknown) => {
    const o = (typeof item === "string" ? { SystemName: item } : (item ?? {})) as Record<string, unknown>;
    const name = o.SystemName ?? o.StarSystem ?? o.System;
    const given = typeof o.SystemAddress === "number" && Number.isFinite(o.SystemAddress) ? o.SystemAddress : null;
    const addr = given ?? (typeof name === "string" ? byName(name) : null);
    const n = Number(o.NumBodies);
    return { addr, bodies: Number.isFinite(n) && n > 0 ? n : 0 };
  });
}

/**
 * Credit an exploration sale to the systems it covered.
 *
 * The journal gives one `TotalEarnings` for the whole batch and, at best, a body count per system.
 * So the money is **apportioned by body count** — twice the bodies, twice the credits — and where
 * no counts are given it is split evenly. This is an estimate of a real payment rather than a
 * real per-system payment, and the panel that shows it says so.
 *
 * `TotalEarnings` is preferred over `BaseValue + Bonus` because it is what actually arrived: the
 * other two are the pre-discount figures and do not always sum to it.
 */
function recordExplorationSale(store: GameStateStore, line: Record<string, unknown>, rows: { addr: number | null; bodies: number }[]): void {
  const total = Number(line.TotalEarnings);
  const fallback = Number(line.BaseValue) + Number(line.Bonus);
  const earned = Number.isFinite(total) && total > 0 ? total : Number.isFinite(fallback) ? fallback : 0;
  if (!(earned > 0)) return;
  const ts = typeof line.timestamp === "string" ? line.timestamp : "";

  if (rows.length === 0) return;

  const totalBodies = rows.reduce((n, r) => n + r.bodies, 0);
  for (const r of rows) {
    if (r.addr == null) continue; // its share stays its own, not the others'
    const share = totalBodies > 0 ? r.bodies / totalBodies : 1 / rows.length;
    addSoldTally(store.soldExplorationBySystem, r.addr, earned * share, r.bodies, ts);
  }
}
