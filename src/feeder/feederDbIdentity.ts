/*
  The feeder store's identity and position columns (feederDb.ts): body ids, EDSM ids, system id64, the mapped
  flag, coordinates, and the coverage counts over them. Moved out of FeederStore unchanged (1.4.4 class refactor);
  the class keeps one-line methods that call these.
*/
import { runExec, queryOne, queryAll, normSystem, normBody } from "./feederSql.js";
import type { FeederStore } from "./feederDb.js";

/** Systems with no coordinates yet, display names, for the batch fetch. */
/**
 * Every planet row with the two names it is keyed by and whatever identity it already carries.
 *
 * The backfill joins against this by `(normSystem, normBody)` because that is the only key the
 * corpus has today. Replacing that join with `(system_id, body_id)` is the point of the exercise,
 * but the bootstrap has to start from where the data is.
 */
export function planetIdentityRows(s: FeederStore): {
  planetId: number;
  systemId: number;
  normSystem: string;
  normBody: string;
  displayBody: string;
  bodyId: number | null;
  edsmId: number | null;
  systemEdsmId: number | null;
}[] {
  return queryAll<[number, number, string, string, string, number | null, number | null, number | null]>(
    s.db,
    `SELECT p.id, p.system_id, s.norm_name, p.norm_body, p.display_body, p.body_id, p.edsm_id, s.edsm_id
       FROM planets p JOIN systems s ON s.id = p.system_id
      ORDER BY p.id`,
    [],
  ).map((r) => ({
    planetId: r[0],
    systemId: r[1],
    normSystem: r[2],
    normBody: r[3],
    displayBody: r[4],
    bodyId: r[5],
    edsmId: r[6],
    systemEdsmId: r[7],
  }));
}

/**
 * Write in-system BodyID and EDSM's body id onto planet rows.
 *
 * `COALESCE` on the existing value, so a second run is a no-op rather than a rewrite, and so a
 * later source cannot silently replace an identity already established.
 */
export function setBodyIdentity(
  s: FeederStore,
  rows: { planetId: number; bodyId: number | null; edsmId: number | null }[],
): number {
  if (rows.length === 0) return 0;
  let written = 0;
  s.transaction(() => {
    for (const r of rows) {
      runExec(
        s.db,
        `UPDATE planets SET body_id = COALESCE(body_id, ?), edsm_id = COALESCE(edsm_id, ?) WHERE id = ?`,
        [r.bodyId, r.edsmId, r.planetId],
      );
      written += s.db.getRowsModified();
    }
  });
  return written;
}

/**
 * Write in-system `BodyID` and `body_id64` onto planet rows addressed by **name**.
 *
 * A Spansh route export names bodies; it does not know the corpus's own row ids. The corpus keys
 * planets by `(system_id, norm_body)` already, so the join is the same one `applyCsvRows` uses to
 * insert them, and a row the file mentions but the corpus has never seen is simply not there to
 * update — the landmark rows create it first, so this runs after them.
 *
 * `COALESCE` for the same reason as {@link setBodyIdentity}: a second run is a no-op, and a later
 * source cannot quietly replace an identity already established by an earlier one.
 */
export function setBodyIdentityByName(
  s: FeederStore,
  rows: { systemName: string; bodyName: string; bodyId: number; bodyId64: string | null }[],
): number {
  if (rows.length === 0) return 0;
  let written = 0;
  s.transaction(() => {
    for (const r of rows) {
      runExec(
        s.db,
        `UPDATE planets
            SET body_id = COALESCE(body_id, ?),
                body_id64 = COALESCE(body_id64, ?)
          WHERE norm_body = ?
            AND system_id = (SELECT id FROM systems WHERE norm_name = ?)`,
        [r.bodyId, r.bodyId64, normBody(r.bodyName), normSystem(r.systemName)],
      );
      written += s.db.getRowsModified();
    }
  });
  return written;
}

/** Write EDSM's small integer system id. `id64` stays NULL — it is Phase 2's, and re-collected. */
export function setSystemEdsmIds(s: FeederStore, rows: { normSystem: string; edsmId: number }[]): number {
  if (rows.length === 0) return 0;
  let written = 0;
  s.transaction(() => {
    for (const r of rows) {
      runExec(s.db, "UPDATE systems SET edsm_id = COALESCE(edsm_id, ?) WHERE norm_name = ?", [
        r.edsmId,
        r.normSystem,
      ]);
      written += s.db.getRowsModified();
    }
  });
  return written;
}

/**
 * Corpus bodies keyed by the game's own identity, `${systemId64}:${bodyId}`.
 *
 * This is acceptance rule 2 made usable: a third-party row joins to a corpus row through two
 * integers the game itself assigns, with **no string comparison anywhere in the path**. Bodies
 * that Phase 1 could not name are simply absent — an unidentified body cannot be joined by
 * identity, and joining it by name is the thing this replaces.
 */
export function planetsByIdentity(
  s: FeederStore,
): Map<string, { planetId: number; isMapped: boolean | null; mappedSeenAt: string | null }> {
  const out = new Map<
    string,
    { planetId: number; isMapped: boolean | null; mappedSeenAt: string | null }
  >();
  for (const [pid, sysId64, bodyId, isMapped, seenAt] of queryAll<
    [number, string, number, number | null, string | null]
  >(
    s.db,
    `SELECT p.id, s.id64, p.body_id, p.is_mapped, p.mapped_seen_at
       FROM planets p JOIN systems s ON s.id = p.system_id
      WHERE s.id64 IS NOT NULL AND p.body_id IS NOT NULL`,
    [],
  )) {
    out.set(`${sysId64}:${bodyId}`, {
      planetId: pid,
      isMapped: isMapped === null ? null : isMapped === 1,
      mappedSeenAt: seenAt,
    });
  }
  return out;
}

/**
 * Store the mapped tri-state on corpus bodies.
 *
 * `is_mapped` is written unconditionally rather than through `COALESCE`, because unlike identity
 * this is an observation that can legitimately improve: a body unmapped in one dump may be mapped
 * in the next. The **sticky-`true`** rule is enforced in SQL rather than trusted to the caller —
 * a `false` can never overwrite a `true`, whatever timestamp it carries, because footfall and
 * mapping are monotone (see `observedFlag.ts` for why that rule outranks recency).
 */
export function setBodyMapped(
  s: FeederStore,
  rows: {
    planetId: number;
    isMapped: boolean;
    seenAt: string | null;
    source: string;
    bodyId64: string | null;
  }[],
): number {
  if (rows.length === 0) return 0;
  let written = 0;
  s.transaction(() => {
    for (const r of rows) {
      runExec(
        s.db,
        `UPDATE planets
            SET is_mapped      = CASE WHEN is_mapped = 1 THEN 1 ELSE ? END,
                mapped_source  = CASE WHEN is_mapped = 1 AND ? = 0 THEN mapped_source  ELSE ? END,
                mapped_seen_at = CASE WHEN is_mapped = 1 AND ? = 0 THEN mapped_seen_at ELSE ? END,
                body_id64      = COALESCE(body_id64, ?)
          WHERE id = ?`,
        [
          r.isMapped ? 1 : 0,
          r.isMapped ? 1 : 0,
          r.source,
          r.isMapped ? 1 : 0,
          r.seenAt,
          r.bodyId64,
          r.planetId,
        ],
      );
      written += s.db.getRowsModified();
    }
  });
  return written;
}

/** Coordinates for systems addressed by `id64` rather than by name — the dump's own key. */
export function setSystemCoordsById64(
  s: FeederStore,
  rows: { id64: string; x: number; y: number; z: number }[],
): number {
  if (rows.length === 0) return 0;
  let written = 0;
  s.transaction(() => {
    for (const r of rows) {
      runExec(
        s.db,
        "UPDATE systems SET x = COALESCE(x, ?), y = COALESCE(y, ?), z = COALESCE(z, ?) WHERE id64 = ?",
        [r.x, r.y, r.z, r.id64],
      );
      written += s.db.getRowsModified();
    }
  });
  return written;
}

/** How much of the corpus now carries a mapped observation. */
export function mappedCoverage(s: FeederStore): { planets: number; mapped: number; unmapped: number } {
  const one = (sql: string) => Number(queryOne<[number]>(s.db, sql, [])?.[0] ?? 0);
  return {
    planets: one("SELECT COUNT(*) FROM planets"),
    mapped: one("SELECT COUNT(*) FROM planets WHERE is_mapped = 1"),
    unmapped: one("SELECT COUNT(*) FROM planets WHERE is_mapped = 0"),
  };
}

/** Every system with the identity it carries so far. */
export function systemIdentityRows(
  s: FeederStore,
): { systemId: number; normSystem: string; displayName: string; id64: string | null }[] {
  return queryAll<[number, string, string, string | null]>(
    s.db,
    "SELECT id, norm_name, display_name, id64 FROM systems ORDER BY id",
    [],
  ).map((r) => ({ systemId: r[0], normSystem: r[1], displayName: r[2], id64: r[3] }));
}

/**
 * Store system `id64` as **text**.
 *
 * The column is TEXT and the value arrives as a string, so nothing in the path ever holds it as a
 * JavaScript number — which is the only way the digits survive. `COALESCE` keeps a second run a
 * no-op and stops a later source overwriting an identity already established.
 */
export function setSystemId64(
  s: FeederStore,
  rows: { normSystem: string; id64: string; edsmId: number | null }[],
): number {
  if (rows.length === 0) return 0;
  let written = 0;
  s.transaction(() => {
    for (const r of rows) {
      runExec(
        s.db,
        "UPDATE systems SET id64 = COALESCE(id64, ?), edsm_id = COALESCE(edsm_id, ?) WHERE norm_name = ?",
        [r.id64, r.edsmId, r.normSystem],
      );
      written += s.db.getRowsModified();
    }
  });
  return written;
}

export function systemId64Coverage(s: FeederStore): { systems: number; systemsWithId64: number } {
  const one = (sql: string) => Number(queryOne<[number]>(s.db, sql, [])?.[0] ?? 0);
  return {
    systems: one("SELECT COUNT(*) FROM systems"),
    systemsWithId64: one("SELECT COUNT(*) FROM systems WHERE id64 IS NOT NULL"),
  };
}

/** How much of the corpus can now be addressed by identity rather than by name. */
export function identityCoverage(s: FeederStore): {
  planets: number;
  planetsWithBodyId: number;
  systems: number;
  systemsWithEdsmId: number;
} {
  const one = (sql: string) => Number(queryOne<[number]>(s.db, sql, [])?.[0] ?? 0);
  return {
    planets: one("SELECT COUNT(*) FROM planets"),
    planetsWithBodyId: one("SELECT COUNT(*) FROM planets WHERE body_id IS NOT NULL"),
    systems: one("SELECT COUNT(*) FROM systems"),
    systemsWithEdsmId: one("SELECT COUNT(*) FROM systems WHERE edsm_id IS NOT NULL"),
  };
}

/**
 * Planet rows that share a `(system_id, body_id)` — the same physical body imported more than
 * once because its name was rendered differently. This is the measurement Phase 1 exists to
 * produce, and nothing merges until the owner has seen it.
 */
export function duplicateIdentityGroups(
  s: FeederStore,
): { systemId: number; systemName: string; bodyId: number; bodies: string[] }[] {
  return queryAll<[number, string, number, string]>(
    s.db,
    `SELECT p.system_id, s.display_name, p.body_id, GROUP_CONCAT(p.display_body, ' | ')
       FROM planets p JOIN systems s ON s.id = p.system_id
      WHERE p.body_id IS NOT NULL
      GROUP BY p.system_id, p.body_id
     HAVING COUNT(*) > 1
      ORDER BY s.display_name`,
    [],
  ).map((r) => ({ systemId: r[0], systemName: r[1], bodyId: r[2], bodies: String(r[3]).split(" | ") }));
}

export function systemsMissingCoords(s: FeederStore): string[] {
  return queryAll<[string]>(
    s.db,
    "SELECT display_name FROM systems WHERE x IS NULL OR y IS NULL OR z IS NULL ORDER BY id",
    [],
  ).map((r) => r[0]!);
}

/** Store coordinates for systems already in the corpus. Unknown names are ignored, not inserted. */
export function setSystemCoords(s: FeederStore, rows: { name: string; x: number; y: number; z: number }[]): number {
  if (rows.length === 0) return 0;
  let written = 0;
  s.transaction(() => {
    for (const r of rows) {
      runExec(s.db, "UPDATE systems SET x = ?, y = ?, z = ? WHERE norm_name = ?", [
        r.x,
        r.y,
        r.z,
        normSystem(r.name),
      ]);
      written += s.db.getRowsModified();
    }
  });
  return written;
}

/** Every system that has coordinates: id → position. */
export function systemCoords(s: FeederStore): Map<number, { x: number; y: number; z: number }> {
  const out = new Map<number, { x: number; y: number; z: number }>();
  for (const [id, x, y, z] of queryAll<[number, number, number, number]>(
    s.db,
    "SELECT id, x, y, z FROM systems WHERE x IS NOT NULL AND y IS NOT NULL AND z IS NOT NULL",
    [],
  )) {
    out.set(id, { x, y, z });
  }
  return out;
}
