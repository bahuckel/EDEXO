/**
 * `/api/bookmarks` — the commander's bookmarks (server/bookmarks.ts). Open to the phone as well: a
 * bookmark is the commander's own note, and marking a system from the second screen is the point.
 */
import { localOnly } from "../lanAuth.js";
import type express from "express";
import { parseBookmarkInput } from "../../shared/bookmarks.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";

export function registerBookmarksRoutes(app: express.Express, opts: HttpServerOptions, ctx: RouteContext): void {
  const service = opts.bookmarks;
  const ready = (res: express.Response): boolean => {
    if (service) return true;
    res.status(501).json({ ok: false, error: "Bookmarks are not available in this build." });
    return false;
  };

  // The galaxy map's pins follow a bookmark set or taken away in any window.
  ctx.watchTopic("bookmarks", () => service?.all() ?? []);

  app.get("/api/bookmarks", (_req, res) => {
    if (!ready(res)) return;
    res.json({ ok: true, ...service!.list(opts.getCommanderPosition()) });
  });

  app.post("/api/bookmarks", (req, res) => {
    if (!ready(res)) return;
    const input = parseBookmarkInput(req.body);
    if (!input) {
      res.status(400).json({ ok: false, error: "A bookmark needs a system name." });
      return;
    }
    // The journals' position first; else the one the page sent (a system picked on the galaxy map).
    const pos = (input.systemAddress != null ? (opts.systemPositionOf?.(input.systemAddress) ?? null) : null) ?? input.pos ?? null;
    const saved = service!.save(input, pos);
    opts.scheduleBroadcast?.();
    ctx.topicsMayHaveChanged();
    res.json({ ok: true, bookmark: saved });
  });

  app.delete("/api/bookmarks/:id", localOnly, (req, res) => {
    if (!ready(res)) return;
    const gone = service!.remove(String(req.params.id ?? ""));
    if (gone) {
      opts.scheduleBroadcast?.();
      ctx.topicsMayHaveChanged();
    }
    res.status(gone ? 200 : 404).json({ ok: gone });
  });
}
