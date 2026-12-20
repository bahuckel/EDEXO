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
import { PHOTO_ALERTS_ON } from "../../shared/ownerPhotoTargets.js";
import { nudgeTestOn, setNudgeTest } from "../ownerNudgeTest.js";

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
  app.get("/api/owner/status", gate, localOnly, (_req, res) => res.json({ ok: true, on: true, store: store() != null, nudgeTest: nudgeTestOn() }));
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
  // Gas giants worth a System map photo in the boxel he is in (ownerPhotoTargets.ts).
  app.get(
    "/api/owner/photo-targets",
    gate,
    localOnly,
    safe(async (req, res) => {
      // Off since 2026-12-19 (PHOTO_ALERTS_ON): the banner (?banner=1) gets a 404 and stops asking, before any work;
      // the Owner tools panel still gets the counts, with no rows.
      if (!PHOTO_ALERTS_ON && req.query.banner === "1") return void res.status(404).json({ ok: false, error: "Photo alerts are off" });
      const s = store();
      if (!s) return void res.json({ ok: false, error: "The journals are not read yet" });
      const dir = opts.getJournalDir?.();
      const r = photoTargets(s, dir ? await journalScreenshots(dir) : new Map(), nudgeTestOn());
      res.json(PHOTO_ALERTS_ON ? r : { ...r, rows: [] });
    }),
  );
  // The nudge test switch (ownerNudgeTest.ts): every class II a photo target.
  app.post("/api/owner/nudge-test", gate, localOnly, (req, res) => {
    const v = (req.body as { on?: unknown } | undefined)?.on;
    if (typeof v !== "boolean") return void res.status(400).json({ ok: false, error: "on: true or false" });
    try {
      res.json({ ok: true, on: setNudgeTest(v) });
    } catch (e) {
      res.json({ ok: false, error: errorText(e) });
    }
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
