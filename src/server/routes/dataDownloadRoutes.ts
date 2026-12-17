/*
  Options → Download / update data (owner 2026-12-05; server/dataDownloads.ts): every optional download's row, one
  start each, and "Update all" for the rows due. The starts answer at once; the panel polls while anything runs.
*/
import type express from "express";
import { localOnly } from "../lanAuth.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { DATA_DOWNLOAD_KEYS, type DataDownloadKey } from "../../shared/dataDownloads.js";
import {
  checkDataAtLaunch,
  dataDownloadsSnapshot,
  dataDue,
  probeDataDownloads,
  startDataDownload,
  updateAllData,
  type DataDownloadContext,
} from "../dataDownloads.js";

export function registerDataDownloadRoutes(app: express.Express, opts: HttpServerOptions, ctx: RouteContext): void {
  const dctx: DataDownloadContext = {
    root: ctx.root,
    broadcast: () => opts.scheduleBroadcast?.(),
    ...(opts.fetchGalacticRecords ? { fetchRecords: (force: boolean) => opts.fetchGalacticRecords!(force) } : {}),
  };
  // `?poll=1` (the panel's once-a-second refresh while something runs): the rows only, nothing asked of the sources.
  app.get("/api/data-downloads", async (req, res) => {
    if (req.query.poll !== "1") await probeDataDownloads().catch(() => undefined);
    res.json(dataDownloadsSnapshot(dctx));
  });
  /**
   * The header's data icon (plan-1.4.8 item 16): how many downloads are due. Waits for the launch check the first time
   * (it asks every source once per run); after that it answers from what is known, never asking a source itself.
   */
  app.get("/api/data-downloads/due", async (_req, res) => {
    await checkDataAtLaunch();
    res.json({ ok: true, ...dataDue(dctx) });
  });
  app.post("/api/data-downloads/all", localOnly, (_req, res) => {
    void updateAllData(dctx);
    res.json(dataDownloadsSnapshot(dctx));
  });
  app.post("/api/data-downloads/:key", localOnly, (req, res) => {
    const key = String(req.params.key) as DataDownloadKey;
    if (!DATA_DOWNLOAD_KEYS.includes(key)) {
      res.status(404).json({ ok: false, error: "No such download" });
      return;
    }
    void startDataDownload(key, dctx);
    res.json(dataDownloadsSnapshot(dctx));
  });
}
