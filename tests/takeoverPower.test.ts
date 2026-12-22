/**
 * More candidate genera than FSS signals: who gets them (takeoverPower.ts). The rows shown stay as they were, their
 * chances add up to the signals, and Bacterium counts as a rival with its switch off too.
 */
import { describe, expect, it } from "vitest";
import { loadSpeciesDatabase } from "../src/server/snapshot.js";
import { getProjectRoot } from "../src/server/paths.js";
import { matchDatabaseToScan } from "../src/server/matchSpecies.js";
import { hiddenBacteriumRows, rankCandidates } from "../src/server/candidatePipeline.js";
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
    SystemAddress: 44753242555,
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

function run(scan: PlanetScan, signals: number, opts: { bacterium?: boolean; locks?: OrganicGenusLock[] } = {}) {
  const includeBacterium = opts.bacterium ?? true;
  const b = {
    key: "k",
    bodyName: "Test 2",
    bodyId: 2,
    systemAddress: 44753242555,
    starSystem: "Test",
    biologicalSignals: signals,
    genusHints: null,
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
  const matches = matchDatabaseToScan(db, scan, null, b.organicGenusLocks, { includeBacterium, matchContext: ctx, biologicalSignals: signals })
    .matches as SpeciesMatch[];
  rankCandidates(matches, b, inputs, store, db, root, includeBacterium ? [] : hiddenBacteriumRows(b, inputs, db, root));
  const genera = new Map<string, number>();
  for (const m of matches) {
    if (!m.unlikely) genera.set(m.entry.genus, (genera.get(m.entry.genus) ?? 0) + (m.presenceProbabilityPercent ?? 0));
  }
  explainChances(matches, b, inputs, root, { splitGenera: new Set(), splitInputs: null });
  const why = (genus: string) =>
    matches.find((m) => m.entry.genus === genus && !m.unlikely)?.chanceWhy?.filter((l) => l.kind === "calibration").map((l) => l.label);
  return { matches, genera, why, total: [...genera.values()].reduce((a, p) => a + p, 0) };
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

  it("is the plain odds for one signal of two", () => {
    expect(chancesForSignals([Math.log(4), 0], 1)[0]).toBeCloseTo(0.8, 9);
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

  it("hides nothing: every shown row keeps at least 1 %", () => {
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

describe("Bacterium switched off", () => {
  it("still takes its share: Stratum reads the same as with the switch on", () => {
    const on = run(scanOf({}), 1);
    const off = run(scanOf({}), 1, { bacterium: false });
    expect(off.genera.has("Bacterium")).toBe(false);
    expect(Math.abs(off.genera.get("Stratum")! - on.genera.get("Stratum")!)).toBeLessThan(1);
  });
});

describe("why this chance", () => {
  it("names the race, and a hidden Bacterium in it", () => {
    expect(run(scanOf({}), 1).why("Stratum")).toEqual([
      expect.stringMatching(/^2 genera compete for 1 signal: against these rivals Stratum gets one \d+ % of the time, \d+ % without/),
    ]);
    expect(run(scanOf({}), 1, { bacterium: false }).why("Stratum")).toEqual([
      expect.stringMatching(/^2 genera compete for 1 signal \(Bacterium counted too, its rows are switched off\)/),
    ]);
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
