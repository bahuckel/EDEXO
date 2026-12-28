/**
 * My discoveries, Exobiology: a species named only by the composition scanner (a `CodexEntry`, no landing) was flagged
 * among the body's candidates and missing from the list, which was the foot catalogue alone.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { footConfirmationLabel } from "../src/shared/footConfirmationLabel";
import { findsNotInCatalogue, ownFindsNewestFirst } from "../src/server/ownFinds";
import { ownFootEntriesNewestFirst } from "../src/server/footScannedCatalog";
import { GameStateStore } from "../src/server/gameState";
import { getProjectRoot } from "../src/server/paths";
import { loadSpeciesDatabase } from "../src/server/snapshot";
import type { JournalLine, OwnFindEntry, SpeciesDatabase } from "../src/shared/types";

const SYS = 4242424242421;
const NAME = "Test Sector AB-C d1-2";
const j = (o: Record<string, unknown>) => ({ SystemAddress: SYS, StarSystem: NAME, ...o }) as unknown as JournalLine;

const jump = j({ timestamp: "2026-12-24T04:00:00Z", event: "FSDJump", StarPos: [1, 2, 3] });
const scan = (id: number) =>
  j({ timestamp: "2026-12-24T04:01:00Z", event: "Scan", ScanType: "Detailed", BodyName: `${NAME} ${id}`, BodyID: id, PlanetClass: "High metal content body", AtmosphereType: "CarbonDioxide", SurfaceGravity: 3.2, SurfaceTemperature: 180, SurfacePressure: 1500, Landable: true, Volcanism: "", WasDiscovered: false, WasMapped: false });
const comp = (id: number, name: string, symbol: string, at: string) =>
  j({ timestamp: at, event: "CodexEntry", Name: symbol, Name_Localised: name, SubCategory: "$Codex_SubCategory_Organic_Structures;", Category: "$Codex_Category_Biology;", Region: "$Codex_RegionName_3;", Region_Localised: "Ryker's Hope", System: NAME, BodyID: id });
const foot = (id: number, type: string, at: string) =>
  j({ timestamp: at, event: "ScanOrganic", ScanType: type, Genus: "$Codex_Ent_Osseus_Genus_Name;", Genus_Localised: "Osseus", Species: "$Codex_Ent_Osseus_05_Name;", Species_Localised: "Osseus Cornibus", Variant: "$Codex_Ent_Osseus_05_F_Name;", Variant_Localised: "Osseus Cornibus - Turquoise", Body: id });

const OSSEUS = (id: number, at: string) => comp(id, "Osseus Cornibus - Turquoise", "$Codex_Ent_Osseus_05_F_Name;", at);
const TUSSOCK = (id: number, at: string) => comp(id, "Tussock Divisa - Yellow", "$Codex_Ent_Tussocks_10_F_Name;", at);

let db: SpeciesDatabase;
let st: GameStateStore;
const feed = (...lines: JournalLine[]) => lines.forEach((l) => st.apply(l));
const list = () => ownFindsNewestFirst(st, getProjectRoot());
const here = (rows: OwnFindEntry[], body: number) => rows.filter((r) => r.systemAddress === SYS && r.bodyId === body);

beforeEach(() => {
  db = loadSpeciesDatabase();
  st = new GameStateStore();
  feed(jump);
});

describe("the Exobiology list", () => {
  it("has the species only the composition scanner named, with their body and marked as such", () => {
    feed(scan(31), TUSSOCK(31, "2026-12-24T04:08:55Z"), OSSEUS(31, "2026-12-24T05:03:28Z"));
    const rows = here(list(), 31);
    expect(rows.map((r) => r.variantLocalised)).toEqual(["Osseus Cornibus - Turquoise", "Tussock Divisa - Yellow"]);
    expect(rows[0]).toMatchObject({
      recordedAt: "2026-12-24T05:03:28Z",
      confirmationSource: "composition",
      bodyName: `${NAME} 31`,
      starSystem: NAME,
      planetClass: "High metal content body",
      surfaceTemperatureK: 180,
    });
    expect(rows.every((r) => r.speciesEntryId && r.tempBandMinK! > 0)).toBe(true);
    expect(footConfirmationLabel(rows[0]!.confirmationSource)).toBe("Comp scan");
    // The catalogue teaches the predictions: nothing of this goes in.
    expect(here(ownFootEntriesNewestFirst(getProjectRoot()), 31)).toEqual([]);
  });

  it("has a species once, by the stronger scan, whichever came first", () => {
    feed(scan(32), OSSEUS(32, "2026-12-24T04:08:00Z"), foot(32, "Log", "2026-12-24T04:09:00Z"));
    expect(here(list(), 32).map((r) => r.confirmationSource)).toEqual(["log"]);
    feed(foot(32, "Sample", "2026-12-24T04:10:00Z"), foot(32, "Analyse", "2026-12-24T04:11:00Z"), OSSEUS(32, "2026-12-24T04:12:00Z"));
    expect(here(list(), 32).map((r) => r.confirmationSource)).toEqual(["analyse"]);
  });

  it("keeps a find on a body that was never scanned, and fills the body in when the scan comes", () => {
    feed(OSSEUS(33, "2026-12-24T04:08:00Z"));
    expect(here(list(), 33)).toMatchObject([{ planetClass: "", tempBandMinK: null, confirmationSource: "composition" }]);
    feed(scan(33));
    expect(here(list(), 33)).toMatchObject([{ planetClass: "High metal content body" }]);
  });

  it("has a foot scan the catalogue could not take, for want of the body's scan", () => {
    feed(foot(34, "Log", "2026-12-24T04:09:00Z"), foot(34, "Sample", "2026-12-24T04:10:00Z"));
    expect(here(list(), 34)).toMatchObject([{ confirmationSource: "sample", variantLocalised: "Osseus Cornibus - Turquoise" }]);
  });

  it("leaves out what is not this commander's own scan of this body", () => {
    feed(scan(35), OSSEUS(35, "2026-12-24T04:08:00Z"));
    const locks = st.bodies.get(`${SYS}:35`)!.organicGenusLocks;
    const own = locks[0]!;
    locks.splice(0, 1, { ...own, source: "spansh" }, { ...own, speciesLocalised: "Osseus Discus", variantLocalised: "", fromSibling: true });
    expect(findsNotInCatalogue(st, [], db).rows).toEqual([]);
  });

  it("waits for a body's own scan without looking at every body again", () => {
    feed(OSSEUS(38, "2026-12-24T04:08:00Z"));
    const waiting = list();
    const walk = vi.spyOn(st.bodies, "withLife");
    feed(scan(39));
    expect(list()).toBe(waiting);
    expect(walk).not.toHaveBeenCalled();
    feed(scan(38));
    expect(here(list(), 38)).toMatchObject([{ planetClass: "High metal content body" }]);
    walk.mockRestore();
  });

  it("is the same array until something is found: it goes with every push", () => {
    feed(scan(36), OSSEUS(36, "2026-12-24T04:08:00Z"));
    const first = list();
    feed(scan(37));
    expect(list()).toBe(first);
    feed(TUSSOCK(36, "2026-12-24T04:20:00Z"));
    expect(list()).not.toBe(first);
    expect(here(list(), 36)).toHaveLength(2);
  });
});
