/*
  The feeder store's EDDN body register (feederDb.ts): folding one observation in, the rows with a position, and
  what the register holds. Moved out of FeederStore unchanged (1.4.4 class refactor); the class keeps one-line
  methods that call these.
*/
import { runExec, queryOne, queryAll } from "./feederSql.js";
import type { FeederStore } from "./feederDb.js";

/** One EDDN observation of a body, as {@link upsertEddnBody} folds it in. */
export type EddnBodyObservation = {
  systemId64: string;
  bodyId: number;
  systemName: string | null;
  bodyName: string | null;
  coords: { x: number; y: number; z: number } | null;
  bioSignalCount: number | null;
  genuses: string[] | null;
  footfall: boolean | null;
  mapped: boolean | null;
  seenAt: string;
  createsRow: boolean;
};

/**
 * Fold one EDDN observation into the body register.
 *
 * Returns whether a row was created, so a long-running consumer can report growth separately from
 * churn. The whole statement is one upsert because the stream is the only writer and a read-then-
 * write would race itself on a busy system.
 *
 * Three rules live in the SQL, not in the caller:
 *
 * - **`true` is sticky.** `MAX(existing, incoming)` on both flags, so a later `false` — which is
 *   always just a staler observation — can never clear a `true`. Footfall and mapping are monotone.
 * - **A timestamp moves only with the value it belongs to.** The `_seen_at` columns are only
 *   rewritten when that flag actually changes state, so the age always describes the claim beside
 *   it rather than the last time any message mentioned the body.
 * - **Silence overwrites nothing.** Every incoming field is `COALESCE`d, so a `Scan` that says
 *   nothing about genera leaves the genera alone.
 */
export function upsertEddnBody(s: FeederStore, o: EddnBodyObservation): "created" | "updated" | "ignored" {
  const exists = queryOne<[number]>(
    s.db,
    "SELECT 1 FROM eddn_bodies WHERE system_id64 = ? AND body_id = ?",
    [o.systemId64, o.bodyId],
  );
  // A Scan may enrich a body we already track; it may never introduce one. That is what keeps the
  // index bounded to bodies with evidence of biology.
  if (!exists && !o.createsRow) return "ignored";

  const f = o.footfall === null ? null : o.footfall ? 1 : 0;
  const m = o.mapped === null ? null : o.mapped ? 1 : 0;
  const genuses = o.genuses ? JSON.stringify(o.genuses) : null;

  if (!exists) {
    runExec(
      s.db,
      `INSERT INTO eddn_bodies
         (system_id64, body_id, system_name, body_name, x, y, z, bio_signal_count, genuses,
          is_footfalled, footfall_seen_at, is_mapped, mapped_seen_at, first_seen_at, last_seen_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        o.systemId64,
        o.bodyId,
        o.systemName,
        o.bodyName,
        o.coords?.x ?? null,
        o.coords?.y ?? null,
        o.coords?.z ?? null,
        o.bioSignalCount,
        genuses,
        f,
        f === null ? null : o.seenAt,
        m,
        m === null ? null : o.seenAt,
        o.seenAt,
        o.seenAt,
      ],
    );
    return "created";
  }

  runExec(
    s.db,
    `UPDATE eddn_bodies SET
       system_name      = COALESCE(?, system_name),
       body_name        = COALESCE(?, body_name),
       x = COALESCE(?, x), y = COALESCE(?, y), z = COALESCE(?, z),
       bio_signal_count = COALESCE(?, bio_signal_count),
       genuses          = COALESCE(?, genuses),
       footfall_seen_at = CASE WHEN ? IS NOT NULL AND COALESCE(is_footfalled, -1) != MAX(COALESCE(is_footfalled, 0), ?)
                               THEN ? ELSE footfall_seen_at END,
       is_footfalled    = CASE WHEN ? IS NULL THEN is_footfalled ELSE MAX(COALESCE(is_footfalled, 0), ?) END,
       mapped_seen_at   = CASE WHEN ? IS NOT NULL AND COALESCE(is_mapped, -1) != MAX(COALESCE(is_mapped, 0), ?)
                               THEN ? ELSE mapped_seen_at END,
       is_mapped        = CASE WHEN ? IS NULL THEN is_mapped ELSE MAX(COALESCE(is_mapped, 0), ?) END,
       last_seen_at     = ?
     WHERE system_id64 = ? AND body_id = ?`,
    [
      o.systemName,
      o.bodyName,
      o.coords?.x ?? null,
      o.coords?.y ?? null,
      o.coords?.z ?? null,
      o.bioSignalCount,
      genuses,
      f,
      f,
      o.seenAt,
      f,
      f,
      m,
      m,
      o.seenAt,
      m,
      m,
      o.seenAt,
      o.systemId64,
      o.bodyId,
    ],
  );
  return "updated";
}

/** EDDN register rows with a position — the `genus` and `signal` evidence. */
export function eddnBodyPositions(s: FeederStore): {
  x: number;
  y: number;
  z: number;
  bodyKey: string;
  bodyName: string | null;
  genuses: string[];
  bioSignalCount: number | null;
}[] {
  return queryAll<[number, number, number, string, number, string | null, number | null, string | null]>(
    s.db,
    `SELECT x, y, z, system_id64, body_id, genuses, bio_signal_count, body_name
       FROM eddn_bodies
      WHERE x IS NOT NULL AND y IS NOT NULL AND z IS NOT NULL`,
    [],
  ).map((r) => {
    let genuses: string[] = [];
    if (r[5]) {
      try {
        const parsed: unknown = JSON.parse(r[5]);
        if (Array.isArray(parsed)) genuses = parsed.filter((g): g is string => typeof g === "string");
      } catch {
        // A malformed genus list is one lost marker, not a lost run.
      }
    }
    return {
      x: r[0],
      y: r[1],
      z: r[2],
      bodyKey: `${r[3]}:${r[4]}`,
      bodyName: r[7],
      genuses,
      bioSignalCount: r[6],
    };
  });
}

/** What the EDDN register holds, and how much of it is actionable. */
export function eddnStats(s: FeederStore): {
  bodies: number;
  withBio: number;
  mapped: number;
  unmapped: number;
  walked: number;
  unwalked: number;
  unopened: number;
} {
  const one = (sql: string) => Number(queryOne<[number]>(s.db, sql, [])?.[0] ?? 0);
  return {
    bodies: one("SELECT COUNT(*) FROM eddn_bodies"),
    withBio: one("SELECT COUNT(*) FROM eddn_bodies WHERE bio_signal_count > 0"),
    mapped: one("SELECT COUNT(*) FROM eddn_bodies WHERE is_mapped = 1"),
    unmapped: one("SELECT COUNT(*) FROM eddn_bodies WHERE is_mapped = 0"),
    walked: one("SELECT COUNT(*) FROM eddn_bodies WHERE is_footfalled = 1"),
    unwalked: one("SELECT COUNT(*) FROM eddn_bodies WHERE is_footfalled = 0"),
    // Rung 1 of the target ladder: both flags observed false, and biology present.
    unopened: one(
      "SELECT COUNT(*) FROM eddn_bodies WHERE bio_signal_count > 0 AND is_footfalled = 0 AND is_mapped = 0",
    ),
  };
}
