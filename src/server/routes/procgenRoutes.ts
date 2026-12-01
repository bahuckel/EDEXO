/*
  Star predictions outside the Boxels screen and the procgen check file (owner 2026-12-01,
  docs/plan-01122026-procgen-checks.md): the check file's line for Options, opening it on the PC, and one system's
  predicted arrival star for the galaxy map ("All stars" only).
*/
import type express from "express";
import { localOnly } from "../lanAuth.js";
import type { HttpServerOptions } from "../httpServerTypes.js";

export function registerProcgenRoutes(app: express.Express, opts: HttpServerOptions): void {
  app.get("/api/procgen/checks", (_req, res) => {
    if (typeof opts.procgenChecksStatus !== "function") return void res.status(501).json({ ok: false, error: "Not available" });
    res.json({ ok: true, ...opts.procgenChecksStatus() });
  });

  app.post("/api/procgen/checks/open", localOnly, (_req, res) => {
    if (typeof opts.openProcgenChecks !== "function") return void res.status(501).json({ ok: false, error: "Not available" });
    res.json(opts.openProcgenChecks());
  });

  /* One system's predicted arrival star by name; nothing unless Options → Star predictions is "All stars". */
  app.get("/api/procgen/star", (req, res) => {
    if (typeof opts.predictNamedStar !== "function") return void res.status(501).json({ ok: false, error: "Not available" });
    const name = typeof req.query.name === "string" ? req.query.name.trim().slice(0, 120) : "";
    if (!name) return void res.status(400).json({ ok: false, error: "name is required" });
    // `i`: the system's bio-index ordinal (a map dot), whose recorded main star wins over a prediction.
    const i = typeof req.query.i === "string" && /^\d+$/.test(req.query.i) ? Number(req.query.i) : null;
    res.json({ ok: true, ...opts.predictNamedStar(name, i) });
  });
}
