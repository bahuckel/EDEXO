/**
 * The launcher's Settings, Game: the game's graphics beyond its own menu and the dated copies of its settings
 * (gameSettings.ts); and the keys its own key binds use (gameKeys.ts). Only on the PC the game runs on.
 */
import { mkdirSync } from "node:fs";
import type express from "express";
import type { Response } from "express";
import { readGameKeys } from "../gameKeys.js";
import type { GameSettingsStatus } from "../gameSettings.js";
import { COPIED_FOLDERS } from "../gameSettingsCopies.js";
import type { HttpServerOptions } from "../httpServerTypes.js";
import { localOnly } from "../lanAuth.js";
import { openLocalFile } from "../openUrl.js";

export function registerGameSettingsRoutes(app: express.Express, opts: HttpServerOptions): void {
  app.get("/api/game-keys", localOnly, (_req, res) => void res.json(readGameKeys()));
  const settings = opts.gameSettings;
  if (!settings) return;
  const answer = (res: Response, what: Promise<GameSettingsStatus>): void => {
    what.then(
      (r) => void res.json(r),
      (e: unknown) => void res.status(500).json({ ok: false, message: e instanceof Error ? e.message : String(e) }),
    );
  };
  app.get("/api/game-settings", localOnly, (_req, res) => answer(res, settings.status()));
  // `{ drawDistance, sky, planets }`, any of them.
  app.post("/api/game-settings", localOnly, (req, res) => answer(res, settings.set(req.body)));
  app.post("/api/game-settings/copy", localOnly, (_req, res) => answer(res, settings.copyNow()));
  // `{ id, folder }`: one folder of a copy.
  app.post("/api/game-settings/put-back", localOnly, (req, res) => {
    const { id, folder } = (req.body ?? {}) as { id?: unknown; folder?: unknown };
    const f = COPIED_FOLDERS.find((x) => x === folder);
    if (typeof id !== "string" || !f) return void res.status(400).json({ ok: false, message: `id, and folder: ${COPIED_FOLDERS.join(", ")}.` });
    answer(res, settings.putBack(id, f));
  });
  app.post("/api/game-settings/open", localOnly, (_req, res) => {
    mkdirSync(settings.copiesDir, { recursive: true });
    openLocalFile(settings.copiesDir);
    res.json({ ok: true });
  });
}
