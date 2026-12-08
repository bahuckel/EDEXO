/*
  The EDDN watch tab's collector (server/eddn/collector.ts; owner 2026-12-04, plan-1.4.4 §10d): its state, his keep /
  drop rules, the kept bodies, the codex ledger and the scoreboard. All of it is the PC's (routeReach.ts: the EDDN
  watch is not shown on a phone, owner 2026-12-01). Registered from noticesRoutes.ts.
*/
import type express from "express";
import type { HttpServerOptions } from "../httpServerTypes.js";
import { SCORE_CAVEATS, SCORE_RULES_TEXT } from "../eddn/collectScoreboard.js";

const num = (v: unknown): number | undefined => (typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : undefined);
const dirOf = (v: unknown): 1 | -1 | undefined => (v === "asc" ? 1 : v === "desc" ? -1 : undefined);
const text = (v: unknown, max = 200): string | undefined => (typeof v === "string" && v.trim() ? v.slice(0, max) : undefined);

export function registerEddnCollectRoutes(app: express.Express, opts: HttpServerOptions): void {
  const collector = (res: express.Response) => {
    const c = opts.eddnCollector?.();
    if (!c) res.status(501).json({ ok: false, error: "Not available" });
    return c ?? null;
  };

  app.get("/api/eddn/collect/status", (_req, res) => {
    const c = collector(res);
    if (c) res.json({ ok: true, ...c.status() });
  });

  app.get("/api/eddn/collect/rules", (_req, res) => {
    const c = collector(res);
    if (c) res.json({ ok: true, rules: c.rules() });
  });

  /* A new rule (no id) or a changed one (its id). */
  app.post("/api/eddn/collect/rules", (req, res) => {
    const c = collector(res);
    if (!c) return;
    const r = c.putRule(req.body);
    if ("error" in r) res.status(400).json({ ok: false, error: r.error });
    else res.json({ ok: true, rule: r.rule, rules: c.rules() });
  });

  /* What a draft rule would keep among the bodies heard so far (the editor's Test button). */
  app.post("/api/eddn/collect/rules/test", (req, res) => {
    const c = collector(res);
    if (!c) return;
    const r = c.testRule(req.body);
    if ("error" in r) res.status(400).json({ ok: false, error: r.error });
    else res.json({ ok: true, ...r });
  });

  app.post("/api/eddn/collect/rules/:id/move", (req, res) => {
    const c = collector(res);
    if (!c) return;
    const by = (req.body as { by?: unknown } | null)?.by;
    if (by !== 1 && by !== -1) {
      res.status(400).json({ ok: false, error: "by must be 1 or -1." });
      return;
    }
    res.json({ ok: c.moveRule(req.params.id, by), rules: c.rules() });
  });

  app.delete("/api/eddn/collect/rules/:id", (req, res) => {
    const c = collector(res);
    if (c) res.json({ ok: c.deleteRule(req.params.id), rules: c.rules() });
  });

  app.get("/api/eddn/collect/bodies", (req, res) => {
    const c = collector(res);
    if (!c) return;
    res.json({
      ok: true,
      ...c.bodies({ text: text(req.query.q), rule: text(req.query.rule, 80), sort: text(req.query.sort, 40), dir: dirOf(req.query.dir), page: num(req.query.page), size: num(req.query.size) }),
    });
  });

  app.get("/api/eddn/collect/bodies/:key", (req, res) => {
    const c = collector(res);
    if (!c) return;
    const b = c.body(req.params.key);
    if (!b) res.status(404).json({ ok: false, error: "Not kept." });
    else res.json({ ok: true, body: b });
  });

  app.delete("/api/eddn/collect/bodies", (_req, res) => {
    const c = collector(res);
    if (c) res.json({ ok: true, removed: c.clearBodies() });
  });

  app.delete("/api/eddn/collect/bodies/:key", (req, res) => {
    const c = collector(res);
    if (c) res.json({ ok: c.deleteBody(req.params.key) });
  });

  app.get("/api/eddn/collect/codex", (req, res) => {
    const c = collector(res);
    if (!c) return;
    res.json({ ok: true, ...c.codex({ newOnly: req.query.new === "1", text: text(req.query.q), sort: text(req.query.sort, 40), dir: dirOf(req.query.dir), page: num(req.query.page), size: num(req.query.size) }) });
  });

  app.delete("/api/eddn/collect/codex", (_req, res) => {
    const c = collector(res);
    if (c) res.json({ ok: true, removed: c.clearCodex() });
  });

  app.get("/api/eddn/collect/scoreboard", (req, res) => {
    const c = collector(res);
    if (!c) return;
    const days = Math.min(90, Math.max(1, num(req.query.days) ?? 1));
    res.json({ ok: true, days, rows: c.scoreboard(days), rules: SCORE_RULES_TEXT, caveats: SCORE_CAVEATS });
  });
}
