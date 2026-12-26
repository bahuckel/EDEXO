/**
 * A foot-scan catalogue with a damaged row (a file edited by hand): a row without `speciesLocalised` threw in every
 * snapshot, so nothing on screen moved. The row is read with empty texts, or left out when it names no body or species,
 * and the file is copied beside itself before a save can write the readable rows alone.
 */
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadFootScannedCatalog, readableFootRows, resetFootScannedCatalogForTests } from "../src/server/footScannedStore";
import { catalogPath } from "../src/server/footScannedProfile";
import { findsNotInCatalogue } from "../src/server/ownFinds";
import { GameStateStore } from "../src/server/gameState";
import type { FootScannedEntry, SpeciesDatabase } from "../src/shared/types";

const row = (o: Partial<FootScannedEntry> = {}) =>
  ({
    id: "4242424242421:7:osseus",
    recordedAt: "2026-01-02T03:04:05Z",
    planetClass: "Rocky body",
    atmosphereNorm: "",
    surfacePressure: null,
    surfaceTemperatureK: 180,
    tempBandMinK: 170,
    tempBandMaxK: 190,
    tempMidK: 180,
    starSystem: "Test Sector AB-C d1-2",
    systemAddress: 4242424242421,
    bodyId: 7,
    bodyName: "Test Sector AB-C d1-2 7",
    genusLocalised: "Osseus",
    genusSymbol: "$Codex_Ent_Osseus_Genus_Name;",
    speciesLocalised: "Osseus Cornibus",
    speciesSymbol: "$Codex_Ent_Osseus_05_Name;",
    variantLocalised: "",
    speciesEntryId: null,
    dbProbableSpeciesId: null,
    dbProbableDisagreed: false,
    ...o,
  }) as FootScannedEntry;
const without = (k: keyof FootScannedEntry) => {
  const r = { ...row() } as Record<string, unknown>;
  delete r[k];
  return r;
};

const kept: string[] = [];
afterEach(() => resetFootScannedCatalogForTests());
afterAll(() => kept.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("damaged rows of the foot-scan catalogue", () => {
  it("fills a missing text and keeps the rest of the row", () => {
    const [r] = readableFootRows([without("speciesLocalised")]);
    expect(r).toMatchObject({ speciesLocalised: "", genusLocalised: "Osseus", bodyId: 7, tempMidK: 180 });
    expect(readableFootRows([without("recordedAt")])[0]!.recordedAt).toBe("");
  });

  it("leaves out what names no body or no species", () => {
    const bad = [null, 5, "x", {}, without("id"), without("bodyId"), { ...row(), systemAddress: "12" }];
    const nameless = { id: "a", systemAddress: 4242424242421, bodyId: 1 };
    expect(readableFootRows([...bad, nameless, row()])).toEqual([row()]);
  });

  it("gives an undamaged list back as it is", () => {
    const rows = [row(), row({ id: "b", variantLocalised: "Osseus Cornibus - Turquoise" })];
    expect(readableFootRows(rows)).toBe(rows);
  });

  it("lets the Exobiology list be made", () => {
    const db = { species: [] } as unknown as SpeciesDatabase;
    const damaged = [without("speciesLocalised")];
    expect(() => findsNotInCatalogue(new GameStateStore(), damaged as never, db)).toThrow();
    expect(findsNotInCatalogue(new GameStateStore(), readableFootRows(damaged), db).rows).toEqual([]);
  });

  it("keeps one copy of the damaged file beside it", () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "edexo-foot-"));
    kept.push(root);
    const dir = path.join(root, "data");
    const before = process.env.EDEXO_USER_DATA_DIR;
    process.env.EDEXO_USER_DATA_DIR = dir;
    try {
      const file = catalogPath(root);
      expect(path.resolve(file).startsWith(path.resolve(root))).toBe(true);
      mkdirSync(path.dirname(file), { recursive: true });
      const text = JSON.stringify({ formatVersion: 1, entries: [null, row()] });
      writeFileSync(file, text);
      expect(loadFootScannedCatalog(root).entries).toEqual([row()]);
      resetFootScannedCatalogForTests();
      loadFootScannedCatalog(root);
      const copies = readdirSync(path.dirname(file)).filter((f) => f.includes(".damaged-"));
      expect(copies).toHaveLength(1);
      expect(readFileSync(path.join(path.dirname(file), copies[0]!), "utf8")).toBe(text);
      expect(readFileSync(file, "utf8")).toBe(text);
    } finally {
      if (before === undefined) delete process.env.EDEXO_USER_DATA_DIR;
      else process.env.EDEXO_USER_DATA_DIR = before;
    }
  });
});
