/**
 * The honk gap after a sale (owner 2026-12-05: "fix the honk gap after a sale"): a sale clears the system's discovery
 * scan (the value and the FSS progress start again), and every reader of the system's body count lost it with that.
 * `honkBodyCountBySystem` keeps the count; `systemBodyCount` reads the live honk first, else the kept one; the journal
 * cache carries it (format 49), and a cache from before fills it from the unsold honks.
 */
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { hydrateJournalMergePayload, serializeJournalMergePayload } from "../src/server/gameStatePayload.js";
import { bodiesSeen } from "../src/server/procgenChecks.js";
import { buildDScanBodiesSnapshot, systemBodyTally } from "../src/server/snapshotSystemInfo.js";
import type { JournalLine } from "../src/shared/types.js";

const SYS = 38697563000099;
const SYSNAME = "Dehau CG-V d3-1126";
const j = (o: Record<string, unknown>) => o as unknown as JournalLine;

const jump = j({ timestamp: "2026-12-05T10:00:00Z", event: "FSDJump", StarSystem: SYSNAME, SystemAddress: SYS, StarPos: [0, 0, 0] });
const honk = j({ timestamp: "2026-12-05T10:01:00Z", event: "FSSDiscoveryScan", Progress: 0.4, BodyCount: 12, NonBodyCount: 3, SystemName: SYSNAME, SystemAddress: SYS });
const sale = j({
  timestamp: "2026-12-05T12:00:00Z",
  event: "MultiSellExplorationData",
  Discovered: [{ SystemName: SYSNAME, NumBodies: 12 }],
  BaseValue: 5_000_000,
  Bonus: 0,
  TotalEarnings: 5_000_000,
});

function honkedAndSold(): GameStateStore {
  const s = new GameStateStore();
  s.apply(jump);
  s.apply(honk);
  s.apply(sale);
  return s;
}

describe("a sold system's body count", () => {
  it("survives the sale; the live honk (value, progress) is still cleared", () => {
    const s = honkedAndSold();
    expect(s.fssDiscoveryScanBySystem.has(SYS)).toBe(false);
    expect(s.systemBodyCount(SYS)).toBe(12);
    expect(bodiesSeen(s, SYS).honk).toBe(12);
    expect(systemBodyTally(s, SYS).total).toBe(12);
  });

  it("a new honk after the sale is the count from then on", () => {
    const s = honkedAndSold();
    s.apply(j({ ...(honk as unknown as Record<string, unknown>), timestamp: "2026-12-06T10:00:00Z", BodyCount: 13 }));
    expect(s.systemBodyCount(SYS)).toBe(13);
  });

  it("a live honk keeps its rings and belts, through the cache too; one without them has none", () => {
    const s = new GameStateStore();
    s.apply(jump);
    s.apply(j({ ...(honk as unknown as Record<string, unknown>), NonBodyCount: 7 }));
    expect(s.fssDiscoveryScanBySystem.get(SYS)).toMatchObject({ bodyCount: 12, nonBodies: 7 });
    const back = new GameStateStore();
    expect(hydrateJournalMergePayload(back, JSON.parse(JSON.stringify(serializeJournalMergePayload(s))))).toBe(true);
    expect(back.fssDiscoveryScanBySystem.get(SYS)?.nonBodies).toBe(7);
    s.apply(j({ ...(honk as unknown as Record<string, unknown>), NonBodyCount: undefined }));
    expect(s.fssDiscoveryScanBySystem.get(SYS)).not.toHaveProperty("nonBodies");
  });

  it("is none for a system never honked", () => {
    expect(new GameStateStore().systemBodyCount(SYS)).toBeNull();
  });

  it("goes through the journal cache", () => {
    const payload = serializeJournalMergePayload(honkedAndSold());
    expect(payload.honkBodyCountBySystem).toEqual([[SYS, 12]]);
    const back = new GameStateStore();
    expect(hydrateJournalMergePayload(back, JSON.parse(JSON.stringify(payload)))).toBe(true);
    expect(back.systemBodyCount(SYS)).toBe(12);
  });

  it("a cache written before the field fills it from the unsold honks", () => {
    const s = new GameStateStore();
    s.apply(jump);
    s.apply(honk);
    const payload = serializeJournalMergePayload(s);
    delete (payload as { honkBodyCountBySystem?: unknown }).honkBodyCountBySystem;
    const back = new GameStateStore();
    hydrateJournalMergePayload(back, JSON.parse(JSON.stringify(payload)));
    expect(back.honkBodyCountBySystem.get(SYS)).toBe(12);
  });
});

describe("a system finished without a honk (review 2026-12-05 night)", () => {
  const allFound = j({ timestamp: "2026-12-05T10:02:00Z", event: "FSSAllBodiesFound", SystemName: SYSNAME, SystemAddress: SYS, Count: 2 });
  it("keeps its FSSAllBodiesFound count after a sale", () => {
    const s = new GameStateStore();
    s.apply(jump);
    s.apply(allFound);
    s.apply(sale);
    expect(s.fssAllBodiesFoundCountBySystem.has(SYS)).toBe(false);
    expect(s.systemBodyCount(SYS)).toBe(2);
    expect(systemBodyTally(s, SYS).total).toBe(2);
  });

  it("a sold system he is back in reads as honked with its count", () => {
    const s = honkedAndSold();
    expect(buildDScanBodiesSnapshot(s, SYS, SYSNAME, null)).toMatchObject({ total: 12, honked: true });
  });
  it("a cache with only the all-found count fills the kept count", () => {
    const s = new GameStateStore();
    s.apply(jump);
    s.apply(allFound);
    const payload = serializeJournalMergePayload(s);
    delete (payload as { honkBodyCountBySystem?: unknown }).honkBodyCountBySystem;
    const back = new GameStateStore();
    hydrateJournalMergePayload(back, JSON.parse(JSON.stringify(payload)));
    expect(back.systemBodyCount(SYS)).toBe(2);
  });
});

describe("own scans cover a system: the honk's bodies only (review 2026-12-05 night)", () => {
  it("belt clusters do not count toward the honk's total", async () => {
    const { ownScansCoverSystem } = await import("../src/server/remoteSystemView.js");
    const s = new GameStateStore();
    s.apply(jump);
    s.apply(j({ ...(honk as unknown as Record<string, unknown>), BodyCount: 2 }));
    const scan = (id: number, extra: Record<string, unknown>) =>
      s.apply(j({ timestamp: "2026-12-05T10:05:00Z", event: "Scan", ScanType: "Detailed", StarSystem: SYSNAME, SystemAddress: SYS, BodyID: id, DistanceFromArrivalLS: 10, ...extra }));
    scan(0, { BodyName: SYSNAME, StarType: "K", Subclass: 3, StellarMass: 0.8 });
    scan(3, { BodyName: `${SYSNAME} A Belt Cluster 1` });
    expect(ownScansCoverSystem(s, SYS)).toBe(false);
    scan(4, { BodyName: `${SYSNAME} 1`, PlanetClass: "Icy body" });
    expect(ownScansCoverSystem(s, SYS)).toBe(true);
  });
});
