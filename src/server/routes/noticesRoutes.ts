/*
  The bell: "Notify me" settings, read / unread, the test notice, clearing the read ones (split out of
  settingsRoutes.ts, plan 2026-11-10 Phase 7.2; registered from it).
*/
import type express from "express";
import { localOnly, requestIsFromThisPc } from "../lanAuth.js";
import type { HttpServerOptions } from "../httpServerTypes.js";
import type { NotifySettingsDTO } from "../../shared/notices.js";
import { registerEddnCollectRoutes } from "./eddnCollectRoutes.js";

/**
 * The EDDN watch is the PC's (owner, 2026-12-01, docs/plan-01122026-eddn-watch.md §5: "Do not show on phone"): a phone
 * or tablet is not told its settings or state, and what it sends for it is left out, so it cannot switch it on or
 * change its rules (switching it on opens a connection from the PC).
 */
export function notifySettingsForDevice(s: NotifySettingsDTO, pc: boolean): NotifySettingsDTO {
  if (pc) return s;
  const { eddn: _eddn, ...rest } = s;
  const { eddnWatch: _w, ...prefs } = s.prefs;
  return { ...rest, prefs };
}
export function notifyBodyForDevice(body: Record<string, unknown>, pc: boolean): Record<string, unknown> {
  if (pc || !("eddnWatch" in body)) return body;
  const { eddnWatch: _w, ...rest } = body;
  return rest;
}

export function registerNoticesRoutes(app: express.Express, opts: HttpServerOptions): void {
  /* "Notify me" (shared/notices.ts). The reply is the stored settings, after the allow-list. */
  app.get("/api/settings/notify", (req, res) => {
    if (typeof opts.getNotifySettings !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    res.json({ ok: true, ...notifySettingsForDevice(opts.getNotifySettings(), requestIsFromThisPc(req)) });
  });

  /* The EDDN watch's finds list (docs/plan-01122026-eddn-watch.md §3.5): what reached the bell, newest first. */
  app.get("/api/eddn/finds", (_req, res) => {
    if (typeof opts.getEddnFinds !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    res.json({ ok: true, finds: opts.getEddnFinds() });
  });

  /* The EDDN watch tab (plan §4b): what the watch has seen, newest first; `after` for what came since, `q` to search. */
  app.get("/api/eddn/feed", (req, res) => {
    if (typeof opts.getEddnFeed !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    const num = (v: unknown) => (typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 300) : undefined;
    res.json({ ok: true, ...opts.getEddnFeed({ after: num(req.query.after), q, limit: num(req.query.limit) }) });
  });

  registerEddnCollectRoutes(app, opts);

  app.post("/api/settings/notify", (req, res) => {
    if (typeof opts.setNotifyPrefs !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    if (!req.body || typeof req.body !== "object") {
      res.status(400).json({ ok: false, error: "JSON body must be an object." });
      return;
    }
    const pc = requestIsFromThisPc(req);
    res.json({ ok: true, ...notifySettingsForDevice(opts.setNotifyPrefs(notifyBodyForDevice(req.body as Record<string, unknown>, pc)), pc) });
  });

  app.post("/api/notices/read", (req, res) => {
    if (typeof opts.markNoticesRead !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    const b = (req.body ?? {}) as { ids?: unknown; all?: unknown };
    // A phone's "Mark all read" covers what it shows: the PC-only notices (EDDN watch) stay unread on the PC.
    const fromPhone = !requestIsFromThisPc(req);
    if (b.all === true) {
      res.json({ ok: true, removed: opts.markNoticesRead("all", fromPhone) });
      return;
    }
    if (!Array.isArray(b.ids) || !b.ids.every((x) => typeof x === "string")) {
      res.status(400).json({ ok: false, error: 'JSON body must be { "ids": string[] } or { "all": true }.' });
      return;
    }
    res.json({ ok: true, removed: opts.markNoticesRead(b.ids as string[], fromPhone) });
  });

  app.post("/api/notices/unread", (req, res) => {
    const b = (req.body ?? {}) as { ids?: unknown };
    if (typeof opts.markNoticesUnread !== "function")
      return void res.status(501).json({ ok: false, error: "Not available" });
    if (!Array.isArray(b.ids) || !b.ids.every((x) => typeof x === "string")) {
      res.status(400).json({ ok: false, error: 'JSON body must be { "ids": string[] }.' });
      return;
    }
    res.json({ ok: true, changed: opts.markNoticesUnread(b.ids as string[]) });
  });

  app.post("/api/notices/test", (_req, res) => {
    if (typeof opts.sendTestNotice !== "function")
      return void res.status(501).json({ ok: false, error: "Not available" });
    opts.sendTestNotice();
    res.json({ ok: true });
  });

  app.post("/api/notices/clear-read", localOnly, (_req, res) => {
    if (typeof opts.clearReadNotices !== "function")
      return void res.status(501).json({ ok: false, error: "Not available" });
    res.json({ ok: true, removed: opts.clearReadNotices() });
  });
}
