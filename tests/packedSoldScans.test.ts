/**
 * The sold scans packed by system (packedSoldScans.ts): it reads as the plain Map it stands for whatever is open or
 * packed, hands the journal cache its packs and takes them back, and reads the caches written before it.
 */
import { deserialize, serialize } from "node:v8";
import { describe, expect, it, vi } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { decodeJournalMergeCache, encodeJournalMergeCache } from "../src/server/journalMergeCacheEncoding.js";
import { PackedSoldScans } from "../src/server/packedSoldScans.js";
import type { ExplorationScanRecord } from "../src/shared/types.js";

const rec = (systemAddress: number, bodyId: number, bodyName = `Body ${systemAddress} ${bodyId}`): ExplorationScanRecord =>
  ({
    systemAddress,
    bodyId,
    bodyName,
    starSystem: `Sys ${systemAddress}`,
    updatedAt: "2026-12-03T01:00:00Z",
    scanType: "Detailed",
    planetClass: "Icy body",
    parents: [{ Star: 0 }],
    materials: [{ Name: "Iron", Percent: 20.5 }],
    // What JSON would lose.
    eccentricity: -0,
    volcanism: undefined,
  }) as unknown as ExplorationScanRecord;
const keyOf = (r: ExplorationScanRecord) => `${r.systemAddress}:${r.bodyId}`;
const sorted = (m: Iterable<[string, ExplorationScanRecord]>) => [...m].sort(([a], [b]) => a.localeCompare(b));

/** More systems than stay open, three bodies each. */
const MANY = 130;
function filled(): { packed: PackedSoldScans; plain: Map<string, ExplorationScanRecord> } {
  const packed = new PackedSoldScans();
  const plain = new Map<string, ExplorationScanRecord>();
  for (let s = 1; s <= MANY; s++)
    for (let b = 1; b <= 3; b++) {
      packed.set(`${s}:${b}`, rec(s, b));
      plain.set(`${s}:${b}`, rec(s, b));
    }
  return { packed, plain };
}

describe("the packed sold scans", () => {
  it("read as a plain Map, open or packed", () => {
    const { packed, plain } = filled();
    expect(packed.size).toBe(plain.size);
    expect(sorted(packed)).toEqual(sorted(plain));
    expect(sorted([...packed.values()].map((r) => [keyOf(r), r]))).toEqual(sorted(plain));
    expect([...packed.keys()].sort()).toEqual([...plain.keys()].sort());
    const seen: string[] = [];
    packed.forEach((r, k, m) => seen.push(m === packed && k === keyOf(r) ? k : "wrong"));
    expect(seen.sort()).toEqual([...plain.keys()].sort());
    for (const [k, r] of plain) expect(packed.get(k)).toEqual(r);
    for (const k of ["1:9", "999:1", "nonsense", ""]) {
      expect(packed.get(k)).toBeUndefined();
      expect(packed.has(k)).toBe(false);
      expect(packed.delete(k)).toBe(false);
    }
  });

  it("keep every change through packing: a new row, a newer one, a deleted one, a system gone", () => {
    const { packed, plain } = filled();
    const change = (k: string, r: ExplorationScanRecord | null) => {
      if (r) {
        packed.set(k, r);
        plain.set(k, r);
      } else expect(packed.delete(k)).toBe(plain.delete(k));
    };
    change("2:4", rec(2, 4));
    change("3:1", rec(3, 1, "Scanned again"));
    change("4:2", null);
    for (const b of [1, 2, 3]) change(`5:${b}`, null);
    change("500:1", rec(500, 1));
    // Every other system looked at, so all of the above are packed away.
    for (let s = 10; s <= MANY; s++) packed.inSystem(s);
    expect(packed.size).toBe(plain.size);
    expect(sorted(packed)).toEqual(sorted(plain));
    expect(packed.countIn(2)).toBe(4);
    expect(packed.countIn(5)).toBe(0);
    expect(packed.inSystem(5)).toEqual([]);
    expect([...packed.systemAddresses()]).not.toContain(5);
    expect(packed.inSystem(3).map((r) => r.bodyName)).toEqual(["Scanned again", "Body 3 2", "Body 3 3"]);
  });

  it("give a system's rows as one list until they change, and never change a list they gave", () => {
    const { packed } = filled();
    const before = packed.inSystem(7);
    expect(packed.inSystem(7)).toBe(before);
    packed.set("7:4", rec(7, 4));
    expect(packed.inSystem(7)).toHaveLength(4);
    expect(before).toHaveLength(3);
  });

  it("work a fact out once, and again when the system's rows change", () => {
    const { packed } = filled();
    let asked = 0;
    const count = (s: number) => packed.fact(s, "count", (rows) => (asked++, rows.length));
    expect([count(1), count(1), count(MANY), count(999)]).toEqual([3, 3, 3, 0]);
    expect(asked).toBe(3);
    packed.delete("1:1");
    expect(count(1)).toBe(2);
    packed.set("1:1", rec(1, 1));
    expect(count(1)).toBe(3);
  });

  it("all stay open while the journals are read, and are packed a few at a time after", () => {
    const packed = new PackedSoldScans();
    const packs = vi.spyOn(packed as unknown as { beforePack(systemAddress: number): void }, "beforePack");
    packed.keepAllOpen();
    for (let s = 1; s <= MANY; s++) packed.set(`${s}:1`, rec(s, 1));
    expect(packs).not.toHaveBeenCalled();
    let turns = 1;
    while (packed.packAway(30)) turns++;
    expect([turns, packs.mock.calls.length]).toEqual([3, MANY - 48]);
    expect(packs.mock.calls[0]).toEqual([1]);
    packed.set("500:1", rec(500, 1));
    expect(packs).toHaveBeenCalledTimes(MANY - 47);
    expect([packed.size, packed.get("1:1")]).toEqual([MANY + 1, rec(1, 1)]);
  });

  it("start over after a clear", () => {
    const { packed } = filled();
    packed.clear();
    expect([packed.size, [...packed], packed.has("1:1")]).toEqual([0, [], false]);
    packed.set("1:1", rec(1, 1));
    expect(packed.size).toBe(1);
  });
});

describe("the sold scans in the journal cache", () => {
  function writtenStore(): GameStateStore {
    const s = new GameStateStore();
    s.explorationScans.set("222:1", rec(222, 1, "Live 1"));
    for (let b = 1; b <= 3; b++) s.soldExplorationScans.set(`111:${b}`, rec(111, b));
    s.soldExplorationScans.set("333:5", rec(333, 5));
    s.visitedSystems.set(222, "Live system");
    return s;
  }
  type File = { enc: number; payload: Record<string, unknown> };
  /** Store, cache file, bytes, a fresh store: the way a start reads it. */
  function throughCache(s: GameStateStore, older?: (f: File) => File): GameStateStore {
    let file = encodeJournalMergeCache(s.serializeJournalMergePayload()) as unknown as File;
    if (older) file = older(file);
    const decoded = decodeJournalMergeCache(deserialize(serialize(file)));
    const back = new GameStateStore();
    expect(back.hydrateJournalMergePayload(decoded!)).toBe(true);
    return back;
  }

  it("come back as they were written, and once more from that store", () => {
    const s = writtenStore();
    const once = throughCache(s);
    expect(once.soldExplorationScans.size).toBe(4);
    expect(once.soldScansInSystem(222)).toEqual([]);
    expect(once.soldScansInSystem(111).map((r) => r.bodyId)).toEqual([1, 2, 3]);
    expect(once.physicsExplorationScan("222:1")?.bodyName).toBe("Live 1");
    expect(once.physicsExplorationScan("333:5")).toEqual(rec(333, 5));
    once.soldExplorationScans.set("444:1", rec(444, 1));
    s.soldExplorationScans.set("444:1", rec(444, 1));
    expect(sorted(throughCache(once).soldExplorationScans)).toEqual(sorted(s.soldExplorationScans));
  });

  it("do not keep the cache file's bytes alive", () => {
    const { packed } = filled();
    const file = new Uint8Array(1 << 20);
    const p = packed.packed();
    file.set(p.bytes, 1000);
    const back = new PackedSoldScans();
    back.holdPacked({ ...p, bytes: file.subarray(1000, 1000 + p.bytes.length) });
    file.fill(0);
    expect(sorted(back)).toEqual(sorted(packed));
    expect(back.packed().bytes.buffer.byteLength).toBe(p.bytes.length);
  });

  it("are read from the older encodings, 5 as rows and 6 as one blob", () => {
    const s = writtenStore();
    const rows = [...s.soldExplorationScans.entries()];
    for (const old of [{ enc: 5, sold: { soldExplorationScans: rows } }, { enc: 6, sold: { soldExplorationScans: [], soldScansBlob: { blob: serialize(rows), count: 4, systems: [111, 333] } } }]) {
      const back = throughCache(s, (f) => ({ enc: old.enc, payload: { ...f.payload, soldScansPacked: undefined, ...old.sold } }));
      expect(sorted(back.soldExplorationScans)).toEqual(sorted(rows));
    }
  });

  it("are gone after a reset", () => {
    const back = throughCache(writtenStore());
    back.resetAll();
    expect(back.soldExplorationScans.size).toBe(0);
  });
});

describe("a system's scans as a whole (scanFact)", () => {
  it("counts live and sold rows together, and sees a sale", () => {
    const s = new GameStateStore();
    const n = () => s.scanFact(1, "count", (rows) => rows.length);
    expect(n()).toBe(0);
    s.soldExplorationScans.set("1:1", rec(1, 1));
    expect(n()).toBe(1);
    s.explorationScans.set("1:2", rec(1, 2));
    s.explorationScansRevision += 1;
    expect(n()).toBe(2);
  });
});
