/*
  The feeder store's reads of confirmed sightings (feederDb.ts): positions for the sector map, the per-system
  drill-down, and the species index the profile builder consumes. Moved out of FeederStore unchanged (1.4.4 class
  refactor); the class keeps one-line methods that call these.
*/
import { genusFromLandmark, occurrenceKey, type SpeciesIndexEntry } from "./csvImport.js";
import { asClaimOrigin, type ClaimOrigin } from "../shared/provenance.js";
import { queryOne, queryAll } from "./feederSql.js";
import type { FeederStore } from "./feederDb.js";

/**
 * Every confirmed sighting with the position of its system — the `confirmed` evidence for the
 * sector map (Phase 10 step 2).
 *
 * Bodies whose system has no coordinates are excluded rather than defaulted, because a body placed
 * at the origin would draw a false marker in the busiest part of the galaxy. Phase 2 took the
 * corpus to 100 % coordinate coverage, so this excludes nothing today.
 */
/**
 * @param publishableOnly drop claims that are the commander's own — see {@link isPublishableClaim}.
 * The sector map is written to `data/exomastery/`, which is tracked in git, so the export defaults
 * to excluding them. A caller that wants the owner's full picture asks for it explicitly.
 */
export function sightingPositions(
  s: FeederStore,
  publishableOnly = false,
): {
  x: number;
  y: number;
  z: number;
  bodyKey: string;
  speciesLabel: string;
  genus: string;
  claimOrigin: ClaimOrigin;
}[] {
  return queryAll<[number, number, number, string, number, string, string, string | null]>(
    s.db,
    `SELECT s.x, s.y, s.z, COALESCE(s.id64, CAST(s.id AS TEXT)), p.id, sg.species_label, sg.genus,
            sg.claim_origin
       FROM sightings sg
       JOIN planets p ON p.id = sg.planet_id
       JOIN systems s ON s.id = p.system_id
      WHERE s.x IS NOT NULL AND s.y IS NOT NULL AND s.z IS NOT NULL
        ${publishableOnly ? "AND COALESCE(sg.claim_origin, 'unknown') <> 'journal'" : ""}`,
    [],
  ).map((r) => ({
    x: r[0],
    y: r[1],
    z: r[2],
    // `${system}:${planet}` — stable per body, which is all the fold needs.
    bodyKey: `${r[3]}:${r[4]}`,
    speciesLabel: r[5],
    // Written by `applyCsvRows` from the landmark, so it is the corpus's own answer rather
    // than a word taken off the front of the species label.
    genus: r[6] ?? "",
    claimOrigin: asClaimOrigin(r[7]),
  }));
}

/**
 * Confirmed sightings grouped to the **system**, with its name — the per-sector drill-down
 * (Phase 10 step 4).
 *
 * The galaxy view aggregates to a 1280 ly cell; clicking one needs the systems inside it, and a
 * system needs a name to be worth hovering. Same coordinate rule as {@link sightingPositions}: a
 * system without a position is excluded rather than drawn at the origin.
 */
/** @param publishableOnly as {@link sightingPositions}. */
export function sightingSystems(
  s: FeederStore,
  publishableOnly = false,
): {
  systemKey: string;
  systemName: string;
  x: number;
  y: number;
  z: number;
  bodyKey: string;
  bodyName: string;
  speciesLabel: string;
  claimOrigin: ClaimOrigin;
}[] {
  return queryAll<[string, string, number, number, number, number, string, string, string | null]>(
    s.db,
    `SELECT COALESCE(s.id64, CAST(s.id AS TEXT)), s.display_name, s.x, s.y, s.z,
            p.id, p.display_body, sg.species_label, sg.claim_origin
       FROM sightings sg
       JOIN planets p ON p.id = sg.planet_id
       JOIN systems s ON s.id = p.system_id
      WHERE s.x IS NOT NULL AND s.y IS NOT NULL AND s.z IS NOT NULL
        ${publishableOnly ? "AND COALESCE(sg.claim_origin, 'unknown') <> 'journal'" : ""}`,
    [],
  ).map((r) => ({
    systemKey: r[0],
    systemName: r[1],
    x: r[2],
    y: r[3],
    z: r[4],
    bodyKey: `${r[0]}:${r[5]}`,
    bodyName: r[6],
    speciesLabel: r[7],
    claimOrigin: asClaimOrigin(r[8]),
  }));
}

/**
 * @param publishableOnly leave the commander's own claims out of the index.
 *
 * Defaults **on**, because this index is what the profile builder consumes and the profiles it
 * produces are written under each genus's `exomastery` folder, all 96 of which are tracked in git.
 * A journal claim reaching here would put the commander's own observations into a published model
 * without anyone choosing that.
 *
 * Today this changes nothing — no journal row has ever entered the corpus, so the gate matches
 * every row. It is here so the hole is closed before it can open, which is the only time closing
 * it is free.
 */
export function rebuildSpeciesIndex(s: FeederStore, publishableOnly = true): Record<string, SpeciesIndexEntry> {
  const out: Record<string, SpeciesIndexEntry> = {};
  const speciesRows = queryAll<[string, string, number]>(
    s.db,
    `SELECT species_norm, species_label, line_count FROM species_line_counts ORDER BY species_label COLLATE NOCASE`,
    [],
  );

  const occSql = `
    SELECT s.display_name AS systemName, p.display_body AS bodyName, p.body_subtype AS bodySubtype, p.distance_ls AS distanceLs, p.spansh_count AS spanshCount
    FROM sightings si
    JOIN planets p ON p.id = si.planet_id
    JOIN systems s ON s.id = p.system_id
    WHERE si.species_norm = ?
      ${publishableOnly ? "AND COALESCE(si.claim_origin, 'unknown') <> 'journal'" : ""}
    ORDER BY s.display_name COLLATE NOCASE, p.display_body COLLATE NOCASE`;

  for (const sr of speciesRows) {
    const speciesNorm = sr[0]!;
    const speciesLabelRow = sr[1]!;
    const lineCount = sr[2]!;
    const rawOcc = queryAll<[string, string, string, number | null, number | null]>(s.db, occSql, [
      speciesNorm,
    ]).map((row) => ({
      systemName: row[0]!,
      bodyName: row[1]!,
      bodySubtype: row[2]!,
      distanceLs: row[3],
      count: row[4],
    }));

    const occMap = new Map<string, SpeciesIndexEntry["occurrences"][number]>();
    for (const o of rawOcc) {
      const k = occurrenceKey(o.systemName, o.bodyName);
      if (!occMap.has(k))
        occMap.set(k, {
          systemName: o.systemName,
          bodyName: o.bodyName,
          bodySubtype: o.bodySubtype,
          distanceLs: o.distanceLs,
          count: o.count,
        });
    }
    const occurrences = [...occMap.values()];
    const systems = [...new Set(occurrences.map((x) => x.systemName.trim()).filter(Boolean))].sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" }),
    );
    const gRow = queryOne<[string]>(s.db, `SELECT genus FROM sightings WHERE species_norm = ? LIMIT 1`, [
      speciesNorm,
    ]);

    out[speciesLabelRow] = {
      genus: gRow?.[0]?.trim() || genusFromLandmark(speciesLabelRow),
      speciesLabel: speciesLabelRow,
      systems,
      occurrences,
      csvRowCount: lineCount,
    };
  }
  return out;
}
