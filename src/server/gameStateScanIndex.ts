/*
  The store's per-system indexes over its scan records and moon parents (gameState.ts), as functions over the store
  (1.4.4 class refactor: moved out of GameStateStore unchanged; the class keeps one-line methods that call these).
*/
import type { ExplorationScanRecord } from "../shared/types.js";
import { bodyKey } from "../shared/bodyKey.js";
import type { GameStateStore } from "./gameState.js";

/** orbitParentsInSystem's answer for a system with no moons on a barycentre, shared. */
const EMPTY_ORBIT_PARENTS: ReadonlyMap<number, number> = new Map();

function scanIndexKey(s: GameStateStore): string {
  return `${s.explorationScansRevision}:${s.explorationScans.size}:${s.soldExplorationScans.size}`;
}

/** Whether the index matches the maps right now. Taken before a write, so the write can patch it. */
export function scanIndexIsFresh(s: GameStateStore): boolean {
  return s.scanIndexMemo !== null && s.scanIndexMemo.key === scanIndexKey(s);
}

/**
 * Patch the index after writes that were made while it was fresh, instead of rebuilding it.
 *
 * Start-up hang report (guild tester, 2026-10-01; plan F): every `Scan` moves the revision, and the
 * next moon `Scan` asks for its siblings — so a journal replay rebuilt the index over every record in
 * the store once per moon. Quadratic: 24 s of a frozen app on a cold start with the owner's history,
 * minutes with a longer one. A write touches one body, so it patches one system's list: a new array
 * (callers may hold the old one), the record replaced where it was or appended, which is the order a
 * rebuild over the maps' insertion order gives. A stale index is left for the next read to rebuild.
 */
export function patchScanIndex(
  s: GameStateStore,
  wasFresh: boolean,
  ops: ReadonlyArray<{ kind: "live" | "sold"; rec: ExplorationScanRecord; drop?: boolean }>,
): void {
  const memo = s.scanIndexMemo;
  if (!wasFresh || !memo) return;
  for (const { kind, rec, drop } of ops) {
    const lists = kind === "live" ? memo.live : memo.sold;
    const prev = lists.get(rec.systemAddress) ?? [];
    const at = prev.findIndex((r) => r.bodyId === rec.bodyId);
    let next: ExplorationScanRecord[];
    if (drop) {
      if (at < 0) continue;
      next = prev.filter((_, i) => i !== at);
    } else if (at >= 0) {
      next = prev.slice();
      next[at] = rec;
    } else {
      next = [...prev, rec];
    }
    if (next.length) lists.set(rec.systemAddress, next);
    else lists.delete(rec.systemAddress);
  }
  memo.key = scanIndexKey(s);
}

function scanIndex(s: GameStateStore): NonNullable<GameStateStore["scanIndexMemo"]> {
  // The sizes too: a write that forgot the revision (a test, a future path) must not read stale.
  const key = scanIndexKey(s);
  if (s.scanIndexMemo?.key === key) return s.scanIndexMemo;
  const group = (m: Map<string, ExplorationScanRecord>) => {
    const out = new Map<number, ExplorationScanRecord[]>();
    for (const r of m.values()) {
      const list = out.get(r.systemAddress);
      if (list) list.push(r);
      else out.set(r.systemAddress, [r]);
    }
    return out;
  };
  s.scanIndexMemo = {
    key,
    live: group(s.explorationScans),
    // Still unread: no system's sold list is asked for through here (soldScansInSystem reads it first).
    sold: s.soldExplorationScans.isRead ? group(s.soldExplorationScans) : new Map(),
  };
  return s.scanIndexMemo;
}

export function orbitParentKey(s: GameStateStore): string {
  return `${s.orbitParentRevision}:${s.orbitParentPlanetByBody.size}`;
}

/** Moon body id -> its parent planet's body id, for one system. Read-only. */
export function orbitParentsInSystem(s: GameStateStore, systemAddress: number): ReadonlyMap<number, number> {
  const key = orbitParentKey(s);
  if (s.orbitParentMemo?.key !== key) {
    const bySystem = new Map<number, Map<number, number>>();
    for (const [bk, p] of s.orbitParentPlanetByBody) {
      const i = bk.indexOf(":");
      const sys = Number(bk.slice(0, i));
      const bid = Number(bk.slice(i + 1));
      if (!Number.isFinite(sys) || !Number.isFinite(bid)) continue;
      let m = bySystem.get(sys);
      if (!m) bySystem.set(sys, (m = new Map()));
      m.set(bid, p);
    }
    s.orbitParentMemo = { key, bySystem };
  }
  return s.orbitParentMemo.bySystem.get(systemAddress) ?? EMPTY_ORBIT_PARENTS;
}

/** Set (or clear, with null) one moon's parent, keeping the per-system index in step. */
export function setOrbitParent(s: GameStateStore, systemAddress: number, bodyId: number, parent: number | null): void {
  const k = bodyKey(systemAddress, bodyId);
  const fresh = s.orbitParentMemo !== null && s.orbitParentMemo.key === orbitParentKey(s);
  if (parent != null) s.orbitParentPlanetByBody.set(k, parent);
  else s.orbitParentPlanetByBody.delete(k);
  s.orbitParentRevision += 1;
  if (!fresh || !s.orbitParentMemo) return;
  let m = s.orbitParentMemo.bySystem.get(systemAddress);
  if (parent != null) {
    if (!m) s.orbitParentMemo.bySystem.set(systemAddress, (m = new Map()));
    m.set(bodyId, parent);
  } else if (m) {
    m.delete(bodyId);
    if (!m.size) s.orbitParentMemo.bySystem.delete(systemAddress);
  }
  s.orbitParentMemo.key = orbitParentKey(s);
}

/** This system's live (unsold) scan records. Read-only: the store owns them. */
export function liveScansInSystem(s: GameStateStore, systemAddress: number): readonly ExplorationScanRecord[] {
  return scanIndex(s).live.get(systemAddress) ?? [];
}

/** This system's sold-archive scan records (physics kept after a sale). */
export function soldScansInSystem(s: GameStateStore, systemAddress: number): readonly ExplorationScanRecord[] {
  // A system the unread archive has no row in: none, without reading it (lazySoldScans.ts).
  if (!s.soldExplorationScans.mayHoldSystem(systemAddress)) return [];
  s.soldExplorationScans.read();
  return scanIndex(s).sold.get(systemAddress) ?? [];
}

/**
 * The scan row to read a body's *physics* from — live if we still hold it, else the sold archive.
 *
 * Value, eligibility and map state must keep reading `explorationScans` directly: a sold
 * system has no payout left and no first-discovery bonus, and nothing here changes that. This is
 * for the matcher and the habitat scorer, which want to know what the body is.
 */
export function physicsExplorationScan(s: GameStateStore, key: string): ExplorationScanRecord | null {
  const own = s.explorationScans.get(key) ?? s.soldExplorationScans.getIfHeld(key);
  if (own) return own;
  /*
    A looked-up system (Spansh): its record, the one the body's scan was built from. Without it the
    match context had no `Parents` for any looked-up body — no host star, no star classes, no colour
    star, no starlight — and the orbit fell back to the arrival distance: NGC 2546 Sector SU-L c22-9
    BC 3 a read 92,738 ls from its BC pair instead of 439 and lost Clypeus lacrimam (known-spawn
    tests, 2026-09-27). Physics only: nothing here counts as his scan, value or discovery.
  */
  const sep = key.indexOf(":");
  const sys = sep > 0 ? s.remoteSystems.get(Number(key.slice(0, sep))) : undefined;
  const bodyId = Number(key.slice(sep + 1));
  return sys?.records.find((r) => r.bodyId === bodyId) ?? null;
}

export function hasEdsmExplorationForSystem(s: GameStateStore, systemAddress: number): boolean {
  const p = `${systemAddress}:`;
  for (const k of s.edsmExplorationByKey.keys()) {
    if (k.startsWith(p)) return true;
  }
  return false;
}

/** Commander has journal memory of this system (visited list, any body, or any exploration scan). */
export function isKnownJournalSystem(s: GameStateStore, systemAddress: number): boolean {
  if (s.visitedSystems.has(systemAddress)) return true;
  const p = `${systemAddress}:`;
  for (const k of s.bodies.keys()) {
    if (k.startsWith(p)) return true;
  }
  return liveScansInSystem(s, systemAddress).length > 0;
}

/** Replace EDSM-only scan rows for one system (used when journal has no `Scan` data to draw the map). */
export function replaceEdsmExplorationForSystem(s: GameStateStore, systemAddress: number, records: ExplorationScanRecord[]): void {
  const prefix = `${systemAddress}:`;
  for (const k of [...s.edsmExplorationByKey.keys()]) {
    if (k.startsWith(prefix)) s.edsmExplorationByKey.delete(k);
  }
  for (const r of records) {
    if (r.systemAddress !== systemAddress) continue;
    s.edsmExplorationByKey.set(bodyKey(systemAddress, r.bodyId), r);
  }
}
