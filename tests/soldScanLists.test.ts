/**
 * A sold body's scan reads its materials, gases and crust from its packed sold record (soldScanLists.ts), and nothing
 * that reads the scan can tell: values, copies, JSON, clones, the journal cache and the probe tools' reader.
 */
import { deserialize, serialize } from "node:v8";
import { gzipSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { clearExplorationDataForSystems } from "../src/server/gameStateSales.js";
import { decodeJournalMergeCache, encodeJournalMergeCache } from "../src/server/journalMergeCacheEncoding.js";
import type { BodyExoState, JournalLine, PlanetScan } from "../src/shared/types.js";

const A = 4242;
const lists = {
  Materials: [{ Name: "iron", Percent: 20.5 }, { Name: "nickel", Percent: 15.25 }],
  AtmosphereComposition: [{ Name: "CarbonDioxide", Percent: 100 }],
  Composition: { Ice: 0, Rock: 0.7, Metal: 0.3 },
};
const scanLine = (bodyId: number, extra: Record<string, unknown> = {}) =>
  ({
    timestamp: `2026-12-01T10:00:0${bodyId}Z`,
    event: "Scan",
    ScanType: "Detailed",
    BodyName: `Test ${bodyId}`,
    BodyID: bodyId,
    Parents: [{ Star: 0 }],
    StarSystem: "Test",
    SystemAddress: A,
    PlanetClass: "Rocky body",
    Landable: true,
    SurfaceTemperature: 180,
    SurfaceGravity: 3.1,
    ...lists,
    ...extra,
  }) as unknown as JournalLine;

function scanned(): GameStateStore {
  const s = new GameStateStore();
  s.apply({ timestamp: "2026-12-01T10:00:00Z", event: "FSDJump", StarSystem: "Test", SystemAddress: A, StarPos: [0, 0, 0] } as unknown as JournalLine);
  for (const b of [1, 2, 3]) s.apply(scanLine(b, b === 3 ? { AtmosphereComposition: undefined } : {}));
  return s;
}
const scanOf = (s: GameStateStore, b: number) => s.bodies.get(`${A}:${b}`)!.scan!;
const reads = (scan: object) => Object.entries(Object.getOwnPropertyDescriptors(scan)).filter(([, d]) => d.get).map(([k]) => k).sort();

function soldStore(): { s: GameStateStore; before: unknown[] } {
  const s = scanned();
  const before = [1, 2, 3].map((b) => structuredClone(scanOf(s, b)));
  clearExplorationDataForSystems(s, [A]);
  return { s, before };
}

describe("a sold body's scan", () => {
  it("reads its lists from the sold record and looks the same to everyone", () => {
    const { s, before } = soldStore();
    expect(reads(scanOf(s, 1))).toEqual(["atmosphereComposition", "composition", "materials"]);
    expect(reads(scanOf(s, 3))).toEqual(["composition", "materials"]);
    for (const b of [1, 2, 3]) {
      const scan = scanOf(s, b);
      expect(scan).toEqual(before[b - 1]);
      expect({ ...scan }).toEqual(before[b - 1]);
      expect(reads({ ...scan })).toEqual([]);
      expect(structuredClone(scan)).toEqual(before[b - 1]);
      expect(JSON.parse(JSON.stringify(scan))).toEqual(JSON.parse(JSON.stringify(before[b - 1])));
    }
  });

  it("keeps a list that differs from the record's", () => {
    const s = scanned();
    const body = s.bodies.edit(`${A}:1`)!;
    body.scan = { ...body.scan!, materials: [{ Name: "iron", Percent: 1 }] };
    clearExplorationDataForSystems(s, [A]);
    expect(reads(body.scan)).toEqual(["atmosphereComposition", "composition"]);
    expect(body.scan.materials).toEqual([{ Name: "iron", Percent: 1 }]);
  });

  it("holds its own again when the body is scanned anew", () => {
    const { s } = soldStore();
    s.apply(scanLine(1, { timestamp: "2026-12-02T10:00:00Z", Materials: [{ Name: "iron", Percent: 30 }] }));
    expect(reads(scanOf(s, 1))).toEqual([]);
    expect(scanOf(s, 1).materials).toEqual([{ Name: "iron", Percent: 30 }]);
    expect(scanOf(s, 2).materials).toEqual(lists.Materials);
  });

  it("goes through the journal cache without its lists, and back", async () => {
    const { s, before } = soldStore();
    const file = encodeJournalMergeCache(s.serializeJournalMergePayload());
    const rows = deserialize(inflateRawSync(file.payload.bodiesPacked!.bytes)) as { scan: Record<string, unknown> }[];
    const written = rows[0]!.scan;
    expect([written.soldLists, "materials" in written, "composition" in written]).toEqual([7, false, false]);
    const back = new GameStateStore();
    back.hydrateJournalMergePayload(decodeJournalMergeCache(deserialize(serialize(file)))!);
    for (const b of [1, 2, 3]) {
      expect(scanOf(back, b)).toEqual(before[b - 1]);
      expect(reads(scanOf(back, b))).toEqual(reads(scanOf(s, b)));
      expect(Object.keys(scanOf(back, b))).not.toContain("soldLists");
    }
    const { decodeJournalMergeCacheFileForTool } = await import("../scripts/probeCache.js");
    const tool = Object.fromEntries(decodeJournalMergeCacheFileForTool(gzipSync(serialize(file)))!.bodies);
    for (const b of [1, 2, 3]) expect(tool[`${A}:${b}`]!.scan).toEqual(before[b - 1]);
  });

  it("reads them there after a start from an older cache too", () => {
    const { s, before } = soldStore();
    const payload = structuredClone(s.serializeJournalMergePayload());
    const rows = [...s.soldExplorationScans.entries()];
    const bodies = [1, 2, 3].map((b): [string, BodyExoState] => [`${A}:${b}`, { ...structuredClone(s.bodies.get(`${A}:${b}`)!), scan: before[b - 1] as PlanetScan }]);
    const back = new GameStateStore();
    back.hydrateJournalMergePayload({ ...payload, bodiesPacked: undefined, bodies, soldScansPacked: undefined, soldExplorationScans: rows });
    expect(reads(scanOf(back, 1))).toEqual(["atmosphereComposition", "composition", "materials"]);
    expect([1, 2, 3].map((b) => scanOf(back, b))).toEqual(before);
  });
});
