/**
 * The unfinished bodies' pass keeps each body's answer until something it reads changes: a pass over a long history is
 * seconds of work, and while he scans one is due after every body.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const matched = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock("../src/server/candidatePipeline.js", async (real) => {
  const m = await real<typeof import("../src/server/candidatePipeline.js")>();
  return {
    ...m,
    runCandidatePipeline: (...a: Parameters<typeof m.runCandidatePipeline>) => {
      matched.keys.push(a[0].key);
      return m.runCandidatePipeline(...a);
    },
  };
});

import {
  backlogPassesFinished,
  clearFirstDiscoveryBacklogCache,
  computeFirstDiscoveryBacklog,
  firstDiscoveryBacklogSliced,
} from "../src/server/firstDiscoveryBacklog.js";
import { GameStateStore } from "../src/server/gameState.js";
import { loadSpeciesDatabase } from "../src/server/snapshot.js";
import type { JournalLine } from "../src/shared/types.js";

const TS = "2026-05-05T05:09:05Z";
const A = { SystemAddress: 4242424242421, StarSystem: "Test Sector AB-C d1-2" };
const B = { SystemAddress: 4242424242422, StarSystem: "Test Sector AB-C d1-3" };
type Sys = typeof A;
const say = (st: GameStateStore, s: Sys, event: string, o: Record<string, unknown>) => st.apply({ timestamp: TS, event, ...s, ...o } as unknown as JournalLine);
const jump = (st: GameStateStore, s: Sys, x: number) => say(st, s, "FSDJump", { StarPos: [x, 0, 0] });
const star = (st: GameStateStore, s: Sys, id: number, StarType: string, first = true) =>
  say(st, s, "Scan", { ScanType: "AutoScan", BodyName: `${s.StarSystem} ${id}`, BodyID: id, StarType, DistanceFromArrivalLS: id * 100, WasDiscovered: !first, WasMapped: false });
const scan = (st: GameStateStore, s: Sys, id: number, o: Record<string, unknown> = {}) =>
  say(st, s, "Scan", {
    ScanType: "Detailed",
    BodyName: `${s.StarSystem} ${id}`,
    BodyID: id,
    PlanetClass: "High metal content body",
    AtmosphereType: "CarbonDioxide",
    SurfaceTemperature: 180,
    SurfaceGravity: 2,
    Landable: true,
    WasDiscovered: false,
    WasMapped: false,
    ...o,
  });
const signals = (st: GameStateStore, s: Sys, id: number, Count: number) =>
  say(st, s, "FSSBodySignals", { BodyName: `${s.StarSystem} ${id}`, BodyID: id, Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count }] });

function two(): GameStateStore {
  const st = new GameStateStore();
  st.commanderFid = "F1";
  for (const [s, x] of [
    [A, 100],
    [B, 110],
  ] as const) {
    jump(st, s, x);
    star(st, s, 0, "G");
    for (const id of [3, 4]) {
      scan(st, s, id);
      signals(st, s, id, 2);
    }
  }
  return st;
}
const key = (s: Sys, id: number) => `${s.SystemAddress}:${id}`;
/** The pass as it is, and as it would be with nothing kept. */
const both = (st: GameStateStore) => {
  const { computedAt: _a, ...kept } = computeFirstDiscoveryBacklog(st);
  clearFirstDiscoveryBacklogCache();
  const { computedAt: _b, ...fresh } = computeFirstDiscoveryBacklog(st);
  return { kept, fresh };
};

beforeEach(() => {
  loadSpeciesDatabase();
  clearFirstDiscoveryBacklogCache();
});

describe("a pass after the first", () => {
  it("matches again only the bodies of the system that changed", () => {
    const st = two();
    computeFirstDiscoveryBacklog(st);
    matched.keys = [];
    computeFirstDiscoveryBacklog(st);
    expect(matched.keys).toEqual([]);

    scan(st, B, 5);
    signals(st, B, 5, 1);
    const { rows } = computeFirstDiscoveryBacklog(st);
    expect(rows).toHaveLength(5);
    expect(matched.keys.sort()).toEqual([key(B, 3), key(B, 4), key(B, 5)]);
  });

  it("says the same as one with nothing kept, whatever has happened", () => {
    const st = two();
    computeFirstDiscoveryBacklog(st);
    const steps: [string, () => void][] = [
      ["back in the first system", () => jump(st, A, 100)],
      ["another signal count", () => signals(st, A, 3, 4)],
      ["the DSS names the genera", () => say(st, A, "SAASignalsFound", { BodyName: `${A.StarSystem} 3`, BodyID: 3, Signals: [{ Type: "$SAA_SignalType_Biological;", Count: 1 }], Genuses: [{ Genus: "$Codex_Ent_Bacterial_Genus_Name;", Genus_Localised: "Bacterium" }] })],
      ["a second star", () => star(st, A, 1, "N")],
      ["other physics", () => scan(st, A, 4, { SurfaceTemperature: 400, AtmosphereType: "SulphurDioxide" })],
      ["in the second again", () => jump(st, B, 110)],
      ["somebody walked it", () => scan(st, B, 3, { WasFootfalled: true })],
      ["nobody has", () => scan(st, B, 4, { WasFootfalled: false })],
      ["the commander's own first step", () => say(st, B, "Disembark", { SRV: false, Taxi: false, Multicrew: false, ID: 1, Body: `${B.StarSystem} 4`, BodyID: 4, OnStation: false, OnPlanet: true })],
      ["the system scanned whole", () => say(st, B, "FSSAllBodiesFound", { SystemName: B.StarSystem, Count: 3 })],
      ["the system sold", () => say(st, A, "MultiSellExplorationData", { Discovered: [{ SystemName: A.StarSystem, NumBodies: 4 }], BaseValue: 1000, Bonus: 0, TotalEarnings: 1000 })],
      ["a plant sampled", () => say(st, B, "ScanOrganic", { ScanType: "Log", Body: 4, Genus: "$Codex_Ent_Bacterial_Genus_Name;", Genus_Localised: "Bacterium", Species: "$Codex_Ent_Bacterial_01_Name;", Species_Localised: "Bacterium Aurasus" })],
      ["another place", () => st.systemPositions.set(A.SystemAddress, { x: 9000, y: 0, z: 26000 })],
      ["a new codex entry", () => st.codexRegionLogged.add("inner orion spur|bacterium aurasus")],
    ];
    const seen = new Set<string>();
    for (const [what, act] of steps) {
      act();
      const { kept, fresh } = both(st);
      expect(kept, what).toEqual(fresh);
      seen.add(JSON.stringify(kept));
    }
    // The steps do change the list, or the comparison would say nothing.
    expect(seen.size).toBeGreaterThan(7);
  });

  it("tells the map only when something is new", async () => {
    const st = two();
    await firstDiscoveryBacklogSliced(st);
    const passes = backlogPassesFinished();
    st.lastEventIso = "2026-05-05T06:00:00Z";
    await firstDiscoveryBacklogSliced(st);
    expect(backlogPassesFinished()).toBe(passes);
    scan(st, A, 6);
    signals(st, A, 6, 1);
    st.lastEventIso = "2026-05-05T06:01:00Z";
    await firstDiscoveryBacklogSliced(st);
    expect(backlogPassesFinished()).toBe(passes + 1);
  });
});
