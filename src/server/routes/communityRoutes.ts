/*
  System look-ups on Spansh and EDSM and the EDSM, Inara, Canonn and EDDN switches (split out of settingsRoutes.ts, plan
  2026-11-10 Phase 7.2; registered from it).
*/
import type express from "express";
import { localOnly } from "../lanAuth.js";
import { isEdsmCatchUpScope } from "../edsmCatchUp.js";
import type { HttpServerOptions } from "../httpServerTypes.js";
import { errorText } from "../errorText.js";
import { switchRoute } from "./httpHelpers.js";

export function registerCommunityRoutes(app: express.Express, opts: HttpServerOptions): void {
  app.get("/api/system/spansh-search", async (req, res) => {
    if (typeof opts.searchSpanshSystems !== "function") {
      res.status(501).json({ error: "Not available" });
      return;
    }
    const qRaw = req.query?.q;
    const q = typeof qRaw === "string" ? qRaw : "";
    try {
      const result = await opts.searchSpanshSystems(q);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ systems: result.systems, source: result.source ?? "spansh" });
    } catch (e) {
      res.status(500).json({ error: errorText(e) });
    }
  });

  app.get("/api/system/edsm-search", async (req, res) => {
    if (typeof opts.searchEdsmSystems !== "function") {
      res.status(501).json({ error: "Not available" });
      return;
    }
    const qRaw = req.query?.q;
    const q = typeof qRaw === "string" ? qRaw : "";
    try {
      const result = await opts.searchEdsmSystems(q);
      if (!result.ok) {
        res.status(400).json({ error: result.error });
        return;
      }
      res.json({ systems: result.systems });
    } catch (e) {
      res.status(500).json({
        error: errorText(e),
      });
    }
  });

  app.get("/api/settings/edsm-credentials", localOnly, (_req, res) => {
    if (typeof opts.getEdsmCredentialsStatus !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    res.json({ ok: true, ...opts.getEdsmCredentialsStatus() });
  });

  app.post("/api/settings/edsm-credentials", localOnly, (req, res) => {
    if (typeof opts.setEdsmCredentials !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    const commanderName = req.body?.commanderName;
    const apiKey = req.body?.apiKey;
    if (typeof commanderName !== "string" || typeof apiKey !== "string") {
      res.status(400).json({ ok: false, error: "commanderName and apiKey are required." });
      return;
    }
    const r = opts.setEdsmCredentials(commanderName, apiKey);
    // The page learns from a snapshot that there is a key now.
    if (r.ok) opts.scheduleBroadcast?.();
    // The key is never echoed back, not even on success — the status shape carries a four-character
    // hint and nothing more.
    res.status(r.ok ? 200 : 400).json(r);
  });

  app.delete("/api/settings/edsm-credentials", localOnly, (_req, res) => {
    if (typeof opts.forgetEdsmCredentials !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    opts.forgetEdsmCredentials();
    opts.scheduleBroadcast?.();
    res.json({ ok: true });
  });

  switchRoute(app, "/api/settings/edsm-auto-fetch", opts, () => opts.setEdsmAutoFetchEnabled, "enabled");

  /**
   * Contributing the journal to EDSM.
   *
   * Two endpoints, because the switch and the work are different decisions: turning it on says the
   * commander agrees to send their journal, and the catch-up run is what actually sends four years
   * of it. Neither happens on its own.
   */
  switchRoute(app, "/api/settings/edsm-upload", opts, () => opts.setEdsmUploadEnabled, "enabled");

  switchRoute(app, "/api/settings/edsm-live-upload", opts, () => opts.setEdsmLiveUploadEnabled, "enabled");

  app.post("/api/settings/edsm-catch-up", localOnly, (req, res) => {
    if (typeof opts.startEdsmCatchUp !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    // Required (combined plan 1.4): a body-less POST from anywhere used to mean "upload everything".
    const scope = req.body?.scope;
    if (!isEdsmCatchUpScope(scope)) {
      res.status(400).json({ ok: false, error: "scope must be day, week, month, year or all." });
      return;
    }
    const r = opts.startEdsmCatchUp(scope);
    if (r.ok) opts.scheduleBroadcast?.();
    res.status(r.ok ? 200 : 400).json(r);
  });

  app.post("/api/settings/edsm-catch-up-cancel", localOnly, (_req, res) => {
    if (typeof opts.cancelEdsmCatchUp !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    opts.cancelEdsmCatchUp();
    opts.scheduleBroadcast?.();
    res.json({ ok: true });
  });

  switchRoute(app, "/api/settings/canonn-upload", opts, () => opts.setCanonnUploadEnabled, "enabled");

  switchRoute(app, "/api/settings/eddn-upload", opts, () => opts.setEddnUploadEnabled, "enabled");

  app.post("/api/settings/inara-key", localOnly, (req, res) => {
    if (typeof opts.setInaraKey !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    const apiKey = req.body?.apiKey;
    if (typeof apiKey !== "string") {
      res.status(400).json({ ok: false, error: "apiKey is required." });
      return;
    }
    // The answer never has the key in it, stored or not.
    const r = opts.setInaraKey(apiKey);
    if (r.ok) opts.scheduleBroadcast?.();
    res.status(r.ok ? 200 : 400).json(r);
  });

  app.delete("/api/settings/inara-key", localOnly, (_req, res) => {
    if (typeof opts.forgetInaraKey !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    opts.forgetInaraKey();
    opts.scheduleBroadcast?.();
    res.json({ ok: true });
  });

  switchRoute(app, "/api/settings/inara-upload", opts, () => opts.setInaraUploadEnabled, "enabled");

  switchRoute(app, "/api/settings/edexo-api-upload", opts, () => opts.setEdexoApiUploadEnabled, "enabled");

  switchRoute(app, "/api/settings/edsm-lookups", opts, () => opts.setEdsmLookupsEnabled, "enabled");

  /** Options' choice of three (review 2026-12-11 §1.5; lookupPolicy.ts). */
  app.post("/api/settings/lookup-mode", localOnly, (req, res) => {
    if (typeof opts.setLookupMode !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    const mode = req.body?.mode;
    if (typeof mode !== "string") {
      res.status(400).json({ ok: false, error: "mode must be a string." });
      return;
    }
    const r = opts.setLookupMode(mode);
    if (r.ok) opts.scheduleBroadcast?.();
    res.status(r.ok ? 200 : 400).json(r);
  });

  /** The one-time "share your discoveries?" answer (owner 2026-12-06). */
  app.post("/api/settings/contribute-prompt", localOnly, (req, res) => {
    if (typeof opts.answerContributePrompt !== "function") {
      res.status(501).json({ ok: false, error: "Not available" });
      return;
    }
    const eddn = req.body?.eddn;
    const edexoApi = req.body?.edexoApi;
    if (typeof eddn !== "boolean" || typeof edexoApi !== "boolean") {
      res.status(400).json({ ok: false, error: "eddn and edexoApi must be booleans." });
      return;
    }
    const r = opts.answerContributePrompt({ eddn, edexoApi });
    if (r.ok) opts.scheduleBroadcast?.();
    res.status(r.ok ? 200 : 400).json(r);
  });
}
