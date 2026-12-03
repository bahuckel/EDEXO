import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import initSqlJs, { type Database, type SqlValue } from "sql.js";
import type { SpeciesIndexEntry, SpanshExoRow } from "./csvImport.js";
import { PROJECT_ROOT } from "./paths.js";
import type { ClaimOrigin } from "../shared/provenance.js";
import { runExec, queryOne } from "./feederSql.js";
import { META_CUMULATIVE, migrateSchema } from "./feederSchema.js";
import { writeFileAtomic } from "../server/atomicWrite.js";
// The sighting writes, the identity columns, the EDDN register and the sighting reads are functions over the store in
// these modules (1.4.4 class refactor); the members they call (transaction, setCumulativeCsvRows, the upserts) are not
// `private` for that reason.
import * as importFns from "./feederDbImport.js";
import * as identity from "./feederDbIdentity.js";
import * as eddn from "./feederDbEddn.js";
import * as sightings from "./feederDbSightings.js";

/**
 * sql.js's WebAssembly: `node_modules` in a checkout, `resources/sql-wasm/` in the packaged app, where
 * there is no node_modules — before that copy the in-app dump import failed at the first open
 * (code review A6, 2026-09-27).
 */
function wasmPath(file: string): string {
  const dev = join(PROJECT_ROOT, "node_modules", "sql.js", "dist", file);
  if (existsSync(dev)) return dev;
  return join(PROJECT_ROOT, "sql-wasm", file);
}

export type FeederStoreStats = {
  uniqueSystems: number;
  uniquePlanets: number;
  /** Unique (planet, species) pairs — deduped sightings */
  uniqueSightings: number;
  speciesLabels: number;
  cumulativeCsvRowsImported: number;
  /** Systems whose galactic coordinates are known — the region work needs them and they arrive late. */
  systemsWithCoords: number;
};

export class FeederStore {
  constructor(
    private readonly dbPath: string,
    readonly db: Database,
  ) {
    migrateSchema(this.db);
  }

  /**
   * Persist in-memory DB to disk (called after commits; optional extra flush after JSON-only workflows).
   *
   * Written beside it and renamed over it (review F-F3): writing the corpus in place meant a crash or
   * a full disk mid-write left a truncated database, the only copy of what was imported.
   */
  persist(): void {
    // Flushed before the rename and the rename retried while Windows holds the file (writeFileAtomic, plan 1.3).
    writeFileAtomic(this.dbPath, Buffer.from(this.db.export()), {});
    this.unsaved = false;
  }

  private held = 0;
  private unsaved = false;

  /**
   * The transactions inside `fn` reach disk once, when it ends (review 2026-11-07 §4.1): each one exported and
   * rewrote the whole database (119 MB), three or four times an import. A throw still saves what was committed
   * before it, as the per-transaction saves did.
   */
  holdWrites<T>(fn: () => T): T {
    this.held++;
    try {
      return fn();
    } finally {
      this.held--;
      if (this.held === 0 && this.unsaved) this.persist();
    }
  }

  transaction<T>(fn: () => T): T {
    try {
      this.db.run("BEGIN;");
      const r = fn();
      this.db.run("COMMIT;");
      if (this.held) this.unsaved = true;
      else this.persist();
      return r;
    } catch (e) {
      try {
        this.db.run("ROLLBACK;");
      } catch {
        /* ignore */
      }
      throw e;
    }
  }

  close(): void {
    this.db.close();
  }

  getCumulativeCsvRows(): number {
    const row = queryOne<[string]>(this.db, "SELECT v FROM meta WHERE k = ?", [META_CUMULATIVE]);
    if (!row) return 0;
    const n = Number(row[0]);
    return Number.isFinite(n) ? n : 0;
  }

  setCumulativeCsvRows(n: number): void {
    runExec(this.db, "INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", [
      META_CUMULATIVE,
      String(n),
    ]);
  }

  getStats(): FeederStoreStats {
    const rSys = queryOne<SqlValue[]>(this.db, "SELECT COUNT(*) AS c FROM systems", []);
    const rPl = queryOne<SqlValue[]>(this.db, "SELECT COUNT(*) AS c FROM planets", []);
    const rSi = queryOne<SqlValue[]>(this.db, "SELECT COUNT(*) AS c FROM sightings", []);
    const rSp = queryOne<SqlValue[]>(this.db, "SELECT COUNT(*) AS c FROM species_line_counts", []);
    const uniqueSystems = Number(rSys?.[0] ?? 0);
    const uniquePlanets = Number(rPl?.[0] ?? 0);
    const uniqueSightings = Number(rSi?.[0] ?? 0);
    const speciesLabels = Number(rSp?.[0] ?? 0);
    const rCoords = queryOne<SqlValue[]>(
      this.db,
      "SELECT COUNT(*) AS c FROM systems WHERE x IS NOT NULL AND y IS NOT NULL AND z IS NOT NULL",
      [],
    );
    return {
      uniqueSystems,
      uniquePlanets,
      uniqueSightings,
      speciesLabels,
      cumulativeCsvRowsImported: this.getCumulativeCsvRows(),
      systemsWithCoords: Number(rCoords?.[0] ?? 0),
    };
  }

  tryMigrateFromIndexJsonFile(path: string): boolean {
    return importFns.tryMigrateFromIndexJsonFile(this, path);
  }

  importFromParsedIndexJson(parsed: unknown): boolean {
    return importFns.importFromParsedIndexJson(this, parsed);
  }

  rebuildLegacySpeciesMap(
    speciesRaw: Record<string, Record<string, unknown>>,
  ): Record<string, SpeciesIndexEntry> {
    return importFns.rebuildLegacySpeciesMap(speciesRaw);
  }

  applyCsvRows(rows: SpanshExoRow[], claimOrigin: ClaimOrigin = "unknown"): void {
    importFns.applyCsvRows(this, rows, claimOrigin);
  }

  applyEddnSightings(rows: importFns.EddnSightingRow[]): number {
    return importFns.applyEddnSightings(this, rows);
  }

  ensureSystem(norm: string, display: string): number {
    return importFns.ensureSystem(this, norm, display);
  }

  ensurePlanet(
    systemId: number,
    bodyNorm: string,
    displayBody: string,
    bodySubtype: string,
    distanceLs: number | null,
    spanshCount: number | null,
  ): number {
    return importFns.ensurePlanet(this, systemId, bodyNorm, displayBody, bodySubtype, distanceLs, spanshCount);
  }

  upsertSightingRow(
    systemName: string,
    bodyName: string,
    bodySubtype: string,
    distanceLs: number | null,
    speciesLabel: string,
    genus: string,
    spanshCount: number | null,
    claimOrigin: ClaimOrigin = "unknown",
  ): boolean {
    return importFns.upsertSightingRow(
      this,
      systemName,
      bodyName,
      bodySubtype,
      distanceLs,
      speciesLabel,
      genus,
      spanshCount,
      claimOrigin,
    );
  }

  planetIdentityRows(): ReturnType<typeof identity.planetIdentityRows> {
    return identity.planetIdentityRows(this);
  }

  setBodyIdentity(rows: Parameters<typeof identity.setBodyIdentity>[1]): number {
    return identity.setBodyIdentity(this, rows);
  }

  setBodyIdentityByName(rows: Parameters<typeof identity.setBodyIdentityByName>[1]): number {
    return identity.setBodyIdentityByName(this, rows);
  }

  setSystemEdsmIds(rows: Parameters<typeof identity.setSystemEdsmIds>[1]): number {
    return identity.setSystemEdsmIds(this, rows);
  }

  planetsByIdentity(): ReturnType<typeof identity.planetsByIdentity> {
    return identity.planetsByIdentity(this);
  }

  setBodyMapped(rows: Parameters<typeof identity.setBodyMapped>[1]): number {
    return identity.setBodyMapped(this, rows);
  }

  setSystemCoordsById64(rows: Parameters<typeof identity.setSystemCoordsById64>[1]): number {
    return identity.setSystemCoordsById64(this, rows);
  }

  upsertEddnBody(o: eddn.EddnBodyObservation): "created" | "updated" | "ignored" {
    return eddn.upsertEddnBody(this, o);
  }

  sightingPositions(publishableOnly = false): ReturnType<typeof sightings.sightingPositions> {
    return sightings.sightingPositions(this, publishableOnly);
  }

  sightingSystems(publishableOnly = false): ReturnType<typeof sightings.sightingSystems> {
    return sightings.sightingSystems(this, publishableOnly);
  }

  eddnBodyPositions(): ReturnType<typeof eddn.eddnBodyPositions> {
    return eddn.eddnBodyPositions(this);
  }

  eddnStats(): ReturnType<typeof eddn.eddnStats> {
    return eddn.eddnStats(this);
  }

  mappedCoverage(): ReturnType<typeof identity.mappedCoverage> {
    return identity.mappedCoverage(this);
  }

  systemIdentityRows(): ReturnType<typeof identity.systemIdentityRows> {
    return identity.systemIdentityRows(this);
  }

  setSystemId64(rows: Parameters<typeof identity.setSystemId64>[1]): number {
    return identity.setSystemId64(this, rows);
  }

  systemId64Coverage(): ReturnType<typeof identity.systemId64Coverage> {
    return identity.systemId64Coverage(this);
  }

  identityCoverage(): ReturnType<typeof identity.identityCoverage> {
    return identity.identityCoverage(this);
  }

  duplicateIdentityGroups(): ReturnType<typeof identity.duplicateIdentityGroups> {
    return identity.duplicateIdentityGroups(this);
  }

  systemsMissingCoords(): string[] {
    return identity.systemsMissingCoords(this);
  }

  setSystemCoords(rows: Parameters<typeof identity.setSystemCoords>[1]): number {
    return identity.setSystemCoords(this, rows);
  }

  systemCoords(): Map<number, { x: number; y: number; z: number }> {
    return identity.systemCoords(this);
  }

  rebuildSpeciesIndex(publishableOnly = true): Record<string, SpeciesIndexEntry> {
    return sightings.rebuildSpeciesIndex(this, publishableOnly);
  }
}

/** WASM SQLite — same file format as native SQLite; avoids Node ABI issues with native addons. */
export async function openFeederStore(dbPath: string): Promise<FeederStore> {
  const SQL = await initSqlJs({ locateFile: (file: string) => wasmPath(file) });
  mkdirSync(dirname(dbPath), { recursive: true });
  let db: Database;
  if (existsSync(dbPath)) {
    const buf = readFileSync(dbPath);
    db = new SQL.Database(buf);
  } else {
    db = new SQL.Database();
  }
  const store = new FeederStore(dbPath, db);
  store.persist();
  return store;
}
