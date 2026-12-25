/**
 * More candidate genera than FSS signals: who gets them (takeoverPower.ts). Their chances add up to the signals, and a
 * genus under 0.2 % goes to the unlikely list.
 */
import { describe, expect, it } from "vitest";
import { loadSpeciesDatabase } from "../src/server/snapshot.js";
import { getProjectRoot } from "../src/server/paths.js";
import { matchDatabaseToScan } from "../src/server/matchSpecies.js";
import { genusFactsFor, rankCandidates } from "../src/server/candidatePipeline.js";
import { explainChances } from "../src/server/chanceWhy.js";
import { chancesForSignals } from "../src/server/takeoverPower.js";
import type { BodyExoState, OrganicGenusLock, PlanetScan, SpeciesDatabase, SpeciesMatch, SpeciesMatchContext } from "../src/shared/types.js";

const root = getProjectRoot();
const db = loadSpeciesDatabase() as unknown as SpeciesDatabase;
const store = {
  systemPositions: new Map(),
  remoteSystems: new Map(),
  explorationScansRevision: 0,
  soldScansInSystem: () => [],
  liveScansInSystem: () => [],
} as never;

const scanOf = (over: Partial<PlanetScan>) =>
  ({
    BodyName: "Test 2",
    BodyID: 2,
    StarSystem: "Test",
    SystemAddress: 44484807099,
    PlanetClass: "High metal content body",
    Atmosphere: "thin carbon dioxide atmosphere",
    AtmosphereType: "CarbonDioxide",
    atmosphereComposition: [{ Name: "CarbonDioxide", Percent: 100 }],
    Volcanism: "",
    MassEM: 0.05,
    radius: 2350000,
    SurfaceGravity: 3.6,
    SurfaceTemperature: 230,
    SurfacePressure: 4000,
    Landable: true,
    SemiMajorAxis: 38020766377,
    distanceFromArrivalLs: 126,
    ...over,
  }) as unknown as PlanetScan;
const ROCKY = scanOf({
  PlanetClass: "Rocky body",
  AtmosphereType: "Ammonia",
  Atmosphere: "thin ammonia atmosphere",
  atmosphereComposition: [{ Name: "Ammonia", Percent: 100 }],
  SurfaceTemperature: 170,
  SurfaceGravity: 1.2,
  SurfacePressure: 150,
  MassEM: 0.004,
  radius: 1100000,
} as never);

function run(scan: PlanetScan, signals: number, opts: { locks?: OrganicGenusLock[]; twinHints?: BodyExoState["siblingGenusHints"] } = {}) {
  const b = {
    key: "k",
    bodyName: "Test 2",
    bodyId: 2,
    systemAddress: 44484807099,
    starSystem: "Test",
    biologicalSignals: signals,
    genusHints: null,
    siblingGenusHints: opts.twinHints ?? null,
    dssComplete: false,
    scan,
    organicGenusLocks: opts.locks ?? [],
    confirmedVariants: [],
    updatedAt: "",
  } as unknown as BodyExoState;
  const ctx = {
    parentStarType: "K",
    systemMainStarClass: "K",
    hostStarClasses: ["K"],
    distanceFromArrivalLs: 126,
    orbitsAStar: true,
    parentKind: "Star",
    systemBodyListComplete: true,
    surfacePressureAtm: (scan.SurfacePressure ?? 0) / 101325,
  } as unknown as SpeciesMatchContext;
  const inputs = { scan, rec: null, ctx, journalHost: null };
  const matches = matchDatabaseToScan(db, scan, null, b.organicGenusLocks, { matchContext: ctx, biologicalSignals: signals })
    .matches as SpeciesMatch[];
  rankCandidates(matches, b, inputs, store, db, root);
  const genera = new Map<string, number>();
  for (const m of matches) {
    if (!m.unlikely) genera.set(m.entry.genus, (genera.get(m.entry.genus) ?? 0) + (m.presenceProbabilityPercent ?? 0));
  }
  explainChances(matches, b, inputs, root, { splitGenera: new Set(), splitInputs: null, genusFacts: genusFactsFor(b, inputs, store, root) });
  const lines = (genus: string, kind: string) =>
    matches.find((m) => m.entry.genus === genus && !m.unlikely)?.chanceWhy?.filter((l) => l.kind === kind).map((l) => l.label);
  const why = (genus: string) => lines(genus, "calibration");
  return { matches, genera, why, lines, total: [...genera.values()].reduce((a, p) => a + p, 0) };
}

describe("chances for a number of signals", () => {
  it("add up to the signals, and keep the order of the strengths", () => {
    for (const n of [1, 2, 3, 4]) {
      const p = chancesForSignals([2, 1, 0, -1, -3], n);
      expect(p.reduce((a, x) => a + x, 0)).toBeCloseTo(n, 9);
      expect([...p].sort((x, y) => y - x)).toEqual(p);
      expect(p.every((x) => x > 0 && x <= 1)).toBe(true);
    }
  });

  it("moves every genus by the same step in log-odds", () => {
    const strengths = [Math.log(4), 0, -1];
    const steps = chancesForSignals(strengths, 1).map((p, i) => Math.log(p / (1 - p)) - strengths[i]!);
    expect(steps[1]).toBeCloseTo(steps[0]!, 6);
    expect(steps[2]).toBeCloseTo(steps[0]!, 6);
    expect(chancesForSignals([Math.log(4), 0], 1)[0]).toBeCloseTo(2 / 3, 6);
  });

  it("is certain with a signal for everyone, nothing with none, and stays finite on extreme strengths", () => {
    expect(chancesForSignals([1, 2], 2)).toEqual([1, 1]);
    expect(chancesForSignals([1, 2], 3)).toEqual([1, 1]);
    expect(chancesForSignals([1, 2], 0)).toEqual([0, 0]);
    const p = chancesForSignals([900, 0, -900], 1);
    expect(p[0]).toBeCloseTo(1, 6);
    expect(p.every(Number.isFinite)).toBe(true);
  });
});

describe("more candidates than signals", () => {
  it("gives a one-signal HMC with thin CO2 at 230 K mostly to Bacterium, as the DSS lists do (Stratum 14-16 %)", () => {
    const { genera, total } = run(scanOf({}), 1);
    expect([...genera.keys()].sort()).toEqual(expect.arrayContaining(["Bacterium", "Stratum"]));
    expect(genera.get("Stratum")).toBeGreaterThan(8);
    expect(genera.get("Stratum")).toBeLessThan(25);
    expect(genera.get("Bacterium")).toBeGreaterThan(70);
    // The 1 % minimum per row can add a little.
    expect(total).toBeGreaterThan(97);
    expect(total).toBeLessThan(106);
  });

  it("adds up to the signals on a body with many rivals", () => {
    for (const n of [2, 3, 4, 5]) {
      const { genera, total } = run(ROCKY, n);
      expect(genera.size).toBeGreaterThan(n);
      expect(Math.abs(total - n * 100)).toBeLessThan(8);
    }
  });

  it("keeps every row left in the list at 1 % or more", () => {
    for (const [scan, n] of [[scanOf({}), 1], [ROCKY, 2], [ROCKY, 4]] as const) {
      for (const m of run(scan, n).matches) if (!m.unlikely) expect(m.presenceProbabilityPercent).toBeGreaterThanOrEqual(1);
    }
  });

  it("leaves a CO2-rich HMC with Stratum alone", () => {
    const { genera } = run(
      scanOf({ AtmosphereType: "CarbonDioxideRich", Atmosphere: "thin carbon dioxide rich atmosphere", SurfaceTemperature: 190 } as never),
      1,
    );
    expect([...genera.keys()]).toEqual(["Stratum"]);
    expect(genera.get("Stratum")).toBeGreaterThan(99);
  });
});

describe("a genus the model puts under 0.2 %", () => {
  /** Rocky, thin CO2, 170 K: the DSS lists have Tubus on almost none of these with one signal. */
  const NO_TUBUS = scanOf({
    PlanetClass: "Rocky body",
    SurfaceTemperature: 170,
    SurfaceGravity: 1.5,
    SurfacePressure: 1500,
    MassEM: 0.004,
    radius: 1100000,
  } as never);
  const folded = (r: ReturnType<typeof run>) =>
    r.matches.filter((m) => m.unlikely && m.unlikelyReasons?.some((w) => w.detail.includes("has under 0.2 % here")));

  it("goes to the unlikely list with every species of it, and says why", () => {
    const r = run(NO_TUBUS, 1);
    expect(r.genera.has("Tubus")).toBe(false);
    expect(folded(r).length).toBeGreaterThan(1);
    for (const m of folded(r)) {
      expect(m.entry.genus).toBe("Tubus");
      expect(m.presenceProbabilityPercent).toBeLessThanOrEqual(0.2);
    }
    // The rivals named are the ones in the list.
    expect(r.why("Bacterium")![0]).toMatch(new RegExp(`^${r.genera.size} genera compete for 1 signal`));
  });

  it("stays when the DSS of a twin moon named it", () => {
    const r = run(NO_TUBUS, 1, { twinHints: [{ Genus: "$Codex_Ent_Tubus_Genus_Name;", Genus_Localised: "Tubus" }] });
    expect(r.genera.has("Tubus")).toBe(true);
    expect(folded(r)).toEqual([]);
  });

  it("never leaves fewer genera than signals", () => {
    for (const scan of [NO_TUBUS, ROCKY]) for (const n of [1, 2, 3, 4, 5]) expect(run(scan, n).genera.size).toBeGreaterThanOrEqual(n);
  });

  it("does not fold the rivals of a body whose signals are all sampled", () => {
    const lock: OrganicGenusLock = {
      genusSymbol: "$Codex_Ent_Bacterial_Genus_Name;",
      genusLocalised: "Bacterium",
      speciesSymbol: "$Codex_Ent_Bacterial_06_Name;",
      speciesLocalised: "Bacterium Alcyoneum",
      variantLocalised: "",
    };
    expect(folded(run(NO_TUBUS, 1, { locks: [lock] }))).toEqual([]);
  });
});

describe("a signal for every candidate", () => {
  it("is certain, and says so", () => {
    const { genera, why } = run(scanOf({}), 2);
    expect(genera.size).toBe(2);
    for (const p of genera.values()) expect(p).toBeGreaterThan(98);
    expect(why("Stratum")).toEqual(["2 genera for 2 signals: with a signal for every candidate, each one is here"]);
  });
});

describe("why this chance", () => {
  it("names the race", () => {
    expect(run(scanOf({}), 1).why("Stratum")).toEqual([
      expect.stringMatching(/^2 genera compete for 1 signal: against these rivals Stratum gets one \d+ % of the time, \d+ % without/),
    ]);
  });
});

describe("what on the body speaks for a genus", () => {
  const onTheBody = (l: string) => /^(temperature|gravity|pressure|no volcanism|the gases|its star|orbit|rock,|\d)/.test(l);

  it("is named while genera compete, and not once every one is certain", () => {
    expect(run(scanOf({ SurfaceTemperature: 178 }), 1).lines("Stratum", "genus")!.some(onTheBody)).toBe(true);
    expect(run(scanOf({ SurfaceTemperature: 178 }), 2).lines("Stratum", "genus")!.some(onTheBody)).toBe(false);
  });
});

describe("a plant sampled before the DSS", () => {
  it("takes its signal, so its rivals share the ones left", () => {
    const lock: OrganicGenusLock = {
      genusSymbol: "$Codex_Ent_Bacterial_Genus_Name;",
      genusLocalised: "Bacterium",
      speciesSymbol: "$Codex_Ent_Bacterial_06_Name;",
      speciesLocalised: "Bacterium Alcyoneum",
      variantLocalised: "",
    };
    const { genera, matches } = run(ROCKY, 3, { locks: [lock] });
    const rivals = [...genera].filter(([k]) => k !== "Bacterium").reduce((a, [, p]) => a + p, 0);
    expect(matches.some((m) => m.entry.genus === "Bacterium" && !m.unlikely)).toBe(true);
    expect(Math.abs(rivals - 200)).toBeLessThan(8);
  });
});

describe("a plant sampled here", () => {
  const stratum: OrganicGenusLock = {
    genusSymbol: "$Codex_Ent_Stratum_Genus_Name;",
    genusLocalised: "Stratum",
    speciesSymbol: "$Codex_Ent_Stratum_02_Name;",
    speciesLocalised: "Stratum Paleas",
    variantLocalised: "",
  };
  const paleas = (r: ReturnType<typeof run>) => r.matches.find((m) => m.entry.displayName === "Stratum paleas")!;

  it("reads 100 %, says so in its [?], and keeps what the app gave it before", () => {
    const r = run(ROCKY, 3, { locks: [stratum] });
    const m = paleas(r);
    expect(m.presenceProbabilityPercent).toBe(100);
    expect(m.chanceBeforeSample).toBeGreaterThan(0);
    expect(m.chanceBeforeSample).toBeLessThan(100);
    expect(r.why("Stratum")).toEqual([expect.stringMatching(/^you sampled it on this body; without that the app gives it \d+(\.\d)? %$/)]);
  });

  it("leaves a plant copied from a sibling moon as a prediction", () => {
    const m = paleas(run(ROCKY, 3, { locks: [{ ...stratum, fromSibling: true } as OrganicGenusLock] }));
    expect(m.presenceProbabilityPercent).toBeLessThan(100);
    expect(m.chanceBeforeSample).toBeUndefined();
  });
});
