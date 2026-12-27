/**
 * The record of what the app believed, before the game corrected it.
 *
 * The outlier log answers "did we miss it". This has to answer "why was it on the list, and should
 * it have been higher" — which means it has to hold the list from *before* the answer arrived. The
 * traps are all about timing: scoring the list after `ScanOrganic` would say the app is always
 * right, and writing a stage on every snapshot recompute would bury the narrowings in noise.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BodyExoState, SpeciesMatch } from "../src/shared/types.js";
import type { SurfaceMark } from "../src/server/surfaceMarksFile.js";

// The file is resolved from the user data directory. Point it at a temp file so a test run never
// reads or writes the commander's real record — the same guard the outlier log's tests use.
let tmp: string;
let auditPath: string;
vi.mock("../src/server/paths.js", async () => {
  const actual = await vi.importActual<typeof import("../src/server/paths.js")>("../src/server/paths.js");
  return { ...actual, resolvePredictionAuditPath: () => auditPath };
});

const {
  recordPredictionForBody,
  predictionRecords,
  finalisePredictionsForSystem,
  enablePredictionAudit,
  resetPredictionAuditForTests,
  flushPredictionAudit,
} = await import("../src/server/predictionAuditLog.js");

const db = { species: [] } as unknown as Parameters<typeof recordPredictionForBody>[0]["db"];

function body(extra: Partial<BodyExoState> = {}): BodyExoState {
  return {
    key: "42:7",
    bodyName: "Test Sector AB-C d1-2 B 4",
    bodyId: 7,
    systemAddress: 42,
    starSystem: "Test Sector AB-C d1-2",
    biologicalSignals: 3,
    genusHints: null,
    dssComplete: false,
    scan: { PlanetClass: "Rocky body", SurfaceTemperature: 164.15 },
    organicGenusLocks: [],
    confirmedVariants: [],
    updatedAt: "2026-09-13T10:00:00Z",
    ...extra,
  } as BodyExoState;
}

const m = (id: string, genus: string, pct: number, unlikely = false) =>
  ({
    entry: { id, genus, displayName: id.replace("_", " ") },
    presenceProbabilityPercent: pct,
    ...(unlikely ? { unlikely: true } : {}),
  }) as unknown as SpeciesMatch;

const hint = (g: string) => ({ Genus: g, Genus_Localised: g }) as never;

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "edexo-predictions-"));
  auditPath = path.join(tmp, "edexo-predictions.json");
  resetPredictionAuditForTests();
  enablePredictionAudit();
});

afterEach(() => {
  resetPredictionAuditForTests();
  rmSync(tmp, { recursive: true, force: true });
});

describe("at shutdown", () => {
  it("a pending save is written at once by the flush (code review 2026-10-10, A4)", () => {
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    expect(existsSync(auditPath)).toBe(false);
    flushPredictionAudit();
    expect(JSON.parse(readFileSync(auditPath, "utf8")).records).toHaveLength(1);
  });
});

describe("recording the narrowing", () => {
  it("writes one stage for the first offer", () => {
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    const rec = predictionRecords()[0]!;
    expect(rec.stages).toHaveLength(1);
    expect(rec.stages[0]!.stage).toBe("fss");
    expect(rec.stages[0]!.offered[0]!.speciesId).toBe("frutexa_acus");
  });

  it("records the app's own number for a sampled plant, not the 100 % it is shown with", () => {
    recordPredictionForBody({
      body: body(),
      matches: [{ ...m("frutexa_acus", "Frutexa", 100), chanceBeforeSample: 12 } as SpeciesMatch, m("tussock_cultro", "Tussock", 30)],
      db,
    });
    const offered = predictionRecords()[0]!.stages[0]!.offered;
    expect(offered.map((o) => [o.speciesId, o.rank, o.percent])).toEqual([
      ["tussock_cultro", 1, 30],
      ["frutexa_acus", 2, 12],
    ]);
  });

  it("does not write a stage when nothing changed", () => {
    // The snapshot rebuilds constantly. An audit file that logged every rebuild would be useless.
    const matches = [m("frutexa_acus", "Frutexa", 40)];
    recordPredictionForBody({ body: body(), matches, db });
    recordPredictionForBody({ body: body(), matches, db });
    recordPredictionForBody({ body: body(), matches, db });
    expect(predictionRecords()[0]!.stages).toHaveLength(1);
  });

  it("brings the chances up to date on the same list until the first sample", () => {
    const at = (pct: number, extra: Partial<BodyExoState> = {}) =>
      recordPredictionForBody({ body: body(extra), matches: [m("frutexa_acus", "Frutexa", pct)], db });
    at(55);
    at(85, { biologicalSignals: 4 });
    const { stages } = predictionRecords()[0]!;
    expect(stages).toHaveLength(1);
    expect(stages[0]).toMatchObject({ biologicalSignals: 4, dropped: [], offered: [{ percent: 85, rank: 1 }] });
    // From the first sample on, the list before it stays as it was.
    const sampled = { biologicalSignals: 4, organicGenusLocks: [{ genusLocalised: "Frutexa", speciesLocalised: "Frutexa Acus" }] as never };
    at(99, sampled);
    at(98, sampled);
    expect(predictionRecords()[0]!.stages.map((s) => [s.stage, s.offered[0]!.percent])).toEqual([["fss", 85], ["organic", 99]]);
  });

  it("takes a second confirmed species though the list stays the same, each judged by the list before the first sample", () => {
    const two = { species: [["a_x", "Aleoida", "Aleoida Xa"], ["b_y", "Bacterium", "Bacterium Yb"]].map(([id, genus, displayName]) => ({ id, genus, genusDataDir: genus!.toLowerCase(), displayName })) } as never;
    const list = (a: number, b: number) => [m("a_x", "Aleoida", a), m("b_y", "Bacterium", b)];
    const lock = (genus: string, species: string) => ({ genusLocalised: genus, genusSymbol: "", speciesLocalised: species, speciesSymbol: "", variantLocalised: "" });
    const first = lock("Aleoida", "Aleoida Xa");
    const at = (matches: SpeciesMatch[], locks: object[] = []) =>
      recordPredictionForBody({ body: body({ biologicalSignals: 2, organicGenusLocks: locks as never }), matches, db: two });
    at(list(60, 40));
    at(list(99, 41), [first]);
    at(list(99, 98), [first, lock("Bacterium", "Bacterium Yb")]);
    const rec = predictionRecords()[0]!;
    expect(rec.truth).toEqual(["a_x", "b_y"]);
    expect(rec.stages.map((s) => s.stage)).toEqual(["fss", "organic"]);
    expect(rec.outcomes.map((o) => [o.speciesId, o.percent, o.verdict])).toEqual([["a_x", 60, "top"], ["b_y", 40, "shown"]]);
  });

  it("scores nothing when the body was first met with its sample", () => {
    const one = { species: [{ id: "a_x", genus: "Aleoida", genusDataDir: "aleoida", displayName: "Aleoida Xa" }] } as never;
    const locks = [{ genusLocalised: "Aleoida", genusSymbol: "", speciesLocalised: "Aleoida Xa", speciesSymbol: "", variantLocalised: "" }] as never;
    recordPredictionForBody({ body: body({ organicGenusLocks: locks }), matches: [m("a_x", "Aleoida", 99), m("b_y", "Bacterium", 40)], db: one });
    recordPredictionForBody({ body: body({ organicGenusLocks: locks }), matches: [m("a_x", "Aleoida", 99)], db: one });
    expect(predictionRecords()[0]!).toMatchObject({ truth: ["a_x"], outcomes: [], unscored: expect.stringContaining("first seen after the scan") });
  });

  it("names what the DSS dropped", () => {
    recordPredictionForBody({
      body: body(),
      matches: [m("frutexa_acus", "Frutexa", 40), m("tussock_cultro", "Tussock", 30)],
      db,
    });
    recordPredictionForBody({
      body: body({ dssComplete: true, genusHints: [hint("Frutexa")] }),
      matches: [m("frutexa_acus", "Frutexa", 90)],
      db,
    });
    const stages = predictionRecords()[0]!.stages;
    expect(stages).toHaveLength(2);
    expect(stages[1]!.stage).toBe("dss");
    expect(stages[1]!.dropped).toEqual(["tussock_cultro"]);
  });

  it("records a genus the game named and the app had nothing for", () => {
    // The app being wrong while saying nothing — a miss the game volunteers before anyone lands.
    recordPredictionForBody({
      body: body({ dssComplete: true, genusHints: [hint("Frutexa"), hint("Osseus")] }),
      matches: [m("frutexa_acus", "Frutexa", 90)],
      db,
    });
    expect(predictionRecords()[0]!.stages[0]!.unofferedGenera).toEqual(["Osseus"]);
  });

  it("keeps the demoted tier, marked as demoted", () => {
    recordPredictionForBody({
      body: body(),
      matches: [m("frutexa_acus", "Frutexa", 40), m("osseus_pumice", "Osseus", 2, true)],
      db,
    });
    const offered = predictionRecords()[0]!.stages[0]!.offered;
    expect(offered.find((o) => o.speciesId === "osseus_pumice")).toMatchObject({
      unlikely: true,
      rank: null,
    });
  });

  it("ignores a body with no biology and nothing confirmed", () => {
    recordPredictionForBody({ body: body({ biologicalSignals: 0 }), matches: [], db });
    expect(predictionRecords()).toHaveLength(0);
  });
});

describe("closing a record", () => {
  it("attaches the conditions at each plant when the commander leaves", () => {
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    const marks: SurfaceMark[] = [
      {
        bodyKey: "42:7",
        bodyNameNorm: "test sector ab-c d1-2 b 4",
        latDeg: 1,
        lonDeg: 2,
        label: "Frutexa Acus",
        atIso: "2026-09-13T10:05:00Z",
        temperatureK: 168.2,
        gravityG: 0.27,
      },
    ];
    expect(finalisePredictionsForSystem(42, marks)).toBe(1);
    const rec = predictionRecords()[0]!;
    expect(rec.final).toBe(true);
    expect(rec.conditions).toEqual([
      { atIso: "2026-09-13T10:05:00Z", label: "Frutexa Acus", temperatureK: 168.2, gravityG: 0.27 },
    ]);
  });

  it("leaves other systems' records open", () => {
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    expect(finalisePredictionsForSystem(999, [])).toBe(0);
    expect(predictionRecords()[0]!.final).toBe(false);
  });

  it("does not read the log to close a system when nothing was recorded this session (audit 2026-10-22)", () => {
    // Last session's open record for system 42, on disk.
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    flushPredictionAudit();
    resetPredictionAuditForTests();
    enablePredictionAudit();
    // A jump out of 42 with nothing recorded since the start: no load, so nothing closed.
    expect(finalisePredictionsForSystem(42, [])).toBe(0);
    expect(JSON.parse(readFileSync(auditPath, "utf8")).records[0].final).toBe(false);
    // Once something is recorded the log is in memory, and the next jump out closes it as before.
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    expect(finalisePredictionsForSystem(42, [])).toBe(1);
  });

  it("closes a body with no marks, with an empty list rather than nothing", () => {
    // No marks means the app was not running on foot there. That is a fact about the record, and
    // null would read as "not closed yet".
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    finalisePredictionsForSystem(42, []);
    expect(predictionRecords()[0]!.conditions).toEqual([]);
  });
});

/**
 * Why a candidate was hidden, not just that it was.
 *
 * The commander's question about `Lysooch TT-A c29-1 4` — "it was there at 2.6 %, why could I not see
 * it?" — could not be answered from the file, and rebuilding the body offline did not reproduce the
 * demotion, because the gates depend on context a reconstruction does not have. Recorded at the time
 * it is a lookup.
 */
describe("the reason a candidate was demoted", () => {
  const demoted = (id: string, reasons: { field: string; detail: string; soft?: boolean }[]) =>
    ({
      entry: { id, genus: "Bacterium", displayName: id.replace("_", " ") },
      presenceProbabilityPercent: 2.6,
      unlikely: true,
      unlikelyReasons: reasons,
    }) as unknown as SpeciesMatch;

  it("records the matcher's own reasons against the hidden candidate", () => {
    recordPredictionForBody({
      body: body(),
      matches: [
        m("stratum_tectonicas", "Stratum", 97.4),
        demoted("bacterium_aurasus", [
          { field: "PlanetClass", detail: "High metal content body", soft: true },
        ]),
      ],
      db,
    });
    const offered = predictionRecords()[0]!.stages[0]!.offered;
    const aurasus = offered.find((o) => o.speciesId === "bacterium_aurasus")!;
    expect(aurasus.unlikely).toBe(true);
    expect(aurasus.blockedBy).toEqual([
      { field: "PlanetClass", detail: "High metal content body", soft: true },
    ]);
  });

  it("leaves the list empty for a candidate that was shown", () => {
    recordPredictionForBody({ body: body(), matches: [m("stratum_tectonicas", "Stratum", 97.4)], db });
    expect(predictionRecords()[0]!.stages[0]!.offered[0]!.blockedBy).toEqual([]);
  });

  it("writes a new stage when only the reason changed", () => {
    // The same names in the same order with a different reason is a different answer, and it is the
    // change this file exists to catch.
    const shown = m("stratum_tectonicas", "Stratum", 97.4);
    recordPredictionForBody({
      body: body(),
      matches: [shown, demoted("bacterium_aurasus", [{ field: "PlanetClass", detail: "x", soft: true }])],
      db,
    });
    recordPredictionForBody({
      body: body(),
      matches: [shown, demoted("bacterium_aurasus", [{ field: "StarType", detail: "y", soft: true }])],
      db,
    });
    expect(predictionRecords()[0]!.stages).toHaveLength(2);
  });

  it("reads back a record written before the field existed", () => {
    // Old files are on disk right now; a missing `blockedBy` must not throw.
    const rec = predictionRecords();
    expect(rec).toHaveLength(0);
    recordPredictionForBody({ body: body(), matches: [m("stratum_tectonicas", "Stratum", 97.4)], db });
    const stage = predictionRecords()[0]!.stages[0]!;
    delete (stage.offered[0] as { blockedBy?: unknown }).blockedBy;
    expect(() =>
      recordPredictionForBody({ body: body(), matches: [m("stratum_tectonicas", "Stratum", 97.4)], db }),
    ).not.toThrow();
  });
});

/**
 * Partial failures: the right genus, the wrong species within it.
 *
 * The owner's case — three species of one genus offered and the one actually growing is not the one
 * at the top of them. Across the whole list that reads as `shown` at rank four, which says almost
 * nothing: the genera above it stopped being candidates the moment the DSS named one. Within the
 * genus it is the only question left.
 */
describe("how the confirmed species did inside its own genus", () => {
  const lock = { genus: "Bacterium", genusLocalised: "Bacterium", speciesLocalised: "Bacterium cerbrus" };
  const withTruth = () =>
    body({
      organicGenusLocks: [lock] as never,
      genusHints: [hint("Bacterium")],
      dssComplete: true,
    });
  const dbWith = {
    species: [
      { id: "bacterium_cerbrus", genus: "Bacterium", displayName: "Bacterium cerbrus" },
      { id: "bacterium_aurasus", genus: "Bacterium", displayName: "Bacterium aurasus" },
      { id: "bacterium_acies", genus: "Bacterium", displayName: "Bacterium acies" },
      { id: "stratum_tectonicas", genus: "Stratum", displayName: "Stratum tectonicas" },
    ],
  } as unknown as Parameters<typeof recordPredictionForBody>[0]["db"];

  /** Offer the whole list first, so there is a previous stage to score the truth against. */
  const offerThenConfirm = (matches: SpeciesMatch[]) => {
    recordPredictionForBody({ body: body(), matches, db: dbWith });
    recordPredictionForBody({ body: withTruth(), matches: matches.slice(0, 1), db: dbWith });
    return predictionRecords()[0]!.outcomes[0]!;
  };

  it("says which species of the genus outranked the one that was there", () => {
    const out = offerThenConfirm([
      m("stratum_tectonicas", "Stratum", 60),
      m("bacterium_aurasus", "Bacterium", 25),
      m("bacterium_cerbrus", "Bacterium", 10),
      m("bacterium_acies", "Bacterium", 5),
    ]);
    expect(out.speciesId).toBe("bacterium_cerbrus");
    // Fourth across the whole list, but second of the three Bacterium — which is the real miss.
    expect(out.rank).toBe(3);
    expect(out.genusRank).toBe(2);
    expect(out.genusCandidates).toBe(3);
    expect(out.beatenBy).toBe("bacterium aurasus");
  });

  it("calls it right within the genus even when other genera outranked the group", () => {
    const out = offerThenConfirm([
      m("stratum_tectonicas", "Stratum", 80),
      m("bacterium_cerbrus", "Bacterium", 12),
      m("bacterium_aurasus", "Bacterium", 8),
    ]);
    expect(out.verdict).toBe("shown");
    expect(out.genusRank).toBe(1);
    expect(out.beatenBy).toBeNull();
  });

  it("places a demoted species among its own kind, where it has no overall rank", () => {
    const out = offerThenConfirm([
      m("bacterium_aurasus", "Bacterium", 90),
      m("bacterium_cerbrus", "Bacterium", 2, true),
    ]);
    expect(out.verdict).toBe("unlikelyOnly");
    expect(out.rank).toBeNull();
    expect(out.genusRank).toBe(2);
    expect(out.beatenBy).toBe("bacterium aurasus");
  });

  it("leaves the genus figures empty for a species that was never offered", () => {
    const out = offerThenConfirm([m("stratum_tectonicas", "Stratum", 100)]);
    expect(out.verdict).toBe("absent");
    expect(out.genusRank).toBeNull();
    expect(out.genusCandidates).toBe(0);
  });
});

/*
  2026-10-09: probe scripts ran the snapshot code against his live profile, and the log — on by
  default, open records immune to the cap, an unreadable file silently replaced — grew to 528 MB of
  probe bodies and evicted his own finished records.
*/
describe("guarding the commander's file", () => {
  it("writes nothing until the app switches it on", async () => {
    enablePredictionAudit(false);
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    expect(predictionRecords()).toHaveLength(0);
    expect(finalisePredictionsForSystem(42, [])).toBe(0);
    const { existsSync } = await import("node:fs");
    expect(existsSync(auditPath)).toBe(false);
  });

  it("sets an unreadable file aside instead of overwriting it", async () => {
    const { writeFileSync, readdirSync } = await import("node:fs");
    writeFileSync(auditPath, "{ not json");
    resetPredictionAuditForTests();
    enablePredictionAudit();
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    expect(readdirSync(tmp).some((f) => f.startsWith("edexo-predictions.json.unreadable-"))).toBe(true);
  });

  it("lets a week-old open record go before a finished one stays over the cap", () => {
    const old = "2026-08-01T00:00:00.000Z";
    for (let i = 0; i < 2001; i++) {
      recordPredictionForBody({
        body: body({ key: `${1000 + i}:1`, systemAddress: 1000 + i, bodyId: 1 }),
        matches: [m("frutexa_acus", "Frutexa", 40)],
        db,
        now: old,
      });
    }
    // 2,001 open records, none finished, all untouched for weeks: the cap applies to them now.
    expect(predictionRecords().length).toBeLessThanOrEqual(2000);
  });
});

describe("how the file is written (discuss item 21)", () => {
  const changes = () => `${auditPath}.changes.jsonl`;
  afterEach(() => vi.useRealTimers());

  it("appends a change instead of rewriting the file, and folds it in at shutdown, compact", () => {
    vi.useFakeTimers();
    recordPredictionForBody({ body: body(), matches: [m("frutexa_acus", "Frutexa", 40)], db });
    vi.advanceTimersByTime(2000);
    expect(existsSync(auditPath)).toBe(false);
    const lines = readFileSync(changes(), "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).bodyKey).toBe("42:7");
    flushPredictionAudit();
    expect(existsSync(changes())).toBe(false);
    const text = readFileSync(auditPath, "utf8");
    expect(text.startsWith('{"formatVersion":2')).toBe(true);
    expect(JSON.parse(text).records).toHaveLength(1);
  });

  it("keeps each reason text once in the file and gives it back whole on the next start (review 2026-11-07 §4.1)", () => {
    const why = (detail: string) => [{ field: "Atmosphere", detail, soft: true }];
    const hidden = (id: string, detail: string) =>
      ({ entry: { id, genus: "Bacterium", displayName: id }, presenceProbabilityPercent: 1, unlikely: true, unlikelyReasons: why(detail) }) as unknown as SpeciesMatch;
    const matches = [hidden("bacterium_a", "Codex lists Ammonia; got Argon."), hidden("bacterium_b", "Codex lists Ammonia; got Argon."), hidden("bacterium_c", "other")];
    recordPredictionForBody({ body: body(), matches, db });
    recordPredictionForBody({ body: body({ key: "42:8" }), matches, db });
    const before = JSON.stringify(predictionRecords());
    flushPredictionAudit();
    const file = JSON.parse(readFileSync(auditPath, "utf8"));
    expect(file.details).toEqual(["Codex lists Ammonia; got Argon.", "other"]);
    expect(file.records[1].stages[0].offered[1].blockedBy).toEqual([{ field: "Atmosphere", d: 0, soft: true }]);
    resetPredictionAuditForTests();
    expect(JSON.stringify(predictionRecords())).toBe(before);
  });

  it("rewrites a format 1 file as format 2 on first read, every reason text kept", async () => {
    const { writeFileSync } = await import("node:fs");
    const offer = { speciesId: "bacterium_a", name: "bacterium_a", genus: "Bacterium", rank: null, percent: 1, unlikely: true, blockedBy: [{ field: "PlanetClass", detail: "Codex lists Rocky body", soft: true }] };
    const rec = { bodyKey: "42:7", bodyName: "b", stages: [{ stage: "fss", at: "2026-10-01T00:00:00Z", offered: [offer], dropped: [] }], truth: [], outcomes: [], final: true, updatedAt: "2026-10-01T00:00:00Z" };
    writeFileSync(auditPath, JSON.stringify({ formatVersion: 1, records: [rec] }));
    resetPredictionAuditForTests();
    expect(predictionRecords()[0]!.stages[0]!.offered[0]!.blockedBy).toEqual(offer.blockedBy);
    const file = JSON.parse(readFileSync(auditPath, "utf8"));
    expect(file.formatVersion).toBe(2);
    expect(file.details).toEqual(["Codex lists Rocky body"]);
    resetPredictionAuditForTests();
    expect(predictionRecords()[0]).toEqual(rec);
  });

  it("reads the changes after the file on the next start, the last line for a body winning", async () => {
    const { writeFileSync } = await import("node:fs");
    const rec = (n: number) => ({ bodyKey: "42:7", bodyName: `v${n}`, stages: [], truth: [], outcomes: [], final: false, updatedAt: "2026-10-23T00:00:00Z" });
    writeFileSync(auditPath, JSON.stringify({ formatVersion: 1, records: [rec(1)] }));
    writeFileSync(changes(), `${JSON.stringify(rec(2))}\n${JSON.stringify(rec(3))}\n{"torn`);
    resetPredictionAuditForTests();
    enablePredictionAudit();
    expect(predictionRecords().map((r) => r.bodyName)).toEqual(["v3"]);
    // Folded in at once: one compact file, no changes left.
    expect(existsSync(changes())).toBe(false);
    expect(JSON.parse(readFileSync(auditPath, "utf8")).records[0].bodyName).toBe("v3");
  });

  it("removes a changes file holding only a torn line, so the next append is not glued onto it (review 2026-10-24)", async () => {
    const { writeFileSync } = await import("node:fs");
    const rec = (n: number) => ({ bodyKey: "42:7", bodyName: `v${n}`, stages: [], truth: [], outcomes: [], final: false, updatedAt: "2026-10-23T00:00:00Z" });
    writeFileSync(auditPath, JSON.stringify({ formatVersion: 1, records: [rec(1)] }));
    writeFileSync(changes(), `{"torn`);
    resetPredictionAuditForTests();
    enablePredictionAudit();
    expect(predictionRecords().map((r) => r.bodyName)).toEqual(["v1"]);
    expect(existsSync(changes())).toBe(false);
  });

  it("compacts a pretty file from an older build the first time it is read, keeping every record", async () => {
    const { writeFileSync, statSync } = await import("node:fs");
    const records = Array.from({ length: 20 }, (_, i) => ({ bodyKey: `1:${i}`, bodyName: `b${i}`, stages: [], truth: [], outcomes: [], final: true, updatedAt: "2026-10-01T00:00:00Z" }));
    writeFileSync(auditPath, `${JSON.stringify({ formatVersion: 1, records }, null, 2)}\n`);
    const before = statSync(auditPath).size;
    resetPredictionAuditForTests();
    enablePredictionAudit();
    expect(predictionRecords()).toHaveLength(20);
    expect(statSync(auditPath).size).toBeLessThan(before * 0.75);
    expect(JSON.parse(readFileSync(auditPath, "utf8")).records).toHaveLength(20);
  });
});
