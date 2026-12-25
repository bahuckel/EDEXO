/** What a system holds, counted for the galaxy map's side panel. */
import { describe, expect, it } from "vitest";
import type { ExplorationScanRecord } from "../src/shared/types.js";
import { systemContents } from "../src/server/systemContents.js";

const rec = (bodyId: number, extra: Partial<ExplorationScanRecord>): ExplorationScanRecord => ({
  systemAddress: 42,
  bodyId,
  bodyName: `Test ${bodyId}`,
  starSystem: "Test",
  updatedAt: "2026-12-25T00:00:00Z",
  ...extra,
});

describe("what a system holds", () => {
  it("counts stars by type (arrival star first), planets by class, and their features", () => {
    const c = systemContents([
      rec(5, { planetClass: "Icy body", distanceFromArrivalLs: 900.4, landable: true, atmosphereType: "None" }),
      rec(2, { bodyType: "Star", starType: "M", distanceFromArrivalLs: 400 }),
      rec(1, { bodyType: "Star", starType: "N", distanceFromArrivalLs: 0, ringCount: 1 }),
      rec(3, { planetClass: "Icy body", distanceFromArrivalLs: 100, landable: true, atmosphereType: "Neon", volcanism: "minor water geysers volcanism" }),
      rec(4, { planetClass: "Water world", distanceFromArrivalLs: 200, terraformState: "Terraformable", volcanism: "No volcanism" }),
      rec(6, { bodyName: "Test A Belt Cluster 1", bodyType: "AsteroidCluster" }),
      rec(7, { planetClass: "Rocky body", isSynthetic: true }),
    ]);
    expect(c).toEqual({
      stars: [
        { type: "N", n: 1 },
        { type: "M", n: 1 },
      ],
      planets: [
        { type: "Icy body", n: 2 },
        { type: "Water world", n: 1 },
      ],
      landable: 2,
      landableAtmosphere: 1,
      terraformable: 1,
      ringed: 1,
      volcanic: 1,
      clusters: 1,
      farthestLs: 900,
    });
  });

  it("is null while nothing of it is scanned", () => {
    expect(systemContents([])).toBeNull();
    expect(systemContents([rec(6, { bodyName: "Test A Belt Cluster 1", bodyType: "AsteroidCluster" })])).toBeNull();
  });
});
