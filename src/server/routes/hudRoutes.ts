import { getHudBridge } from "../hudBridge.js";
import express from "express";
import { localOnly } from "../lanAuth.js";

import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { setHudPitch } from "../liveFix.js";
import { setHudDistance } from "../shipInSystem.js";
import { fail } from "../errorText.js";
import { nextJumpDice } from "../nextJumpDice.js";
import { ownMetalReady } from "../ownMetal.js";
import { edexoApiSystemFacts } from "../edexoApiReads.js";

export function registerHudRoutes(app: express.Express, opts: HttpServerOptions, ctx: RouteContext): void {
  /*
    The numbers on the game's HUD as EDEXO's DLL gives them now, for the launcher; while it asks, all of them are read.
  */
  app.get("/api/hud-read", localOnly, (_req, res) => {
    const now = opts.hudReadNow?.();
    if (!now) return void res.status(503).json({ ok: false });
    res.json(now);
  });

  /*
    The pitch the screen marker's page read off the game's HUD (aim/main.tsx, the launcher's pitch reader): local, from
    this PC's own capture, to this PC's own server. `{ pitchDeg, rollDeg, headingDeg }`, or `{}` when it could not read it.
    `localOnly` (review 2026-11-07 §7): only this PC captures its screen; a LAN client could only forge a reading.
  */
  app.post("/api/hud-pitch", localOnly, (req, res) => {
    const store = opts.getJournalStore?.();
    if (!store) return void res.status(503).json({ ok: false });
    const b = (req.body ?? {}) as { pitchDeg?: unknown; rollDeg?: unknown; headingDeg?: unknown };
    const ok = typeof b.pitchDeg === "number" && Number.isFinite(b.pitchDeg) && Math.abs(b.pitchDeg) <= 90;
    const roll = typeof b.rollDeg === "number" && Number.isFinite(b.rollDeg) ? Math.max(-90, Math.min(90, b.rollDeg)) : 0;
    const heading = typeof b.headingDeg === "number" && b.headingDeg >= 0 && b.headingDeg <= 360 ? b.headingDeg : null;
    setHudPitch(store, ok ? { pitchDeg: b.pitchDeg as number, rollDeg: roll, headingDeg: heading } : null);
    res.json({ ok: true });
  });

  /*
    The target's distance the screen marker's page read off the HUD (aim/useDistanceReader.ts, the launcher's distance
    reader): local, `{ distLs }`, for the body Status.json says is targeted now. The Scan route's ship follows it.
  */
  app.post("/api/hud-target-distance", localOnly, (req, res) => {
    const store = opts.getJournalStore?.();
    if (!store) return void res.status(503).json({ ok: false });
    const d = (req.body ?? {}) as { distLs?: unknown };
    const ok = typeof d.distLs === "number" && Number.isFinite(d.distLs) && d.distLs >= 0 && d.distLs < 1e7;
    res.json({ ok: ok && setHudDistance(store, d.distLs as number) });
  });

  const hudBridgeOr501 = (res: express.Response) => {
    const bridge = getHudBridge();
    if (!bridge) {
      res.status(501).json({
        ok: false,
        error: "Overlay windows need the desktop app. Start EDExoCompare.exe, or --connect to it.",
      });
      return null;
    }
    return bridge;
  };

  const hudAction = (name: "open" | "toggle" | "set" | "close"): express.RequestHandler => {
    return async (req, res) => {
      const bridge = hudBridgeOr501(res);
      if (!bridge) return;
      const body = (req.body ?? {}) as { pathname?: unknown; width?: unknown; height?: unknown };
      const pathname = typeof body.pathname === "string" ? body.pathname.trim() : "";
      if (name === "close" && !pathname) {
        res.status(400).json({ ok: false, error: 'JSON body must include string "pathname".' });
        return;
      }
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
      try {
        const result =
          name === "close"
            ? await bridge.close({ pathname })
            : await bridge[name]({ pathname, width: num(body.width), height: num(body.height) });
        res.json({ ok: true, result });
      } catch (e) {
        fail(res, e);
      }
    };
  };

  /*
    The next jump's dice under the Next jump HUD's route line (plan-1.4.6 §89): `?name=` the system, `?address=` its
    id64 when exact. Asked once per next system while the launcher's option is on.
  */
  app.get("/api/hud/next-dice", async (req, res) => {
    const store = opts.getJournalStore?.() ?? null;
    const p = store?.commanderPos;
    const here = p && store?.currentSystem ? { name: store.currentSystem, pos: [p.x, p.y, p.z] as const } : null;
    const name = String(req.query.name ?? "").trim().slice(0, 80);
    if (!name) return void res.status(400).json({ ok: false, error: "name is required." });
    const address = Number(req.query.address);
    // Other commanders' facts from EDEXO-API (§90/§91); instant while it is not answering (not asked).
    const facts = await edexoApiSystemFacts(address).catch(() => undefined);
    /*
      Guarded (review 2026-12-11 H1): an async handler's throw is an unhandled rejection, which ends the app
      (devEntry.ts); the HUD and the System card ask this for every system, so one system that throws would close it.
    */
    try {
      if (store) await ownMetalReady(store, ctx.root);
      res.json({ ok: true, ...nextJumpDice(store, ctx.root, name, address, here, facts) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.get("/api/hud/overlay", async (_req, res) => {
    const bridge = hudBridgeOr501(res);
    if (!bridge) return;
    try {
      res.json({ ok: true, ...(await bridge.state()) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.post("/api/hud/overlay/open", hudAction("open"));
  app.post("/api/hud/overlay/toggle", hudAction("toggle"));
  app.post("/api/hud/overlay/set", hudAction("set"));
  app.post("/api/hud/overlay/close", hudAction("close"));

  app.get("/api/hud/layout", async (_req, res) => {
    const bridge = hudBridgeOr501(res);
    if (!bridge) return;
    try {
      res.json({ ok: true, layout: await bridge.getLayout() });
    } catch (e) {
      fail(res, e);
    }
  });

  app.post("/api/hud/layout", async (req, res) => {
    const bridge = hudBridgeOr501(res);
    if (!bridge) return;
    const body = req.body;
    if (!body || typeof body !== "object") {
      res.status(400).json({ ok: false, error: "JSON body must be an object." });
      return;
    }
    try {
      res.json({ ok: true, layout: await bridge.setLayout(body as Record<string, unknown>) });
    } catch (e) {
      fail(res, e);
    }
  });

  app.post("/api/hud/visibility", async (req, res) => {
    const bridge = hudBridgeOr501(res);
    if (!bridge) return;
    const hidden = (req.body as { hidden?: unknown } | undefined)?.hidden;
    try {
      res.json({
        ok: true,
        ...(await bridge.toggleVisibility({ hidden: typeof hidden === "boolean" ? hidden : undefined })),
      });
    } catch (e) {
      fail(res, e);
    }
  });
}
