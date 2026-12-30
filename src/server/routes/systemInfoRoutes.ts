/**
 * Where the commander is, the launcher-sized status, and two checks of this PC (moved out of
 * httpServer.ts, audit 2026-10-22).
 */
import path from "node:path";
import type express from "express";
import type { Request, Response } from "express";
import { eliteDisplaySettingsPath, eliteDisplayWarning, readEliteDisplayMode, readEliteView } from "../eliteDisplayMode.js";
import type { HttpServerOptions, RouteContext } from "../httpServerTypes.js";
import { linuxCheckForThisMachine } from "../linuxProbes.js";
import { perfCount } from "../perf.js";
import { readEdhmColours } from "../edhmColours.js";
import { edhmChoice, switchHudColours } from "../edhmSwitch.js";
import { effectiveHudMatrix, forgetGameColour, gameColourNow, gameHudColourStatus, previewGameHudColour, setGameHudColour } from "../gameHudColour.js";
import { hudColourSupport } from "../../shared/hudColourMatrix.js";
import { localOnly } from "../lanAuth.js";
import { systemAbout } from "../systemAbout.js";
import { openLocalFile } from "../openUrl.js";
import {
  AA_STRENGTHS,
  antialiasingFile,
  bundledHudDll,
  hudDllGameFolders,
  hudDllStatus,
  installHudDll,
  setAntialiasing,
  setAntialiasingStrength,
  setTextureFix,
  textureFixFile,
  uninstallHudDll,
} from "../hudDllInstall.js";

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

  /** One system besides its bodies, for the galaxy map's side panel: `?name=<system>&addr=<id64>` (addr when known). */
  app.get("/api/system/about", (req, res) => {
    const name = String(req.query.name ?? "").trim().slice(0, 80);
    if (!name) return void res.status(400).json({ error: "name: a system name" });
    const addr = String(req.query.addr ?? "");
    res.json(systemAbout({ name, addr: /^\d{1,20}$/.test(addr) ? addr : null, store: opts.getJournalStore?.() ?? null, bookmarks: opts.bookmarks }));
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
    const journalDir = opts.getSnapshot().journalDir;
    const file = eliteDisplaySettingsPath(journalDir);
    const view = readEliteView(file);
    // The colour the HUD shows now (a colour EDEXO wrote shows from the game's next start; gameHudColour.ts).
    const eff = effectiveHudMatrix(file, journalDir, view.hudMatrix);
    res.json({ ...view, hudMatrix: eff.matrix, hudColour: hudColourSupport(eff.matrix), hudColourManaged: eff.managed });
  });

  // The game's own HUD colour from EDEXO's palette (gameHudColour.ts): status, and set or back to Off. `preview`: only in
  // the running game, while the colour is still being picked.
  app.get("/api/game-hud-colour", localOnly, (_req, res) => {
    const journalDir = opts.getSnapshot().journalDir;
    res.json(gameHudColourStatus(eliteDisplaySettingsPath(journalDir), journalDir));
  });
  app.post("/api/game-hud-colour", localOnly, (req, res) => {
    const raw = (req.body as { hex?: unknown })?.hex;
    if (raw !== null && (typeof raw !== "string" || !/^#[0-9a-f]{6}$/i.test(raw)))
      return void res.status(400).json({ ok: false, message: "hex: #RRGGBB, or null for the game's own colours." });
    try {
      if (raw && (req.body as { preview?: unknown }).preview === true) {
        previewGameHudColour(raw);
        return void res.json({ ok: true });
      }
      const journalDir = opts.getSnapshot().journalDir;
      res.json(setGameHudColour(eliteDisplaySettingsPath(journalDir), journalDir, raw));
      forgetGameColour();
    } catch (e) {
      res.status(500).json({ ok: false, message: e instanceof Error ? e.message : String(e) });
    }
  });

  // Who colours it where EDHM is installed: `{ to: "edhm" | "edexo" }` (edhmSwitch.ts).
  app.post("/api/game-hud-colour/by", localOnly, (req, res) => {
    const to = (["edhm", "edexo"] as const).find((x) => x === (req.body as { to?: unknown })?.to);
    if (!to) return void res.status(400).json({ ok: false, message: "to: edhm or edexo." });
    try {
      const journalDir = opts.getSnapshot().journalDir;
      const file = eliteDisplaySettingsPath(journalDir);
      const at = edhmChoice();
      const r = at ? switchHudColours(at.dir, to, bundledHudDll(ctx.root)) : { ok: false, message: "EDHM is not in the game folder.", backup: null };
      // EDHM draws over the game's own colours: EDEXO's go out of the game's file.
      if (r.ok && to === "edhm") setGameHudColour(file, journalDir, null);
      forgetGameColour();
      res.json({ ...gameHudColourStatus(file, journalDir), ...r });
    } catch (e) {
      res.status(500).json({ ok: false, message: e instanceof Error ? e.message : String(e) });
    }
  });

  // The colour of the game's HUD, for the app and the HUDs set to "Same as the game" (client/gameColour.ts).
  app.get("/api/game-colour", (_req, res) => {
    const journalDir = opts.getJournalDir?.() ?? opts.getStatus().journalDir;
    res.json({ hex: gameColourNow(eliteDisplaySettingsPath(journalDir), journalDir, opts.getJournalStore?.()?.gameRunning ?? null) });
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
    res.json(hudDllStatus(ctx.root, opts.hudDllAuto));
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
    const r = uninstallHudDll(dir);
    if (r.ok) opts.hudDllUninstalled?.(dir);
    res.json(r);
  });
  // The system map fix and the antialiasing on or off (a line of the DLL's own files, read by it within a second).
  const dllSwitch = (file: string | null, write: (file: string) => void, res: Response): void => {
    if (!file) return void res.status(409).json({ ok: false, message: "No LOCALAPPDATA folder." });
    try {
      write(file);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ ok: false, message: e instanceof Error ? e.message : String(e) });
    }
  };
  const on = (req: Request): boolean => (req.body as { on?: unknown })?.on === true;
  app.post("/api/hud-dll/texture-fix", localOnly, (req, res) => dllSwitch(textureFixFile(), (f) => setTextureFix(f, on(req)), res));
  // `{ on }` switches it, `{ strength }` sets how strong it is: one at a time.
  app.post("/api/hud-dll/antialiasing", localOnly, (req, res) => {
    const asked = (req.body as { strength?: unknown })?.strength;
    const strength = AA_STRENGTHS.find((s) => s === asked);
    if (asked !== undefined && !strength) return void res.status(400).json({ ok: false, message: `strength: ${AA_STRENGTHS.join(", ")}.` });
    dllSwitch(antialiasingFile(), (f) => (strength ? setAntialiasingStrength(f, strength) : setAntialiasing(f, on(req))), res);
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
