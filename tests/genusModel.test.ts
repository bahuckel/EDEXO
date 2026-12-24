/**
 * The genus model (genusModel.ts): a body's facts as the fit saw them, and the three things the DSS lists show that the
 * passes before it cannot know: how far a moon is from its planet, how old the star is, and what is not known yet.
 */
import { describe, expect, it } from "vitest";
import { genusModelFacts, genusModelLogOdds, genusModelReasons } from "../src/server/genusModel.js";
import { chancesForSignals } from "../src/server/takeoverPower.js";
import { getProjectRoot } from "../src/server/paths.js";
import type { ExplorationScanRecord, PlanetScan } from "../src/shared/types.js";

const root = getProjectRoot();
const LS = 299_792_458;
const EARTH_MASS_KG = 5.972e24;

/** A rocky moon with thin CO2, `ls` from a planet of `planetMass` Earth masses. */
function moon(ls: number, planetMass: number, over: Partial<PlanetScan> = {}) {
  const orbit = ls * LS;
  return {
    BodyName: "Test 3 a",
    BodyID: 5,
    StarSystem: "Test",
    SystemAddress: 1,
    PlanetClass: "Rocky body",
    AtmosphereType: "CarbonDioxide",
    atmosphereComposition: [{ Name: "CarbonDioxide", Percent: 99.01 }, { Name: "SulphurDioxide", Percent: 0.99 }],
    Volcanism: "",
    MassEM: 0.01,
    radius: 1_500_000,
    SurfaceGravity: 1.77,
    SurfaceTemperature: 186,
    SurfacePressure: 3000,
    Landable: true,
    SemiMajorAxis: orbit,
    OrbitalPeriod: 2 * Math.PI * Math.sqrt(orbit ** 3 / (6.674e-11 * planetMass * EARTH_MASS_KG)),
    Eccentricity: 0.001,
    RotationPeriod: 200_000,
    distanceFromArrivalLs: 900,
    composition: { Ice: 0, Rock: 0.91, Metal: 0.09 },
    ...over,
  } as unknown as PlanetScan;
}
const rec = (over: object) => ({ bodyId: 5, parents: [{ Planet: 3 }, { Star: 0 }], ...over }) as unknown as ExplorationScanRecord;
const star = (ageMy: number) =>
  ({ bodyId: 0, starType: "K", ageMy, stellarMass: 0.7, radius: 5.2e8, surfaceTemperature: 4600, distanceFromArrivalLs: 0 }) as unknown as ExplorationScanRecord;
const factsOf = (scan: PlanetScan, r: ExplorationScanRecord | null, stars: ExplorationScanRecord[], signals = 2) =>
  genusModelFacts({ scan, rec: r, byId: new Map(stars.map((s) => [s.bodyId as number, s])), coords: null, signals, root });
const strength = (genus: string, facts: Record<string, number>) => genusModelLogOdds(root, genus, facts)!;

describe("the facts of a body", () => {
  const f = factsOf(moon(2, 50), rec({}), [star(4000)], 12);

  it("are in the units of the fit", () => {
    expect(f.g).toBeCloseTo(0.18, 2);
    expect(f.p).toBeCloseTo(0.0296, 4);
    expect(f.R).toBe(1500);
    expect(f.rot).toBeCloseTo(2.315, 3);
    expect(f.c_rock).toBeCloseTo(91, 6);
    expect(f.a_carbon).toBeCloseTo(99.01, 6);
    expect(f.n).toBe(9);
  });

  it("weigh the planet by the moon's orbit", () => {
    expect(10 ** f.lm!).toBeCloseTo(50, 1);
    expect(f.moon).toBe(1);
  });

  it("read the star the moon belongs to", () => {
    expect([f.h_age, f.s_age]).toEqual([4000, 4000]);
  });

  it("are not known, instead of zero, where no scan says", () => {
    const bare = factsOf({ BodyID: 5, PlanetClass: "Rocky body", AtmosphereType: "Ammonia" } as unknown as PlanetScan, null, []);
    for (const k of ["t", "g", "p", "la", "lm", "q", "e", "dist", "h_age", "s_type", "a_ammonia", "c_rock", "x", "region"]) expect(bare[k], k).toBeNaN();
    expect(Number.isFinite(strength("Bacterium", bare))).toBe(true);
  });
});

describe("the genus model", () => {
  it("knows every genus the ranking can show before a DSS", () => {
    const f = factsOf(moon(2, 50), rec({}), [star(4000)]);
    for (const g of ["Aleoida", "Bacterium", "Cactoida", "Clypeus", "Concha", "Electricae", "Fonticulua", "Frutexa", "Fumerola", "Fungoida", "Osseus", "Recepta", "Stratum", "Tubus", "Tussock"]) {
      expect(genusModelLogOdds(root, g, f), g).not.toBeNull();
    }
    expect(genusModelLogOdds(root, "Radicoida", f)).toBeNull();
  });

  it("puts Concha on moons close to their planet", () => {
    const near = strength("Concha", factsOf(moon(1.2, 300), rec({}), [star(4000)]));
    const far = strength("Concha", factsOf(moon(40, 300), rec({}), [star(4000)]));
    expect(near - far).toBeGreaterThan(2);
  });

  it("gives the second signal of an icy argon planet to Fonticulua, and to Electricae under an old star", () => {
    const orbit = 2 * 1.495978707e11;
    const planet = (age: number) =>
      factsOf(
        moon(0, 1, {
          PlanetClass: "Icy body",
          AtmosphereType: "Argon",
          atmosphereComposition: [{ Name: "Argon", Percent: 100 }],
          SurfaceTemperature: 84,
          SurfaceGravity: 2.26,
          SurfacePressure: 2000,
          MassEM: 0.06,
          radius: 3_240_000,
          SemiMajorAxis: orbit,
          OrbitalPeriod: 2 * Math.PI * Math.sqrt(orbit ** 3 / (6.674e-11 * 0.7 * 1.989e30)),
          composition: { Ice: 0.68, Rock: 0.21, Metal: 0.11 },
        } as never),
        rec({ parents: [{ Star: 0 }] }),
        [star(age)],
      );
    const chances = (age: number) => {
      const f = planet(age);
      return chancesForSignals(["Fonticulua", "Electricae", "Bacterium"].map((g) => strength(g, f)), 2);
    };
    expect(chances(3000)[0]).toBeGreaterThan(0.9);
    expect(chances(12_000)[1]).toBeGreaterThan(0.75);
  });

  it("names what on the body spoke for it, strongest first", () => {
    const reasons = genusModelReasons(root, "Concha", factsOf(moon(1.2, 300), rec({}), [star(4000)]));
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons.length).toBeLessThanOrEqual(3);
    expect(reasons.some((r) => /^orbit 1\.20 Ls from its planet$/.test(r.label) && r.weight > 0)).toBe(true);
    expect(reasons.map((r) => Math.abs(r.weight))).toEqual(reasons.map((r) => Math.abs(r.weight)).sort((a, b) => b - a));
  });

  it("has no say without its file", () => {
    expect(genusModelLogOdds("no-such-folder", "Concha", {})).toBeNull();
    expect(genusModelReasons("no-such-folder", "Concha", {})).toEqual([]);
  });
});
