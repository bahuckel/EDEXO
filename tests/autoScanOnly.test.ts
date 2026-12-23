/**
 * Landable bodies the ship only AutoScanned (owner, 2026-10-02): the game sends no FSSBodySignals for
 * an arrival AutoScan, so the app shows such a body as "AutoScanned only - FSS required" until the FSS
 * resolves it. Made-up system, the journal's shapes.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { EMPTY_EXO_FILTER, bodyBestPrice, bodyFootfallOf, exoFilterView } from "../src/shared/exoFilter.js";
import { autoScanOnlyBodies } from "../src/server/autoScanOnly.js";
import { GameStateStore } from "../src/server/gameState.js";
import { buildSnapshot, loadSpeciesDatabase } from "../src/server/snapshot.js";
import { slimSnapshotForChannel } from "../src/server/wsChannels.js";
import { bodyProfitValue } from "../src/client/bodySort.js";
import { triageInputsFromBodies } from "../src/shared/systemTriage.js";
import type { JournalLine } from "../src/shared/types.js";

const SA = 1234567890123;
const SYS = "Test Sector AB-C d1-2";
const jump = { timestamp: "2026-10-02T06:15:00Z", event: "FSDJump", StarSystem: SYS, SystemAddress: SA, StarPos: [0, 0, 0] };
const scan = (bodyId: number, type: string, extra: Record<string, unknown> = {}) => ({
  timestamp: "2026-10-02T06:15:59Z",
  event: "Scan",
  ScanType: type,
  BodyName: `${SYS} ${bodyId}`,
  BodyID: bodyId,
  Parents: [{ Star: 0 }],
  StarSystem: SYS,
  SystemAddress: SA,
  DistanceFromArrivalLS: 24.9,
  PlanetClass: "High metal content body",
  Atmosphere: "thin sulfur dioxide atmosphere",
  AtmosphereType: "SulphurDioxide",
  Volcanism: "",
  MassEM: 0.11,
  Radius: 3119845,
  SurfaceGravity: 4.55,
  SurfaceTemperature: 302,
  SurfacePressure: 317,
  Landable: true,
  ...extra,
});
const signals = (bodyId: number, bio: number) => ({
  timestamp: "2026-10-02T06:22:29Z",
  event: "FSSBodySignals",
  BodyName: `${SYS} ${bodyId}`,
  BodyID: bodyId,
  SystemAddress: SA,
  Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count: bio }],
});

function storeWith(lines: Record<string, unknown>[]) {
  const s = new GameStateStore();
  for (const l of [jump, ...lines]) s.apply(l as unknown as JournalLine);
  return s;
}
const keys = (s: GameStateStore) => autoScanOnlyBodies(s, SA).map((b) => b.bodyId);

beforeAll(() => {
  loadSpeciesDatabase();
});

describe("a body the ship only AutoScanned", () => {
  it("is listed when landable, atmosphere or not, and not when it cannot be landed on", () => {
    const s = storeWith([
      scan(13, "AutoScan"),
      scan(14, "AutoScan", { Atmosphere: "", AtmosphereType: "None" }),
      scan(15, "AutoScan", { Landable: false }),
    ]);
    expect(keys(s)).toEqual([13, 14]);
    expect(autoScanOnlyBodies(s, SA)[0]!.autoScanOnly).toBe(true);
  });

  it("becomes an ordinary bio body once the FSS reports its signals", () => {
    const s = storeWith([scan(13, "AutoScan"), signals(13, 2)]);
    expect(keys(s)).toEqual([]);
    expect(s.bodies.get(`${SA}:13`)?.biologicalSignals).toBe(2);
  });

  it("leaves the list when the FSS resolves it with no life, and a later arrival AutoScan does not bring it back", () => {
    const s = storeWith([scan(13, "AutoScan"), scan(13, "Detailed"), scan(13, "AutoScan")]);
    expect(keys(s)).toEqual([]);
  });

  it("lists species on the System map only where its tab does: a scan has found life there (owner, 2026-12-23)", () => {
    // The map had a wider rule of its own: species on worlds whose FSS named geology or mining only, or nobody had read.
    const onMap = (lines: Record<string, unknown>[]) => {
      const snap = buildSnapshot(storeWith(lines), null, "", "127.0.0.1", 0, [], 1);
      const map = snap.systemMap!.detailsByBodyId["13"]!.exoMatchSummaries.map((m) => m.id).sort();
      const tab = snap.bodies.find((b) => b.state.bodyId === 13)?.matches.filter((m) => !m.unlikely) ?? [];
      expect(map).toEqual(tab.map((m) => m.entry.id).sort());
      return map.length;
    };
    const named = (type: string) => ({ ...signals(13, 2), Signals: [{ Type: type, Count: 2 }] });
    expect(onMap([scan(13, "AutoScan"), signals(13, 2), scan(13, "Detailed")])).toBeGreaterThan(0);
    expect(onMap([scan(13, "AutoScan")])).toBe(0);
    expect(onMap([scan(13, "NavBeaconDetail")])).toBe(0);
    expect(onMap([scan(13, "AutoScan"), named("$SAA_SignalType_Geological;"), scan(13, "Detailed")])).toBe(0);
    expect(onMap([scan(13, "AutoScan"), named("$PlanetaryMiningLocation_Name;"), scan(13, "Detailed")])).toBe(0);
    // A body with no signal of any kind: the game writes no signal line for it.
    expect(onMap([scan(13, "AutoScan"), scan(13, "Detailed")])).toBe(0);
  });

  it("gets a tab in the snapshot, with no signal count", () => {
    const s = storeWith([scan(13, "AutoScan")]);
    const snap = buildSnapshot(s, null, "", "127.0.0.1", 0, [], 1);
    const b = snap.bodies.find((x) => x.state.bodyId === 13)!;
    expect(b.state.autoScanOnly).toBe(true);
    expect(b.state.biologicalSignals).toBeNull();
  });

  /** The filter read the answer from the payout range, which such a body has not: "nobody knows yet" for one known free. */
  it("the first-footfall filter knows what the journal said of it", () => {
    const view = (was: boolean, footfall: "free" | "possible") => {
      const s = storeWith([scan(13, "AutoScan", { WasFootfalled: was })]);
      const b = buildSnapshot(s, null, "", "127.0.0.1", 0, [], 1).bodies.find((x) => x.state.bodyId === 13)!;
      return exoFilterView(b, { ...EMPTY_EXO_FILTER, footfall });
    };
    expect(view(false, "free")).toMatchObject({ match: true, bodyReason: null });
    expect(view(true, "possible").bodyReason).toBe("somebody has landed here already");
  });

  /** Landed on and sampled with no FSS: candidates, but no signal count and so no payout range. */
  it("the HUD's list, the sorting and the expected value price it as the app's list does", () => {
    const s = storeWith([
      scan(13, "AutoScan", { WasFootfalled: false }),
      { timestamp: "2026-10-02T06:30:00Z", event: "Disembark", OnPlanet: true, OnStation: false, Body: `${SYS} 13`, BodyID: 13, StarSystem: SYS, SystemAddress: SA },
      {
        timestamp: "2026-10-02T06:31:00Z", event: "ScanOrganic", ScanType: "Log", SystemAddress: SA, Body: 13,
        Genus: "$Codex_Ent_Bacterial_Genus_Name;", Genus_Localised: "Bacterium",
        Species: "$Codex_Ent_Bacterial_12_Name;", Species_Localised: "Bacterium Cerbrus",
      },
    ]);
    s.setUiSelectedBodyKeyFromClient(`${SA}:13`);
    const snap = buildSnapshot(s, null, "", "127.0.0.1", 0, [], 1);
    const b = snap.bodies.find((x) => x.state.bodyId === 13)!;
    expect(b.exoPayoutRange).toBeNull();
    expect(bodyFootfallOf(b)).toBe("unwalked");
    const best = bodyBestPrice(b, EMPTY_EXO_FILTER)!;
    expect(best.x5).toBe(true);
    const hud = slimSnapshotForChannel(snap, "hud") as { bodies?: { state: { key: string }; footfall?: string }[] };
    expect(hud.bodies?.find((x) => x.state.key === b.state.key)?.footfall).toBe("unwalked");
    expect(bodyProfitValue(b)).toBe(best.credits);
    expect(triageInputsFromBodies([b])[0]!.multiplier).toBe(5);
  });

  it("gets a tab with its stats and no candidates, whether or not anything would grow there (owner, 2026-10-05)", () => {
    const star = {
      timestamp: "2026-10-02T06:15:01Z",
      event: "Scan",
      ScanType: "AutoScan",
      BodyName: SYS,
      BodyID: 0,
      StarSystem: SYS,
      SystemAddress: SA,
      DistanceFromArrivalLS: 0,
      StarType: "K",
      Subclass: 4,
      StellarMass: 0.7,
      Radius: 500000000,
      AbsoluteMagnitude: 6.5,
      Luminosity: "Va",
      SurfaceTemperature: 4500,
    };
    const s = storeWith([
      star,
      scan(13, "AutoScan"),
      // A landable rock at 1,500 K with no atmosphere, under a K star: nothing in the database grows there.
      scan(16, "AutoScan", { PlanetClass: "Rocky body", Atmosphere: "", AtmosphereType: "None", SurfaceTemperature: 1500 }),
    ]);
    expect(keys(s)).toEqual([13, 16]);
    const snap = buildSnapshot(s, null, "", "127.0.0.1", 0, [], 1);
    for (const id of [13, 16]) {
      const b = snap.bodies.find((x) => x.state.bodyId === id)!;
      expect(b.state.autoScanOnly).toBe(true);
      expect(b.matches).toEqual([]);
      expect(b.exoPayoutRange).toBeNull();
      expect(b.unknownPlants).toEqual([]);
      expect(b.state.biologicalSignals).toBeNull();
      expect(b.mergedScan?.PlanetClass).toBeTruthy();
    }
  });
});

describe("organic locks (1.2.19 review)", () => {
  it("a body holding organic locks (a sibling's propagated scans) is a bio tab, not AutoScanned-only as well", () => {
    const s = storeWith([scan(14, "AutoScan")]);
    expect(keys(s)).toContain(14);
    const key = [...s.bodies.keys()].find((k) => k.endsWith(":14"));
    const held = key ? s.bodies.get(key) : undefined;
    if (!held) return; // the AutoScan made no store body: nothing to double up
    held.organicGenusLocks = [{ genus: "Bacterium" } as never];
    expect(keys(s)).not.toContain(14);
  });
});
