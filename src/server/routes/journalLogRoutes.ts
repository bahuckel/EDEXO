import type express from "express";
import { readJournalLog, readJournalLogLine, readJournalLogNewer } from "../journalLog.js";
import type { HttpServerOptions } from "../httpServerTypes.js";

const isoOrNull = (v: unknown): string | null => {
  if (typeof v !== "string" || !v) return null;
  const t = Date.parse(v);
  // To the second, like the journal's own timestamps, so the two compare as text.
  return Number.isFinite(t) ? `${new Date(t).toISOString().slice(0, 19)}Z` : null;
};
const str = (v: unknown, max = 200): string => (typeof v === "string" ? v.slice(0, max) : "");

/**
 * The Session log's full journal list (journalLog.ts).
 * - GET /api/journal-log: ?from=&to= (ISO), or ?session=1 for the newest game session; ?q= search; ?limit=; ?cursor=
 *   for the next page.
 * - GET /api/journal-log/newer?after=<row id>&q=&to=: the rows written since, for the live list.
 * - GET /api/journal-log/line?id=<row id>: one line's fields.
 */
export function registerJournalLogRoutes(app: express.Express, opts: HttpServerOptions): void {
  const dir = () => opts.getJournalDir?.() ?? opts.getSnapshot().journalDir;

  app.get("/api/journal-log", async (req, res) => {
    const limit = Number(req.query.limit);
    // A new period or search aborts the window's last ask: stop reading for it.
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const page = await readJournalLog(
      dir(),
      {
        from: isoOrNull(req.query.from),
        to: isoOrNull(req.query.to),
        session: req.query.session === "1",
        q: str(req.query.q),
        limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
        cursor: str(req.query.cursor, 400) || null,
      },
      gone.signal,
    );
    if (!res.writableEnded && !gone.signal.aborted) res.json(page);
  });

  app.get("/api/journal-log/newer", (req, res) => {
    res.json(readJournalLogNewer(dir(), str(req.query.after, 400), str(req.query.q), isoOrNull(req.query.to)));
  });

  app.get("/api/journal-log/line", (req, res) => {
    const line = readJournalLogLine(dir(), str(req.query.id, 400));
    if (!line) {
      res.status(404).json({ error: "not found" });
      return;
    }
    res.json(line);
  });
}
