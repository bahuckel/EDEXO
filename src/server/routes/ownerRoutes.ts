/*
  The owner's research trackers and Photo mode: every route answers 404 unless server/ownerTools.ts says the tools are
  on, so a release build shows nothing.
*/
import type express from "express";
import { localOnly } from "../lanAuth.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { ownerToolsOn } from "../ownerTools.js";
import { bodyTrackReport, materialsReport, warmOwnerReadings, writeOwnerCsvs } from "../ownerTrackers.js";
import { errorText } from "../errorText.js";
import { computeBodyCache } from "../bodyComputeCore.js";
import { findPhotoPlants } from "../photoPlants.js";
import { setPhotoTaken } from "../photosTaken.js";
import { photoWantedFor } from "../photoWanted.js";
import { getCachedSpeciesDatabase } from "../speciesDb.js";
import { NO_POSITION, pointFromQuery } from "./httpHelpers.js";

export function registerOwnerRoutes(app: express.Express, opts: HttpServerOptions, ctx: RouteContext): void {
  const gate: express.RequestHandler = (_req, res, next) => {
    if (!ownerToolsOn(ctx.root)) {
      res.status(404).end();
      return;
    }
    next();
  };
  const store = () => opts.getJournalStore?.() ?? null;
  // PC only, as routeReach.ts says and its data routes are (review 2026-12-11).
  app.get("/api/owner/status", gate, localOnly, (_req, res) => res.json({ ok: true, on: true, store: store() != null }));
  // An async handler's throw would reach the process's unhandledRejection (Express 4): each answers it instead.
  const safe =
    (fn: (req: express.Request, res: express.Response) => Promise<void> | void): express.RequestHandler =>
    (req, res) => {
      Promise.resolve()
        .then(() => fn(req, res))
        .catch((e: unknown) => {
          if (!res.headersSent) res.json({ ok: false, error: errorText(e) });
        });
    };
  app.get(
    "/api/owner/bodies",
    gate,
    localOnly,
    safe(async (_req, res) => {
      const s = store();
      if (!s) return void res.json({ ok: false, error: "The journals are not read yet" });
      const t0 = performance.now();
      await warmOwnerReadings(s);
      const journalMs = Math.round(performance.now() - t0);
      res.json({ ...bodyTrackReport(s, ctx.root), journalMs });
    }),
  );
  app.get(
    "/api/owner/materials",
    gate,
    localOnly,
    safe(async (_req, res) => {
      const s = store();
      if (!s) return void res.json({ ok: false, error: "The journals are not read yet" });
      await warmOwnerReadings(s);
      res.json(materialsReport(s, ctx.root));
    }),
  );
  // The nearest place to photograph each plant that still needs a photo: from the ship, or a point given.
  app.get(
    "/api/owner/photo-plants",
    gate,
    localOnly,
    safe(async (req, res) => {
      const from = pointFromQuery(req.query, opts.getCommanderPosition?.());
      if (!from) return void res.json({ ok: false, error: NO_POSITION });
      res.json(await findPhotoPlants(getCachedSpeciesDatabase().species, ctx.root, from));
    }),
  );
  // Photo mode: the [PHOTO] mark on candidates and the list's menu entry, on or off.
  app.post("/api/owner/photo-mode", gate, localOnly, (req, res) => {
    const value: unknown = req.body?.value;
    if (typeof value !== "boolean" || !opts.setPhotoMode)
      return void res.status(400).json({ ok: false, error: 'JSON body must include boolean "value".' });
    opts.setPhotoMode(value);
    // Every candidate gets or loses the mark.
    computeBodyCache.clear();
    opts.scheduleBroadcast?.();
    res.json({ ok: true });
  });
  // Ticks a plant of that list as photographed, or takes the tick back.
  app.post(
    "/api/owner/photo-plants/taken",
    gate,
    localOnly,
    safe((req, res) => {
      const { id, on } = (req.body ?? {}) as { id?: unknown; on?: unknown };
      const wanted = new Set(getCachedSpeciesDatabase().species.flatMap((e) => (photoWantedFor(e, ctx.root) ? [e.id] : [])));
      if (typeof id !== "string" || typeof on !== "boolean" || !wanted.has(id))
        return void res.status(400).json({ ok: false, error: "Not a plant that needs a photo" });
      setPhotoTaken(id, on, wanted);
      // Its candidates lose the [PHOTO] mark, or get it back.
      computeBodyCache.clear();
      opts.scheduleBroadcast?.();
      res.json({ ok: true });
    }),
  );
  app.post("/api/owner/export", gate, localOnly, async (_req, res) => {
    const s = store();
    if (!s) return void res.json({ ok: false, error: "The journals are not read yet" });
    try {
      await warmOwnerReadings(s);
      res.json({ ok: true, ...writeOwnerCsvs(s, ctx.root) });
    } catch (e) {
      res.json({ ok: false, error: errorText(e) });
    }
  });
}
