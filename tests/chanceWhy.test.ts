/**
 * Why this chance (plan 1.7, 2026-10-11): the facts behind a shown row's number. Read only: the
 * percentages are not touched; the genus line says how often the genus grows on bodies like this one;
 * two species of one genus get mirrored field reasons; and the row's hover text lists them.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import type { BodyExoState, PlanetScan, SpeciesMatch } from "../src/shared/types.js";
import { explainChances } from "../src/server/chanceWhy.js";
import { chanceWhyText } from "../src/client/ChanceWhyList.js";
import { regionIndexForSystem } from "../src/server/regionMapData.js";
import { loadSpeciesDatabaseFromTree } from "../src/server/speciesTreeLoader.js";

const root = path.resolve(__dirname, "..");
const scan = {
  PlanetClass: "Rocky body",
  Atmosphere: "thin carbon dioxide atmosphere",
  AtmosphereType: "CarbonDioxide",
  AtmosphereComposition: [{ Name: "CarbonDioxide", Percent: 100 }],
  Volcanism: "",
  SurfaceTemperature: 182,
  SurfaceGravity: 1.3,
  SurfacePressure: 3000,
  MassEM: 0.02,
  Radius: 1_800_000,
  DistanceFromArrivalLS: 900,
  SemiMajorAxis: 9e9,
  Parents: [{ Star: 0 }],
} as unknown as PlanetScan;
const splitInputs = {
  scan,
  stars: [{ bodyId: 0, starType: "K", luminosity: "Va", subclass: 3, distanceFromArrivalLs: 0 }],
  coords: { x: -1200, y: 30, z: 2600 },
  signals: 4,
  catalogue: null,
  root,
};
const row = (id: string, genus: string, pct: number) =>
  ({ entry: { id, genus, genusDataDir: genus.toLowerCase(), displayName: id }, reasons: [], presenceProbabilityPercent: pct }) as unknown as SpeciesMatch;

describe("why this chance", () => {
  it("gives the genus line, mirrored field reasons for two of a genus, and leaves the numbers alone", () => {
    const m = [row("concha_concha_labiata", "Concha", 36), row("concha_concha_renibus", "Concha", 4), row("frutexa_frutexa_fera", "Frutexa", 50)];
    const body = { biologicalSignals: 4, genusHints: [], systemAddress: 1, bodyId: 2 } as unknown as BodyExoState;
    explainChances(m, body, { scan, rec: null, ctx: { parentStarType: "K" }, journalHost: null }, root, {
      splitGenera: new Set(["Concha"]),
      splitInputs,
    });
    expect(m.map((x) => x.presenceProbabilityPercent)).toEqual([36, 4, 50]);
    for (const x of m) expect(x.chanceWhy?.find((l) => l.kind === "genus")?.label).toMatch(/bodies like this/);
    const fieldsOf = (x: SpeciesMatch) => new Map((x.chanceWhy ?? []).filter((l) => l.kind === "field").map((l) => [l.label, l.weight!]));
    const lab = fieldsOf(m[0]!);
    const ren = fieldsOf(m[1]!);
    expect(lab.size).toBeGreaterThan(0);
    // Two species: each reason pushes one up exactly as far as it pushes the other down.
    for (const [label, w] of lab) if (ren.has(label)) expect(ren.get(label)).toBeCloseTo(-w, 1);
    // A genus with one shown row has nothing to be set against.
    expect(fieldsOf(m[2]!).size).toBe(0);
    expect(chanceWhyText(m[0]!)).toContain("Against the other Concha here:");
  });

  // Review 2026-11-07 B13: the region line had no weight, though the ranking moves the chance by it (0.25 weight).
  it("weighs the region line by what the region prior moved the row, against the genus", () => {
    const regionIndex = regionIndexForSystem(root, 0, 0)!;
    // Real entries: the ranking finds a profile by the entry's own names.
    const db = loadSpeciesDatabaseFromTree(root);
    const real = (id: string, pct: number) =>
      ({ entry: db.species.find((e) => e.id === id)!, reasons: [], presenceProbabilityPercent: pct }) as unknown as SpeciesMatch;
    const m = [real("tussock_tussock_caputus", 30), real("tussock_tussock_pennatis", 5)];
    const body = { biologicalSignals: 2, genusHints: ["Tussock"], systemAddress: 1, bodyId: 2 } as unknown as BodyExoState;
    explainChances(m, body, { scan, rec: null, ctx: { regionIndex, regionName: "Inner Orion Spur" }, journalHost: null }, root, {
      splitGenera: new Set(),
      splitInputs: null,
    });
    const weight = (x: SpeciesMatch) => x.chanceWhy?.find((l) => l.kind === "region")?.weight;
    const cap = weight(m[0]!);
    const pen = weight(m[1]!);
    expect(cap).toBeGreaterThan(0);
    expect(pen).toBeCloseTo(-cap!, 1);
  });

  // Owner 2026-12-15: after a DSS a row under 0.3 % is raised to 0.3 %, and says so instead of a band's rate.
  it("names the floor after a DSS on a raised row", () => {
    const m = [row("concha_concha_renibus", "Concha", 99.7), row("concha_concha_labiata", "Concha", 0.3)];
    m[1]!.chanceBeforeRecal = 0.1;
    const body = { biologicalSignals: 1, genusHints: ["Concha"], systemAddress: 1, bodyId: 2 } as unknown as BodyExoState;
    explainChances(m, body, { scan, rec: null, ctx: {}, journalHost: null }, root, { splitGenera: new Set(), splitInputs: null });
    const cal = m[1]!.chanceWhy?.find((l) => l.kind === "calibration")?.label;
    expect(cal).toMatch(/^raised from 0\.1 % to 0\.3 %: after a DSS, rows under 1 % came true 0\.3 %/);
    expect(m.map((x) => x.presenceProbabilityPercent)).toEqual([99.7, 0.3]);
  });
});
