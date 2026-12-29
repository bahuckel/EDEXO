/**
 * Unfinished business shows its last list at once. A pass takes most of a minute and any journal line makes the list
 * out of date, so the window waited for a new one on nearly every open while the game ran.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  backlogPassesFinished,
  clearFirstDiscoveryBacklogCache,
  firstDiscoveryBacklogNow,
  firstDiscoveryBacklogSliced,
  firstDiscoveryBacklogWithDistance,
  keepBacklogIn,
} from "../src/server/firstDiscoveryBacklog.js";
import { GameStateStore } from "../src/server/gameState.js";
import { loadSpeciesDatabase } from "../src/server/snapshot.js";
import type { JournalLine } from "../src/shared/types.js";

const NAME = "Test Sector AB-C d1-2";
const SYS = 4242424242421;
const TS = "2026-05-05T05:09:05Z";
const j = (o: Record<string, unknown>) => ({ timestamp: TS, SystemAddress: SYS, StarSystem: NAME, ...o }) as unknown as JournalLine;

function store(bodies: number[], fid = "F1"): GameStateStore {
  const st = new GameStateStore();
  st.commanderFid = fid;
  st.apply(j({ event: "FSDJump", StarPos: [100, 0, 0] }));
  st.apply(j({ event: "Scan", ScanType: "AutoScan", BodyName: `${NAME} A`, BodyID: 0, StarType: "G", WasDiscovered: false, WasMapped: false }));
  for (const id of bodies) addBody(st, id);
  return st;
}
function addBody(st: GameStateStore, id: number): void {
  st.apply(
    j({ event: "Scan", ScanType: "Detailed", BodyName: `${NAME} ${id}`, BodyID: id, PlanetClass: "High metal content body", AtmosphereType: "CarbonDioxide", SurfaceGravity: 3.2, SurfaceTemperature: 210, SurfacePressure: 1500, Landable: true, Volcanism: "", WasDiscovered: false, WasMapped: false, WasFootfalled: false }),
  );
  st.apply(j({ event: "FSSBodySignals", BodyName: `${NAME} ${id}`, BodyID: id, Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count: 3 }] }));
}
/** The clock of the last journal line, which moves with every line the game writes. */
const anyLine = (st: GameStateStore, at: string) => {
  st.lastEventIso = at;
};
const passDone = (after: number) => vi.waitFor(() => expect(backlogPassesFinished()).toBeGreaterThan(after));

let dir: string;
beforeEach(() => {
  loadSpeciesDatabase();
  clearFirstDiscoveryBacklogCache();
  dir = mkdtempSync(path.join(tmpdir(), "edexo-backlog-"));
});
afterEach(() => {
  keepBacklogIn(null);
  clearFirstDiscoveryBacklogCache();
  rmSync(dir, { recursive: true, force: true });
});

describe("the window's list", () => {
  it("is the last one at once, then the newer one when it is ready", async () => {
    const st = store([3, 4]);
    const first = await firstDiscoveryBacklogWithDistance(st);
    expect(first).toMatchObject({ refreshing: false });
    expect(first.rows).toHaveLength(2);
    expect(first.rows[0]).toMatchObject({ x: 100, y: 0, z: 0, distanceLy: 0 });

    addBody(st, 5);
    const passes = backlogPassesFinished();
    // However fast this PC is, the pass takes more than one slice.
    let clock = 0;
    const slow = vi.spyOn(performance, "now").mockImplementation(() => (clock += 100));
    onTestFinished(() => slow.mockRestore());
    const again = await firstDiscoveryBacklogWithDistance(st);
    expect(again.rows).toHaveLength(2);
    expect(again).toMatchObject({ refreshing: true, computedAt: first.computedAt });
    // Looking whether it is ready costs no rows and starts nothing.
    expect(await firstDiscoveryBacklogWithDistance(st, first.computedAt)).toMatchObject({ refreshing: true, rows: [] });
    await passDone(passes);
    const newer = await firstDiscoveryBacklogWithDistance(st, first.computedAt);
    expect(newer.rows).toHaveLength(3);
    expect(backlogPassesFinished()).toBe(passes + 1);
  });

  it("never shows one commander's list to another", async () => {
    await firstDiscoveryBacklogWithDistance(store([3, 4]));
    const other = store([3], "F2");
    expect(firstDiscoveryBacklogNow(other).rows).toEqual([]);
    expect((await firstDiscoveryBacklogWithDistance(other)).rows).toHaveLength(1);
  });

  it("is there after a restart of the app, from its file", async () => {
    const file = path.join(dir, "list.json");
    keepBacklogIn(file);
    const st = store([3, 4]);
    const made = await firstDiscoveryBacklogSliced(st);
    await vi.waitFor(() => expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ formatVersion: 1, who: "F1" }));

    clearFirstDiscoveryBacklogCache();
    const passes = backlogPassesFinished();
    // A moment later, so the new pass's list would carry another time than the one of before.
    await new Promise((r) => setTimeout(r, 5));
    const at = await firstDiscoveryBacklogWithDistance(st);
    expect(at).toMatchObject({ refreshing: true, computedAt: made.computedAt });
    expect(at.rows).toHaveLength(2);
    await passDone(passes);
  });

  it("is worked out anew when the file cannot be read", async () => {
    const file = path.join(dir, "list.json");
    writeFileSync(file, "{ not json");
    keepBacklogIn(file);
    expect((await firstDiscoveryBacklogWithDistance(store([3]))).rows).toHaveLength(1);
  });
});

/** At start the store is empty and then half full: a list made from it replaced the saved one, with nothing in it. */
describe("while the journals are being read", () => {
  it("waits for them, and shows the list of the last run then", async () => {
    const file = path.join(dir, "list.json");
    keepBacklogIn(file);
    const made = await firstDiscoveryBacklogSliced(store([3, 4]));
    await vi.waitFor(() => readFileSync(file, "utf8"));
    const before = readFileSync(file, "utf8");
    clearFirstDiscoveryBacklogCache();

    let reading = true;
    keepBacklogIn(file, () => reading);
    const st = new GameStateStore();
    const passes = backlogPassesFinished();
    // The map asks at start already.
    expect(firstDiscoveryBacklogNow(st).rows).toEqual([]);
    let shown: Awaited<ReturnType<typeof firstDiscoveryBacklogWithDistance>> | null = null;
    const asked = firstDiscoveryBacklogWithDistance(st).then((l) => (shown = l));
    await new Promise((r) => setTimeout(r, 300));
    expect(shown).toBeNull();
    expect(backlogPassesFinished()).toBe(passes);

    st.commanderFid = "F1";
    st.apply(j({ event: "FSDJump", StarPos: [100, 0, 0] }));
    for (const id of [3, 4]) addBody(st, id);
    reading = false;
    expect(await asked).toMatchObject({ computedAt: made.computedAt, rows: [{ x: 100 }, { x: 100 }] });
    await passDone(passes);
    expect(JSON.parse(before)).toMatchObject({ who: "F1", value: { computedAt: made.computedAt } });
  });

  it("does not keep a list that was being made while the store was emptied and filled again", async () => {
    const st = store([3, 4, 5]);
    const passes = backlogPassesFinished();
    const list = firstDiscoveryBacklogSliced(st);
    st.resetAll();
    st.commanderFid = "F1";
    st.apply(j({ event: "FSDJump", StarPos: [100, 0, 0] }));
    addBody(st, 7);
    expect((await list).rows.map((r) => r.bodyName)).toEqual([`${NAME} 7`]);
    expect(backlogPassesFinished()).toBe(passes + 1);
    expect(firstDiscoveryBacklogNow(st).rows).toHaveLength(1);
  });

  it("does not write a list down before it knows whose it is", async () => {
    const file = path.join(dir, "list.json");
    keepBacklogIn(file);
    await firstDiscoveryBacklogSliced(new GameStateStore());
    await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(file)).toBe(false);
  });
});

/** The galaxy map asks again when a pass has finished: with the game writing, one pass followed the other without end. */
describe("the map's list", () => {
  it("starts no new pass when only the clock of the journal has moved", async () => {
    const st = store([3, 4]);
    await firstDiscoveryBacklogSliced(st);
    const passes = backlogPassesFinished();
    anyLine(st, "2026-05-05T05:10:00Z");
    expect(firstDiscoveryBacklogNow(st).rows).toHaveLength(2);
    expect((await firstDiscoveryBacklogWithDistance(st, "another")).refreshing).toBe(false);
    // Something the rows are made of does start one, and one only while it runs.
    addBody(st, 5);
    firstDiscoveryBacklogNow(st);
    addBody(st, 6);
    firstDiscoveryBacklogNow(st);
    await passDone(passes);
    expect(backlogPassesFinished()).toBe(passes + 1);
    firstDiscoveryBacklogNow(st);
    await passDone(passes + 1);
    expect(firstDiscoveryBacklogNow(st).rows).toHaveLength(4);
  });
});
