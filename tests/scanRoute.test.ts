/**
 * The scan route (plan 1.3.3 R-4): bodies placed by their orbits through the Parents chain, the shortest open route
 * from the arrival star, and the view's targets (mapped value at least the minimum, biology left) and missing bodies.
 */
import { describe, expect, it } from "vitest";
import type { ExplorationScanRecord } from "../src/shared/types.js";
import { distLs, METRES_PER_LS, orbitOffset, systemPositions, type Vec3 } from "../src/shared/orbitPositions.js";
import { EXACT_MAX, SKIP_MAX, shortestScanRoute, skipParam, skipsFor } from "../src/shared/scanRoute.js";
import type { JournalLine } from "../src/shared/types.js";
import { computeBody } from "../src/server/bodyComputeCore.js";
import { GameStateStore } from "../src/server/gameState.js";
import { buildScanRoute, journalScanRoute } from "../src/server/scanRouteView.js";
import { scanRouteShip } from "../src/server/shipInSystem.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "../src/server/speciesDb.js";
import { travelSeconds } from "../src/shared/scanRouteTime.js";

const EPOCH = Date.parse("2026-10-30T00:00:00Z");
const DAY = 86_400;
const rec = (bodyId: number, extra: Partial<ExplorationScanRecord>): ExplorationScanRecord => ({
  systemAddress: 42,
  bodyId,
  bodyName: `Test ${bodyId}`,
  starSystem: "Test",
  updatedAt: "2026-10-30T00:00:00Z",
  ...extra,
});
/** A circular orbit of `ls` light-seconds, at mean anomaly `m` degrees at EPOCH. */
const orbit = (ls: number, m = 0, extra: Partial<ExplorationScanRecord> = {}): Partial<ExplorationScanRecord> => ({
  semiMajorAxis: ls * METRES_PER_LS,
  eccentricity: 0,
  orbitalInclination: 0,
  periapsis: 0,
  ascendingNode: 0,
  orbitalPeriod: 4 * DAY,
  meanAnomaly: m,
  orbitEpochMs: EPOCH,
  ...extra,
});
const close = (a: Vec3, b: Vec3) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
  expect(a.z).toBeCloseTo(b.z, 6);
};

describe("orbit positions", () => {
  it("moves a body round its orbit from where the scan saw it", () => {
    const r = rec(1, orbit(1));
    close(orbitOffset(r, EPOCH, 1)!, { x: 1, y: 0, z: 0 });
    // A quarter of its period later: a quarter turn.
    close(orbitOffset(r, EPOCH + DAY * 1000, 1)!, { x: 0, y: 1, z: 0 });
    // Tilted 90°: out of the plane.
    close(orbitOffset(rec(1, orbit(1, 90, { orbitalInclination: 90 })), EPOCH, 1)!, { x: 0, y: 0, z: 1 });
  });

  it("adds the parents' places, a barycentre's too, and stands a missing parent at the next one up", () => {
    const star = rec(0, { starType: "K", distanceFromArrivalLs: 0 });
    const bary = rec(-1001, { isBarycentreJournal: true, journalBarycentreNullId: 1, ...orbit(10) });
    const planet = rec(2, { planetClass: "Icy body", parents: [{ Null: 1 }, { Star: 0 }], ...orbit(1) });
    const moon = rec(3, { planetClass: "Icy body", parents: [{ Planet: 2 }, { Null: 1 }, { Star: 0 }], ...orbit(0.5, 90) });
    const p = systemPositions([star, bary, planet, moon], EPOCH);
    close(p.get(2)!, { x: 11, y: 0, z: 0 });
    close(p.get(3)!, { x: 11, y: 0.5, z: 0 });
    // Without the barycentre's record the planet orbits the star.
    close(systemPositions([star, planet], EPOCH).get(2)!, { x: 1, y: 0, z: 0 });
  });

  it("puts a body without its phase at its own distance from the parent", () => {
    const star = rec(0, { starType: "K" });
    const planet = rec(5, { planetClass: "Icy body", parents: [{ Star: 0 }], semiMajorAxis: 7 * METRES_PER_LS });
    expect(distLs(systemPositions([star, planet], EPOCH).get(5)!, { x: 0, y: 0, z: 0 })).toBeCloseTo(7, 6);
  });
});

describe("the shortest scan route", () => {
  const at = (x: number, y = 0): Vec3 => ({ x, y, z: 0 });

  it("goes along a line in order, wherever the stops were listed", () => {
    const r = shortestScanRoute(at(0), [3, 1, 2].map((x) => ({ item: x, pos: at(x) })));
    expect(r.order.map((s) => s.item)).toEqual([1, 2, 3]);
    expect(r.totalLs).toBeCloseTo(3, 9);
  });

  it("is the best order (every order tried) up to the exact limit", () => {
    // A seeded spread of 7 stops.
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 1000;
    const stops = Array.from({ length: 7 }, (_, i) => ({ item: i, pos: at(rnd(), rnd()) }));
    const best = { len: Infinity };
    const perm = (left: number[], from: Vec3, len: number) => {
      if (!left.length) best.len = Math.min(best.len, len);
      for (const k of left) perm(left.filter((x) => x !== k), stops[k]!.pos, len + distLs(from, stops[k]!.pos));
    };
    perm(stops.map((s) => s.item), at(0), 0);
    expect(shortestScanRoute(at(0), stops).totalLs).toBeCloseTo(best.len, 6);
  });

  it("past the exact limit, improves on going to the nearest each time", () => {
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 1000;
    const stops = Array.from({ length: EXACT_MAX + 8 }, (_, i) => ({ item: i, pos: at(rnd(), rnd()) }));
    let nn = 0;
    const left = [...stops];
    for (let from = at(0); left.length; ) {
      left.sort((a, b) => distLs(from, a.pos) - distLs(from, b.pos));
      const s = left.shift()!;
      nn += distLs(from, s.pos);
      from = s.pos;
    }
    const r = shortestScanRoute(at(0), stops);
    expect(new Set(r.order.map((s) => s.item)).size).toBe(stops.length);
    expect(r.totalLs).toBeLessThanOrEqual(nn + 1e-9);
  });
});

describe("the scan view", () => {
  const star = rec(0, { starType: "K", stellarMass: 0.8, distanceFromArrivalLs: 0 });
  const elw = rec(1, { planetClass: "Earthlike body", massEM: 1, parents: [{ Star: 0 }], ...orbit(500) });
  const icy = rec(2, { planetClass: "Icy body", massEM: 0.01, parents: [{ Star: 0 }], ...orbit(100, 180) });
  const hmc = rec(3, { planetClass: "High metal content body", massEM: 0.1, parents: [{ Star: 0 }], ...orbit(50, 90) });
  const input = {
    addr: 42,
    name: "Test",
    records: [star, elw, icy, hmc],
    source: "journal" as const,
    bio: new Map([[3, { signals: 2, cr: 9_000_000, left: true, codexNew: 0, codexFirst: 0 }]]),
    totalBodies: 6,
    minDssCr: 300_000,
    atMs: EPOCH,
  };

  it("gives a gas giant the cloud colours read from the game, and asks for no other body's", () => {
    const seven = Array.from({ length: 7 }, (_, i): [number, number, number] => [i, i, i]);
    const giant = (id: number) => rec(id, { planetClass: "Sudarsky class II gas giant", massEM: 300, parents: [{ Star: 0 }], ...orbit(900) });
    const asked: string[] = [];
    const giantColours = (key: string) => (asked.push(key), key.endsWith(":4") ? seven : null);
    const v = buildScanRoute({ ...input, records: [...input.records, giant(4), giant(5)], giantColours });
    expect(v.bodies.find((b) => b.id === 4)!.giantColours).toEqual(seven);
    expect(v.bodies.filter((b) => "giantColours" in b).map((b) => b.id)).toEqual([4]);
    expect(asked.map((k) => k.split(":")[1])).toEqual(["4", "5"]);
  });

  it("routes the planets worth mapping and the bodies with biology, from the arrival star", () => {
    const v = buildScanRoute(input);
    expect(v.startId).toBe(0);
    expect(v.bodies.find((b) => b.id === 1)!.target).toBe("dss");
    expect(v.bodies.find((b) => b.id === 2)!.target).toBeNull();
    expect(v.bodies.find((b) => b.id === 3)!.target).toBe("bio");
    // The near one first: 50 ls out, then 500 ls.
    expect(v.route.order).toEqual([3, 1]);
    expect(v.routeBioCr).toBe(9_000_000);
    expect(v.routeDssCr).toBe(v.bodies.find((b) => b.id === 1)!.dssCr);
    // The honk counted 6: two not scanned.
    expect(v.bodyCount).toEqual({ known: 4, total: 6, missing: 2 });
  });

  it("plans the route again without a skipped stop, its minutes and values too, and says what was skipped", () => {
    const v = buildScanRoute({ ...input, skip: new Set([3, 2]) });
    expect(v.route.order).toEqual([1]);
    expect(v.route.totalLs).toBeCloseTo(500, 6);
    expect(v.time!.legS).toEqual([Math.round(travelSeconds(500))]);
    expect(v.routeBioCr).toBe(0);
    // Body 2 was never a stop: only what the skip took off the route is listed. The body still says what it is good for.
    expect(v.skipped).toEqual([3]);
    expect(v.bodies.find((b) => b.id === 3)!.target).toBe("bio");
    expect("skipped" in buildScanRoute(input)).toBe(false);
  });

  it("a skip list counts for its own system only, and nonsense in it for nothing", () => {
    expect(skipParam("42", [3, 1])).toBe("42:3,1");
    expect(skipParam("42", [])).toBe("");
    expect(skipsFor(42, "42:3,1")).toEqual(new Set([3, 1]));
    expect(skipsFor(43, "42:3,1").size).toBe(0);
    expect(skipsFor(42, "42:x,,1e3,7")).toEqual(new Set([7]));
    for (const bad of [undefined, "", "42", "42:", ["42:3"]]) expect(skipsFor(42, bad).size).toBe(0);
    expect(skipsFor(42, `42:${Array.from({ length: 900 }, (_, i) => i).join(",")}`).size).toBe(SKIP_MAX);
  });

  it("times the route: supercruise to each stop, the work there, his pace once two stops are done (owner 2026-12-19)", () => {
    const work = { dssS: 100, speciesS: 200, landS: 60, liftS: 30, n: { dss: 9, species: 9, land: 9, lift: 9 } };
    const v = buildScanRoute({ ...input, bio: new Map([[3, { signals: 2, cr: 9_000_000, left: true, speciesLeft: 2, codexNew: 0, codexFirst: 0 }]]), work });
    const t = v.time!;
    expect(t.legS).toEqual([Math.round(travelSeconds(50)), Math.round(travelSeconds(distLs(v.bodies[3]!.pos, v.bodies[1]!.pos)))]);
    // Body 3: biology, two species left; body 1: mapping.
    expect(t.workS).toEqual([60 + 2 * 200 + 30, 100]);
    expect(t.totalS).toBe(t.travelS + t.workTotalS);
    expect(t.model).toBe(work);
    expect(t.pace).toBeNull();
    // Not the current system: no count; the current one: bodies done since arriving, each once.
    expect(t.doneHere).toBeNull();
    const here = buildScanRoute({
      ...input,
      work,
      done: [
        { bodyId: 2, atMs: 1, kind: "dss" },
        { bodyId: 3, atMs: 2, kind: "species" },
        { bodyId: 3, atMs: 3, kind: "species" },
      ],
    });
    expect(here.time!.doneHere).toBe(2);
    expect(v.bodies.map((b) => b.group)).toEqual(["0", "1", "2", "3"]);
  });

  it("leaves out a planet already mapped and a body sampled out", () => {
    const v = buildScanRoute({
      ...input,
      mapped: (k) => k.endsWith(":1"),
      bio: new Map([[3, { signals: 2, cr: 9_000_000, left: false, codexNew: 0, codexFirst: 0 }]]),
    });
    expect(v.route.order).toEqual([]);
  });

  it("keeps a bio body under the bio minimum out, unless the codex switch lets its CODEX entries in", () => {
    const cheap = new Map([[3, { signals: 2, cr: 1_500_000, left: true, codexNew: 2, codexFirst: 1 }]]);
    const off = buildScanRoute({ ...input, bio: cheap, bioMinCr: 5_000_000 });
    expect(off.bodies.find((b) => b.id === 3)!.target).toBeNull();
    const on = buildScanRoute({ ...input, bio: cheap, bioMinCr: 5_000_000, codexOn: true });
    expect(on.bodies.find((b) => b.id === 3)).toMatchObject({ target: "codex", codexNew: 2, codexFirst: 1 });
    expect(on.route.order).toEqual([3, 1]);
    expect(on.totals.codexNew).toBe(2);
  });

  it("starts at the body the ship is at, which stays the first stop while its work is left", () => {
    // At the ELW (500 ls out): the ELW first, at no distance, then the HMC.
    const v = buildScanRoute({ ...input, hereId: 1 });
    expect(v).toMatchObject({ startId: 1, startShip: true });
    expect(v.route.order).toEqual([1, 3]);
    // At a station or a belt (no body here): the arrival star stays.
    expect(buildScanRoute({ ...input, hereId: 99 })).toMatchObject({ startId: 0, startShip: false });
  });

  it("totals the system as the system map does: every body scanned, every planet mapped, the honk with both", () => {
    const v = buildScanRoute({ ...input, others: new Set([2]), currentCr: 12_345 });
    const fss = v.bodies.reduce((a, b) => a + b.fssCr, 0);
    const mapped = v.bodies.reduce((a, b) => a + (b.dssCr ?? b.fssCr), 0);
    expect(v.totals.scanCr).toBeGreaterThan(fss);
    expect(v.totals.mappedCr - mapped).toBe(v.totals.scanCr - fss);
    expect(v.totals.currentCr).toBe(12_345);
    expect(v.bodies.find((b) => b.id === 2)!.others).toBe(true);
    expect(v.bodies.find((b) => b.id === 1)!.others).toBe(false);
  });
});

describe("stars and belts in the scan view", () => {
  const ring = (name: string, inner: number, outer: number) => ({ name, ringClass: "eRingClass_Rocky", massMt: 1e14, innerRadM: inner * METRES_PER_LS, outerRadM: outer * METRES_PER_LS });
  const star = rec(0, {
    starType: "K",
    distanceFromArrivalLs: 0,
    stellarMass: 0.8,
    radius: 5e8,
    surfaceTemperature: 4_800,
    ageMy: 900,
    rotationPeriod: 250_000,
    belts: [ring("Test A Belt", 10, 14), ring("Test B Belt", 300, 420)],
  });
  const cluster = rec(9, { bodyName: "Test A Belt Cluster 1", parents: [{ Ring: 8 }, { Star: 0 }] });
  const planet = (ls: number) => rec(1, { planetClass: "Icy body", parents: [{ Star: 0 }], ...orbit(ls) });
  const show = (records: ExplorationScanRecord[]) =>
    buildScanRoute({ addr: 42, name: "Test", records, source: "journal", bio: new Map(), totalBodies: null, minDssCr: 1e12, atMs: EPOCH });

  it("gives a star what its picture is made of, and its belts, not their clusters as bodies", () => {
    const d = show([star, cluster, planet(100)]);
    expect(d.bodies.map((b) => b.id)).toEqual([0, 1]);
    expect(d.bodies[0]).toMatchObject({ tempK: 4_800, ageMy: 900, rotationS: 250_000 });
    expect(d.bodies[0]!.belts!.map((b) => [b.name, b.cls, b.clusters])).toEqual([["A Belt", "rocky", 1], ["B Belt", "rocky", 0]]);
    expect(d.bodies[0]!.belts![0]!.ls[1]).toBeCloseTo(14, 6);
    expect(d.bodies[1]!.belts).toBeUndefined();
  });

  it("puts a belt where a planet at its edge would be, on the compact scale too", () => {
    const edge = show([star, planet(300)]);
    const at = edge.bodies[1]!.viewPos;
    expect(edge.bodies[0]!.belts![1]!.view[0]).toBeCloseTo(Math.hypot(at.x, at.y), 6);
    // A star that orbits a barycentre: its planets, and its belts, are on the next level's scale.
    const pair = rec(-1001, { isBarycentreJournal: true, journalBarycentreNullId: 5, parents: [] });
    const second = { ...star, bodyId: 2, parents: [{ Null: 5 }, { Null: 0 }], ...orbit(5_000) };
    const its = rec(3, { planetClass: "Icy body", parents: [{ Star: 2 }, { Null: 5 }, { Null: 0 }], ...orbit(300) });
    const d = show([pair, second, its]);
    const [s, p] = [2, 3].map((id) => d.bodies.find((b) => b.id === id)!);
    expect(s!.belts![1]!.view[0]).toBeCloseTo(Math.hypot(p!.viewPos.x - s!.viewPos.x, p!.viewPos.y - s!.viewPos.y), 6);
  });

  it("leaves out a belt known only by its clusters: nothing says how far out it is", () => {
    expect(show([{ ...star, belts: undefined }, cluster]).bodies[0]!.belts).toBeUndefined();
  });
});

describe("the likely species' CODEX entries", () => {
  it("counts each genus' likeliest candidate only, and the firsts among them", async () => {
    const { likelyCodex } = await import("../src/shared/codexCount.js");
    const m = (genus: string, pct: number, codexNew: boolean, codexFirst = false) =>
      ({ entry: { genus, displayName: `${genus} ${pct}` }, presenceProbabilityPercent: pct, codexNew, codexFirst, priceCredits: 1 }) as never;
    expect(
      likelyCodex([
        m("Bacterium", 80, true, true),
        m("Bacterium", 20, false),
        // The likeliest Stratum is logged: its new runner-up does not count.
        m("Stratum", 70, false),
        m("Stratum", 30, true),
        m("Tussock", 55, true),
      ]),
    ).toEqual({ codexNew: 2, codexFirst: 1 });
  });
});

describe("times as EDSM and Spansh write them", () => {
  it("reads Spansh's hour-only offset and EDSM's zone-less UTC", async () => {
    const { parseSourceTime } = await import("../src/server/edsmSystemHydration.js");
    const utc = Date.parse("2026-09-04T22:55:03Z");
    expect(parseSourceTime("2026-09-04 22:55:03+00")).toBe(utc);
    expect(parseSourceTime("2026-09-04 22:55:03")).toBe(utc);
    expect(parseSourceTime("2026-09-04T22:55:03Z")).toBe(utc);
    expect(parseSourceTime("2026-09-05 00:55:03+02")).toBe(utc);
    expect(parseSourceTime(undefined)).toBeNaN();
  });
});

describe("a system half scanned", () => {
  it("fills in the bodies others discovered, marks them, and leaves only the unknown ones missing", async () => {
    const { GameStateStore } = await import("../src/server/gameState.js");
    const { journalScanRoute } = await import("../src/server/scanRouteView.js");
    const s = new GameStateStore();
    const T = "2026-10-31T10:00:00Z";
    const base = { timestamp: T, StarSystem: "Half", SystemAddress: 4242, ScanType: "Detailed" };
    s.apply({ timestamp: T, event: "FSSDiscoveryScan", SystemAddress: 4242, SystemName: "Half", BodyCount: 4, Progress: 0.5 } as never);
    s.apply({ ...base, event: "Scan", BodyName: "Half A", BodyID: 0, StarType: "K", StellarMass: 0.8, DistanceFromArrivalLS: 0 } as never);
    s.apply({ ...base, event: "Scan", BodyName: "Half 1", BodyID: 1, PlanetClass: "Icy body", MassEM: 0.1, DistanceFromArrivalLS: 100, Parents: [{ Star: 0 }], SemiMajorAxis: 100 * METRES_PER_LS } as never);
    const spansh = {
      systemAddress: 4242,
      starSystem: "Half",
      coords: null,
      fetchedAt: T,
      sourceUpdatedAt: null,
      bio: [],
      bodyCount: 4,
      records: [
        rec(1, { systemAddress: 4242, bodyName: "Half 1", planetClass: "Rocky body", edsmHydrated: true }),
        rec(2, { systemAddress: 4242, bodyName: "Half 2", planetClass: "Earthlike body", massEM: 1, edsmHydrated: true, parents: [{ Star: 0 }], ...orbit(400) }),
      ],
    };
    const v = journalScanRoute(s, 4242, "Half", { minDssCr: 300_000, bioMinCr: 0, codexOn: false }, EPOCH, spansh as never)!;
    // His Half 1 wins over Spansh's; Half 2 comes from Spansh, marked, worth mapping.
    expect(v.bodies.map((b) => [b.id, b.others])).toEqual([[0, false], [1, false], [2, true]]);
    expect(v.bodies.find((b) => b.id === 1)!.cls).toBe("Icy body");
    expect(v.bodies.find((b) => b.id === 2)!.target).toBe("dss");
    expect(v.bodyCount).toEqual({ known: 3, total: 4, missing: 1 });
  });

  it("starts from the body the ship last approached or mapped in the current system", async () => {
    const { GameStateStore } = await import("../src/server/gameState.js");
    const { journalScanRoute } = await import("../src/server/scanRouteView.js");
    const s = new GameStateStore();
    const T = "2026-11-01T10:00:00Z";
    const base = { timestamp: T, StarSystem: "Here", SystemAddress: 4343, ScanType: "Detailed" };
    s.apply({ timestamp: T, event: "FSDJump", StarSystem: "Here", SystemAddress: 4343, StarPos: [0, 0, 0], BodyID: 0, Body: "Here A" } as never);
    s.apply({ ...base, event: "Scan", BodyName: "Here A", BodyID: 0, StarType: "K", StellarMass: 0.8, DistanceFromArrivalLS: 0 } as never);
    s.apply({ ...base, event: "Scan", BodyName: "Here 1", BodyID: 1, PlanetClass: "Icy body", MassEM: 0.1, DistanceFromArrivalLS: 100, Parents: [{ Star: 0 }], SemiMajorAxis: 100 * METRES_PER_LS } as never);
    s.apply({ ...base, event: "Scan", BodyName: "Here 2", BodyID: 2, PlanetClass: "Rocky body", MassEM: 0.1, DistanceFromArrivalLS: 300, Parents: [{ Star: 0 }], SemiMajorAxis: 300 * METRES_PER_LS } as never);
    const opts = { minDssCr: 300_000, bioMinCr: 0, codexOn: false };
    expect(journalScanRoute(s, 4343, "Here", opts, EPOCH)).toMatchObject({ startId: 0, startShip: false });
    s.apply({ timestamp: T, event: "ApproachBody", StarSystem: "Here", SystemAddress: 4343, Body: "Here 1", BodyID: 1 } as never);
    expect(journalScanRoute(s, 4343, "Here", opts, EPOCH)).toMatchObject({ startId: 1, startShip: true });
    // A DSS is fired from beside the body.
    s.apply({ timestamp: T, event: "SAAScanComplete", BodyName: "Here 2", SystemAddress: 4343, BodyID: 2, ProbesUsed: 3, EfficiencyTarget: 4 } as never);
    expect(journalScanRoute(s, 4343, "Here", opts, EPOCH)).toMatchObject({ startId: 2, startShip: true });
  });
});

describe("a body's plants in the scan route", () => {
  const HERE = 4242;
  const PLANTS = {
    bacterium: { Genus: "$Codex_Ent_Bacterial_Genus_Name;", Genus_Localised: "Bacterium", Species: "$Codex_Ent_Bacterial_01_Name;", Species_Localised: "Bacterium Aurasus", Variant: "$Codex_Ent_Bacterial_01_K_Name;", Variant_Localised: "Bacterium Aurasus - Green" },
    tussock: { Genus: "$Codex_Ent_Tussocks_Genus_Name;", Genus_Localised: "Tussock", Species: "$Codex_Ent_Tussocks_01_Name;", Species_Localised: "Tussock Pennata", Variant: "$Codex_Ent_Tussocks_01_K_Name;", Variant_Localised: "Tussock Pennata - Green" },
  }; // prettier-ignore
  type Plant = keyof typeof PLANTS;
  /** A mapped rocky moonless planet with two biological signals, the ship at its star. */
  function visit() {
    const s = new GameStateStore();
    let n = 0;
    const does = (o: Record<string, unknown>) => s.apply({ timestamp: new Date(EPOCH + 1000 * n++).toISOString(), ...o } as unknown as JournalLine);
    const scan = (o: Record<string, unknown>) => does({ event: "Scan", ScanType: "Detailed", StarSystem: "Here", SystemAddress: HERE, ...o });
    does({ event: "FSDJump", StarSystem: "Here", SystemAddress: HERE, StarPos: [100, 0, 100] });
    scan({ BodyName: "Here A", BodyID: 0, StarType: "K", StellarMass: 0.8, SurfaceTemperature: 4500, Radius: 5e8, DistanceFromArrivalLS: 0 });
    scan({
      BodyName: "Here 1", BodyID: 1, PlanetClass: "Rocky body", Landable: true, MassEM: 0.02, Radius: 1.9e6, SurfaceGravity: 2.2, SurfaceTemperature: 180, SurfacePressure: 900,
      AtmosphereType: "CarbonDioxide", Atmosphere: "thin carbon dioxide atmosphere", Volcanism: "", DistanceFromArrivalLS: 300, Parents: [{ Star: 0 }],
    }); // prettier-ignore
    does({ event: "FSSBodySignals", BodyName: "Here 1", BodyID: 1, SystemAddress: HERE, Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count: 2 }] });
    does({ event: "SAAScanComplete", BodyName: "Here 1", SystemAddress: HERE, BodyID: 1, ProbesUsed: 4, EfficiencyTarget: 4 });
    const sample = (p: Plant, ...types: string[]) => {
      for (const ScanType of types) does({ event: "ScanOrganic", ScanType, SystemAddress: HERE, Body: 1, ...PLANTS[p] });
    };
    return {
      does,
      sample,
      finish: (p: Plant) => sample(p, "Log", "Sample", "Sample", "Analyse"),
      compScan: (p: Plant) =>
        does({ event: "CodexEntry", EntryID: 1, Name: PLANTS[p].Variant, Name_Localised: PLANTS[p].Variant_Localised, SubCategory: "$Codex_SubCategory_Organic_Structures;", Category: "$Codex_Category_Biology;", Region: "$Codex_RegionName_18;", Region_Localised: "Inner Orion Spur", System: "Here", SystemAddress: HERE, BodyID: 1 }), // prettier-ignore
      sell: (p: Plant) => does({ event: "SellOrganicData", MarketID: 1, BioData: [{ ...PLANTS[p], Value: 1_000_000, Bonus: 0 }] }),
      /** The stops, the plants left on the planet and the minutes of work there. */
      route: () => {
        const v = journalScanRoute(s, HERE, "Here", { minDssCr: 0, bioMinCr: 0, codexOn: false }, EPOCH)!;
        return { stops: v.route.order, left: v.bodies.find((b) => b.id === 1)!.speciesLeft, workS: v.time!.workTotalS };
      },
      /** What makes the tab ask for the route again. */
      plantsRev: () => scanRouteShip(s, null).plantsRev,
      /** What the body's own page has as done: the order of the body tabs and of the HUD is planned again when it moves. */
      doneOnItsPage: () => computeBody(s.bodies.get(`${HERE}:1`)!, getCachedSpeciesDatabase(), getCachedPrices(), s).matches.filter((m) => m.organicAnalysisComplete).length,
    };
  }

  it("keeps a body whose plants were only seen, with the work of every one of them", () => {
    const untouched = visit().route();
    expect(untouched).toMatchObject({ stops: [1], left: 2 });
    const scanned = visit();
    scanned.compScan("bacterium");
    scanned.compScan("tussock");
    expect(scanned.route()).toEqual(untouched);
    const logged = visit();
    logged.sample("bacterium", "Log");
    logged.sample("tussock", "Log", "Sample");
    expect(logged.route()).toEqual(untouched);
  });

  it("takes off each plant finished, and the body with the last one", () => {
    const v = visit();
    const all = v.route().workS;
    const before = v.plantsRev();
    v.finish("bacterium");
    expect(v.plantsRev()).not.toBe(before);
    expect(v.route()).toMatchObject({ stops: [1], left: 1 });
    expect(v.route().workS).toBeLessThan(all);
    expect(v.doneOnItsPage()).toBe(1);
    v.sample("tussock", "Log", "Sample", "Sample");
    expect(v.route()).toMatchObject({ stops: [1], left: 1 });
    v.sample("tussock", "Analyse");
    expect(v.route()).toEqual({ stops: [], left: 0, workS: 0 });
    expect(v.doneOnItsPage()).toBe(2);
  });

  it("keeps a plant finished once it is sold, and seen again on another visit", () => {
    const v = visit();
    v.finish("bacterium");
    v.sell("bacterium");
    v.sample("bacterium", "Log");
    v.compScan("bacterium");
    expect(v.route()).toMatchObject({ stops: [1], left: 1 });
    v.finish("tussock");
    v.sell("tussock");
    expect(v.route()).toMatchObject({ stops: [], left: 0 });
  });

  it("brings a body back when a death takes what was not sold", () => {
    const v = visit();
    v.finish("bacterium");
    v.sell("bacterium");
    v.finish("tussock");
    expect(v.route().stops).toEqual([]);
    const before = v.plantsRev();
    v.does({ event: "Died" });
    expect(v.plantsRev()).not.toBe(before);
    expect(v.route()).toMatchObject({ stops: [1], left: 1 });
    expect(v.doneOnItsPage()).toBe(1);
  });
});
