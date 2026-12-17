/**
 * Where the commander is, the launcher-sized status, and two checks of this PC (moved out of
 * httpServer.ts, audit 2026-10-22).
 */
import path from "node:path";
import type express from "express";
import { eliteDisplaySettingsPath, eliteDisplayWarning, readEliteDisplayMode, readEliteView } from "../eliteDisplayMode.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { linuxCheckForThisMachine } from "../linuxProbes.js";
import { perfCount } from "../perf.js";
import { readEdhmColours } from "../edhmColours.js";
import { localOnly } from "../lanAuth.js";
import { openLocalFile } from "../openUrl.js";
import { bundledHudDll, hudDllGameFolders, hudDllStatus, installHudDll, setTextureFix, textureFixFile, uninstallHudDll } from "../hudDllInstall.js";

export function registerSystemInfoRoutes(
  app: express.Express,
  opts: HttpServerOptions,
  ctx: RouteContext,
): void {
  /**
   * Where the commander is (§10.3).
   *
   * Its own endpoint rather than a field on the snapshot: the sector map is a separate screen with no
   * WebSocket, and it wants one small thing on a slow poll. `/api/state` rebuilds the whole snapshot
   * (~186 ms, ~630 kB) and would be absurd for three numbers.
   *
   * Null is a real answer — the app may not have seen a jump yet — and the map draws nothing rather
   * than guessing the origin.
   */
  const commanderPosition = () => ({ position: opts.getCommanderPosition(), system: opts.getCommanderSystem() });
  app.get("/api/commander-position", (_req, res) => {
    perfCount("http.commanderPosition");
    res.json(commanderPosition());
  });
  // The sector map moves the ship marker when this changes (R2: was a poll every 15 s).
  ctx.watchTopic("commander-position", commanderPosition);

  app.get("/api/status", (_req, res) => {
    perfCount("http.apiStatus");
    res.json(opts.getStatus());
  });

  /**
   * The Linux start-up check (linuxCheck.ts): what is missing here and the command to install it on
   * this distro. `{ applicable: false }` off Linux. The HUD rows only for the Electron app.
   */
  app.get("/api/system/linux-check", (_req, res) => {
    const r = linuxCheckForThisMachine(process.env.EDEXO_ELECTRON === "1");
    res.json(r ? { applicable: true, ...r } : { applicable: false });
  });

  /**
   * Whether Elite is in a display mode the HUDs can be drawn over.
   *
   * Read fresh on every call rather than cached at boot: the commander changes this while the app is
   * running, and a cached "borderless" would keep telling him everything is fine while he stares at
   * a screen with no overlay on it.
   */
  // The game's field of view and resolution, for the screen marker (aim-overlay.html).
  app.get("/api/elite-view", (_req, res) => {
    res.json(readEliteView(eliteDisplaySettingsPath(opts.getSnapshot().journalDir)));
  });

  // EDHM's HUD colours from its own ini (edhmColours.ts), hints for the screen marker's pitch and distance readers; null without EDHM.
  app.get("/api/hud-colours/edhm", (_req, res) => {
    res.json({ edhm: readEdhmColours() });
  });

  app.get("/api/elite-display-mode", (_req, res) => {
    const status = readEliteDisplayMode(eliteDisplaySettingsPath(opts.getSnapshot().journalDir));
    res.json({ ...status, warning: eliteDisplayWarning(status) });
  });

  /*
    The cockpit HUD's DLL in the game folder (hudDllInstall.ts, plan-1.4.8 item 17): what each game folder has, and
    Install / Uninstall / Open folder for one of them. Only a folder from the list is accepted.
  */
  app.get("/api/hud-dll", localOnly, (_req, res) => {
    res.json(hudDllStatus(ctx.root));
  });
  const knownDir = (body: unknown): string | null => {
    const dir = typeof (body as { dir?: unknown })?.dir === "string" ? (body as { dir: string }).dir : "";
    return hudDllGameFolders().find((d) => d === dir) ?? null;
  };
  app.post("/api/hud-dll/install", localOnly, (req, res) => {
    const dir = knownDir(req.body);
    const dll = bundledHudDll(ctx.root);
    if (!dir) return void res.status(404).json({ ok: false, message: "Not one of this PC's game folders." });
    if (!dll) return void res.status(409).json({ ok: false, message: "This build of EDEXO carries no edexo_hud.dll." });
    res.json(installHudDll(dir, dll));
  });
  app.post("/api/hud-dll/uninstall", localOnly, (req, res) => {
    const dir = knownDir(req.body);
    if (!dir) return void res.status(404).json({ ok: false, message: "Not one of this PC's game folders." });
    res.json(uninstallHudDll(dir));
  });
  // The system map fix on or off (texture_fix.ini's `fix`, read by the DLL within a second).
  app.post("/api/hud-dll/texture-fix", localOnly, (req, res) => {
    const file = textureFixFile();
    if (!file) return void res.status(409).json({ ok: false, message: "No LOCALAPPDATA folder." });
    try {
      setTextureFix(file, (req.body as { on?: unknown })?.on === true);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, message: e instanceof Error ? e.message : String(e) });
    }
  });
  // Opens the game folder, or (dir "dll") the folder holding the DLL this app carries, for the steps by hand.
  app.post("/api/hud-dll/open", localOnly, (req, res) => {
    const dll = bundledHudDll(ctx.root);
    const dir = (req.body as { dir?: unknown })?.dir === "dll" ? (dll ? path.dirname(dll) : null) : knownDir(req.body);
    if (!dir) return void res.status(404).json({ ok: false });
    openLocalFile(dir);
    res.json({ ok: true });
  });
}
