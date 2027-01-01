/**
 * @vitest-environment jsdom
 *
 * Selling clears the value, never the biology.
 *
 * Two different sales reach the store and neither may take the plants with it:
 *
 *   - `MultiSellExplorationData` / `SellExplorationData` — cartographic data. Already cost the
 *     owner the in-app system view once (see soldSystemView.test.ts); the physics now moves to
 *     `soldExplorationScans` rather than being dropped. The biological signal count and any DSS
 *     genus list live on `bodies`, a different map again, and must be untouched.
 *   - `SellOrganicData` — the organic samples themselves. This one *should* empty the unsold ledger,
 *     because those credits have been paid. What it must not do is forget that the species was
 *     found here: a sold Stratum is still a confirmed Stratum on that body.
 *
 * This matters beyond the ledger. The first-discovery backlog treats a body as still worth flying to
 * based on `biologicalSignals` and `organicGenusLocks`; if a sale wiped either, a cashed-in system
 * would either vanish from the list or come back as an unvisited target the commander has already
 * stripped.
 */
import { describe, expect, it, beforeEach } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { buildSnapshot, loadSpeciesDatabase } from "../src/server/snapshot.js";
import { rowProgress } from "../src/client/SpeciesRows";
import type { RowContextValue } from "../src/client/rowContext";
import { speciesProgress } from "../src/client/hud/sections/candidates";
import type { JournalLine } from "../src/shared/types.js";

const SYS = 38697563000099;
const BODY = 3;
const KEY = `${SYS}:${BODY}`;
const NAME = "Dehau CG-V d3-1126 B 3";
const SYSNAME = "Dehau CG-V d3-1126";
const TS = "2026-05-05T05:09:05Z";

const j = (o: Record<string, unknown>) => o as unknown as JournalLine;

const fss = j({
  timestamp: TS,
  event: "FSSBodySignals",
  BodyName: NAME,
  BodyID: BODY,
  SystemAddress: SYS,
  Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count: 3 }],
});

const scan = j({
  timestamp: TS,
  event: "Scan",
  ScanType: "Detailed",
  BodyName: NAME,
  BodyID: BODY,
  StarSystem: SYSNAME,
  SystemAddress: SYS,
  PlanetClass: "High metal content body",
  AtmosphereType: "CarbonDioxide",
  SurfaceGravity: 5.647542,
  SurfaceTemperature: 251.650421,
  Landable: true,
  WasDiscovered: false,
  WasMapped: false,
  WasFootfalled: false,
});

const saaSignals = j({
  timestamp: TS,
  event: "SAASignalsFound",
  BodyName: NAME,
  BodyID: BODY,
  SystemAddress: SYS,
  Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count: 3 }],
  Genuses: [{ Genus: "$Codex_Ent_Stratum_Genus_Name;", Genus_Localised: "Stratum" }],
});

const scanOrganic = j({
  timestamp: TS,
  event: "ScanOrganic",
  ScanType: "Analyse",
  Genus: "$Codex_Ent_Stratum_Genus_Name;",
  Genus_Localised: "Stratum",
  Species: "$Codex_Ent_Stratum_04_Name;",
  Species_Localised: "Stratum Tectonicas",
  Variant: "$Codex_Ent_Stratum_04_F_Name;",
  Variant_Localised: "Stratum Tectonicas - Green",
  SystemAddress: SYS,
  Body: BODY,
});

const sellCartographic = j({
  timestamp: TS,
  event: "MultiSellExplorationData",
  Discovered: [{ SystemName: SYSNAME, NumBodies: 12 }],
  BaseValue: 5_000_000,
  Bonus: 0,
  TotalEarnings: 5_000_000,
});

function seeded(): GameStateStore {
  const st = new GameStateStore();
  st.apply(j({ timestamp: TS, event: "FSDJump", StarSystem: SYSNAME, SystemAddress: SYS }));
  st.apply(scan);
  st.apply(fss);
  st.apply(saaSignals);
  return st;
}

describe("selling cartographic data", () => {
  let st: GameStateStore;
  beforeEach(() => {
    st = seeded();
  });

  it("keeps the biological signal count", () => {
    expect(st.bodies.get(KEY)?.biologicalSignals).toBe(3);
    st.apply(sellCartographic);
    expect(st.bodies.get(KEY)?.biologicalSignals).toBe(3);
  });

  it("keeps the DSS genus list", () => {
    st.apply(sellCartographic);
    const g = st.bodies.get(KEY)?.genusHints ?? [];
    expect(g.length).toBe(1);
  });

  it("keeps the body itself", () => {
    st.apply(sellCartographic);
    expect(st.bodies.has(KEY)).toBe(true);
    expect(st.bodies.get(KEY)?.bodyName).toBe(NAME);
  });

  it("keeps the physics, moved to the sold archive", () => {
    // The regression behind soldSystemView.test.ts, asserted from the store's own side.
    st.apply(sellCartographic);
    expect(st.physicsExplorationScan(KEY)).not.toBeNull();
  });

  // Review 2026-11-10 A9: a re-scan after the sale filled its gaps from the live map only, then deleted the archive.
  it("keeps what a re-scan after the sale does not repeat", () => {
    st.apply(j({ ...(scan as object), Composition: { Ice: 0.06, Rock: 0.627, Metal: 0.313 } }));
    st.apply(sellCartographic);
    st.apply(j({ ...(scan as object), Composition: {} }));
    expect(st.explorationScans.get(KEY)?.composition).toEqual({ Ice: 0.06, Rock: 0.627, Metal: 0.313 });
    expect(st.soldExplorationScans.has(KEY)).toBe(false);
  });
});

describe("selling the organic samples", () => {
  it("empties the unsold ledger but keeps the species on the body", () => {
    const st = seeded();
    st.apply(scanOrganic);
    st.apply(scanOrganic);
    st.apply(scanOrganic);

    const locksBefore = st.bodies.get(KEY)?.organicGenusLocks ?? [];
    expect(locksBefore.length).toBeGreaterThan(0);

    st.apply(
      j({
        timestamp: TS,
        event: "SellOrganicData",
        MarketID: 1,
        BioData: [
          {
            // Shape copied from the owner's 2023-10-11 log. `Variant` matters: the ledger key is
            // genus|species|variant, so a BioData row without it does not cancel the pending sale.
            Genus: "$Codex_Ent_Stratum_Genus_Name;",
            Genus_Localised: "Stratum",
            Species: "$Codex_Ent_Stratum_04_Name;",
            Species_Localised: "Stratum Tectonicas",
            Variant: "$Codex_Ent_Stratum_04_F_Name;",
            Variant_Localised: "Stratum Tectonicas - Green",
            Value: 19_010_800,
            Bonus: 0,
          },
        ],
      }),
    );

    // Paid for, so it must not still be counted as owed.
    expect(st.pendingOrganicSales.length).toBe(0);
    // But the plant was still there, and the backlog must not offer this body again.
    expect(st.bodies.get(KEY)?.organicGenusLocks.length).toBe(locksBefore.length);
    expect(st.bodies.get(KEY)?.biologicalSignals).toBe(3);
  });
});

describe("back on a body with a plant finished there before", () => {
  const sellOrganic = j({
    timestamp: TS,
    event: "SellOrganicData",
    BioData: [
      { Genus: "$Codex_Ent_Stratum_Genus_Name;", Species: "$Codex_Ent_Stratum_04_Name;", Variant: "$Codex_Ent_Stratum_04_F_Name;", Value: 19_010_800, Bonus: 0 },
    ],
  });
  /** What its row says in the app and on the HUD, after these lines. */
  const says = (...lines: JournalLine[]) => {
    let st = seeded();
    for (const l of lines) st.apply(l);
    // As after a restart.
    const again = new GameStateStore();
    again.hydrateJournalMergePayload(structuredClone(st.serializeJournalMergePayload()));
    st = again;
    st.apply(j({ timestamp: TS, event: "Location", StarSystem: SYSNAME, SystemAddress: SYS }));
    const body = buildSnapshot(st, null, "", "127.0.0.1", 0, [], 1).bodies.find((b) => b.state.key === KEY)!;
    const m = body.matches.find((x) => x.entry.displayName === "Stratum tectonicas")!;
    const locks = body.state.organicGenusLocks;
    const live = { speciesDisplay: "Stratum Tectonicas", sampleCount: 1 };
    const app = rowProgress(m, { live: null, locks } as unknown as RowContextValue)?.text;
    expect(speciesProgress(m, body.state, undefined, KEY)?.text).toBe(app);
    return { app, complete: m.organicAnalysisComplete, live: rowProgress({ ...m, organicAnalysisComplete: false }, { live, locks } as unknown as RowContextValue)?.text };
  };
  const died = j({ timestamp: TS, event: "Died" });

  it("says it is sold, where it only said it had been seen", () => {
    loadSpeciesDatabase();
    expect(says(scanOrganic)).toMatchObject({ app: "3/3", complete: true });
    expect(says(scanOrganic, sellOrganic)).toMatchObject({ app: "sold", complete: true });
    expect(says(j({ ...(scanOrganic as object), ScanType: "Log" }))).toMatchObject({ app: "seen", complete: false, live: "1/3" });
  });

  it("does not say it was seen when only others logged it there", () => {
    const m = { entry: { displayName: "Stratum tectonicas" } } as Parameters<typeof rowProgress>[0];
    const lock = { speciesLocalised: "Stratum Tectonicas", source: "spansh" as const };
    const both = (...locks: object[]) => [
      rowProgress(m, { live: null, locks } as unknown as RowContextValue)?.text,
      speciesProgress(m as never, { organicGenusLocks: locks } as never, undefined, KEY)?.text,
    ];
    expect(both(lock)).toEqual([undefined, undefined]);
    expect(both(lock, { ...lock, source: "codex" })).toEqual(["seen", "seen"]);
  });

  it("asks for the samples again when they were lost before the sale, and not when they were sold", () => {
    expect(says(scanOrganic, died)).toMatchObject({ app: "seen", complete: false });
    expect(says(scanOrganic, sellOrganic, died)).toMatchObject({ app: "sold", complete: true });
    const other = { Genus: "$Codex_Ent_Bacterial_Genus_Name;", Genus_Localised: "Bacterium", Species: "$Codex_Ent_Bacterial_01_Name;", Species_Localised: "Bacterium Aurasus", Variant: "$Codex_Ent_Bacterial_01_F_Name;", Variant_Localised: "Bacterium Aurasus - Teal" };
    expect(says(scanOrganic, sellOrganic, j({ ...(scanOrganic as object), ...other }), died)).toMatchObject({ app: "sold", complete: true });
  });
});
