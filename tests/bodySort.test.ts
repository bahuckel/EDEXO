/**
 * The switch under "BODY" (Discord batch O-F): system order, most profitable, alphabetical, closest —
 * and the distances "Closest" reads from `shipProximity`.
 */
import { describe, expect, it } from "vitest";
import { pickBodyTab, stepBodyTab } from "../src/shared/bodyPick.js";
import { sortBodies } from "../src/shared/bodySort.js";
import { buildShipProximity, meanSeparation, orbitDistanceLs } from "../src/server/shipProximity.js";
import type { BodyComputed, ExplorationScanRecord, ShipProximityDTO } from "../src/shared/types.js";

const ADDR = 42;
const SYS = "Test Sys";
const LS = 299_792_458;

function body(
  bodyId: number,
  tabLabel: string,
  opts: { signals?: number; price?: number; analysedGenera?: string[]; arrivalLs?: number } = {},
): BodyComputed {
  const matches = [
    { entry: { genus: "Bacterium" }, priceCredits: opts.price ?? 0, unlikely: false },
    ...(opts.analysedGenera ?? []).map((g) => ({
      entry: { genus: g },
      priceCredits: 0,
      unlikely: false,
      organicAnalysisComplete: true,
    })),
  ];
  return {
    state: {
      key: `${ADDR}:${bodyId}`,
      bodyId,
      starSystem: SYS,
      biologicalSignals: opts.signals ?? 1,
    },
    tabLabel,
    matches,
    exoPayoutRange: null,
    mergedScan: opts.arrivalLs === undefined ? null : { distanceFromArrivalLs: opts.arrivalLs },
  } as unknown as BodyComputed;
}

function rec(
  bodyId: number,
  name: string,
  parents: unknown[],
  smaLs: number | null,
  arrivalLs: number,
  periodS = 1000 + bodyId,
): ExplorationScanRecord {
  return {
    systemAddress: ADDR,
    bodyId,
    bodyName: `${SYS} ${name}`,
    starSystem: SYS,
    updatedAt: "2026-09-26T00:00:00Z",
    parents,
    distanceFromArrivalLs: arrivalLs,
    ...(smaLs === null ? {} : { semiMajorAxis: smaLs * LS, orbitalPeriod: periodS }),
  } as ExplorationScanRecord;
}

const labels = (bs: BodyComputed[]) => bs.map((b) => b.tabLabel);

describe("body sort", () => {
  it("alphabetical is natural: 1 a before 1 b before 2 before 10", () => {
    const bs = [body(1, "10"), body(2, "1 b"), body(3, "2"), body(4, "1 a")];
    expect(labels(sortBodies(bs, "alpha", null))).toEqual(["1 a", "1 b", "2", "10"]);
  });

  it("system order leaves the strip as it was", () => {
    const bs = [body(1, "10"), body(2, "1 b")];
    expect(sortBodies(bs, "system", null)).toBe(bs);
  });

  it("most profitable is pure value order: an analysed body keeps its place", () => {
    // His call (2026-09-26): the analysed dot marks it; sending it to the end hid the next best.
    const done = body(3, "3", { signals: 1, price: 50_000_000, analysedGenera: ["Stratum"] });
    const bs = [body(1, "1", { price: 1_000_000 }), done, body(2, "2", { price: 9_000_000 })];
    expect(labels(sortBodies(bs, "profit", null))).toEqual(["3", "2", "1"]);
  });

  it("expected value orders by chance × price, so a likely 4 M body beats an unlikely 19 M one", () => {
    const withChance = (b: BodyComputed, pct: number, price: number) =>
      ({
        ...b,
        matches: [
          {
            entry: { id: "s", displayName: "S", genus: "Stratum" },
            priceCredits: price,
            unlikely: false,
            presenceProbabilityPercent: pct,
          },
        ],
      }) as unknown as BodyComputed;
    const bs = [withChance(body(1, "1"), 10, 19_000_000), withChance(body(2, "2"), 90, 4_000_000), body(3, "3")];
    expect(labels(sortBodies(bs, "expected", null))).toEqual(["2", "1", "3"]);
    expect(labels(sortBodies(bs, "profit", null))).toEqual(["1", "2", "3"]);
  });

  it("closest follows the distances, unknown ones last", () => {
    const prox: ShipProximityDTO = {
      originBodyKey: `${ADDR}:1`,
      originLabel: "A",
      basis: "arrival",
      distanceLsByBodyKey: { [`${ADDR}:2`]: 900, [`${ADDR}:3`]: 12 },
    };
    const bs = [body(2, "2"), body(4, "4"), body(3, "3")];
    expect(labels(sortBodies(bs, "closest", prox))).toEqual(["3", "2", "4"]);
  });
});

describe("ship proximity", () => {
  // Star A (arrival) with planet 2 at 100 Ls and its moons 3 (1 Ls) and 4 (2 Ls); planet 5 at 300 Ls.
  const recs = [
    rec(1, "A", [{ Null: 0 }], null, 0),
    rec(2, "A 2", [{ Star: 1 }, { Null: 0 }], 100, 100),
    rec(3, "A 2 a", [{ Planet: 2 }, { Star: 1 }, { Null: 0 }], 1, 100.5),
    rec(4, "A 2 b", [{ Planet: 2 }, { Star: 1 }, { Null: 0 }], 2, 101),
    rec(5, "A 5", [{ Star: 1 }, { Null: 0 }], 300, 310),
  ];
  const bodies = [
    body(3, "2 a", { arrivalLs: 100.5 }),
    body(4, "2 b", { arrivalLs: 101 }),
    body(5, "5", { arrivalLs: 310 }),
  ];

  it("after a jump it is the game's own distance from the arrival star", () => {
    const p = buildShipProximity(`${ADDR}:1`, ADDR, recs, bodies)!;
    expect(p.basis).toBe("arrival");
    expect(p.originLabel).toBe("A");
    expect(p.distanceLsByBodyKey).toEqual({ [`${ADDR}:3`]: 100.5, [`${ADDR}:4`]: 101, [`${ADDR}:5`]: 310 });
    // A notable body without biology stands among the tabs too.
    expect(buildShipProximity(`${ADDR}:1`, ADDR, recs, bodies, [{ bodyId: 2 }])!.distanceLsByBodyKey[`${ADDR}:2`]).toBe(100);
    expect(buildShipProximity(`${ADDR}:3`, ADDR, recs, bodies, [{ bodyId: 2 }])!.distanceLsByBodyKey[`${ADDR}:2`]).toBe(1);
  });

  it("a ship somewhere the journal cannot place (a station) counts as at the arrival star", () => {
    expect(buildShipProximity(`${ADDR}:77`, ADDR, recs, bodies)!.basis).toBe("arrival");
    expect(buildShipProximity(`999:3`, ADDR, recs, bodies)!.basis).toBe("arrival");
  });

  it("landed on a moon, its sibling comes before the next planet", () => {
    const p = buildShipProximity(`${ADDR}:3`, ADDR, recs, bodies)!;
    expect(p.basis).toBe("orbits");
    expect(p.originLabel).toBe("A 2 a");
    const d = p.distanceLsByBodyKey;
    expect(d[`${ADDR}:3`]).toBe(0);
    expect(d[`${ADDR}:4`]).toBeCloseTo(meanSeparation(1, 2), 6);
    expect(d[`${ADDR}:5`]).toBeCloseTo(meanSeparation(100, 300), 6);
    expect(labels(sortBodies(bodies, "closest", p))).toEqual(["2 a", "2 b", "5"]);
  });

  it("two stars of one pair are a + b apart, not an average", () => {
    const pair = [rec(1, "A", [{ Null: 0 }], 10, 0, 5000), rec(2, "B", [{ Null: 0 }], 30, 40, 5000)];
    const parent = new Map([
      [1, 2_010_000_000],
      [2, 2_010_000_000],
    ]);
    expect(orbitDistanceLs(1, 2, new Map(pair.map((r) => [r.bodyId, r])), parent)).toBeCloseTo(40, 6);
  });

  it("an orbit with no radius on the way falls back to the difference of arrival distances", () => {
    const noSma = recs.map((r) => (r.bodyId === 5 ? { ...r, semiMajorAxis: undefined } : r));
    const p = buildShipProximity(`${ADDR}:3`, ADDR, noSma, bodies)!;
    expect(p.distanceLsByBodyKey[`${ADDR}:5`]).toBeCloseTo(310 - 100.5, 6);
  });

  it("the mean separation is exact at the edges", () => {
    expect(meanSeparation(0, 7)).toBe(7);
    expect(meanSeparation(5, 0)).toBe(5);
    // Same circle: 4r/π on average.
    expect(meanSeparation(1, 1)).toBeCloseTo(4 / Math.PI, 3);
  });
});

describe("pickBodyTab (reload after landing, 2026-09-26)", () => {
  const keys = ["1:40", "1:23", "1:30"];
  it("keeps the tab the commander chose while it is listed", () => {
    expect(pickBodyTab(keys, "1:30", "1:23", null)).toBe("1:30");
  });
  it("opens on the body the ship is at, not the first in the sort", () => {
    expect(pickBodyTab(keys, null, "1:23", "1:30")).toBe("1:23");
  });
  it("then the targeted body, then the sort", () => {
    expect(pickBodyTab(keys, null, "9:9", "1:30")).toBe("1:30");
    expect(pickBodyTab(keys, null, null, null)).toBe("1:40");
    expect(pickBodyTab([], null, "1:23", null)).toBeNull();
  });
});

describe("pickBodyTab and stepBodyTab with an exobiology filter (owner, 2026-12-23)", () => {
  const keys = ["1:40", "1:23", "1:30"];
  const only = (...k: string[]) => ({ matching: new Set(k), byHand: null });
  it("never opens a body without a match by itself, not even the one the ship is at", () => {
    expect(pickBodyTab(keys, null, "1:40", null, only("1:23", "1:30"))).toBe("1:23");
    expect(pickBodyTab(keys, "1:40", null, null, only("1:30"))).toBe("1:30");
  });
  it("keeps one he opened himself, and one he targeted", () => {
    expect(pickBodyTab(keys, "1:40", null, null, { matching: new Set(["1:30"]), byHand: "1:40" })).toBe("1:40");
    expect(pickBodyTab(keys, null, null, "1:40", { matching: new Set(["1:30"]), byHand: "1:40" })).toBe("1:40");
  });
  it("does not go back to a target a body key has replaced", () => {
    expect(pickBodyTab(keys, "1:23", null, "1:40", only("1:30"))).toBe("1:30");
  });
  it("still opens a body when none matches", () => {
    expect(pickBodyTab(keys, null, "1:23", null, only())).toBe("1:23");
    expect(pickBodyTab(keys, "1:30", null, null, only())).toBe("1:30");
    expect(pickBodyTab(keys, null, null, null, only())).toBe("1:40");
  });
  it("steps over the bodies without a match, round the end, and over all when none matches", () => {
    const m = new Set(["1:40", "1:30"]);
    expect(stepBodyTab(keys, "1:40", 1, m)).toBe("1:30");
    expect(stepBodyTab(keys, "1:30", 1, m)).toBe("1:40");
    expect(stepBodyTab(keys, "1:40", -1, m)).toBe("1:30");
    expect(stepBodyTab(keys, "1:23", 1, m)).toBe("1:30");
    expect(stepBodyTab(keys, null, 1, new Set(["1:23"]))).toBe("1:23");
    expect(stepBodyTab(keys, "1:23", 1, new Set(["1:23"]))).toBe("1:23");
    expect(stepBodyTab(keys, "1:40", 1, new Set())).toBe("1:23");
    expect(stepBodyTab([], null, 1, m)).toBeNull();
  });
});
