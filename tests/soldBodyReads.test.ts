/**
 * A sold system's bodies: the record moves to the sold archive, and what only it knows (mass, gravity, who mapped it
 * first) is still read from there. And how a sale's credits are shared out over the systems it lists.
 */
import { describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "../src/server/snapshot.js";
import { buildEncyclopediaExomasteryPlanetsPayload } from "../src/server/exomasteryEdsmEncyclopedia.js";
import { buildSystemMapSnapshot, type StarRolesConfig } from "../src/server/systemMap.js";
import type { JournalLine } from "../src/shared/types.js";

const ADDR = 4198632004354;
const NAME = "Preia Phoe YA-D c15";
const j = (o: Record<string, unknown>) => ({ timestamp: "2026-05-10T10:00:00Z", ...o }) as unknown as JournalLine;
const scan = j({
  event: "Scan", ScanType: "Detailed", BodyName: `${NAME} 3`, BodyID: 3, StarSystem: NAME, SystemAddress: ADDR,
  PlanetClass: "Rocky body", MassEM: 0.02, Radius: 1_800_000, SurfaceGravity: 2.4, SurfaceTemperature: 180, Landable: true,
  AtmosphereType: "CarbonDioxide", WasDiscovered: false, WasMapped: false,
});
const signals = j({ event: "FSSBodySignals", BodyName: `${NAME} 3`, BodyID: 3, SystemAddress: ADDR, Signals: [{ Type: "$SAA_SignalType_Biological;", Count: 2 }] });
const sale = (Discovered: unknown[]) => j({ event: "MultiSellExplorationData", Discovered, BaseValue: 1000, Bonus: 0, TotalEarnings: 1000 });
const mapping = (ProbesUsed: number) => j({ event: "SAAScanComplete", BodyName: `${NAME} 3`, BodyID: 3, SystemAddress: ADDR, ProbesUsed, EfficiencyTarget: 6 });

function sold(): GameStateStore {
  const st = new GameStateStore();
  st.apply(j({ event: "FSDJump", StarSystem: NAME, SystemAddress: ADDR, StarPos: [0, 0, 0] }));
  st.apply(scan);
  st.apply(signals);
  st.apply(sale([{ SystemName: NAME, NumBodies: 1 }]));
  return st;
}

describe("a sold body", () => {
  it("mapped after the sale, he is still its first mapper", () => {
    const st = sold();
    st.apply(mapping(4));
    expect(st.dssFirstMapperEligibleByBodyKey.get(`${ADDR}:3`)).toBe(true);
  });

  it("is compared in the Encyclopedia with what its record holds", () => {
    const st = sold();
    st.bodies.get(`${ADDR}:3`)!.scan = null;
    const entry = getCachedSpeciesDatabase().species.find((e) => e.displayName.toLowerCase() === "bacterium aurasus")!;
    const page = buildEncyclopediaExomasteryPlanetsPayload(process.cwd(), entry, st, `${ADDR}:3`);
    expect(page?.focusBody?.planetClass).toBe("Rocky body");
  });
});

describe("a sale's credits", () => {
  it("leave a system nobody can place its own share", () => {
    const st = new GameStateStore();
    st.apply(j({ event: "FSDJump", StarSystem: NAME, SystemAddress: ADDR, StarPos: [0, 0, 0] }));
    st.apply(sale([{ SystemName: NAME, NumBodies: 1 }, { SystemName: "Never Visited", NumBodies: 3 }]));
    expect(st.soldExplorationBySystem.get(ADDR)?.credits).toBe(250);
  });
});

it("after the SRV is lost he is back in the ship", () => {
  const st = new GameStateStore();
  st.apply(j({ event: "LaunchSRV", PlayerControlled: true }));
  st.apply(j({ event: "SRVDestroyed" }));
  expect(st.aboard).toBe("ship");
});

it("the system map's first-discovery total counts the probe bonus, as his own total does", () => {
  const st = new GameStateStore();
  st.apply(j({ event: "FSDJump", StarSystem: NAME, SystemAddress: ADDR, StarPos: [0, 0, 0] }));
  st.apply(scan);
  st.apply(mapping(4));
  const cfg = { scoopable: [], neutron: [], whiteDwarf: [] } as unknown as StarRolesConfig;
  const map = buildSystemMapSnapshot(st, ADDR, getCachedSpeciesDatabase(), cfg, getCachedPrices(), null)!;
  const body = map.detailsByBodyId["3"]!;
  // Undiscovered and unmapped before him: his total is the first-discovery total.
  expect(body.dssFirstDiscoverCredits).toBe(body.dssCredits);
});
