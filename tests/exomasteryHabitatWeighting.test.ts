import { describe, expect, it } from "vitest";
import type { PlanetScan } from "../src/shared/types.js";
import {
  type ExomasteryProfileV1,
  exomasteryHabitatQualityPercent,
} from "../src/server/exomasteryProfile.js";
import { buildExomasteryDetail } from "../src/server/exomasteryDetail.js";
import { categoricalSimilarity } from "../src/server/exomasteryHabitat.js";
import { atmoGasValue } from "../src/server/exomasteryBodyValues.js";
import { shouldOmitExomasterySciencePath } from "../src/server/exomasteryPathHygiene.js";

/** A rollup the scorer reads as "the sample agrees strongly on this value". */
function tight(mode: number): {
  min: number;
  max: number;
  mean: number;
  count: number;
  mode: number;
  modeCount: number;
} {
  return { min: mode * 0.98, max: mode * 1.02, mean: mode, count: 100, mode, modeCount: 90 };
}

/**
 * Gravity, temperature and pressure in the primary tier; the six orbital paths in the background
 * tier. Real feeder key spellings — the tier lookup matches on the path, so a renamed key stops
 * applying silently.
 */
const PROFILE: ExomasteryProfileV1 = {
  formatVersion: 1,
  speciesLabel: "Test species",
  numerics: {
    "body.gravity": tight(0.4),
    "body.surfaceTemperature": tight(180),
    "body.surfacePressure": tight(0.03),
    "body.orbitalPeriod": tight(400),
    "body.semiMajorAxis": tight(2),
    "body.orbitalInclination": tight(10),
    "body.argOfPeriapsis": tight(90),
    "body.rotationalPeriod": tight(30),
    "body.orbitalEccentricity": tight(0.01),
  },
  materials: {},
  atmosphereComposition: {},
  solidComposition: {},
};

const AU_METERS = 149_597_870_700;
const SECONDS_PER_DAY = 86_400;

function scan(input: {
  gravityG: number;
  temperatureK: number;
  pressureAtm: number;
  orbitalPeriodDays: number;
  semiMajorAxisAu: number;
  inclination: number;
  periapsis: number;
  rotationDays: number;
  eccentricity: number;
}): PlanetScan {
  return {
    PlanetClass: "High metal content body",
    // Journal units: gravity in m/s^2, pressure in Pa, periods in seconds, axis in metres.
    SurfaceGravity: input.gravityG * 9.80665,
    SurfaceTemperature: input.temperatureK,
    SurfacePressure: input.pressureAtm * 101_325,
    OrbitalPeriod: input.orbitalPeriodDays * SECONDS_PER_DAY,
    SemiMajorAxis: input.semiMajorAxisAu * AU_METERS,
    OrbitalInclination: input.inclination,
    Periapsis: input.periapsis,
    RotationPeriod: input.rotationDays * SECONDS_PER_DAY,
    Eccentricity: input.eccentricity,
  } as unknown as PlanetScan;
}

const ON_PROFILE = {
  gravityG: 0.4,
  temperatureK: 180,
  pressureAtm: 0.03,
  orbitalPeriodDays: 400,
  semiMajorAxisAu: 2,
  inclination: 10,
  periapsis: 90,
  rotationDays: 30,
  eccentricity: 0.01,
};

/**
 * The point of the tiers: sample concentration measures how *consistent* a parameter is, not how
 * much it decides where a species grows. A moon whose orbital period clusters tightly says only that
 * the commanders who found it were looking at similar moons.
 */
describe("habitat scoring weights primary conditions over orbital geometry", () => {
  it("scores a body that matches gravity, temperature and pressure above one that matches only the orbit", () => {
    const rightPhysics = exomasteryHabitatQualityPercent(
      PROFILE,
      scan({
        ...ON_PROFILE,
        orbitalPeriodDays: 4000,
        semiMajorAxisAu: 40,
        inclination: 80,
        periapsis: 300,
        rotationDays: 900,
        eccentricity: 0.6,
      }),
      null,
    );
    const rightOrbit = exomasteryHabitatQualityPercent(
      PROFILE,
      scan({ ...ON_PROFILE, gravityG: 4, temperatureK: 700, pressureAtm: 8 }),
      null,
    );

    expect(rightPhysics).not.toBeNull();
    expect(rightOrbit).not.toBeNull();
    expect(rightPhysics!).toBeGreaterThan(rightOrbit!);
  });

  it("still lets orbital geometry move the score - demoted, not deleted", () => {
    const onProfile = exomasteryHabitatQualityPercent(PROFILE, scan(ON_PROFILE), null)!;
    const orbitOff = exomasteryHabitatQualityPercent(
      PROFILE,
      scan({ ...ON_PROFILE, orbitalPeriodDays: 4000, semiMajorAxisAu: 40, eccentricity: 0.6 }),
      null,
    )!;
    expect(orbitOff).toBeLessThan(onProfile);
  });

  it("moves the score further when a primary condition is wrong than when the whole orbit is", () => {
    const onProfile = exomasteryHabitatQualityPercent(PROFILE, scan(ON_PROFILE), null)!;
    const gravityOff = exomasteryHabitatQualityPercent(PROFILE, scan({ ...ON_PROFILE, gravityG: 4 }), null)!;
    const wholeOrbitOff = exomasteryHabitatQualityPercent(
      PROFILE,
      scan({
        ...ON_PROFILE,
        orbitalPeriodDays: 4000,
        semiMajorAxisAu: 40,
        inclination: 80,
        periapsis: 300,
        rotationDays: 900,
        eccentricity: 0.6,
      }),
      null,
    )!;
    // One of five primaries outweighs all six orbital paths together.
    expect(onProfile - gravityOff).toBeGreaterThan(onProfile - wholeOrbitOff);
  });
});

describe("the journal's words against the profiles'", () => {
  it("knows a planet class whichever way it is written", () => {
    const same = (journal: string, profile: string) => categoricalSimilarity(journal, profile, "body.subType");
    expect(same("High metal content body", "High metal content world")).toBe(1);
    expect(same("Rocky ice body", "Rocky Ice world")).toBe(1);
    expect(same("Metal rich body", "Metal-rich body")).toBe(1);
    expect(same("Rocky body", "Rocky Ice world")).toBe(0);
    expect(same("Icy body", "Rocky Ice world")).toBe(0);
  });

  it("reads a two-word gas off the journal's one-word name", () => {
    const air = { atmosphereComposition: [{ Name: "CarbonDioxide", Percent: 99.01 }, { Name: "SulphurDioxide", Percent: 0.99 }] };
    expect(atmoGasValue(air as unknown as PlanetScan, null, "Carbon dioxide").v).toBe(99.01);
    expect(atmoGasValue(air as unknown as PlanetScan, null, "Sulphur dioxide").v).toBe(0.99);
    expect(atmoGasValue(air as unknown as PlanetScan, null, "Argon").v).toBe(0);
  });

  it("lists such a gas once in the detail view, against its typical share", () => {
    const profile = { ...PROFILE, atmosphereComposition: { "Carbon dioxide": tight(99) } };
    const air = { ...scan(ON_PROFILE), atmosphereComposition: [{ Name: "CarbonDioxide", Percent: 99.01 }, { Name: "Argon", Percent: 0.99 }] };
    const gases = JSON.stringify(buildExomasteryDetail(profile, air as unknown as PlanetScan, null));
    expect(gases).toContain("atmosphere:Carbon dioxide");
    expect(gases).toContain("atmosphere:journal-extra:argon");
    expect(gases).not.toContain("atmosphere:journal-extra:carbondioxide");
  });

  it("does not score where on its orbit a body happens to be", () => {
    for (const p of ["body.argOfPeriapsis", "body.ascendingNode", "body.meanAnomaly"]) expect(shouldOmitExomasterySciencePath(p)).toBe(true);
    for (const p of ["body.semiMajorAxis", "body.orbitalEccentricity", "body.gravity"]) expect(shouldOmitExomasterySciencePath(p)).toBe(false);
  });
});
