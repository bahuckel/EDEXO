/**
 * His own fully scanned systems behind the metallicity panel (owner 2026-12-05: "include ... all systems from the
 * user's journal log that are fully scanned with that mass code"; src/server/ownMetal.ts): a system scanned whole goes
 * into its mass code's band, re-weighting the row; his systems of the table's EDDN year are in it already (no double
 * count).
 */
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { addOwn, clearOwnMetalSums, ownMetalReady, ownMetalSums, ownScannedWhole, TABLE_YEAR, withOwn, type OwnMetalSums } from "../src/server/ownMetal.js";
import { fileMetalOf, loadMetalTable } from "../src/server/boxelMetal.js";
import { GameStateStore } from "../src/server/gameState.js";
import { metalRowOf } from "../src/shared/metallicity.js";
import type { MetalRow } from "../src/shared/metallicityTable.js";

const root = path.join(__dirname, "..");

describe("a system he scanned whole", () => {
  it("counts only when every body the discovery scan counted was scanned", () => {
    const seen = { scanned: 3, planets: 2, gasGiant: true, heliumRich: true };
    expect(ownScannedWhole(4, seen)).toBeNull();
    expect(ownScannedWhole(null, seen)).toBeNull();
    expect(ownScannedWhole(0, seen)).toBeNull();
    expect(ownScannedWhole(3, seen)).toEqual({ bodies: 3, planets: 2, gasGiant: true, heliumRich: true });
  });

  it("re-weights a row: counts summed, shares and means by their systems", () => {
    const row: MetalRow = [100, 0.6, 20, 2, 0.5, 0.1];
    const s: OwnMetalSums = { systems: 0, withPlanets: 0, bodiesWith: 0, bodiesWithout: 0, gasGiant: 0, heliumRich: 0 };
    addOwn(s, { bodies: 40, planets: 30, gasGiant: true, heliumRich: true });
    addOwn(s, { bodies: 1, planets: 0, gasGiant: false, heliumRich: false });
    const got = withOwn(row, s);
    expect(got[0]).toBe(102);
    expect(got[1]).toBeCloseTo(61 / 102, 4);
    expect(got[2]).toBeCloseTo((60 * 20 + 40) / 61, 2);
    expect(got[3]).toBeCloseTo((40 * 2 + 1) / 41, 2);
    expect(got[4]).toBeCloseTo(51 / 102, 4);
    expect(got[5]).toBeCloseTo((50 * 0.1 + 1) / 51, 4);
    expect(withOwn(row, undefined)).toBe(row);
  });
});

describe("his systems by band", () => {
  // A d boxel of the shipped file, its system 0, scanned whole: 12 bodies, a star and 11 planets with a gas giant.
  const t = loadMetalTable(root)!;
  const part = t.codes.get(3)!;
  let base = 0;
  for (let i = 0; i < part.keys.length && !base; i++) {
    const m = fileMetalOf(t, 3, part.keys[i]!);
    if (m && metalRowOf("d", m.factor)) base = part.keys[i]!;
  }
  const band = metalRowOf("d", fileMetalOf(t, 3, base)!.factor)!.band;
  const store = (visitedAt: string) => {
    const recs = [
      { bodyId: 0, bodyType: "Star", starType: "K" },
      { bodyId: 1, bodyType: "Planet", planetClass: "Sudarsky class I gas giant" },
      ...Array.from({ length: 10 }, (_, i) => ({ bodyId: 2 + i, bodyType: "Planet", planetClass: "Icy body" })),
    ];
    return {
      visitedSystems: new Map([[base, "Test AB-C d1-0"]]),
      systemVisitedAt: new Map([[base, visitedAt]]),
      fssDiscoveryScanBySystem: new Map([[base, { bodyCount: 12 }]]),
      honkBodyCountBySystem: new Map([[base, 12]]),
      soldExplorationBySystem: new Map(),
      fssAllBodiesCompleteSystems: new Set(),
      systemBodyCount: (a: number) => (a === base ? 12 : null),
      liveScansInSystem: () => recs,
      soldScansInSystem: () => [],
      scanFact: (_a: number, _name: string, work: (rows: unknown[]) => unknown) => work(recs),
      bodiesOfSystem: () => [],
    } as never;
  };

  it("adds a system he visited after the table's EDDN year to its band", () => {
    clearOwnMetalSums();
    const sums = ownMetalSums(store("2026-12-05T10:00:00Z"), root);
    expect(sums.get(`d|${band}`)).toMatchObject({ systems: 1, withPlanets: 1, bodiesWith: 12, gasGiant: 1, heliumRich: 0 });
    expect(sums.get("d|all")!.systems).toBe(1);
  });

  it("leaves out his systems of the table's year: they are in it already", () => {
    clearOwnMetalSums();
    expect(TABLE_YEAR.from).toBe("2025-10-08");
    expect(ownMetalSums(store("2026-03-01T10:00:00Z"), root).size).toBe(0);
    clearOwnMetalSums();
    expect(ownMetalSums(store("2025-05-01T10:00:00Z"), root).get("d|all")!.systems).toBe(1);
  });

  it("read in slices beforehand, one pass at a time, are the same and there at once", async () => {
    clearOwnMetalSums();
    const s = store("2026-12-05T10:00:00Z") as GameStateStore;
    const want = [...ownMetalSums(s, root)];
    clearOwnMetalSums();
    const facts = vi.spyOn(s, "scanFact");
    await Promise.all([ownMetalReady(s, root), ownMetalReady(s, root)]);
    const reads = facts.mock.calls.length;
    expect([...ownMetalSums(s, root)]).toEqual(want);
    expect(facts.mock.calls.length).toBe(reads);
    // A pass under way when the table was replaced is not the new table's.
    clearOwnMetalSums();
    const under = ownMetalReady(s, root);
    clearOwnMetalSums();
    await under;
    facts.mockClear();
    ownMetalSums(s, root);
    expect(facts.mock.calls.length).toBeGreaterThan(0);
  });

  it("unpacks a system's sold scans once, however often the sums are worked out again", () => {
    clearOwnMetalSums();
    const s = new GameStateStore();
    const MANY = 120;
    for (let i = 0; i < MANY; i++) {
      const systemAddress = base + i * 2 ** 40;
      s.visitedSystems.set(systemAddress, `Test AB-C d1-${i}`);
      s.honkBodyCountBySystem.set(systemAddress, 1);
      s.soldExplorationScans.set(`${systemAddress}:0`, { systemAddress, bodyId: 0, bodyType: "Star", starType: "K" } as never);
    }
    ownMetalSums(s, root);
    const inSystem = vi.spyOn(s.soldExplorationScans, "inSystem");
    const peek = vi.spyOn(s.soldExplorationScans, "peek");
    // One more system each time, as in a session: the others' counts are still known.
    for (let i = MANY; i < MANY + 3; i++) {
      s.visitedSystems.set(base + i * 2 ** 40, `Test AB-C d1-${i}`);
      ownMetalSums(s, root);
    }
    expect(inSystem.mock.calls.length + peek.mock.calls.length).toBe(0);
  });
});
