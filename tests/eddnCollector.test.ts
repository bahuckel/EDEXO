/**
 * The EDDN watch tab's collector (server/eddn/collector.ts, shared/eddnCollect.ts; owner 2026-12-04: "not to save
 * everything scanned, only specific things with filters, like exobiology above X amount, specific star or planet
 * types, GGGs, helium giants ... first discoveries of a new codex entry ... the point system").
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEddnCollector, type CollectorDeps } from "../src/server/eddn/collector";
import { EddnScorer, SCORE_POINTS } from "../src/server/eddn/collectScoreboard";
import { eddnConditionMet, validateEddnRule } from "../src/shared/eddnCollect";
import type { WatchBody } from "../src/server/eddn/watchBodies";
import type { WatchEvent } from "../src/server/eddn/watchEvents";
import type { EddnEnvelope } from "../src/server/eddn/eddnMessage";

const T0 = Date.parse("2026-12-04T10:00:00Z");
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const SPECIES: Record<string, [string, number]> = {
  $Codex_Ent_Stratum_07_F_Name: ["Stratum Tectonicas", 19_010_800],
  $Codex_Ent_Bacterial_01_A_Name: ["Bacterium Aurasus", 1_000_000],
};

function deps(over: Partial<CollectorDeps> = {}): CollectorDeps {
  return {
    speciesName: (t) => SPECIES[t.replace(/;$/, "")]?.[0] ?? null,
    genusName: (t) => (/Stratum/.test(t) ? "Stratum" : null),
    priceOf: (s) => Object.values(SPECIES).find(([n]) => n === s)?.[1] ?? null,
    codexName: (t) => (/Stratum_07_F/.test(t) ? "Stratum Tectonicas - Emerald" : /Green_Sudarsky/.test(t) ? "Green Gas Giant" : null),
    regionName: (t) => (/_18;?$/.test(t) ? "Inner Orion Spur" : null),
    plantNewInRegion: () => true,
    here: () => ({ x: 0, y: 0, z: 0 }),
    bubble: new Set(["1111"]),
    now: () => T0,
    ...over,
  };
}

function body(over: Partial<WatchBody> & { bodyId: number }): WatchBody {
  const systemId64 = over.systemId64 ?? "9999";
  return {
    key: `${systemId64}:${over.bodyId}`,
    systemId64,
    system: "Far Away",
    body: `Far Away ${over.bodyId}`,
    pos: { x: 1000, y: 0, z: 0 },
    scan: null,
    discovered: null,
    mapped: null,
    footfall: null,
    bio: null,
    geo: null,
    genuses: [],
    species: [],
    firstAt: "2026-12-04T10:00:00Z",
    lastAt: "2026-12-04T10:00:00Z",
    software: "EDMC",
    heardAt: T0,
    ...over,
  };
}

const codex = (over: Partial<Extract<WatchEvent, { kind: "codex" }>>): Extract<WatchEvent, { kind: "codex" }> =>
  ({
    kind: "codex",
    systemId64: "9999",
    system: "Far Away",
    pos: { x: 1000, y: 0, z: 0 },
    bodyId: 3,
    body: "Far Away 3",
    token: "$Codex_Ent_Stratum_07_F_Name;",
    name: "stratum 07 f",
    entryId: null,
    category: "$Codex_Category_Biology;",
    region: "$Codex_RegionName_18;",
    at: "2026-12-04T10:00:00Z",
    software: "EDMC",
    ...over,
  }) as Extract<WatchEvent, { kind: "codex" }>;

describe("the rules", () => {
  it("never matches an unknown value, and ignores case, spaces and hyphens", () => {
    expect(eddnConditionMet({ field: "bioValue", op: "gte", value: "1" }, { bioValue: null })).toBe(false);
    expect(eddnConditionMet({ field: "planetClass", op: "eq", value: "earth-like body" }, { planetClass: "Earthlike body" })).toBe(true);
    expect(eddnConditionMet({ field: "starType", op: "in", value: "W, AeBe" }, { starType: "AeBe" })).toBe(true);
    expect(eddnConditionMet({ field: "species", op: "contains", value: "tectonicas" }, { species: ["Stratum Tectonicas"] })).toBe(true);
  });

  it("refuses a rule with no name, an unknown field, an operator the field does not take, or a missing number", () => {
    expect(validateEddnRule({ name: "", conditions: [{ field: "bioValue", op: "gt", value: "1" }] })).toEqual({ error: "A rule needs a name." });
    expect("error" in validateEddnRule({ name: "x", conditions: [{ field: "nope", op: "eq", value: "1" }] })).toBe(true);
    expect("error" in validateEddnRule({ name: "x", conditions: [{ field: "landable", op: "gt", value: "1" }] })).toBe(true);
    expect("error" in validateEddnRule({ name: "x", conditions: [{ field: "bioValue", op: "gt", value: "lots" }] })).toBe(true);
    const ok = validateEddnRule({ name: "x", action: "drop", notify: true, conditions: [{ field: "inBubble", op: "isTrue" }] });
    expect("rule" in ok && ok.rule.notify).toBe(false);
  });
});

describe("the collector", () => {
  it("keeps a helium gas giant (and rings the bell), and leaves a plain rock waiting", () => {
    const rung: string[] = [];
    const c = createEddnCollector(deps({ notify: (r, k) => rung.push(`${r.id}:${k.body.key}`) }));
    c.onBody(body({ bodyId: 1, scan: { planetClass: "Helium gas giant", massEM: 300, radius: 7e7 } }));
    c.onBody(body({ bodyId: 2, scan: { planetClass: "Rocky body", landable: true } }));
    const s = c.status();
    expect(s.kept).toBe(1);
    expect(s.pending).toBe(1);
    expect(rung).toEqual(["helium:9999:1"]);
    expect(c.bodies({}).rows[0]!.rules).toEqual(["Helium gas giants"]);
  });

  it("values confirmed species, five times while the first footfall is free outside the Bubble, and keeps above 20 million", () => {
    const c = createEddnCollector(deps());
    // 19.0 M: under the line while someone has walked there...
    c.onBody(body({ bodyId: 3, footfall: true, species: ["$Codex_Ent_Stratum_07_F_Name;"] }));
    expect(c.status().kept).toBe(0);
    // ... and 95 M with the first footfall still free.
    c.onBody(body({ bodyId: 4, footfall: false, species: ["$Codex_Ent_Stratum_07_F_Name;"] }));
    const kept = c.bodies({}).rows;
    expect(kept.map((r) => r.key)).toEqual(["9999:4"]);
    expect(kept[0]!.values.bioValue).toBe(19_010_800 * 5);
    // In the Bubble the bonus is not paid.
    c.onBody(body({ bodyId: 5, systemId64: "1111", footfall: false, species: ["$Codex_Ent_Stratum_07_F_Name;"] }));
    expect(c.status().kept).toBe(1);
  });

  it("checks drop rules first", () => {
    const c = createEddnCollector(deps());
    expect("rule" in c.putRule({ name: "No Bubble", action: "drop", conditions: [{ field: "inBubble", op: "isTrue" }] })).toBe(true);
    c.onBody(body({ bodyId: 1, systemId64: "1111", scan: { planetClass: "Helium gas giant" } }));
    const s = c.status();
    expect(s.kept).toBe(0);
    expect(s.droppedByRule).toBe(1);
  });

  it("asks the waiting bodies again when a rule is added or changed", () => {
    const c = createEddnCollector(deps());
    c.onBody(body({ bodyId: 7, scan: { planetClass: "Icy body", landable: true } }));
    expect(c.status().kept).toBe(0);
    const t = c.testRule({ name: "Icy", conditions: [{ field: "planetClass", op: "eq", value: "Icy body" }] });
    expect("pending" in t && t.pending).toBe(1);
    c.putRule({ name: "Icy", conditions: [{ field: "planetClass", op: "eq", value: "Icy body" }] });
    expect(c.status().kept).toBe(1);
  });

  it("keeps a body whose codex entry is a plant new in its region, marks the first only, and fills the ledger", () => {
    const c = createEddnCollector(deps());
    c.onCodex(codex({}));
    c.onCodex(codex({ systemId64: "8888", body: "Other 3", system: "Other" }));
    const ledger = c.codex({});
    expect(ledger.total).toBe(2);
    expect(ledger.rows.filter((r) => r.newInRegion)).toHaveLength(1);
    // A filter that hides everything still says how big the whole ledger is ("Empty list" removes all of it).
    expect(c.codex({ text: "no such plant" })).toMatchObject({ total: 0, all: 2 });
    expect(c.bodies({ text: "no such body" })).toMatchObject({ total: 0, all: 1 });
    expect(ledger.rows[0]!.region).toBe("Inner Orion Spur");
    const kept = c.bodies({}).rows;
    expect(kept.map((r) => r.key)).toEqual(["9999:3"]);
    expect(kept[0]!.rules).toContain("Codex entries new in their region");
    expect(kept[0]!.values.species).toEqual(["Stratum Tectonicas"]);
  });

  it("empties the kept list and the codex ledger on request, and an entry heard again is not new again (owner 2026-12-08)", () => {
    const c = createEddnCollector(deps());
    c.onCodex(codex({}));
    c.onCodex(codex({ systemId64: "8888", body: "Other 3", system: "Other" }));
    expect(c.status().kept).toBe(1);
    expect(c.clearBodies()).toBe(1);
    expect(c.bodies({}).total).toBe(0);
    expect(c.clearCodex()).toBe(2);
    expect(c.codex({}).total).toBe(0);
    // The same plant heard again in the same region: back on the list, but what was first heard there is remembered.
    c.onCodex(codex({ systemId64: "7777", body: "Third 3", system: "Third" }));
    expect(c.codex({}).total).toBe(1);
    expect(c.codex({ newOnly: true }).total).toBe(0);
    expect(c.status().kept).toBe(0);
    expect(c.clearBodies()).toBe(0);
  });

  it("a body he removed is not kept again when another scan of it comes in (review 2026-12-10)", () => {
    const c = createEddnCollector(deps());
    c.putRule({ name: "Icy", conditions: [{ field: "planetClass", op: "eq", value: "Icy body" }] });
    c.onBody(body({ bodyId: 7, scan: { planetClass: "Icy body", landable: true } }));
    c.onBody(body({ bodyId: 8, scan: { planetClass: "Icy body", landable: true } }));
    expect(c.status().kept).toBe(2);
    const [one] = c.bodies({}).rows.map((r) => r.key);
    expect(c.deleteBody(one!)).toBe(true);
    expect(c.clearBodies()).toBe(1);
    c.onBody(body({ bodyId: 7, scan: { planetClass: "Icy body", landable: true } }));
    c.onBody(body({ bodyId: 8, scan: { planetClass: "Icy body", landable: true } }));
    expect(c.status().kept).toBe(0);
    // A body never removed still comes in.
    c.onBody(body({ bodyId: 9, scan: { planetClass: "Icy body", landable: true } }));
    expect(c.status().kept).toBe(1);
  });

  it("does not call a plant new when the codex data already has it there", () => {
    const c = createEddnCollector(deps({ plantNewInRegion: () => false }));
    c.onCodex(codex({}));
    expect(c.codex({ newOnly: true }).total).toBe(0);
    expect(c.status().kept).toBe(0);
  });

  it("never calls a star or planet type new in its region, even beside an old upload (owner 2026-12-04)", () => {
    // His report: "F star · codex entry new in region, Colonia". EDDN rows carry the upload's own time, so an old
    // replayed upload made the ledger look a week old on its first day; and nothing says where stars have been seen.
    const c = createEddnCollector(deps());
    c.onCodex(codex({ token: "$Codex_Ent_Green_Sudarsky_Name;", name: "green sudarsky", category: "$Codex_Category_StellarBodies;", at: "2026-06-18T10:00:00Z" }));
    c.onCodex(codex({ token: "$Codex_Ent_F_Type_Name;", name: "f type", category: "$Codex_Category_StellarBodies;", bodyId: 0, body: "Far Away" }));
    expect(c.codex({}).total).toBe(2);
    expect(c.codex({ newOnly: true }).total).toBe(0);
    expect(c.status().kept).toBe(0);
  });

  it("clears the false star and planet marks of an older file, and drops a body kept only for them", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-collect-"));
    dirs.push(dir);
    const filePath = path.join(dir, "edexo-eddn-collector.json");
    const star = { token: "$Codex_Ent_F_Type_Name;", name: "F Type Star", biology: false, region: "Inner Orion Spur", newInRegion: true, at: "2026-12-04T10:00:00Z" };
    const plant = { token: "$Codex_Ent_Stratum_07_F_Name;", name: "Stratum Tectonicas - Emerald", biology: true, region: "Inner Orion Spur", newInRegion: true, at: "2026-12-04T10:00:00Z" };
    const k = (bodyId: number, codexHits: unknown[], rules: string[]) => ({ body: body({ bodyId }), codex: codexHits, rules, keptAt: "2026-12-04T10:00:00Z", updates: 1, distanceLy: null });
    writeFileSync(
      filePath,
      JSON.stringify({
        formatVersion: 1,
        kept: [k(1, [star], ["codex-new"]), k(2, [star], ["codex-new", "helium"]), k(3, [star, plant], ["codex-new"])],
        codexRows: [
          { token: star.token, name: star.name, category: "$Codex_Category_StellarBodies;", region: star.region, systemId64: "9999", system: "Far Away", body: "Far Away", firstAt: star.at, lastAt: star.at, count: 1, newInRegion: true },
          { token: plant.token, name: plant.name, category: "$Codex_Category_Biology;", region: plant.region, systemId64: "9999", system: "Far Away", body: "Far Away 3", firstAt: plant.at, lastAt: plant.at, count: 1, newInRegion: true },
        ],
      }),
    );
    const c = createEddnCollector(deps({ filePath }));
    // Only the plant's mark stays.
    expect(c.codex({ newOnly: true }).rows.map((r) => r.token)).toEqual([plant.token]);
    // 1: kept only for the star, dropped. 2: still a helium giant, kept without the codex rule. 3: the plant keeps it.
    expect(c.bodies({}).rows.map((r) => r.key).sort()).toEqual(["9999:2", "9999:3"]);
    expect(c.body("9999:2")!.rules).toEqual(["Helium gas giants"]);
    expect(c.body("9999:2")!.values.codexNewInRegion).toBe(false);
    expect(c.body("9999:3")!.values.codexNewInRegion).toBe(true);
  });

  it("updates a kept body with later news", () => {
    const c = createEddnCollector(deps());
    c.onBody(body({ bodyId: 1, scan: { planetClass: "Helium gas giant" } }));
    c.onBody(body({ bodyId: 1, scan: { planetClass: "Helium gas giant" }, bio: 2, lastAt: "2026-12-04T10:05:00Z" }));
    const s = c.status();
    expect(s.kept).toBe(1);
    expect(s.recent[0]!.kind).toBe("updated");
    expect(c.body("9999:1")!.values.bioSignals).toBe(2);
  });

  it("keeps rules, kept bodies, the ledger and the scores across a restart", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-collect-"));
    dirs.push(dir);
    const filePath = path.join(dir, "edexo-eddn-collector.json");
    const a = createEddnCollector(deps({ filePath }));
    a.putRule({ name: "Icy", conditions: [{ field: "planetClass", op: "eq", value: "Icy body" }] });
    a.onBody(body({ bodyId: 1, scan: { planetClass: "Helium gas giant" } }));
    a.onCodex(codex({}));
    a.flush();
    const b = createEddnCollector(deps({ filePath }));
    expect(b.rules().some((r) => r.name === "Icy")).toBe(true);
    expect(b.status().kept).toBe(2);
    expect(b.codex({}).total).toBe(1);
    // The first of an entry in a region is remembered: the same entry there is not new again.
    b.onCodex(codex({ systemId64: "7777", body: "X 3", system: "X" }));
    expect(b.codex({ newOnly: true }).total).toBe(1);
  });

  it("sorts kept bodies and the codex ledger by any column, both ways (owner 2026-12-04)", () => {
    const c = createEddnCollector(deps());
    c.onBody(body({ bodyId: 1, scan: { planetClass: "Helium gas giant" }, pos: { x: 50, y: 0, z: 0 } }));
    c.onBody(body({ bodyId: 2, scan: { planetClass: "Helium gas giant" }, pos: { x: 10, y: 0, z: 0 } }));
    c.onBody(body({ bodyId: 3, scan: { planetClass: "Helium gas giant" }, pos: null }));
    const keys = (sort: string, dir?: 1 | -1) => c.bodies({ sort, dir }).rows.map((r) => r.key.split(":")[1]);
    // Nearest first by default, the unknown distance last either way.
    expect(keys("distanceFromYouLy")).toEqual(["2", "1", "3"]);
    expect(keys("distanceFromYouLy", -1)).toEqual(["1", "2", "3"]);
    expect(keys("body", 1)).toEqual(["1", "2", "3"]);
    expect(keys("body", -1)).toEqual(["3", "2", "1"]);
    c.onCodex(codex({ systemId64: "1", system: "B", body: "B 3", at: "2026-12-04T10:01:00Z" }));
    c.onCodex(codex({ systemId64: "2", system: "A", body: "A 3", at: "2026-12-04T10:02:00Z" }));
    c.onCodex(codex({ systemId64: "2", system: "A", body: "A 3", at: "2026-12-04T10:03:00Z" }));
    const places = (sort?: string, dir?: 1 | -1) => c.codex({ sort, dir }).rows.map((r) => r.body);
    expect(places()).toEqual(["A 3", "B 3"]);
    expect(places("place", 1)).toEqual(["A 3", "B 3"]);
    expect(places("count", -1)).toEqual(["A 3", "B 3"]);
    expect(places("count", 1)).toEqual(["B 3", "A 3"]);
  });

  it("moves and deletes rules", () => {
    const c = createEddnCollector(deps());
    const first = c.rules()[0]!.id;
    expect(c.moveRule(first, -1)).toBe(false);
    expect(c.moveRule(first, 1)).toBe(true);
    expect(c.rules()[1]!.id).toBe(first);
    expect(c.deleteRule(first)).toBe(true);
    expect(c.rules().some((r) => r.id === first)).toBe(false);
  });
});

describe("the scoreboard", () => {
  const env = (schema: string, message: Record<string, unknown>, uploader = "u1", software = "EDMC [Windows]"): EddnEnvelope =>
    ({ $schemaRef: `https://eddn.edcd.io/schemas/${schema}`, header: { uploaderID: uploader, softwareName: software }, message }) as unknown as EddnEnvelope;

  it("scores honks, scans, maps and organic scans outside the Bubble, nothing inside, per app", () => {
    const s = new EddnScorer(new Set(["1111"]), () => T0);
    s.ingest(env("fssdiscoveryscan/1", { SystemAddress: 9999 }));
    s.ingest(env("journal/1", { event: "Scan", ScanType: "Detailed", SystemAddress: 9999, BodyID: 0, StarType: "K", DistanceFromArrivalLS: 0, WasDiscovered: false }));
    s.ingest(env("journal/1", { event: "Scan", ScanType: "Detailed", SystemAddress: 9999, BodyID: 3, WasDiscovered: true, WasMapped: false, WasFootfalled: false }));
    s.ingest(env("journal/1", { event: "SAASignalsFound", SystemAddress: 9999, BodyID: 3 }));
    s.ingest(env("scanorganic/1", { ScanType: "Log", SystemAddress: 9999, Body: 3, Species: "$Codex_Ent_Stratum_07_Name;" }));
    s.ingest(env("journal/1", { event: "Scan", ScanType: "Detailed", SystemAddress: 1111, BodyID: 2, WasDiscovered: false }, "u2"));
    const rows = s.table(1);
    expect(rows).toHaveLength(1);
    const want = SCORE_POINTS.honkNew + SCORE_POINTS.scanNew + SCORE_POINTS.scan + SCORE_POINTS.dssNew + SCORE_POINTS.organicLogFootfall;
    // Two ids (u1, u2): two commanders for up to 3 minutes each = 0.1 commander-hours.
    expect(rows[0]).toMatchObject({ app: "EDMC", commanderHours: 0.1, points: want, bubble: 1 });
    expect(rows[0]!.perHour).toBe(Math.round(want / 0.1));
  });

  it("pairs across EDDN's 3-minute ids: a first map, the footfall bonus and the third organic scan (owner 2026-12-12)", () => {
    const s = new EddnScorer(new Set(), () => T0);
    // The body scanned under one id, mapped and sampled under later ones (EDDN renews the id every 3 minutes).
    s.ingest(env("journal/1", { event: "Scan", ScanType: "Detailed", SystemAddress: 9999, BodyID: 3, WasDiscovered: true, WasMapped: false, WasFootfalled: false }, "a"));
    s.ingest(env("journal/1", { event: "SAASignalsFound", SystemAddress: 9999, BodyID: 3 }, "b"));
    s.ingest(env("scanorganic/1", { ScanType: "Log", SystemAddress: 9999, Body: 3, Species: "$Codex_Ent_Stratum_07_Name;" }, "c"));
    s.ingest(env("scanorganic/1", { ScanType: "Sample", SystemAddress: 9999, Body: 3, Species: "$Codex_Ent_Stratum_07_Name;" }, "d"));
    s.ingest(env("scanorganic/1", { ScanType: "Sample", SystemAddress: 9999, Body: 3, Species: "$Codex_Ent_Stratum_07_Name;" }, "e"));
    const want = SCORE_POINTS.scan + SCORE_POINTS.dssNew + SCORE_POINTS.organicLogFootfall + SCORE_POINTS.organicAnalyseFootfall;
    const row = s.table(1)[0]!;
    expect(row.points).toBe(want);
    expect(row.footfallShare).toBe(1);
    // A honk whose arrival-star scan came under another id is still paired.
    s.ingest(env("fssdiscoveryscan/1", { SystemAddress: 5555 }, "f"));
    s.ingest(env("journal/1", { event: "Scan", ScanType: "AutoScan", SystemAddress: 5555, BodyID: 0, StarType: "G", DistanceFromArrivalLS: 0, WasDiscovered: false }, "g"));
    expect(s.table(1)[0]!.points).toBe(want + SCORE_POINTS.honkNew);
  });

  it("counts each id once, and reads an old file's one row per uploader as ids per app and day", () => {
    const s = new EddnScorer(new Set(), () => T0);
    for (let i = 0; i < 3; i++) s.ingest(env("journal/1", { event: "Scan", ScanType: "Detailed", SystemAddress: 9999, BodyID: i, WasDiscovered: true }, "same"));
    s.ingest(env("journal/1", { event: "Scan", ScanType: "Detailed", SystemAddress: 9999, BodyID: 9, WasDiscovered: true }, "other"));
    expect(s.rollups().ids).toEqual([{ day: "2026-12-04", app: "EDMC", ids: 2 }]);
    expect(s.rollups()).not.toHaveProperty("uploaders");
    const old = new EddnScorer(new Set(), () => T0);
    old.restore({
      daily: [{ day: "2026-12-04", app: "EDMC", category: "scan", events: 40, points: 40 }],
      uploaders: Array.from({ length: 20 }, (_, i) => ({ day: "2026-12-04", app: "EDMC", uploader: `u${i}`, events: 2, points: 2 })),
    });
    // 20 ids = 1 commander-hour.
    expect(old.table(1)[0]).toMatchObject({ commanderHours: 1, points: 40, perHour: 40 });
    expect(old.rollups().ids).toEqual([{ day: "2026-12-04", app: "EDMC", ids: 20 }]);
  });
});

describe("a green gas giant's codex entry reaches the giant (its BodyID is the ship's body)", () => {
  const green = (at: string) =>
    codex({ bodyId: 0, body: "Far Away", token: "$Codex_Ent_Green_Sudarsky_Class_II_Name;", name: "green sudarsky class ii", category: "$Codex_Category_StellarBodies;", at });
  const giant = (bodyId: number, at: string, planetClass = "Sudarsky class II gas giant") =>
    body({ bodyId, scan: { planetClass, surfaceTemperature: 200, massEM: 300, radius: 7e7 }, discovered: false, firstAt: at, lastAt: at, scanAts: [at] });
  /** A collector on a clock the test moves; `settle()` lets the decision's wait pass and runs the minute tick. */
  const make = () => {
    let now = T0;
    const c = createEddnCollector(deps({ now: () => now }));
    return {
      c,
      settle: (ms = 11_000) => {
        now += ms;
        c.tick();
      },
    };
  };

  it("codex first, then the giant scanned in the same second: kept as green once the wait has passed", () => {
    const { c, settle } = make();
    c.onCodex(green("2026-12-04T10:00:00Z"));
    c.onBody(giant(7, "2026-12-04T10:00:00Z"));
    expect(c.body("9999:7")).toBeNull();
    settle();
    expect(c.body("9999:7")?.values.greenGasGiant).toBe(true);
    expect(c.body("9999:7")?.rules).toContain("Green gas giants");
  });

  it("the giant first, then its codex entry", () => {
    const { c, settle } = make();
    c.onBody(giant(7, "2026-12-04T10:00:01Z"));
    c.onCodex(green("2026-12-04T10:00:00Z"));
    settle();
    expect(c.body("9999:7")?.values.greenGasGiant).toBe(true);
  });

  it("the giant of the very second wins over a sibling a second off that arrived first", () => {
    const { c, settle } = make();
    c.onBody(giant(6, "2026-12-04T09:59:59Z"));
    c.onCodex(green("2026-12-04T10:00:00Z"));
    c.onBody(giant(7, "2026-12-04T10:00:00Z"));
    settle();
    expect(c.body("9999:7")?.values.greenGasGiant).toBe(true);
    expect(c.body("9999:6")).toBeNull();
  });

  it("not another class, not a giant scanned minutes apart, not a tie between two in either order", () => {
    const { c, settle } = make();
    c.onBody(giant(5, "2026-12-04T10:00:00Z", "Sudarsky class III gas giant"));
    c.onBody(giant(6, "2026-12-04T09:55:00Z"));
    c.onCodex(green("2026-12-04T10:00:00Z"));
    settle();
    expect(c.body("9999:5")).toBeNull();
    expect(c.body("9999:6")).toBeNull();
    for (const codexFirst of [true, false]) {
      const t = make();
      if (codexFirst) t.c.onCodex(green("2026-12-04T10:00:00Z"));
      t.c.onBody(giant(8, "2026-12-04T10:00:00Z"));
      t.c.onBody(giant(9, "2026-12-04T10:00:00Z"));
      if (!codexFirst) t.c.onCodex(green("2026-12-04T10:00:00Z"));
      t.settle();
      expect(t.c.body("9999:8")).toBeNull();
      expect(t.c.body("9999:9")).toBeNull();
    }
  });

  it("an entry waits at most ten minutes for its giant", () => {
    const { c, settle } = make();
    c.onCodex(green("2026-12-04T10:00:00Z"));
    settle(11 * 60_000);
    c.onBody(giant(7, "2026-12-04T10:00:00Z"));
    settle();
    expect(c.body("9999:7")).toBeNull();
  });
});

describe("the CSV export", () => {
  it("gets its rows in pages of thousands", () => {
    const c = createEddnCollector(deps());
    for (let i = 0; i < 700; i++) c.onCodex(codex({ systemId64: String(20_000 + i), body: `Far Away ${i}`, system: `Far Away ${i}` }));
    const page = c.codex({ size: 5000 });
    expect(page.rows).toHaveLength(700);
    expect(c.codex({ size: 1e9 }).rows).toHaveLength(700);
  });
});
