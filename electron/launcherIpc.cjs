// @ts-check
"use strict";

/*
  What the launcher and the HUD pages ask the main process for (split out of main.cjs, discuss item 30, 1.3.1): the
  HUD windows and their layout, the app and Colonize windows, the tray, graphics and key bind settings, saving and
  picking files, and installing an update or restarting. The settings and file pickers answer the launcher only.
*/
const fs = require("fs");
const path = require("path");
const gpuSafe = require("./gpuSafeMode.cjs");
const { hudPathFrom, hudWidthFrom, hudHeightFrom } = require("./hudWindows.cjs");

/**
 * What main.cjs hands over. The windows' helpers are typed from the modules that build them.
 * @typedef {object} LauncherIpcDeps
 * @property {Pick<typeof import("electron"), "app" | "dialog" | "ipcMain" | "BrowserWindow">} electron
 * @property {ReturnType<typeof import("./hudWindows.cjs").createHudWindows>} huds
 * @property {ReturnType<typeof import("./aimWindow.cjs").createAimWindow> | null} aim
 * @property {ReturnType<typeof import("./appWindows.cjs").createAppWindows>} appWindows
 * @property {ReturnType<typeof import("./keybinds.cjs").createKeybinds>} keybinds
 * @property {ReturnType<typeof import("./tray.cjs").createTrayControl>} trayControl
 * @property {ReturnType<typeof import("./quitFlow.cjs").createQuitFlow>} quitFlow
 * @property {{ closeToTray: () => boolean, setCloseToTray: (on: boolean) => void,
 *   trayAvailability: () => { available: boolean, reason?: string } }} tray
 * @property {{ get: () => object, set: (patch: object) => object }} [cockpit]  the cockpit HUD's settings (hudCockpit.cjs:
 *   the launcher's Overlay > d3d11 tab)
 * @property {{ get: () => string, set: (c: import("./closeAsk.cjs").CloseAppChoice) => void }} [closeApp]  closing the app
 *   window: ask, close both or keep the launcher (closeAsk.cjs, plan-1.4.5.md §4f)
 * @property {ReturnType<typeof gpuSafe.graphicsMode>} graphics  this start's graphics mode
 * @property {string} gpuSafeDir
 * @property {{ get: () => boolean | null, set: (registered: boolean) => void }} hotkey
 * @property {() => { stagedUpdate?: () => Promise<import("./quitFlow.cjs").StagedUpdate | null> } | null} getRuntime
 * @property {() => import("electron").BrowserWindow | null} getMainWindow
 */

/**
 * @param {LauncherIpcDeps} deps
 * @param {import("electron").NativeImage | null} iconForChild  the app's icon for the windows it opens
 */
function registerLauncherIpc(
  { electron, huds, aim, appWindows, keybinds, trayControl, quitFlow, tray, closeApp, cockpit, graphics, gpuSafeDir, hotkey, getRuntime, getMainWindow },
  iconForChild,
) {
  const { app, dialog, ipcMain, BrowserWindow } = electron;
  const { closeToTray, setCloseToTray, trayAvailability } = tray;
  /*
    What changes this PC's windows and settings answers the launcher only (review 2026-11-07 §7, code review E): every
    caller is a launcher script, and another of the app's pages (or a frame inside one) has no business opening HUDs,
    moving them or switching the tray and the screen marker. A refused call gets the current state back.
  */
  /** @param {import("electron").IpcMainInvokeEvent} evt */
  const fromLauncher = (evt) => {
    const win = getMainWindow();
    return !!win && !win.isDestroyed() && evt.sender === win.webContents;
  };

  ipcMain.handle("edexo:foot-overlay-state", () => ({
    opened: huds.paths().length > 0,
    paths: huds.paths(),
  }));

  ipcMain.handle("edexo:hud-overlay-state", () => ({ paths: huds.paths() }));
  // The screen marker (aimWindow.cjs): the launcher's switch, off by default.
  // The screen marker's pitch reader: the game monitor's capture id, to the marker's own page only (aimWindow.cjs).
  ipcMain.handle("edexo:aim-capture-source", (evt) => (aim ? aim.captureSource(evt.sender) : null));
  ipcMain.handle("edexo:set-aim-overlay", (evt, opts) => {
    if (!fromLauncher(evt)) return { on: false, refused: true };
    return { on: aim ? aim.set(!!(opts && typeof opts === "object" && opts.on === true)) : false };
  });

  // The launcher's two buttons, from the launcher only (review 2026-11-10 D6; openUi.js is the only caller).
  const refusedWindow = { opened: false, error: "only the launcher opens this window", refused: true };
  ipcMain.handle("edexo:open-app-window", (evt) =>
    fromLauncher(evt) ? appWindows.openAppUiWindow(iconForChild) : refusedWindow,
  );
  ipcMain.handle("edexo:open-colonize-window", (evt) =>
    fromLauncher(evt) ? appWindows.openColonizeWindow(iconForChild) : refusedWindow,
  );
  ipcMain.handle("edexo:open-trader-window", (evt) =>
    fromLauncher(evt) ? appWindows.openTraderWindow(iconForChild) : refusedWindow,
  );

  ipcMain.handle("edexo:get-tray-pref", () => ({ enabled: closeToTray(), ...trayAvailability() }));
  /*
    The cockpit HUD (hudCockpit.cjs, owner test): its settings, as the launcher's Overlay > d3d11 tab shows them. Any
    page may read them; only the launcher changes them (a refused change answers with the settings as they are).
  */
  ipcMain.handle("edexo:get-cockpit-hud", () => (cockpit ? cockpit.get() : { unavailable: true }));
  ipcMain.handle("edexo:set-cockpit-hud", (evt, patch) => {
    if (!cockpit) return { ok: false, unavailable: true };
    if (!fromLauncher(evt) || !patch || typeof patch !== "object") return { ok: false, settings: cockpit.get() };
    return cockpit.set(patch);
  });
  // Closing the app window (§4f): "ask", "both" or "app"; only the launcher changes it.
  ipcMain.handle("edexo:get-close-app-pref", () => ({ choice: closeApp?.get() ?? "ask" }));
  ipcMain.handle("edexo:set-close-app-pref", (evt, opts) => {
    const c = opts && typeof opts === "object" ? /** @type {{ choice?: unknown }} */ (opts).choice : null;
    if (closeApp && fromLauncher(evt) && (c === "ask" || c === "both" || c === "app")) closeApp.set(c);
    return { choice: closeApp?.get() ?? "ask" };
  });
  /*
    Hardware acceleration (gpuSafeMode.cjs): what this start runs with, what the next will, and why. A change counts
    from the next start; the launcher offers the restart. Launcher only, like the key binds.
  */
  const graphicsPref = () => {
    const flag = gpuSafe.readGpuSafe(gpuSafeDir);
    return {
      // This start.
      safeNow: graphics.safe,
      why: graphics.why,
      // The next start (the remembered mode; env and argv are outside the app's say).
      safeNext: graphics.why === "env" || graphics.why === "argv" ? true : !!flag,
      locked: graphics.why === "env" || graphics.why === "argv",
      auto: !!flag && flag.auto,
      reason: flag ? flag.reason : "",
    };
  };
  ipcMain.handle("edexo:get-graphics-pref", () => graphicsPref());
  ipcMain.handle("edexo:set-graphics-pref", (evt, opts) => {
    const win = getMainWindow();
    if (!win || evt.sender !== win.webContents) return graphicsPref();
    const hardware = !!(opts && typeof opts === "object" && opts.hardware);
    if (hardware) gpuSafe.clearGpuSafe(gpuSafeDir);
    else gpuSafe.writeGpuSafe(gpuSafeDir, { auto: false, reason: "turned off in the launcher", at: new Date().toISOString() });
    return graphicsPref();
  });
  ipcMain.handle("edexo:set-tray-pref", (evt, opts) => {
    if (fromLauncher(evt)) setCloseToTray(!!(opts && typeof opts === "object" && opts.enabled));
    return { enabled: closeToTray(), ...trayAvailability() };
  });
  ipcMain.handle("edexo:hotkey-status", () => ({
    shortcut: keybinds.bindFor("hudToggle"),
    registered: hotkey.get(),
  }));
  ipcMain.handle("edexo:get-keybinds", () => keybinds.get());
  // Global keys are the launcher's to change (1.2.19 review): no other page, whatever it is, registers shortcuts.
  ipcMain.handle("edexo:pause-keybinds", (evt, opts) =>
    fromLauncher(evt) ? keybinds.pause(!!(opts && typeof opts === "object" && opts.on)) : keybinds.get(),
  );
  ipcMain.handle("edexo:set-keybinds", (evt, next) => {
    if (!fromLauncher(evt)) return keybinds.get();
    const r = keybinds.set(next && typeof next === "object" ? next : {});
    hotkey.set(keybinds.statusFor("hudToggle") === "ok");
    trayControl.refresh();
    return r;
  });

  const refusedHuds = () => ({ opened: false, paths: huds.paths(), refused: true });
  ipcMain.handle("edexo:open-hud-overlay", async (evt, opts) =>
    fromLauncher(evt)
      ? huds.request(hudPathFrom(opts), hudWidthFrom(opts), hudHeightFrom(opts), iconForChild, "open")
      : refusedHuds(),
  );

  ipcMain.handle("edexo:toggle-hud-overlay", async (evt, opts) =>
    fromLauncher(evt)
      ? huds.request(hudPathFrom(opts), hudWidthFrom(opts), hudHeightFrom(opts), iconForChild, "toggle")
      : refusedHuds(),
  );

  /*
    The merged HUD. One window, its sections chosen by the query string; changing the sections is
    a `set` (the open window navigates) rather than a close-and-reopen, so it does not blink.
  */
  ipcMain.handle("edexo:set-hud-overlay", async (evt, opts) =>
    fromLauncher(evt)
      ? huds.request(
          hudPathFrom(opts, "/hud-overlay.html"),
          hudWidthFrom(opts),
          hudHeightFrom(opts),
          iconForChild,
          "set",
        )
      : refusedHuds(),
  );

  ipcMain.handle("edexo:close-hud-overlay", async (evt, opts) => {
    if (!fromLauncher(evt)) return { closed: false, paths: huds.paths(), refused: true };
    const o = opts && typeof opts === "object" ? opts : {};
    if (typeof o.pathname !== "string" || !o.pathname.trim()) {
      return { closed: false, paths: huds.paths() };
    }
    return huds.close(hudPathFrom(o));
  });

  ipcMain.handle("edexo:get-hud-layout", () => huds.layout());
  ipcMain.handle("edexo:set-hud-layout", (evt, opts) =>
    fromLauncher(evt) ? huds.setLayout(opts && typeof opts === "object" ? opts : {}) : huds.layout(),
  );
  ipcMain.handle("edexo:toggle-hud-visibility", (evt, opts) => {
    if (!fromLauncher(evt)) return { hidden: undefined, refused: true };
    const o = opts && typeof opts === "object" ? opts : {};
    return { hidden: huds.toggleVisibility(typeof o.hidden === "boolean" ? o.hidden : undefined) };
  });

  /*
    Exomastery downloads (§S): a Save dialog rather than Chromium's download shelf, starting in
    Downloads with the name the server chose. Only the launcher may ask, and only for text.
  */
  ipcMain.handle("edexo:save-text-file", async (evt, opts) => {
    const win = getMainWindow();
    if (!win || evt.sender !== win.webContents) return { saved: false, error: "Not allowed." };
    const text = opts && typeof opts.text === "string" ? opts.text : null;
    const rawName = opts && typeof opts.defaultName === "string" ? opts.defaultName : "EDEXO.json";
    const name = path.basename(rawName).replace(/[<>:"|?*]/g, "_") || "EDEXO.json";
    if (text == null) return { saved: false, error: "Nothing to save." };
    const r = await dialog.showSaveDialog(win, {
      title: "Save",
      defaultPath: path.join(app.getPath("downloads"), name),
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (r.canceled || !r.filePath) return { saved: false };
    try {
      fs.writeFileSync(r.filePath, text, "utf8");
      return { saved: true, path: r.filePath };
    } catch (e) {
      const err = /** @type {any} */ (e);
      return { saved: false, error: err && err.message ? err.message : String(err) };
    }
  });

  /*
    Backups (owner, 2026-09-28): a folder picker for where they go and where journals are restored,
    and a restart that finishes a restore (it is applied at start, before anything reads the data).
    The portable exe runs from a temporary copy; relaunching that copy would start an exe the
    wrapper is about to delete, so the restart goes through the original file when there is one.
  */
  ipcMain.handle("edexo:pick-folder", async (evt, opts) => {
    const win = getMainWindow();
    if (!win || evt.sender !== win.webContents) return { path: null };
    const start = opts && typeof opts.defaultPath === "string" && opts.defaultPath ? opts.defaultPath : app.getPath("documents");
    const r = await dialog.showOpenDialog(win, {
      title: "Choose a folder",
      defaultPath: start,
      properties: ["openDirectory", "createDirectory"],
    });
    return { path: r.canceled || !r.filePaths[0] ? null : r.filePaths[0] };
  });
  /*
    "Download & Install": the server has the newer release downloaded and checked; it goes in on the
    way out (will-quit), and the new copy starts. With a backup running, quitting asks first, and
    "Keep the app open" calls this off like a plain restart.
  */
  ipcMain.handle("edexo:install-update", async (evt) => {
    const win = getMainWindow();
    if (!win || evt.sender !== win.webContents) return { ok: false };
    const rt = getRuntime();
    const staged = rt && typeof rt.stagedUpdate === "function" ? await rt.stagedUpdate().catch(() => null) : null;
    if (!quitFlow.selfUpdateForm() || !staged) return { ok: false, error: "No downloaded update is waiting." };
    quitFlow.armInstall(staged);
    app.quit();
    return { ok: true };
  });
  ipcMain.handle("edexo:relaunch", (evt) => {
    const win = getMainWindow();
    if (!win || evt.sender !== win.webContents) return { ok: false };
    /*
      Armed here, registered in will-quit (combined plan 1.6c): with a backup running, quitting asks
      first, and "Keep the app open" used to leave the relaunch armed for the next ordinary quit.
    */
    quitFlow.armRelaunch();
    app.quit();
    return { ok: true };
  });

  // The launcher's HUD settings, forwarded to every overlay as they change (see preload `pushHudPrefs`).
  ipcMain.on("edexo:push-hud-prefs", (evt, prefs) => {
    const win = getMainWindow();
    if (!win || evt.sender !== win.webContents) return;
    huds.pushPrefs(prefs);
    // The Scan route's distance reader runs in the screen marker's window (aimWindow.cjs).
    aim?.setReader(!!(prefs && typeof prefs === "object" && prefs.distanceReader === true));
  });

  // An overlay reporting how tall it actually is (hudWindows.cjs `resizeFromPage`).
  ipcMain.handle("edexo:resize-hud-overlay", (evt, opts) =>
    huds.resizeFromPage(BrowserWindow.fromWebContents(evt.sender), opts),
  );
  // Free move: the launcher starts and ends placing; a HUD page reports its drag (only HUD windows
  // in placing mode are listened to, see hudWindows.dragFromPage).
  ipcMain.handle("edexo:set-hud-move-mode", (evt, opts) =>
    fromLauncher(evt)
      ? { moving: huds.setMoveMode(!!(opts && typeof opts === "object" && opts.on === true)) }
      : { moving: false, refused: true },
  );
  ipcMain.handle("edexo:hud-drag", (evt, opts) => {
    const phase = opts && typeof opts === "object" ? opts.phase : null;
    if (!["start", "move", "end", "done", "frame", "hover"].includes(phase)) return { ok: false };
    return huds.dragFromPage(BrowserWindow.fromWebContents(evt.sender), phase);
  });
  // Chain buttons while placing (owner, 2026-11-01): this HUD with the one touching it below / right, or a group apart.
  ipcMain.handle("edexo:hud-chain", (evt, opts) => {
    const dir = opts && typeof opts === "object" ? opts.dir : null;
    return huds.chainFromPage(BrowserWindow.fromWebContents(evt.sender), dir);
  });
  ipcMain.handle("edexo:hud-unchain", (evt) => huds.unchainFromPage(BrowserWindow.fromWebContents(evt.sender)));

  ipcMain.handle("edexo:toggle-foot-overlay", async (evt) => {
    if (!fromLauncher(evt)) return refusedHuds();
    try {
      return await huds.request("/distance-overlay.html", 404, 330, iconForChild, "toggle");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { opened: false, paths: huds.paths(), error: msg };
    }
  });
}

module.exports = { registerLauncherIpc };
