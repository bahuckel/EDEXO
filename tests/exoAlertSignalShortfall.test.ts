import { describe, expect, it } from "vitest";
import type { BodyExoState, PlanetScan, SpeciesMatch } from "../src/shared/types.js";
import { computeExoDataAlertsForBody } from "../src/server/exoDataConsistencyAlerts.js";

function match(genusDir: string, genus: string): SpeciesMatch {
  return {
    entry: { id: `${genusDir}_x`, displayName: `${genus} x`, genus, genusDataDir: genusDir, criteria: {} },
    reasons: [],
  } as unknown as SpeciesMatch;
}

function body(signals: number): BodyExoState {
  return {
    key: "1:2",
    biologicalSignals: signals,
    genusHints: [],
    organicGenusLocks: [],
  } as unknown as BodyExoState;
}

const scan = { PlanetClass: "Rocky body" } as unknown as PlanetScan;
const db = { species: [] };

describe("the alert for fewer candidate genera than signals", () => {
  it("reports a body with two signals and one candidate genus as short by one", () => {
    const { alerts } = computeExoDataAlertsForBody({
      body: body(2),
      mergedScan: scan,
      matches: [match("stratum", "Stratum")],
      speciesMatchCtx: null,
      db,
    });
    expect(alerts.filter((a) => a.id.startsWith("signal-count-short:"))).toHaveLength(1);
  });
});
