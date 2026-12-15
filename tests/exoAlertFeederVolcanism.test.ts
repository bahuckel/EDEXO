/**
 * "Feeder vs codex (volcanism)" is for what the matcher still refuses, not for what the corpus already overruled
 * (owner, 2026-12-15: Leamao BA-A f1692 1 a, metallic magma volcanism, raised it for Fumerola extremus: "Minor Metallic
 * Magma" is 20.2 % of its samples, 1,327 of 3,663, and the matcher admits metallic magma for it). The alert and the
 * matcher ask one rule (volcanismTypeObserved), so they cannot drift apart.
 */
import { describe, expect, it } from "vitest";
import type { BodyExoState, PlanetScan, SpeciesMatch } from "../src/shared/types.js";
import { computeExoDataAlertsForBody } from "../src/server/exoDataConsistencyAlerts.js";
import { loadSpeciesDatabase } from "../src/server/snapshot.js";
import { observedWithVolcanism, volcanismTypeObserved } from "../src/server/speciesVolcanismObservations.js";

// His body, from the journal (2026-12-15).
const scan = {
  BodyName: "Leamao BA-A f1692 1 a",
  BodyID: 8,
  PlanetClass: "Rocky body",
  Atmosphere: "thin methane atmosphere",
  AtmosphereType: "Methane",
  AtmosphereComposition: [{ Name: "Methane", Percent: 100 }],
  Volcanism: "metallic magma volcanism",
  SurfaceGravity: 0.998374,
  SurfaceTemperature: 96.127609,
  SurfacePressure: 6455.831543,
  Landable: true,
  Parents: [{ Star: 6 }, { Null: 5 }, { Star: 0 }],
} as unknown as PlanetScan;

const db = loadSpeciesDatabase();
const extremus = db.species.find((e) => e.id === "fumerola_fumerola_extremus")!;

describe("feeder vs codex (volcanism)", () => {
  it("stays quiet for a volcanism the corpus overruled the codex with (Fumerola extremus on metallic magma)", () => {
    // the premise: the codex list omits metallic magma, the corpus admits it
    expect(extremus.criteria.volcanismIncludes?.some((f) => /metallic/i.test(f ?? ""))).toBeFalsy();
    expect(volcanismTypeObserved(extremus, extremus.criteria, "Minor Metallic Magma")).not.toBeNull();
    const body = { key: "908559107141:8", biologicalSignals: 4, genusHints: [], organicGenusLocks: [] } as unknown as BodyExoState;
    const alerts = computeExoDataAlertsForBody({
      body,
      mergedScan: scan,
      matches: [{ entry: extremus, reasons: [] } as unknown as SpeciesMatch],
      speciesMatchCtx: null,
      db,
      includeBacterium: true,
    }).alerts.filter((a) => a.title.startsWith("Feeder vs codex"));
    expect(alerts).toEqual([]);
  });

  it("the shared rule keeps the matcher's limit: a row that lists intensities is not rescued (Amphora's Major Metallic Magma)", () => {
    expect(observedWithVolcanism(extremus, "Minor Metallic Magma")).not.toBeNull();
    const intensityRow = { ...extremus.criteria, volcanismIncludes: ["Major Metallic Magma"] };
    expect(volcanismTypeObserved(extremus, intensityRow, "Minor Metallic Magma")).toBeNull();
  });
});
