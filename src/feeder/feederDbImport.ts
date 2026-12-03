/*
  The feeder store's writes of sightings (feederDb.ts): the legacy index JSON restore, Spansh CSV rows, EDDN
  sightings, and the system / planet / sighting upserts under them. Moved out of FeederStore unchanged (1.4.4 class
  refactor); the class keeps one-line methods that call these.
*/
import { readFileSync } from "node:fs";
import { genusFromLandmark, type SpeciesIndexEntry, type SpanshExoRow } from "./csvImport.js";
import type { ClaimOrigin } from "../shared/provenance.js";
import { runExec, queryOne, normSystem, normBody, normSpeciesLabel } from "./feederSql.js";
import type { FeederStore } from "./feederDb.js";

/** Read JSON file at path; returns true when data was imported into an empty DB. */
export function tryMigrateFromIndexJsonFile(s: FeederStore, path: string): boolean {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    return false;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }
  return s.importFromParsedIndexJson(parsed);
}

/**
 * Import legacy index (v2 or v1 shape). Only runs when {@link getStats}.uniqueSystems is 0.
 */
export function importFromParsedIndexJson(s: FeederStore, parsed: unknown): boolean {
  if (!parsed || typeof parsed !== "object") return false;
  if (s.getStats().uniqueSystems > 0) return false;

  const o = parsed as Record<string, unknown>;
  let speciesMap: Record<string, SpeciesIndexEntry>;
  let cumulative = 0;

  if (o.formatVersion === 2 && o.species && typeof o.species === "object" && !Array.isArray(o.species)) {
    speciesMap = o.species as Record<string, SpeciesIndexEntry>;
    cumulative =
      typeof o.cumulativeCsvRowsImported === "number" && Number.isFinite(o.cumulativeCsvRowsImported)
        ? o.cumulativeCsvRowsImported
        : 0;
  } else {
    const speciesRaw = o.species;
    if (!speciesRaw || typeof speciesRaw !== "object" || Array.isArray(speciesRaw)) return false;
    speciesMap = s.rebuildLegacySpeciesMap(speciesRaw as Record<string, Record<string, unknown>>);
    cumulative =
      typeof o.csvRowCount === "number" && Number.isFinite(o.csvRowCount) ? (o.csvRowCount as number) : 0;
  }

  if (Object.keys(speciesMap).length === 0) return false;

  s.transaction(() => {
    for (const [label, entry] of Object.entries(speciesMap)) {
      const speciesLabel = entry.speciesLabel?.trim() || label;
      const snorm = normSpeciesLabel(speciesLabel);
      runExec(
        s.db,
        `INSERT INTO species_line_counts (species_norm, species_label, line_count) VALUES (?, ?, ?)
           ON CONFLICT(species_norm) DO UPDATE SET
             line_count = species_line_counts.line_count + excluded.line_count,
             species_label = excluded.species_label`,
        [snorm, speciesLabel, entry.csvRowCount],
      );

      for (const occ of entry.occurrences) {
        // Restoring a legacy index: the file predates origin tracking and carries no feed, so
        // these rows stay `unknown`. Guessing "exomastery" here would be the most likely answer
        // and still a fabrication, on the largest block of rows in the corpus.
        s.upsertSightingRow(
          occ.systemName,
          occ.bodyName,
          occ.bodySubtype ?? "",
          occ.distanceLs,
          speciesLabel,
          entry.genus,
          occ.count ?? null,
          "unknown",
        );
      }
    }
    s.setCumulativeCsvRows(cumulative);
  });
  return true;
}

export function rebuildLegacySpeciesMap(
  speciesRaw: Record<string, Record<string, unknown>>,
): Record<string, SpeciesIndexEntry> {
  const rebuilt: Record<string, SpeciesIndexEntry> = {};
  for (const [label, v] of Object.entries(speciesRaw)) {
    if (!v || typeof v !== "object") continue;
    const systemsArr = Array.isArray(v.systems)
      ? (v.systems as unknown[]).filter((s): s is string => typeof s === "string")
      : [];
    const occ: SpeciesIndexEntry["occurrences"] = [];
    const planets = v.planets;
    if (Array.isArray(planets)) {
      for (const p of planets) {
        if (!p || typeof p !== "object") continue;
        const rec = p as Record<string, unknown>;
        const sn = String(rec.systemName ?? "").trim();
        const bn = String(rec.bodyName ?? "").trim();
        if (!sn || !bn) continue;
        occ.push({
          systemName: sn,
          bodyName: bn,
          bodySubtype: typeof rec.bodySubtype === "string" ? rec.bodySubtype : "",
          count: typeof rec.count === "number" && Number.isFinite(rec.count) ? rec.count : null,
          distanceLs:
            typeof rec.distanceLs === "number" && Number.isFinite(rec.distanceLs) ? rec.distanceLs : null,
        });
      }
    }
    const genus = String(v.genus ?? "").trim() || "Unknown";
    const speciesLabel = String(v.speciesLabel ?? label).trim() || label;
    const systems =
      systemsArr.length > 0
        ? [...new Set(systemsArr.map((s) => s.trim()).filter(Boolean))]
        : [...new Set(occ.map((x) => x.systemName))];
    rebuilt[label] = {
      genus,
      speciesLabel,
      systems,
      occurrences: occ,
      csvRowCount:
        typeof v.csvRowCount === "number" && Number.isFinite(v.csvRowCount)
          ? (v.csvRowCount as number)
          : occ.length,
    };
  }
  return rebuilt;
}

/**
 * @param claimOrigin which feed these rows came from. Defaults to `unknown` so an older caller
 * cannot silently mislabel a whole import as Exomastery when it was a route export.
 */
export function applyCsvRows(s: FeederStore, rows: SpanshExoRow[], claimOrigin: ClaimOrigin = "unknown"): void {
  if (rows.length === 0) return;
  s.transaction(() => {
    s.setCumulativeCsvRows(s.getCumulativeCsvRows() + rows.length);
    for (const row of rows) {
      const label = row.landmarkSubtype.trim();
      if (!label) continue;
      const snorm = normSpeciesLabel(label);
      runExec(
        s.db,
        `INSERT INTO species_line_counts (species_norm, species_label, line_count) VALUES (?, ?, 1)
           ON CONFLICT(species_norm) DO UPDATE SET line_count = line_count + 1, species_label = excluded.species_label`,
        [snorm, label],
      );
      const genus = genusFromLandmark(label);
      s.upsertSightingRow(
        row.systemName,
        row.bodyName,
        row.bodySubtype,
        row.distanceToArrival,
        label,
        genus,
        row.count,
        claimOrigin,
      );
    }
  });
}

/** The rows {@link applyEddnSightings} takes: one EDDN sighting each. */
export type EddnSightingRow = {
  systemName: string;
  bodyName: string;
  bodySubtype: string;
  distanceLs: number | null;
  speciesLabel: string;
  genus: string;
};

/**
 * Sightings seen on EDDN (the bio-collector export), attributed `eddn`.
 *
 * Not `applyCsvRows`: that also counts Spansh CSV lines per species, which feed a profile's
 * `csvRows` provenance, and an EDDN scan is not a CSV line. Returns how many were new.
 */
export function applyEddnSightings(s: FeederStore, rows: EddnSightingRow[]): number {
  if (rows.length === 0) return 0;
  let added = 0;
  s.transaction(() => {
    for (const r of rows) {
      if (s.upsertSightingRow(r.systemName, r.bodyName, r.bodySubtype, r.distanceLs, r.speciesLabel, r.genus, null, "eddn"))
        added++;
    }
  });
  return added;
}

export function ensureSystem(s: FeederStore, norm: string, display: string): number {
  runExec(
    s.db,
    "INSERT INTO systems (norm_name, display_name) VALUES (?, ?) ON CONFLICT(norm_name) DO NOTHING",
    [norm, display],
  );
  const row = queryOne<[number]>(s.db, "SELECT id FROM systems WHERE norm_name = ?", [norm]);
  if (!row) throw new Error("feederDb: missing system row");
  return row[0];
}

export function ensurePlanet(
  s: FeederStore,
  systemId: number,
  bodyNorm: string,
  displayBody: string,
  bodySubtype: string,
  distanceLs: number | null,
  spanshCount: number | null,
): number {
  runExec(
    s.db,
    `INSERT INTO planets (system_id, norm_body, display_body, body_subtype, distance_ls, spansh_count)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(system_id, norm_body) DO UPDATE SET
         display_body = excluded.display_body,
         body_subtype = CASE
           WHEN TRIM(COALESCE(planets.body_subtype, '')) = '' AND TRIM(COALESCE(excluded.body_subtype, '')) != ''
           THEN excluded.body_subtype
           ELSE planets.body_subtype
         END,
         distance_ls = COALESCE(planets.distance_ls, excluded.distance_ls),
         spansh_count = COALESCE(planets.spansh_count, excluded.spansh_count)`,
    [systemId, bodyNorm, displayBody, bodySubtype ?? "", distanceLs, spanshCount],
  );
  const row = queryOne<[number]>(s.db, "SELECT id FROM planets WHERE system_id = ? AND norm_body = ?", [
    systemId,
    bodyNorm,
  ]);
  if (!row) throw new Error("feederDb: missing planet row");
  return row[0];
}

/**
 * @param claimOrigin who is asserting this species is on this body. See `shared/provenance.ts`.
 */
export function upsertSightingRow(
  s: FeederStore,
  systemName: string,
  bodyName: string,
  bodySubtype: string,
  distanceLs: number | null,
  speciesLabel: string,
  genus: string,
  spanshCount: number | null,
  claimOrigin: ClaimOrigin = "unknown",
): boolean {
  const sn = normSystem(systemName);
  const bn = normBody(bodyName);
  if (!sn || !bn) return false;
  const sid = s.ensureSystem(sn, systemName.trim());
  const pid = s.ensurePlanet(sid, bn, bodyName.trim(), bodySubtype, distanceLs, spanshCount);
  const speciesNorm = normSpeciesLabel(speciesLabel);
  /**
   * `INSERT OR IGNORE` would keep whatever origin arrived first, which gets the one case that
   * matters backwards: a species already known from a Spansh export, then scanned by the owner
   * themselves, would stay attributed to Spansh and never show as theirs.
   *
   * So the row is kept — it is the same sighting, and re-inserting would lose nothing but gain
   * nothing — and only the attribution is allowed to improve. First-hand wins over second-hand;
   * anything wins over `unknown` or a NULL left by a pre-schema-4 import. Nothing else about the
   * row is touched, so this cannot alter a count.
   */
  /**
   * Newness is asked before the write, not inferred from it.
   *
   * The old `INSERT OR IGNORE` could report it with `getRowsModified()`, because a conflict
   * modified nothing. An upsert that improves the origin modifies a row every time, so that
   * signal now always says "new" — and this return value is what the import reports to the owner
   * as bodies added. Asking first keeps the count honest.
   */
  const existed =
    queryOne<[number]>(s.db, "SELECT 1 FROM sightings WHERE planet_id = ? AND species_norm = ?", [
      pid,
      speciesNorm,
    ]) !== undefined;
  runExec(
    s.db,
    `INSERT INTO sightings (planet_id, species_norm, genus, species_label, claim_origin)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(planet_id, species_norm) DO UPDATE SET
         claim_origin = CASE
           WHEN excluded.claim_origin = 'journal' THEN excluded.claim_origin
           WHEN sightings.claim_origin IS NULL OR sightings.claim_origin = 'unknown'
             THEN excluded.claim_origin
           ELSE sightings.claim_origin
         END`,
    [pid, speciesNorm, genus, speciesLabel.trim(), claimOrigin],
  );
  return !existed;
}
