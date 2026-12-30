/**
 * The launcher's Screenshots dialog (plan-1.4.8 item 14; screenshotFiles.ts): a folder's pictures, one picture, saving
 * a converted one, and the journal's names for a shot. This PC only: the files are his.
 */
import { pipeline } from "node:stream";
import express from "express";
import path from "node:path";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { localOnly } from "../lanAuth.js";
import { sectorCellFromCoords, systemSector } from "../../shared/sectorName.js";
import { loadSectorNames } from "../expedition.js";
import { createShotIndex, listImages, openImage, pictureFile, saveImage, type ShotEvent } from "../screenshotFiles.js";

/** A converted high-resolution shot as BMP can pass 100 MB. */
const SAVE_LIMIT = "400mb";

/** The sector a shot was taken in: from the system's name, or for a named one (Sol) by where it is. */
export function shotSector(shot: Pick<ShotEvent, "system" | "pos">, root: string): string | null {
  const named = shot.system ? systemSector(shot.system) : null;
  if (named || !shot.pos) return named;
  const cell = sectorCellFromCoords(...shot.pos);
  return loadSectorNames(root).byCell.get(`${cell.x},${cell.y},${cell.z}`)?.name ?? null;
}

/**
 * What a shot taken at a phenomenon calls it: the codex's name from this visit, else the only one the journals ever had
 * for the system (`seen`), else the game's word for any of them.
 */
export function shotPhenomenon(nsp: ShotEvent["nsp"], seen: ReadonlyMap<number, readonly string[]> | undefined): string | null {
  if (!nsp) return null;
  const known = nsp.system != null ? (seen?.get(nsp.system) ?? []).filter(Boolean) : [];
  return nsp.name ?? (known.length === 1 ? known[0]! : nsp.kind);
}

export function registerScreenshotRoutes(app: express.Express, opts: HttpServerOptions, ctx: RouteContext): void {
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

  // The journal's Screenshot event for a file (name + write time), for the file name pattern and the details.
  app.get("/api/screenshots/shot-info", localOnly, (req, res) => {
    const name = typeof req.query.name === "string" ? path.basename(req.query.name) : "";
    const mtime = Number(req.query.mtime);
    const journalDir = opts.getSnapshot().journalDir;
    if (!name || !Number.isFinite(mtime) || !journalDir) return void res.json({ ok: true, shot: null });
    const shot = shots.find(journalDir, name, mtime);
    res.json({ ok: true, shot: shot && { ...shot, sector: shotSector(shot, ctx.root), nsp: shotPhenomenon(shot.nsp, opts.getJournalStore?.()?.nspSeen) } });
  });
}
