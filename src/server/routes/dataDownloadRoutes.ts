/*
  Options → Download / update data (owner 2026-12-05; server/dataDownloads.ts): every optional download's row, one
  start each, and "Update all" for the rows due. The starts answer at once; the panel polls while anything runs.
*/
import type express from "express";
import { localOnly } from "../lanAuth.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { edastroArchiveStatus, probeEdastroArchive } from "../edastroArchive.js";
import { DATA_DOWNLOAD_KEYS, type DataDownloadKey } from "../../shared/dataDownloads.js";
import { dataDownloadsSnapshot, probeDataDownloads, startDataDownload, updateAllData, type DataDownloadContext } from "../dataDownloads.js";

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
  /** The header's EDAstro-archive icon (owner 2026-12-17): due while a file here is older than the release's archive. */
  app.get("/api/edastro-archive", async (_req, res) => {
    await probeEdastroArchive().catch(() => undefined);
    const st = edastroArchiveStatus();
    res.json({ ok: true, due: st.due, newer: st.newer, builtAt: st.release?.builtAt ?? null });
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
