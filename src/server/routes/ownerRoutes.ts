/*
  The owner's research trackers (owner 2026-12-05, docs/plan-1.4.5.md §4l: "Only in my .exe, not shipping to others"):
  every route answers 404 unless server/ownerTools.ts says the tools are on, so a release build shows nothing.
*/
import type express from "express";
import { localOnly } from "../lanAuth.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { ownerToolsOn } from "../ownerTools.js";
import { bodyTrackReport, materialsReport, warmOwnerReadings, writeOwnerCsvs } from "../ownerTrackers.js";
import { errorText } from "../errorText.js";
import { journalScreenshots, photoTargets } from "../ownerPhotoTargets.js";

export function registerOwnerRoutes(app: express.Express, opts: HttpServerOptions, ctx: RouteContext): void {
  const gate: express.RequestHandler = (_req, res, next) => {
    if (!ownerToolsOn(ctx.root)) {
      res.status(404).end();
      return;
    }
    next();
  };
  const store = () => opts.getJournalStore?.() ?? null;
  app.get("/api/owner/status", gate, (_req, res) => res.json({ ok: true, on: true, store: store() != null }));
  app.get("/api/owner/bodies", gate, localOnly, async (_req, res) => {
    const s = store();
    if (!s) return void res.json({ ok: false, error: "The journals are not read yet" });
    const t0 = performance.now();
    await warmOwnerReadings(s);
    const journalMs = Math.round(performance.now() - t0);
    res.json({ ...bodyTrackReport(s, ctx.root), journalMs });
  });
  app.get("/api/owner/materials", gate, localOnly, async (_req, res) => {
    const s = store();
    if (!s) return void res.json({ ok: false, error: "The journals are not read yet" });
    await warmOwnerReadings(s);
    res.json(materialsReport(s, ctx.root));
  });
  // Gas giants worth a System map photo in the boxel he is in (ownerPhotoTargets.ts).
  app.get("/api/owner/photo-targets", gate, localOnly, async (_req, res) => {
    const s = store();
    if (!s) return void res.json({ ok: false, error: "The journals are not read yet" });
    const dir = opts.getJournalDir?.();
    res.json(photoTargets(s, dir ? await journalScreenshots(dir) : new Map()));
  });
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
