/**
 * The bodies packed by system (packedBodies.ts): a body reads the same open or packed, every change the journal makes to
 * it is kept, the short rows of life say what the bodies say, and the journal cache carries them, the older ones too.
 */
import { deserialize, serialize } from "node:v8";
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { decodeJournalMergeCache, encodeBody, encodeJournalMergeCache } from "../src/server/journalMergeCacheEncoding.js";
import type { JournalMergeCachePayload } from "../src/server/journalMergePayload.js";
import type { BodyExoState, JournalLine } from "../src/shared/types.js";

let clock = Date.parse("2026-12-01T10:00:00Z");
const line = (event: string, rest: Record<string, unknown>) =>
  ({ timestamp: `${new Date((clock += 1000)).toISOString().slice(0, 19)}Z`, event, ...rest }) as unknown as JournalLine;
const jump = (addr: number) => line("FSDJump", { StarSystem: `Sys ${addr}`, SystemAddress: addr, StarPos: [addr, 0, 0] });
const scan = (addr: number, id: number, extra: Record<string, unknown> = {}) =>
  line("Scan", {
    ScanType: "Detailed",
    BodyName: `Sys ${addr} ${id}`,
    BodyID: id,
    Parents: [{ Star: 0 }],
    StarSystem: `Sys ${addr}`,
    SystemAddress: addr,
    PlanetClass: "Rocky body",
    Landable: true,
    SurfaceTemperature: 180 + id,
    SurfaceGravity: 3.1,
    Materials: [{ Name: "iron", Percent: 20.5 }],
    AtmosphereComposition: [{ Name: "CarbonDioxide", Percent: 100 }],
    ...extra,
  });
const signals = (addr: number, id: number, n: number) =>
  line("FSSBodySignals", { BodyName: `Sys ${addr} ${id}`, BodyID: id, SystemAddress: addr, Signals: [{ Type: "$SAA_SignalType_Biological;", Count: n }] });
const sample = (addr: number, id: number, ScanType = "Log") =>
  line("ScanOrganic", {
    ScanType,
    Genus: "$Codex_Ent_Bacterial_Genus_Name;",
    Genus_Localised: "Bacterium",
    Species: "$Codex_Ent_Bacterial_01_Name;",
    Species_Localised: "Bacterium Aurasus",
    Variant: "$Codex_Ent_Bacterial_01_G_Name;",
    Variant_Localised: "Bacterium Aurasus - Teal",
    SystemAddress: addr,
    Body: id,
  });

/** More systems than stay open: three bodies each, the second with two signals. */
const MANY = 80;
function flown(): GameStateStore {
  const s = new GameStateStore();
  for (let a = 1; a <= MANY; a++) for (const l of [jump(a), scan(a, 1), scan(a, 2), signals(a, 2, 2), scan(a, 3)]) s.apply(l);
  return s;
}
/** Every other system looked at, so that this one is packed away. */
function putAway(s: GameStateStore, addr: number): void {
  for (let a = 1; a <= MANY; a++) if (a !== addr) s.bodies.inSystem(a);
}
const all = (s: GameStateStore) => [...s.bodies.entries()].sort(([a], [b]) => a.localeCompare(b));
/** What the short rows should say, from the bodies themselves. */
const lifeByHand = (s: GameStateStore) =>
  all(s)
    .map(([, b]) => b)
    .filter((b) => b.biologicalSignals !== null || b.genusHints?.length || b.organicGenusLocks.length || b.confirmedVariants.length)
    .map((b) => ({
      key: b.key,
      systemAddress: b.systemAddress,
      bodyId: b.bodyId,
      biologicalSignals: b.biologicalSignals,
      genusKnown: !!b.genusHints?.length,
      landable: b.scan?.Landable === true,
      organicGenusLocks: b.organicGenusLocks,
      confirmedVariants: b.confirmedVariants,
    }));
const life = (s: GameStateStore) => [...s.bodies.withLife()].sort((a, b) => a.key.localeCompare(b.key));

describe("the packed bodies", () => {
  it("read the same open or packed", () => {
    const s = flown();
    s.apply(jump(5));
    const open = structuredClone(s.bodies.get("5:2")!);
    putAway(s, 5);
    const again = s.bodies.get("5:2")!;
    expect(again).toEqual(open);
    expect(again.scan!.materials).toEqual([{ Name: "iron", Percent: 20.5 }]);
    expect(s.bodies.size).toBe(MANY * 3);
    expect(all(s)).toHaveLength(MANY * 3);
    expect([...s.bodies.keys()].sort()).toEqual(all(s).map(([k]) => k).sort());
    expect([s.bodies.has("5:3"), s.bodies.has("5:9"), s.bodies.has("999:1"), s.bodies.has("nonsense")]).toEqual([true, false, false, false]);
  });

  it("keep what the journal adds to a body packed long ago", () => {
    const s = flown();
    putAway(s, 7);
    for (const l of [
      jump(7),
      line("SAASignalsFound", {
        BodyName: "Sys 7 2",
        BodyID: 2,
        SystemAddress: 7,
        Signals: [{ Type: "$SAA_SignalType_Biological;", Count: 3 }],
        Genuses: [{ Genus: "$Codex_Ent_Bacterial_Genus_Name;", Genus_Localised: "Bacterium" }],
      }),
      line("SAAScanComplete", { BodyName: "Sys 7 2", BodyID: 2, SystemAddress: 7, ProbesUsed: 4, EfficiencyTarget: 6 }),
      sample(7, 2),
    ])
      s.apply(l);
    const now = structuredClone(s.bodies.get("7:2")!);
    expect(now).toMatchObject({ biologicalSignals: 3, dssComplete: true, confirmedVariants: ["Bacterium Aurasus - Teal"] });
    putAway(s, 7);
    expect(s.bodies.get("7:2")).toEqual(now);
    // The same plant again, with the body packed in between: the lock moves on, nothing is added twice.
    s.apply(sample(7, 2, "Analyse"));
    putAway(s, 7);
    expect(s.bodies.get("7:2")!.organicGenusLocks).toMatchObject([{ speciesLocalised: "Bacterium Aurasus", analysed: true }]);
    expect(s.bodies.life("7:2")!.organicGenusLocks).toEqual(s.bodies.get("7:2")!.organicGenusLocks);
  });

  it("say in the short rows what the bodies say, after every change", () => {
    const s = flown();
    expect(life(s)).toHaveLength(MANY);
    expect(life(s)).toEqual(lifeByHand(s));
    s.apply(sample(3, 1));
    s.apply(jump(9));
    s.apply(signals(9, 3, 1));
    s.apply(scan(9, 2, { Landable: false }));
    expect(life(s)).toEqual(lifeByHand(s));
    expect(s.bodies.life("3:1")).toMatchObject({ biologicalSignals: null, landable: true, confirmedVariants: ["Bacterium Aurasus - Teal"] });
    expect(s.bodies.life("9:2")).toMatchObject({ biologicalSignals: 2, landable: false });
    expect(s.bodies.life("9:1")).toBeUndefined();
  });

  it("a row to change is counted as changed, one only read is not", () => {
    const s = flown();
    putAway(s, 4);
    s.bodies.edit("4:1")!.dssComplete = true;
    putAway(s, 4);
    expect(s.bodies.get("4:1")!.dssComplete).toBe(true);
    expect(s.bodies.edit("4:9")).toBeUndefined();
    expect(s.bodies.edit("nonsense")).toBeUndefined();
  });
});

describe("the bodies in the journal cache", () => {
  type File = { enc: number; payload: JournalMergeCachePayload };
  const written = (s: GameStateStore) => encodeJournalMergeCache(s.serializeJournalMergePayload()) as unknown as File;
  function started(file: File): GameStateStore {
    const back = new GameStateStore();
    expect(back.hydrateJournalMergePayload(decodeJournalMergeCache(deserialize(serialize(file)))!)).toBe(true);
    return back;
  }

  it("come back packed, with their short rows, and take changes from there", () => {
    const s = flown();
    s.apply(sample(3, 1));
    const file = written(s);
    expect(file.payload.bodies).toEqual([]);
    const back = started(file);
    expect(back.bodies.size).toBe(MANY * 3);
    expect(life(back)).toEqual(life(s));
    expect(all(back)).toEqual(all(s));
    expect(back.isKnownJournalSystem(3)).toBe(true);
    const more = [jump(3), signals(3, 1, 4)];
    for (const x of [s, back]) for (const l of more) x.apply(structuredClone(l));
    expect(all(started(written(back)))).toEqual(all(s));
  });

  it("are read from the encoding before, as rows", () => {
    const s = flown();
    s.apply(sample(3, 1));
    s.apply(line("MultiSellExplorationData", { Discovered: [{ SystemName: "Sys 3", NumBodies: 3 }], BaseValue: 1000, Bonus: 0, TotalEarnings: 1000 }));
    const rows = all(s).map(([k, b]): [string, BodyExoState] => [k, encodeBody(k, b) as unknown as BodyExoState]);
    const file = written(s);
    const back = started({ enc: 7, payload: { ...file.payload, bodiesPacked: undefined, bodies: rows } });
    expect(all(back)).toEqual(all(s));
    expect(life(back)).toEqual(life(s));
  });

  it("are gone after a reset", () => {
    const back = started(written(flown()));
    back.resetAll();
    expect([back.bodies.size, [...back.bodies.withLife()], back.isKnownJournalSystem(3)]).toEqual([0, [], false]);
  });
});
