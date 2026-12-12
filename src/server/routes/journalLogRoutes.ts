import type express from "express";
import { readJournalLog } from "../journalLog.js";
import type { HttpServerOptions } from "../httpServerTypes.js";

const isoOrNull = (v: unknown): string | null => {
  if (typeof v !== "string" || !v) return null;
  const t = Date.parse(v);
  // To the second, like the journal's own timestamps, so the two compare as text.
  return Number.isFinite(t) ? `${new Date(t).toISOString().slice(0, 19)}Z` : null;
};

/**
 * GET /api/journal-log — the Session log's full journal list (journalLog.ts): ?from=&to= (ISO), or ?session=1 for
 * the newest game session; ?q= search; ?all=1 keeps the background events; ?limit=; ?cursor= for the next page.
 */
export function registerJournalLogRoutes(app: express.Express, opts: HttpServerOptions): void {
  app.get("/api/journal-log", async (req, res) => {
    const dir = opts.getJournalDir?.() ?? opts.getSnapshot().journalDir;
    const limit = Number(req.query.limit);
    // A new period or search aborts the window's last ask: stop reading for it.
    const gone = new AbortController();
    res.on("close", () => gone.abort());
    const page = await readJournalLog(
      dir,
      {
        from: isoOrNull(req.query.from),
        to: isoOrNull(req.query.to),
        session: req.query.session === "1",
        q: typeof req.query.q === "string" ? req.query.q.slice(0, 200) : "",
        hideBackground: req.query.all !== "1",
        limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
        cursor: typeof req.query.cursor === "string" ? req.query.cursor : null,
      },
      gone.signal,
    );
    if (!res.writableEnded && !gone.signal.aborted) res.json(page);
  });
}
