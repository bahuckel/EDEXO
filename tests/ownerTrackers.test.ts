/**
 * The owner's research trackers (owner 2026-12-05, docs/plan-1.4.5.md §4l: "Only in my .exe, not shipping to others"):
 * the gate (a flag file in the app's root, or EDEXO_OWNER_TOOLS=1), the body count tracker's predictors against the
 * honk, and the materials tracker's rows by metallicity.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resetOwnerToolsGate, OWNER_TOOLS_FLAG, ownerToolsOn } from "../src/server/ownerTools.js";
import { bodyTrackCsv, bodyTrackReport, bodyTrackRows, materialsBodies, materialsCsv, materialsReport, resetOwnerTrackers, warmOwnerReadings } from "../src/server/ownerTrackers.js";
import { honksInJournal, journalHonks } from "../src/server/ownerHonks.js";
import { bodyTrackGroup, missBands, predictionError, toCsv, type BodyTrackRow } from "../src/shared/ownerTrackers.js";
import { fileMetalOf, loadMetalTable } from "../src/server/boxelMetal.js";
import { metalRowOf } from "../src/shared/metallicity.js";

const root = path.join(__dirname, "..");

describe("the gate", () => {
  const env = process.env.EDEXO_OWNER_TOOLS;
  afterEach(() => {
    if (env == null) delete process.env.EDEXO_OWNER_TOOLS;
    else process.env.EDEXO_OWNER_TOOLS = env;
    resetOwnerToolsGate();
  });

  it("is off in a root without the flag, on with it or with the environment", () => {
    delete process.env.EDEXO_OWNER_TOOLS;
    const dir = mkdtempSync(path.join(os.tmpdir(), "edexo-owner-"));
    expect(ownerToolsOn(dir)).toBe(false);
    const flagged = mkdtempSync(path.join(os.tmpdir(), "edexo-owner-"));
    writeFileSync(path.join(flagged, OWNER_TOOLS_FLAG), "on");
    expect(ownerToolsOn(flagged)).toBe(true);
    process.env.EDEXO_OWNER_TOOLS = "1";
    expect(ownerToolsOn(dir)).toBe(true);
  });
});

describe("the error sums", () => {
  it("mean miss and bias, predicted minus real", () => {
    expect(predictionError([[10, 8], [4, 8]])).toEqual({ n: 2, miss: 3, bias: -1 });
    expect(predictionError([])).toEqual({ n: 0, miss: 0, bias: 0 });
  });

  const row = (real: number, shown: number, whole: boolean, planets: number | null, share: number | null): BodyTrackRow => ({
    system: "S",
    id64: String(real),
    boxel: "B",
    code: "d",
    visitedAt: null,
    real,
    scanned: real,
    whole,
    planets,
    gasGiant: null,
    star: null,
    metal: null,
    pred: { dice: shown + 1, star: shown, metal: shown, shown },
    planetShare: share,
  });

  it("a group's planets-or-none check counts systems scanned whole only", () => {
    const g = bodyTrackGroup("d", [row(10, 9, true, 8, 0.7), row(1, 3, true, 0, 0.6), row(5, 5, false, null, 0.7)]);
    expect(g.err.shown).toEqual({ n: 3, miss: 1, bias: 0.33 });
    expect(g.err.dice.bias).toBe(1.33);
    expect(g.planets).toEqual({ n: 2, predicted: 0.65, real: 0.5 });
  });

  it("miss bands by the shown prediction", () => {
    expect(missBands([row(10, 9, true, 1, 1), row(1, 9, true, 1, 1), row(40, 9, true, 1, 1)]).map((b) => b.n)).toEqual([1, 0, 1, 0, 1]);
  });

  it("CSV quotes what needs it", () => {
    expect(toCsv(["a", "b"], [["x,y", 1], [null, 'say "hi"']])).toBe('a,b\n"x,y",1\n,"say ""hi"""\n');
  });
});

describe("the trackers on his systems", () => {
  // A d boxel of the shipped file, its system 0, scanned whole: a K star, a gas giant with helium and 10 icy bodies.
  const t = loadMetalTable(root)!;
  const part = t.codes.get(3)!;
  let base = 0;
  for (let i = 0; i < part.keys.length && !base; i++) {
    const m = fileMetalOf(t, 3, part.keys[i]!);
    if (m && metalRowOf("d", m.factor)) base = part.keys[i]!;
  }
  const recs = [
    { bodyId: 0, bodyName: "Test AB-C d1-0", bodyType: "Star", starType: "K", distanceFromArrivalLs: 0 },
    {
      bodyId: 1,
      bodyName: "Test AB-C d1-0 1",
      bodyType: "Planet",
      planetClass: "Sudarsky class I gas giant",
      atmosphereComposition: [
        { Name: "Hydrogen", Percent: 73 },
        { Name: "Helium", Percent: 27 },
      ],
    },
    ...Array.from({ length: 10 }, (_, i) => ({
      bodyId: 2 + i,
      bodyName: `Test AB-C d1-0 ${2 + i}`,
      bodyType: "Planet",
      planetClass: "Icy body",
      landable: i < 2,
      composition: { Ice: 0.7, Rock: 0.2, Metal: 0.1 },
      materials: i < 2 ? [{ Name: "Iron", Percent: 20 }, { Name: "Nickel", Percent: 15 }] : undefined,
    })),
  ];
  const store = {
    visitedSystems: new Map([[base, "Test AB-C d1-0"]]),
    systemVisitedAt: new Map([[base, "2026-12-05T10:00:00Z"]]),
    systemStarClass: new Map([[base, "K"]]),
    fssDiscoveryScanBySystem: new Map([[base, { bodyCount: 12 }]]),
    liveScansInSystem: () => recs,
    soldScansInSystem: () => [],
    bodiesOfSystem: () => [],
  } as never;

  it("the body tracker judges each predictor against the honk", () => {
    const rows = bodyTrackRows(store, root);
    expect(rows).toHaveLength(1);
    const r = rows[0]!;
    expect(r).toMatchObject({ system: "Test AB-C d1-0", code: "d", real: 12, whole: true, planets: 11, gasGiant: true, star: "K" });
    expect(r.metal?.from).toBe("eddn");
    // Alone in its boxel: nothing sharpens it, so "shown" is the metallicity step.
    expect(r.pred.shown).toBe(r.pred.metal);
    expect(r.pred.dice).toBeGreaterThan(0);
    const rep = bodyTrackReport(store, root);
    expect(rep.systems).toBe(1);
    expect(rep.byCode.map((g) => g.key)).toEqual(["d"]);
    expect(rep.all.planets).toMatchObject({ n: 1, real: 1 });
    expect(bodyTrackCsv(rows).split("\n")[0]).toContain("pred_shown");
  });

  it("a system with no discovery scan is left out", () => {
    resetOwnerTrackers();
    const none = { ...(store as object), fssDiscoveryScanBySystem: new Map() } as never;
    expect(bodyTrackRows(none, root)).toEqual([]);
  });

  it("reads his boxels ahead in slices, and the report uses those readings", async () => {
    resetOwnerTrackers();
    await warmOwnerReadings(store, 0);
    expect(bodyTrackReport(store, root).metalMs).toBeLessThan(50);
  });

  it("a sold system's honk comes from the journals (the store forgets it on a sale)", () => {
    const sold = { ...(store as object), fssDiscoveryScanBySystem: new Map() } as never;
    const rows = bodyTrackRows(sold, root, new Map([[base, 12]]));
    expect(rows.map((r) => [r.real, r.whole])).toEqual([[12, true]]);
  });

  it("the materials tracker groups planets by level and class", () => {
    const bodies = materialsBodies(store, root);
    expect(bodies).toHaveLength(11);
    const gg = bodies.find((b) => /gas giant/.test(b.cls))!;
    expect(gg.helium).toBe(27);
    const icy = bodies.find((b) => b.landable)!;
    expect(icy).toMatchObject({ ice: 0.7, rock: 0.2, metal: 0.1, materials: { iron: 20, nickel: 15 } });
    const rep = materialsReport(store, root);
    expect(rep).toMatchObject({ systems: 1, bodies: 11 });
    const cell = rep.levels[0]!.cells.find((c) => c.cls === "Icy body")!;
    expect(cell).toMatchObject({ n: 10, ice: 0.7, materials: [{ name: "iron", pct: 20, n: 2 }, { name: "nickel", pct: 15, n: 2 }] });
    expect(materialsCsv(bodies)).toContain("iron:20 nickel:15");
  });
});

describe("the journals' discovery scans", () => {
  it("reads every FSSDiscoveryScan line, the last one per system winning", async () => {
    const text = [
      '{ "timestamp":"2026-12-05T10:00:00Z", "event":"FSDJump", "SystemAddress":1 }',
      '{ "timestamp":"2026-12-05T10:01:00Z", "event":"FSSDiscoveryScan", "Progress":0.5, "BodyCount":7, "NonBodyCount":2, "SystemName":"A", "SystemAddress":1 }',
      '{ "timestamp":"2026-12-05T10:02:00Z", "event":"FSSDiscoveryScan", "Progress":1, "BodyCount":0, "NonBodyCount":0, "SystemName":"B", "SystemAddress":2 }',
      '{ "timestamp":"2026-12-05T10:03:00Z", "event":"FSSDiscoveryScan", "Prog',
    ].join("\r\n");
    expect(honksInJournal(text)).toEqual([[1, 7]]);
    const dir = mkdtempSync(path.join(os.tmpdir(), "edexo-honks-"));
    writeFileSync(path.join(dir, "Journal.2026-12-04T100000.01.log"), text);
    writeFileSync(path.join(dir, "Journal.2026-12-05T100000.01.log"), '{ "event":"FSSDiscoveryScan", "BodyCount":9, "SystemAddress":1 }\n');
    writeFileSync(path.join(dir, "Status.json"), '{ "event":"FSSDiscoveryScan", "BodyCount":99, "SystemAddress":1 }');
    expect([...(await journalHonks(dir))]).toEqual([[1, 9]]);
  });
});
