/**
 * The sold-scan archive read after the first page (1.4.4 §5b, lazySoldScans.ts): through the cache it comes back as an
 * unread blob, answers what the first push asks without reading it, reads itself on anything else, and holds exactly
 * the rows that were written — also when it is saved again unread, and from an encoding-5 cache.
 */
import { deserialize, serialize } from "node:v8";
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { decodeJournalMergeCache, encodeJournalMergeCache } from "../src/server/journalMergeCacheEncoding.js";
import type { ExplorationScanRecord } from "../src/shared/types.js";

const rec = (systemAddress: number, bodyId: number, bodyName: string): ExplorationScanRecord =>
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
  }) as unknown as ExplorationScanRecord;

const SOLD_SYSTEM = 111;
const LIVE_SYSTEM = 222;

function writtenStore(): GameStateStore {
  const s = new GameStateStore();
  s.explorationScans.set(`${LIVE_SYSTEM}:1`, rec(LIVE_SYSTEM, 1, "Live 1"));
  for (let b = 1; b <= 3; b++) s.soldExplorationScans.set(`${SOLD_SYSTEM}:${b}`, rec(SOLD_SYSTEM, b, `Sold ${b}`));
  s.soldExplorationScans.set("333:5", rec(333, 5, "Other sold"));
  s.visitedSystems.set(LIVE_SYSTEM, "Live system");
  return s;
}

/** Store → cache file → bytes → a fresh store, the way a start reads it. */
function throughCache(s: GameStateStore, enc?: (doc: object) => object): GameStateStore {
  let file: object = encodeJournalMergeCache(s.serializeJournalMergePayload());
  if (enc) file = enc(file);
  const decoded = decodeJournalMergeCache(deserialize(serialize(file)));
  expect(decoded).not.toBeNull();
  const back = new GameStateStore();
  expect(back.hydrateJournalMergePayload(decoded!)).toBe(true);
  return back;
}

const rows = (s: GameStateStore) => [...s.soldExplorationScans.entries()].sort(([a], [b]) => a.localeCompare(b));

describe("the sold-scan archive through the cache", () => {
  it("comes back unread, sized, and answers for systems it has no row in without reading", () => {
    const back = throughCache(writtenStore());
    const sold = back.soldExplorationScans;
    expect(sold.isRead).toBe(false);
    expect(sold.size).toBe(4);
    expect(back.soldScansInSystem(LIVE_SYSTEM)).toEqual([]);
    expect(back.liveScansInSystem(LIVE_SYSTEM)).toHaveLength(1);
    expect(back.physicsExplorationScan(`${LIVE_SYSTEM}:1`)?.bodyName).toBe("Live 1");
    expect(back.physicsExplorationScan(`${LIVE_SYSTEM}:9`)).toBeNull();
    expect(sold.isRead).toBe(false);
  });

  it("reads itself for a system it holds, and the scan index built before then sees its rows", () => {
    const back = throughCache(writtenStore());
    back.liveScansInSystem(LIVE_SYSTEM); // the index, built while the archive is unread
    expect(back.soldScansInSystem(SOLD_SYSTEM).map((r) => r.bodyName)).toEqual(["Sold 1", "Sold 2", "Sold 3"]);
    expect(back.soldExplorationScans.isRead).toBe(true);
    expect(back.physicsExplorationScan("333:5")?.bodyName).toBe("Other sold");
  });

  it("holds exactly the rows that were written", () => {
    const s = writtenStore();
    const back = throughCache(s);
    back.soldExplorationScans.read();
    expect(rows(back)).toEqual(rows(s));
  });

  it("is saved back as the same blob while unread, and that cache reads the same rows", () => {
    const s = writtenStore();
    const once = throughCache(s);
    const payload = once.serializeJournalMergePayload();
    expect(payload.soldScansBlob?.count).toBe(4);
    expect(once.soldExplorationScans.isRead).toBe(false);
    const twice = throughCache(once);
    twice.soldExplorationScans.read();
    expect(rows(twice)).toEqual(rows(s));
  });

  it("takes a write without reading (a sale in the replayed lines), answers it, and keeps every row once read", () => {
    const back = throughCache(writtenStore());
    const sold = back.soldExplorationScans;
    sold.set("444:1", rec(444, 1, "New sale"));
    expect(sold.isRead).toBe(false);
    expect(sold.get("444:1")?.bodyName).toBe("New sale");
    expect(sold.has("444:1")).toBe(true);
    expect(sold.hasIfHeld("444:1")).toBe(true);
    expect(sold.getIfHeld("444:1")?.bodyName).toBe("New sale");
    expect(sold.mayHoldSystem(444)).toBe(true);
    expect(sold.hasIfHeld("555:1")).toBe(false);
    expect(sold.isRead).toBe(false);
    expect(sold.size).toBe(5);
    expect(back.soldScansInSystem(444).map((r) => r.bodyName)).toEqual(["New sale"]);
    expect(sold.isRead).toBe(true);
    expect(sold.size).toBe(5);
    expect(sold.get(`${SOLD_SYSTEM}:2`)?.bodyName).toBe("Sold 2");
  });

  it("lets a write made while unread win over the same key's row", () => {
    const back = throughCache(writtenStore());
    const sold = back.soldExplorationScans;
    sold.set(`${SOLD_SYSTEM}:2`, rec(SOLD_SYSTEM, 2, "Sold again"));
    expect(sold.get(`${SOLD_SYSTEM}:2`)?.bodyName).toBe("Sold again");
    expect(sold.isRead).toBe(false);
    expect(sold.get(`${SOLD_SYSTEM}:1`)?.bodyName).toBe("Sold 1"); // not pending: reads
    expect(sold.isRead).toBe(true);
    expect(sold.size).toBe(4);
    expect(sold.get(`${SOLD_SYSTEM}:2`)?.bodyName).toBe("Sold again");
  });

  it("is read and saved whole when written to while unread, and that cache holds every row", () => {
    const s = writtenStore();
    const once = throughCache(s);
    const sale = rec(444, 1, "New sale");
    once.soldExplorationScans.set("444:1", sale);
    s.soldExplorationScans.set("444:1", sale);
    const payload = once.serializeJournalMergePayload();
    expect(once.soldExplorationScans.isRead).toBe(true);
    expect(payload.soldScansBlob).toBeUndefined();
    expect(payload.soldExplorationScans).toHaveLength(5);
    const twice = throughCache(once);
    twice.soldExplorationScans.read();
    expect(rows(twice)).toEqual(rows(s));
  });

  it("deletes a key written while unread", () => {
    const back = throughCache(writtenStore());
    back.soldExplorationScans.set("444:1", rec(444, 1, "New sale"));
    expect(back.soldExplorationScans.delete("444:1")).toBe(true);
    expect(back.soldExplorationScans.has("444:1")).toBe(false);
    expect(back.soldExplorationScans.size).toBe(4);
  });

  it("is dropped unread by a reset", () => {
    const back = throughCache(writtenStore());
    back.resetAll();
    expect(back.soldExplorationScans.isRead).toBe(true);
    expect(back.soldExplorationScans.size).toBe(0);
  });

  it("still reads an encoding-5 cache, whose rows load at once", () => {
    const s = writtenStore();
    const back = throughCache(s, (file) => {
      const f = file as { enc: number; payload: Record<string, unknown> };
      return { enc: 5, payload: { ...f.payload, soldScansBlob: undefined, soldExplorationScans: rows(s) } };
    });
    expect(back.soldExplorationScans.isRead).toBe(true);
    expect(rows(back)).toEqual(rows(s));
  });
});
