/**
 * The launcher's Screenshots dialog (plan-1.4.8 item 14; screenshotFiles.ts): a folder's pictures, one picture, saving
 * a converted one, and the journal's names for a shot. This PC only: the files are his.
 */
import { pipeline } from "node:stream";
import express from "express";
import path from "node:path";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { localOnly } from "../lanAuth.js";
import { createShotIndex, listImages, openImage, pictureFile, saveImage } from "../screenshotFiles.js";

/** A converted high-resolution shot as BMP can pass 100 MB. */
const SAVE_LIMIT = "400mb";

export function registerScreenshotRoutes(app: express.Express, opts: HttpServerOptions, _ctx: RouteContext): void {
  const shots = createShotIndex();

  app.get("/api/screenshots/list", localOnly, (req, res) => {
    const dir = typeof req.query.dir === "string" ? req.query.dir : "";
    res.json(listImages(dir));
  });

  app.get("/api/screenshots/file", localOnly, (req, res) => {
    const file = pictureFile(req.query.path);
    const img = file ? openImage(file) : null;
    if (!img) return void res.status(404).json({ ok: false, error: "No such picture." });
    res.setHeader("Content-Type", img.mime);
    res.setHeader("Content-Length", String(img.bytes));
    res.setHeader("Cache-Control", "no-store");
    // pipeline closes the file when the launcher goes away mid-transfer (a held picture could not go to the Recycle Bin).
    pipeline(img.stream, res, () => undefined);
  });

  // The converted picture as the body; `mtime` dates it as its source; `replace=1` writes over a file of that name.
  app.post(
    "/api/screenshots/save",
    localOnly,
    express.raw({ type: () => true, limit: SAVE_LIMIT }),
    (req, res) => {
      const file = pictureFile(req.query.path);
      if (!file) return void res.status(400).json({ ok: false, error: "Not a picture file path." });
      const body = req.body as unknown;
      if (!Buffer.isBuffer(body) || body.length === 0) return void res.status(400).json({ ok: false, error: "Nothing to save." });
      const mtime = Number(req.query.mtime);
      try {
        const saved = saveImage(file, body, Number.isFinite(mtime) ? mtime : null, req.query.replace === "1");
        res.json({ ok: true, path: saved, name: path.basename(saved), bytes: body.length });
      } catch (e) {
        res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    },
  );

  // The journal's Screenshot event for a file (name + write time): its system and body, for the file name pattern.
  app.get("/api/screenshots/shot-info", localOnly, (req, res) => {
    const name = typeof req.query.name === "string" ? path.basename(req.query.name) : "";
    const mtime = Number(req.query.mtime);
    const journalDir = opts.getSnapshot().journalDir;
    if (!name || !Number.isFinite(mtime) || !journalDir) return void res.json({ ok: true, shot: null });
    res.json({ ok: true, shot: shots.find(journalDir, name, mtime) });
  });
}
