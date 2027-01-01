/**
 * "Mark as sold" for exploration data the game sold without naming it in a sale (owner, 2026-11-30: "A").
 *
 * In the owner's journals 27 systems were never named by any sale, so their scans stayed unsold for good. He marks
 * them sold in the Data value window; the marks are kept in a file and applied again after every journal replay.
 */
import type { Server } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { explorationDataValueBreakdown } from "../src/server/explorationDataEstimate.js";
import { markBodiesSold } from "../src/server/gameStateSales.js";
import {
  applyManualSold,
  lastExplorationSaleAt,
  loadManualSold,
  markSystemsSold,
  unsoldSystems,
} from "../src/server/manualSold.js";
import { registerDiscoveriesRoutes } from "../src/server/routes/discoveriesRoutes.js";
import type { JournalLine } from "../src/shared/types.js";
import { listenLocal } from "./helpers/listenLocal.js";

const j = (o: Record<string, unknown>) => o as unknown as JournalLine;

/** Old: scanned in September 2025, never named by a sale. */
const OLD = { addr: 1001, name: "Old Leftover AA-A d1-1", at: "2025-09-03T10:00:00Z" };
/** Sold properly in June 2026. */
const SOLD = { addr: 1002, name: "Sold Fine AA-A d1-2", at: "2026-05-20T10:00:00Z" };
/** Scanned after the last sale: still to sell. */
const NEW = { addr: 1003, name: "Fresh Scan AA-A d1-3", at: "2026-07-01T10:00:00Z" };
/** Where he is now. */
const HERE = { addr: 1004, name: "Here Now AA-A d1-4", at: "2026-11-30T10:00:00Z" };
const SALE_AT = "2026-06-01T12:00:00Z";

function scans(s: { addr: number; name: string; at: string }, planets: number) {
  const out = [
    j({ timestamp: s.at, event: "FSDJump", StarSystem: s.name, SystemAddress: s.addr, StarPos: [s.addr, 0, 0] }),
    j({
      timestamp: s.at,
      event: "Scan",
      ScanType: "AutoScan",
      BodyName: s.name,
      BodyID: 0,
      StarSystem: s.name,
      SystemAddress: s.addr,
      StarType: "K",
      StellarMass: 0.8,
      DistanceFromArrivalLS: 0,
      WasDiscovered: false,
      WasMapped: false,
    }),
  ];
  for (let b = 1; b <= planets; b++)
    out.push(
      j({
        timestamp: s.at,
        event: "Scan",
        ScanType: "Detailed",
        BodyName: `${s.name} ${b}`,
        BodyID: b,
        StarSystem: s.name,
        SystemAddress: s.addr,
        PlanetClass: "Icy body",
        DistanceFromArrivalLS: 100 * b,
        WasDiscovered: false,
        WasMapped: false,
      }),
    );
  return out;
}

function seeded(): GameStateStore {
  const st = new GameStateStore();
  for (const l of scans(OLD, 2)) st.apply(l);
  // One of the old planets mapped: it counts as DSS.
  st.apply(j({ timestamp: OLD.at, event: "SAAScanComplete", BodyName: `${OLD.name} 1`, BodyID: 1, SystemAddress: OLD.addr, ProbesUsed: 4, EfficiencyTarget: 6 }));
  for (const l of scans(SOLD, 1)) st.apply(l);
  st.apply(
    j({ timestamp: SALE_AT, event: "MultiSellExplorationData", Discovered: [{ SystemName: SOLD.name, NumBodies: 2 }], BaseValue: 1000, Bonus: 0, TotalEarnings: 1000 }),
  );
  for (const l of scans(NEW, 1)) st.apply(l);
  for (const l of scans(HERE, 1)) st.apply(l);
  return st;
}

const tmpFile = () => path.join(mkdtempSync(path.join(tmpdir(), "edexo-manual-sold-")), "edexo-manual-sold.json");
const fixedNow = () => new Date("2026-11-30T12:00:00Z");

describe("the unsold systems list", () => {
  it("lists every system with unsold scans, the oldest first, with its FSS and DSS counts", () => {
    const st = seeded();
    const { systems, lastSaleAt } = unsoldSystems(st);
    expect(lastSaleAt).toBe(SALE_AT);
    expect(systems.map((s) => s.system)).toEqual([OLD.name, NEW.name, HERE.name]);
    const old = systems[0]!;
    expect([old.fss, old.dss]).toEqual([2, 1]);
    expect(old.firstAt).toBe(OLD.at);
    expect(old.credits).toBeGreaterThan(0);
    expect(systems.map((s) => s.current)).toEqual([false, false, true]);
  });

  it("has no last sale when the journals hold none", () => {
    const st = new GameStateStore();
    for (const l of scans(OLD, 1)) st.apply(l);
    expect(lastExplorationSaleAt(st)).toBeNull();
    expect(markSystemsSold(st, "beforeLastSale", fixedNow, tmpFile())).toBe(0);
  });
});

describe("marking systems sold", () => {
  it("takes one system out of the unsold total and keeps it in the file", () => {
    const st = seeded();
    const file = tmpFile();
    const before = explorationDataValueBreakdown(st);
    expect(markSystemsSold(st, [OLD.addr], fixedNow, file)).toBe(1);
    const after = explorationDataValueBreakdown(st);
    expect(after.fssScanCount).toBe(before.fssScanCount - 2);
    expect(after.dssScanCount).toBe(before.dssScanCount - 1);
    expect(unsoldSystems(st).systems.map((s) => s.system)).toEqual([NEW.name, HERE.name]);
    const marks = loadManualSold(file);
    expect(marks).toHaveLength(1);
    expect(marks[0]).toMatchObject({ address: OLD.addr, system: OLD.name, at: "2026-11-30T12:00:00.000Z" });
    expect(marks[0]!.keys.sort()).toEqual([`${OLD.addr}:0`, `${OLD.addr}:1`, `${OLD.addr}:2`]);
    // The physics stays (moved to the sold archive), as after a real sale.
    expect(st.physicsExplorationScan(`${OLD.addr}:2`)).not.toBeNull();
  });

  it("'before my last sale' marks only systems scanned before it, never the current one", () => {
    const st = seeded();
    const file = tmpFile();
    expect(markSystemsSold(st, "beforeLastSale", fixedNow, file)).toBe(1);
    expect(unsoldSystems(st).systems.map((s) => s.system)).toEqual([NEW.name, HERE.name]);
  });

  it("never marks the system he is in, even when named", () => {
    const st = seeded();
    const file = tmpFile();
    expect(markSystemsSold(st, [HERE.addr, 999_999], fixedNow, file)).toBe(0);
    expect(loadManualSold(file)).toEqual([]);
    expect(unsoldSystems(st).systems).toHaveLength(3);
  });

  it("adds to the file rather than replacing it", () => {
    const st = seeded();
    const file = tmpFile();
    markSystemsSold(st, [OLD.addr], fixedNow, file);
    markSystemsSold(st, [NEW.addr], fixedNow, file);
    expect(loadManualSold(file).map((m) => m.address)).toEqual([OLD.addr, NEW.addr]);
  });
});

describe("after a journal replay", () => {
  it("applies the marks again", () => {
    const file = tmpFile();
    markSystemsSold(seeded(), [OLD.addr], fixedNow, file);
    const replayed = seeded();
    expect(applyManualSold(replayed, file)).toBe(1);
    expect(unsoldSystems(replayed).systems.map((s) => s.system)).toEqual([NEW.name, HERE.name]);
  });

  it("counts a body first scanned there after the mark, and keeps a marked body sold when scanned again", () => {
    const file = tmpFile();
    markSystemsSold(seeded(), [OLD.addr], fixedNow, file);
    const st = seeded();
    const later = "2026-12-01T10:00:00Z";
    st.apply(j({ timestamp: later, event: "FSDJump", StarSystem: OLD.name, SystemAddress: OLD.addr, StarPos: [OLD.addr, 0, 0] }));
    // Body 2 again (marked), and body 3 (new).
    for (const b of [2, 3])
      st.apply(
        j({ timestamp: later, event: "Scan", ScanType: "Detailed", BodyName: `${OLD.name} ${b}`, BodyID: b, StarSystem: OLD.name, SystemAddress: OLD.addr, PlanetClass: "Icy body", DistanceFromArrivalLS: 100 * b, WasDiscovered: true, WasMapped: false }),
      );
    applyManualSold(st, file);
    const old = unsoldSystems(st).systems.find((s) => s.address === OLD.addr);
    expect(old).toMatchObject({ fss: 1, dss: 0 });
  });

  it("leaves a system visited again after its mark as that visit left it, value still sold (review R23)", () => {
    const file = tmpFile();
    markSystemsSold(seeded(), [OLD.addr], fixedNow, file);
    const st = seeded();
    const later = "2026-12-01T10:00:00Z";
    st.apply(j({ timestamp: later, event: "FSDJump", StarSystem: OLD.name, SystemAddress: OLD.addr, StarPos: [OLD.addr, 0, 0] }));
    for (const b of [0, 1, 2])
      st.apply(
        j({ timestamp: later, event: "Scan", ScanType: b ? "Detailed" : "AutoScan", BodyName: b ? `${OLD.name} ${b}` : OLD.name, BodyID: b, StarSystem: OLD.name, SystemAddress: OLD.addr, ...(b ? { PlanetClass: "Icy body" } : { StarType: "K", StellarMass: 0.8 }), DistanceFromArrivalLS: 100 * b, WasDiscovered: true, WasMapped: false }),
      );
    st.apply(j({ timestamp: later, event: "FSSAllBodiesFound", SystemName: OLD.name, SystemAddress: OLD.addr, Count: 3 }));
    applyManualSold(st, file);
    expect(st.fssAllBodiesCompleteSystems.has(OLD.addr)).toBe(true);
    expect(st.liveScansInSystem(OLD.addr)).toHaveLength(3);
    expect(unsoldSystems(st).systems.find((s) => s.address === OLD.addr)).toBeUndefined();
  });

  it("reads a broken or foreign file as no marks", () => {
    const file = tmpFile();
    writeFileSync(file, "{ not json");
    expect(loadManualSold(file)).toEqual([]);
    writeFileSync(file, JSON.stringify({ marks: [{ address: "x", keys: [] }, { address: 5, keys: [1] }, null] }));
    expect(loadManualSold(file)).toEqual([]);
    const st = seeded();
    expect(applyManualSold(st, file)).toBe(0);
    expect(unsoldSystems(st).systems).toHaveLength(3);
  });
});

describe("markBodiesSold", () => {
  it("moves only the named bodies when a system has others left", () => {
    const st = seeded();
    markBodiesSold(st, [`${OLD.addr}:2`]);
    expect(st.explorationScans.has(`${OLD.addr}:2`)).toBe(false);
    expect(st.soldExplorationScans.has(`${OLD.addr}:2`)).toBe(true);
    expect(st.explorationScans.has(`${OLD.addr}:1`)).toBe(true);
    expect(unsoldSystems(st).systems[0]).toMatchObject({ address: OLD.addr, fss: 1, dss: 1 });
  });

  it("archives the DSS mark of a mapped body it moves", () => {
    const st = seeded();
    markBodiesSold(st, [`${OLD.addr}:1`]);
    expect(st.dssMappedBodyKeys.has(`${OLD.addr}:1`)).toBe(false);
    expect(st.archivedDssMappedBodyKeys.has(`${OLD.addr}:1`)).toBe(true);
  });
});

describe("the routes", () => {
  let server: Server;
  let base: string;
  let st: GameStateStore;
  let broadcasts = 0;
  let savedDir: string | undefined;
  beforeAll(async () => {
    // A fresh data folder: the route writes the marks file there.
    savedDir = process.env.EDEXO_USER_DATA_DIR;
    process.env.EDEXO_USER_DATA_DIR = mkdtempSync(path.join(tmpdir(), "edexo-manual-sold-route-"));
    st = seeded();
    const app = express();
    app.use(express.json());
    registerDiscoveriesRoutes(app, { getJournalStore: () => st, scheduleBroadcast: () => void broadcasts++ } as never, { watchTopic: () => {} } as never);
    ({ server, base } = await listenLocal(app));
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    process.env.EDEXO_USER_DATA_DIR = savedDir;
  });

  const post = (body: unknown) =>
    fetch(`${base}/api/exploration/mark-sold`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("lists the unsold systems", async () => {
    const r = await fetch(`${base}/api/exploration/unsold`);
    expect(r.status).toBe(200);
    const j2 = (await r.json()) as ReturnType<typeof unsoldSystems>;
    expect(j2.systems.map((s) => s.address)).toEqual([OLD.addr, NEW.addr, HERE.addr]);
  });

  it("refuses a request that names nothing", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ systems: ["x", -1] })).status).toBe(400);
  });

  it("marks, broadcasts and answers with the new list; the file is in the commander folder", async () => {
    const r = await post({ beforeLastSale: true });
    expect(r.status).toBe(200);
    const j2 = (await r.json()) as { marked: number } & ReturnType<typeof unsoldSystems>;
    expect(j2.marked).toBe(1);
    expect(j2.systems.map((s) => s.address)).toEqual([NEW.addr, HERE.addr]);
    expect(broadcasts).toBe(1);
    const saved = JSON.parse(readFileSync(path.join(process.env.EDEXO_USER_DATA_DIR!, "edexo-manual-sold.json"), "utf8"));
    expect(saved.marks.map((m: { address: number }) => m.address)).toEqual([OLD.addr]);
  });
});
