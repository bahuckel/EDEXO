/**
 * GitHub issue 3 (2026-12-02): "I could see the individual body redemption totals, I could not find a way to view the
 * total for the entire system". The system map adds every body's payout range up; My discoveries prices each bio body
 * (found on foot, or the backlog's range for an unworked one) and sums it onto the system.
 */
import { describe, expect, it } from "vitest";
import { bodyExobio, buildDiscoveries } from "../src/server/discoveries.js";
import { GameStateStore } from "../src/server/gameState.js";
import { getProjectRoot } from "../src/server/paths.js";
import { systemExoTotal } from "../src/server/systemMap.js";
import type { BodyExoState, ExoPayoutRangeDTO, ExplorationScanRecord, OrganicGenusLock } from "../src/shared/types.js";

const root = getProjectRoot();
const prices = new Map([
  ["stratum tectonicas", 19_010_800],
  ["bacterium aurasus", 1_000_000],
]);

const lock = (species: string, extra: Partial<OrganicGenusLock> = {}) =>
  ({ genusLocalised: species.split(" ")[0], genusSymbol: "", speciesLocalised: species, speciesSymbol: "", variantLocalised: "", ...extra }) as OrganicGenusLock;

const range = (minCr: number, maxCr: number, slotCount: number) => ({ minCr, maxCr, slotCount }) as ExoPayoutRangeDTO;

describe("the system map's exobiology total", () => {
  it("adds every body's floor and ceiling, and counts bodies and signals", () => {
    expect(
      systemExoTotal({
        "1": { exoPayoutRange: range(1_000_000, 5_000_000, 2) },
        "2": { exoPayoutRange: null },
        "3": { exoPayoutRange: range(2_000_000, 2_000_000, 1) },
      }),
    ).toEqual({ minCr: 3_000_000, maxCr: 7_000_000, bodies: 2, signals: 3 });
  });

  it("is absent when no body has a range", () => {
    expect(systemExoTotal({ "1": { exoPayoutRange: null } })).toBeNull();
  });
});

describe("a body's biology in My discoveries", () => {
  const exo = { prices, ranges: new Map([["1:2", { minCr: 4_000_000, maxCr: 40_000_000 }]]) };

  it("prices the species he scanned on foot, x5 with his first footfall, each species once", () => {
    const b = { organicGenusLocks: [lock("Stratum Tectonicas"), lock("Stratum Tectonicas"), lock("Bacterium Aurasus")] } as BodyExoState;
    expect(bodyExobio(b, "1:1", true, exo)).toEqual({ minCr: 100_054_000, maxCr: 100_054_000, basis: "found" });
    expect(bodyExobio(b, "1:1", false, exo)?.minCr).toBe(20_010_800);
  });

  it("does not count a composition scan, a sibling's hint or another commander's log as found", () => {
    const b = {
      organicGenusLocks: [
        lock("Stratum Tectonicas", { source: "codex" }),
        lock("Stratum Tectonicas", { fromSibling: true }),
        lock("Bacterium Aurasus", { source: "spansh" }),
      ],
    } as BodyExoState;
    expect(bodyExobio(b, "1:9", false, exo)).toBeNull();
    // Not worked, so the backlog's range answers when it has one.
    expect(bodyExobio(b, "1:2", false, exo)).toEqual({ minCr: 4_000_000, maxCr: 40_000_000, basis: "estimate" });
  });
});

describe("the system row sums its bodies' biology", () => {
  const planet = (bodyId: number): ExplorationScanRecord =>
    ({
      systemAddress: 1,
      bodyId,
      bodyName: `Probe ${bodyId}`,
      starSystem: "Probe",
      updatedAt: "2026-09-02T00:00:00Z",
      planetClass: "Rocky body",
      landable: true,
      massEM: 0.1,
    }) as ExplorationScanRecord;

  it("found plus estimate, flagged as partly estimated; without prices every field reads none", () => {
    const store = new GameStateStore();
    store.visitedSystems.set(1, "Probe");
    for (const id of [1, 2, 3]) store.explorationScans.set(`1:${id}`, planet(id));
    store.bodies.set("1:1", { key: "1:1", systemAddress: 1, bodyId: 1, biologicalSignals: 1, organicGenusLocks: [lock("Bacterium Aurasus")] } as BodyExoState);
    store.bodies.set("1:2", { key: "1:2", systemAddress: 1, bodyId: 2, biologicalSignals: 3 } as BodyExoState);
    store.firstFootfallBodies.add("1:1");
    const exo = { prices, ranges: new Map([["1:2", { minCr: 4_000_000, maxCr: 40_000_000 }]]) };

    const d = buildDiscoveries(store, root, undefined, undefined, exo);
    const sys = d.systems.find((s) => s.systemAddress === 1)!;
    expect(sys).toMatchObject({ exobioMinCr: 9_000_000, exobioMaxCr: 45_000_000, exobioEstimated: true });
    const byKey = new Map(d.bodies.map((r) => [r.key, r]));
    expect(byKey.get("1:1")).toMatchObject({ exobioMinCr: 5_000_000, exobioBasis: "found" });
    expect(byKey.get("1:2")).toMatchObject({ exobioMaxCr: 40_000_000, exobioBasis: "estimate" });
    expect(byKey.get("1:3")).toMatchObject({ exobioMinCr: null, exobioBasis: null });

    // The Systems list alone still sums every body.
    expect(buildDiscoveries(store, root, undefined, "systems", exo).systems[0]).toMatchObject({ exobioMinCr: 9_000_000 });
    const none = buildDiscoveries(store, root).systems[0]!;
    expect(none).toMatchObject({ exobioMinCr: 0, exobioMaxCr: 0, exobioEstimated: false });
  });
});
