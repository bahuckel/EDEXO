/**
 * The Boxels screen's facts for a flown system (server/snapshotSystemInfo.ts boxelJournalFacts):
 * stars with luminosity, notable kinds, and Helium gas giants on the exact class only (owner,
 * 2026-10-05: "we need to be 100% sure that we differentiate them").
 */
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { boxelJournalFacts } from "../src/server/snapshotSystemInfo.js";
import type { JournalLine } from "../src/shared/types.js";

const SYS = 99_001;
const scan = (BodyID: number, extra: Record<string, unknown>) =>
  ({
    timestamp: "2026-10-05T10:00:00Z",
    event: "Scan",
    ScanType: "Detailed",
    StarSystem: "Eol Prou AB-C d1-4",
    SystemAddress: SYS,
    BodyName: `Eol Prou AB-C d1-4 ${BodyID}`,
    BodyID,
    DistanceFromArrivalLS: BodyID === 0 ? 0 : 100 * BodyID,
    ...extra,
  }) as unknown as JournalLine;

describe("a flown system's facts for the Boxels table", () => {
  it("reads its stars, notables and planet types, a Helium-rich gas giant never as Helium", () => {
    const s = new GameStateStore();
    s.apply({
      timestamp: "2026-10-05T09:59:00Z",
      event: "FSDJump",
      StarSystem: "Eol Prou AB-C d1-4",
      SystemAddress: SYS,
      StarPos: [0, 0, 0],
    } as unknown as JournalLine);
    s.apply(scan(0, { StarType: "K", Subclass: 5, Luminosity: "Va", StellarMass: 0.7 }));
    s.apply(scan(1, { StarType: "M", Subclass: 3, Luminosity: "V", StellarMass: 0.3 }));
    s.apply(scan(2, { PlanetClass: "Helium gas giant", TerraformState: "" }));
    s.apply(scan(3, { PlanetClass: "Helium rich gas giant", TerraformState: "" }));
    s.apply(scan(4, { PlanetClass: "Earthlike body", TerraformState: "Terraformable" }));
    s.apply(scan(5, { PlanetClass: "High metal content body", TerraformState: "Terraformable" }));
    const f = boxelJournalFacts(s, SYS);
    expect(f.mainStar).toBe("K5 Va");
    expect(f.otherStars).toEqual(["M3 V"]);
    expect(f.starClasses).toEqual(["K", "M"]);
    expect(f.notables).toEqual([
      { kind: "earthlike", n: 1 },
      { kind: "terraformable", n: 1 },
      { kind: "helium", n: 1 },
    ]);
    expect(f.bodyTypes).toEqual(expect.arrayContaining(["helium_gg", "elw", "hmc", "terraformable"]));
    expect(f.bodies.scanned).toBe(6);
  });

  it("counts bodies as the main screen's D-Scan line does: the honk's total, not only the scans", () => {
    const s = new GameStateStore();
    s.apply({
      timestamp: "2026-10-05T09:59:00Z",
      event: "FSDJump",
      StarSystem: "Eol Prou AB-C d1-4",
      SystemAddress: SYS,
      StarPos: [0, 0, 0],
    } as unknown as JournalLine);
    s.apply({
      timestamp: "2026-10-05T09:59:30Z",
      event: "FSSDiscoveryScan",
      SystemName: "Eol Prou AB-C d1-4",
      SystemAddress: SYS,
      BodyCount: 24,
      NonBodyCount: 0,
      Progress: 0.1,
    } as unknown as JournalLine);
    s.apply(scan(0, { StarType: "K", Subclass: 5, Luminosity: "Va", StellarMass: 0.7 }));
    expect(boxelJournalFacts(s, SYS).bodies).toEqual({ scanned: expect.any(Number), total: 24 });
    expect(boxelJournalFacts(s, SYS).bodies.scanned).toBeGreaterThanOrEqual(1);
  });
});

/**
 * Bug report 2026-12-10 ("the program forgot all the systems I visited": 0/1, 0/4, 0/39 beside the main star and the
 * biology): since 1.4.5 the honk's total survives a sale, so the D-Scan count is taken, and it read neither the sold
 * scans nor the cleared honk progress.
 */
describe("a sold or lost system's bodies in the Boxels table", () => {
  const flown = (scanned: number, bodyCount: number) => {
    const s = new GameStateStore();
    s.apply({ timestamp: "2026-11-09T10:00:00Z", event: "FSDJump", StarSystem: "Eol Prou AB-C d1-4", SystemAddress: SYS, StarPos: [0, 0, 0] } as unknown as JournalLine);
    s.apply({
      timestamp: "2026-11-09T10:01:00Z",
      event: "FSSDiscoveryScan",
      SystemName: "Eol Prou AB-C d1-4",
      SystemAddress: SYS,
      BodyCount: bodyCount,
      NonBodyCount: 0,
      Progress: 0.3,
    } as unknown as JournalLine);
    s.apply(scan(0, { StarType: "F", Subclass: 3, Luminosity: "Vb", StellarMass: 1.3 }));
    for (let id = 1; id < scanned; id++) s.apply(scan(id, { PlanetClass: "Icy body", TerraformState: "" }));
    if (scanned === bodyCount) {
      s.apply({ timestamp: "2026-11-09T10:05:00Z", event: "FSSAllBodiesFound", SystemName: "Eol Prou AB-C d1-4", SystemAddress: SYS, Count: bodyCount } as unknown as JournalLine);
    }
    return s;
  };
  const sell = (s: GameStateStore) =>
    s.apply({
      timestamp: "2026-11-09T12:00:00Z",
      event: "MultiSellExplorationData",
      Discovered: [{ SystemName: "Eol Prou AB-C d1-4", NumBodies: 4 }],
      BaseValue: 1_000_000,
      Bonus: 0,
      TotalEarnings: 1_000_000,
    } as unknown as JournalLine);

  it("scanned whole and sold: still 4/4, with its main star", () => {
    const s = flown(4, 4);
    expect(boxelJournalFacts(s, SYS).bodies).toEqual({ scanned: 4, total: 4 });
    sell(s);
    const f = boxelJournalFacts(s, SYS);
    expect(f.bodies).toEqual({ scanned: 4, total: 4 });
    expect(f.mainStar).toBe("F3 Vb");
  });

  it("scanned in part and sold: his own count against the honk's total", () => {
    const s = flown(3, 12);
    sell(s);
    expect(boxelJournalFacts(s, SYS).bodies).toEqual({ scanned: 3, total: 12 });
  });

  it("lost on death counts as before 1.4.5", () => {
    const s = flown(4, 4);
    s.apply({ timestamp: "2026-11-09T12:00:00Z", event: "Died" } as unknown as JournalLine);
    expect(boxelJournalFacts(s, SYS).bodies).toEqual({ scanned: 4, total: 4 });
  });
});
