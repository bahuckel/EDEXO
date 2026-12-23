/**
 * The Scan route's side panel (owner 2026-12-23): one body's details, the System map's own, for whichever system the
 * route shows. His own system, a body others scanned in it, and a system only they know.
 */
import express from "express";
import { describe, expect, it, vi } from "vitest";
import type { ExplorationScanRecord, JournalLine, RemoteSystemRecord } from "../src/shared/types.js";
import { GameStateStore } from "../src/server/gameState.js";
import { scanRouteBodyDetail } from "../src/server/scanRouteBody.js";
import { journalScanRoute } from "../src/server/scanRouteView.js";
import { buildSystemMapSnapshot } from "../src/server/systemMap.js";
import { starRoles } from "../src/server/systemMapParts.js";
import { loadSpatialCatalogue } from "../src/server/spatialCatalogue.js";
import { getProjectRoot } from "../src/server/paths.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "../src/server/speciesDb.js";
import { listenLocal } from "./helpers/listenLocal.js";

const T = "2026-12-23T20:00:00Z";
const HERE = 4242;
const THERE = 777;
/** What the route's look-up answers, by system. */
const lookedUp = new Map<number, RemoteSystemRecord>();
vi.mock("../src/server/routeSystemValues.js", async (whole) => ({
  ...(await whole<object>()),
  createRouteSystemValues: () => ({ system: async (addr: number) => lookedUp.get(addr) ?? { none: "no record" } }),
}));
const { registerRouteSystemRoutes } = await import("../src/server/routes/routeSystemRoutes.js");

const j = (o: Record<string, unknown>) => ({ timestamp: T, ...o }) as unknown as JournalLine;
/** A cold rocky world with a thin CO2 air: what bacteria and tussock take. */
const planet = {
  PlanetClass: "Rocky body", Landable: true, MassEM: 0.02, Radius: 1.9e6, SurfaceGravity: 2.2, SurfaceTemperature: 180, SurfacePressure: 900,
  AtmosphereType: "CarbonDioxide", Atmosphere: "thin carbon dioxide atmosphere", Volcanism: "", DistanceFromArrivalLS: 300, Parents: [{ Star: 0 }],
};
function own(): GameStateStore {
  const s = new GameStateStore();
  s.apply(j({ event: "FSDJump", StarSystem: "Here", SystemAddress: HERE, StarPos: [100, 0, 100] }));
  const scan = (o: Record<string, unknown>) => s.apply(j({ event: "Scan", ScanType: "Detailed", StarSystem: "Here", SystemAddress: HERE, ...o }));
  scan({ BodyName: "Here A", BodyID: 0, StarType: "K", StellarMass: 0.8, SurfaceTemperature: 4500, Radius: 5e8, DistanceFromArrivalLS: 0 });
  scan({ BodyName: "Here 1", BodyID: 1, ...planet });
  s.apply(j({ event: "FSSBodySignals", BodyName: "Here 1", BodyID: 1, SystemAddress: HERE, Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count: 2 }] }));
  return s;
}
const rec = (systemAddress: number, name: string, bodyId: number, extra: Partial<ExplorationScanRecord>): ExplorationScanRecord => ({
  systemAddress, bodyId, bodyName: `${name} ${bodyId}`, starSystem: name, updatedAt: T, edsmHydrated: true, ...extra,
});
const theirPlanet: Partial<ExplorationScanRecord> = {
  planetClass: "Rocky body", landable: true, massEM: 0.02, radius: 1.9e6, surfaceGravity: 2.2, surfaceTemperature: 180, surfacePressure: 900,
  atmosphereType: "CarbonDioxide", atmosphere: "thin carbon dioxide atmosphere", volcanism: "", distanceFromArrivalLs: 300, parents: [{ Star: 0 }],
};
const others = (systemAddress: number, name: string): RemoteSystemRecord =>
  ({
    systemAddress, starSystem: name, coords: { x: 100, y: 0, z: 100 }, fetchedAt: T, sourceUpdatedAt: null, bodyCount: 3,
    records: [rec(systemAddress, name, 0, { starType: "K", stellarMass: 0.8, distanceFromArrivalLs: 0 }), rec(systemAddress, name, 1, theirPlanet), rec(systemAddress, name, 2, theirPlanet)],
    bio: [1, 2].map((bodyId) => ({ bodyId, bodyName: `${name} ${bodyId}`, biologicalSignals: 3, genuses: [], signalTypes: [], loggedSpecies: [] })),
  }) as unknown as RemoteSystemRecord;

describe("a body's details beside the scan route", () => {
  it("are the System map's, word for word, for a body of his own", () => {
    const s = own();
    const map = buildSystemMapSnapshot(s, HERE, getCachedSpeciesDatabase(), starRoles(), getCachedPrices(), loadSpatialCatalogue(getProjectRoot()))!;
    for (const id of [0, 1]) expect(scanRouteBodyDetail(s, HERE, id, null)).toEqual(map.detailsByBodyId[String(id)]);
    const d = scanRouteBodyDetail(s, HERE, 1, null)!;
    expect([d.bodyName, d.hasExobiology, d.bioBodyKey]).toEqual(["1", true, `${HERE}:1`]);
    expect(d.exoMatchSummaries.length).toBeGreaterThan(0);
  });

  it("give a body others scanned in his system its biology, and leave his own bodies his", () => {
    const s = own();
    const theirs = others(HERE, "Here");
    const filled = scanRouteBodyDetail(s, HERE, 2, theirs)!;
    expect([filled.bodyName, filled.hasExobiology]).toEqual(["2", true]);
    expect(filled.exoMatchSummaries.length).toBeGreaterThan(0);
    // Two signals as his FSS counted, not the three of theirs.
    expect(scanRouteBodyDetail(s, HERE, 1, theirs)!.exoPayoutRange!.slotCount).toBe(2);
    // The look-up is on the store for the call only: the System map and the main screen go on as they were.
    expect(s.remoteSystems.size).toBe(0);
    expect(scanRouteBodyDetail(s, HERE, 2, null)).toBeNull();
  });

  it("come for a system he never saw, and are null for a body nobody knows", () => {
    const s = own();
    expect(scanRouteBodyDetail(s, THERE, 1, others(THERE, "There"))!.hasExobiology).toBe(true);
    expect(scanRouteBodyDetail(s, THERE, 9, others(THERE, "There"))).toBeNull();
    expect(scanRouteBodyDetail(s, THERE, 1, null)).toBeNull();
    expect(s.currentSystemAddress).toBe(HERE);
  });

  it("give the map value the route gives, the first to map counted before he maps it (2026-12-23: 10 % apart)", () => {
    for (const [WasDiscovered, WasMapped] of [[false, false], [true, false], [true, true]]) {
      const s = new GameStateStore();
      const scan = (o: Record<string, unknown>) => s.apply(j({ event: "Scan", ScanType: "Detailed", StarSystem: "Here", SystemAddress: HERE, WasDiscovered, WasMapped, ...o }));
      scan({ BodyName: "Here A", BodyID: 0, StarType: "K", StellarMass: 0.8, DistanceFromArrivalLS: 0 });
      scan({ BodyName: "Here 1", BodyID: 1, PlanetClass: "Water world", MassEM: 1, DistanceFromArrivalLS: 300, Parents: [{ Star: 0 }] });
      const route = journalScanRoute(s, HERE, "Here", { minDssCr: 0, bioMinCr: 0, codexOn: false }, Date.parse(T))!.bodies.find((b) => b.id === 1)!;
      const before = scanRouteBodyDetail(s, HERE, 1, null)!.dssProjectedCredits;
      expect(before).toBe(route.dssCr);
      // And what it says once he has mapped it, the probes not counted.
      s.apply(j({ event: "SAAScanComplete", BodyName: "Here 1", SystemAddress: HERE, BodyID: 1, ProbesUsed: 9, EfficiencyTarget: 4 }));
      expect(scanRouteBodyDetail(s, HERE, 1, null)!.dssCredits).toBe(before);
    }
  });

  it("answer on /api/scan-route/body, for a whole address and body only", async () => {
    const app = express();
    const s = own();
    registerRouteSystemRoutes(app, { getJournalStore: () => s } as never);
    const { server, base } = await listenLocal(app);
    const ask = async (q: string) => {
      const r = await fetch(`${base}/api/scan-route/body?${q}`);
      return [r.status, ((await r.json()) as { detail?: { bodyName: string } | null }).detail?.bodyName ?? null];
    };
    try {
      lookedUp.set(THERE, others(THERE, "There"));
      expect(await ask(`addr=${HERE}&name=Here&body=0`)).toEqual([200, "A"]);
      expect(await ask(`addr=${THERE}&name=There&body=2`)).toEqual([200, "2"]);
      expect(await ask(`addr=${THERE}&name=There&body=9`)).toEqual([200, null]);
      for (const bad of [`addr=${HERE}`, `addr=${HERE}&body=`, `addr=${HERE}&body=x`, "body=1", "addr=-1&body=1"]) expect((await ask(bad))[0]).toBe(400);
    } finally {
      server.close();
    }
  });
});
