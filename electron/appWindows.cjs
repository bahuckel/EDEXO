// @ts-check
"use strict";

/*
  The app's page windows (split out of main.cjs, discuss item 30, 1.3.1): the app window ("App window", owner
  2026-09-26), the Colonize window (1.3.0), and the galaxy map either of them opens. One of each at a time; asking
  again brings the open one forward.
*/
const fs = require("fs");
const path = require("path");
const { writeFileAtomic } = require("./atomicWrite.cjs");
const { WINDOW_MIN, enableZoom } = require("./windowState.cjs");
const { childWindowKind, galaxyWindowBounds } = require("./childWindows.cjs");
const { guardWindowNavigation, isOwnUrl } = require("./windowGuards.cjs");

/** The session the app, Colonize and torn-off tab windows share. */
const APP_WINDOW_PARTITION = "persist:app-window";

/**
 * What main.cjs hands over. The helpers are typed from the modules that build them.
 * @typedef {object} AppWindowsDeps
 * @property {Pick<typeof import("electron"), "BrowserWindow" | "screen" | "shell">} electron
 * @property {() => { getLocalBaseUrl: () => string | null } | null} getRuntime
 * @property {() => import("electron").BrowserWindow | null} getMainWindow
 * @property {() => ReturnType<typeof import("./diag.cjs").start> | null} getDiag  the diagnostic build's recorder
 * @property {ReturnType<typeof import("./tabWindows.cjs").createTabWindows>} tabWindows
 * @property {Pick<ReturnType<typeof import("./windowState.cjs").createWindowState>,
 *   "readWindowStates" | "readWindowState" | "trackWindowState" | "windowStatePath">} windowState
 * @property {() => string | null} ownBase  the server's address, once it listens
 * @property {ReturnType<typeof import("./closeAsk.cjs").createCloseAsk>} [closeAsk]  closing the app window asks
 *   whether to close the launcher too (plan-1.4.5.md §4f)
 */

/**
 * The app's icon for the windows it opens (null or undefined: Electron's default).
 * @typedef {import("electron").NativeImage | null | undefined} ChildIcon
 */

/**
 * One of the app's page windows.
 * @typedef {object} PageWindowSpec
 * @property {"app" | "colonize" | "trader"} key  its name in window-state.json, WINDOW_MIN and the recorder
 * @property {string} title
 * @property {string} query  the page, after the server's address and "/"
 * @property {[number, number, number, number]} size  first opened: at most this wide and high, and these shares of the screen
 * @property {string} background
 * @property {(win: import("electron").BrowserWindow) => void} attach  what else follows this window
 */

/** @param {AppWindowsDeps} deps */
function createAppWindows({ electron, getRuntime, getMainWindow, getDiag, tabWindows, windowState, ownBase, closeAsk }) {
  const { BrowserWindow, screen, shell } = electron;
  const { readWindowStates, readWindowState, trackWindowState, windowStatePath } = windowState;
  /**
   * The page windows while they are open: one of each.
   * @type {Map<PageWindowSpec["key"], import("electron").BrowserWindow>}
   */
  const open = new Map();

  /**
   * The app window's session is new, so its view settings (body sort, last tab, …) start empty. Copy
   * the launcher session's localStorage across once — same site, so the launcher can read it — and
   * reload. Marked done in window-state.json so it never runs again.
   *
   * @param {import("electron").BrowserWindow} win
   */
  async function carryAppStorageOver(win) {
    const mainWindow = getMainWindow();
    const all = readWindowStates();
    if (all.appStorageCarried === true) return;
    try {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const dump = await mainWindow.webContents.executeJavaScript(
        "JSON.stringify(Object.assign({}, window.localStorage))",
      );
      const n = await win.webContents.executeJavaScript(
        `(() => { const o = JSON.parse(${JSON.stringify(dump)}); let n = 0;` +
          ` for (const k of Object.keys(o)) { if (localStorage.getItem(k) === null) { localStorage.setItem(k, o[k]); n++; } }` +
          ` return n; })()`,
      );
      const now = readWindowStates();
      now.appStorageCarried = true;
      fs.mkdirSync(path.dirname(windowStatePath()), { recursive: true });
      writeFileAtomic(windowStatePath(), JSON.stringify(now, null, 2), "utf8");
      if (n > 0 && !win.isDestroyed()) win.webContents.reload();
    } catch (e) {
      console.warn("[edexo-compare] could not carry the app window's settings over:", e);
    }
  }

  /**
   * The galaxy map's window while it is open (one at a time; see childWindows.cjs).
   * @type {import("electron").BrowserWindow | null}
   */
  let galaxyWindow = null;

  /**
   * The links of an app page window (the app window, the Colonize window).
   *
   * Links out of the app (Spansh, EDSM, the site) go to the commander's browser; the app's own pages
   * may still open in a window of their own, as they did when the UI ran in the launcher.
   *
   * @param {import("electron").BrowserWindow} win
   * @param {string} base  the server's address
   * @param {ChildIcon} iconForChild
   */
  function attachAppPageLinks(win, base, iconForChild) {
    win.webContents.setWindowOpenHandler(({ url }) => {
      /*
        A ship for EDSY or Coriolis (routes/engineeringRoutes.ts /ship-link): the server's own short address, answered
        with a redirect to the site's import link. It goes to the commander's browser like any outside link: the import
        link itself runs past the 2,081 characters shell.openExternal takes on Windows.
      */
      if (url.startsWith(`${base}/api/engineering/ship-link?`)) {
        void shell.openExternal(url);
        return { action: "deny" };
      }
      if (url.startsWith(`${base}/`) || url === base) {
        if (childWindowKind(url) !== "galaxy") return { action: "allow" };
        // One map window: a second click brings the open one forward instead of loading another.
        if (galaxyWindow && !galaxyWindow.isDestroyed()) {
          if (galaxyWindow.isMinimized()) galaxyWindow.restore();
          galaxyWindow.show();
          galaxyWindow.focus();
          return { action: "deny" };
        }
        const saved = readWindowState("galaxy");
        const area = screen.getDisplayMatching(win.getBounds()).workArea;
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            ...galaxyWindowBounds(saved, area),
            minWidth: WINDOW_MIN.galaxy.w,
            minHeight: WINDOW_MIN.galaxy.h,
            backgroundColor: "#050507",
            autoHideMenuBar: true,
            title: "Galaxy map — EDEXO",
            icon: iconForChild ?? undefined,
          },
        };
      }
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
    /*
      Every page window the app opens keeps the app's bridge (it inherits the preload), so none may wander off: its
      links out go to the commander's browser and it never navigates to another site (1.2.19 review: a target=_blank
      link on the privacy page opened an outside site in a window that still had the bridge).
    */
    win.webContents.on("will-navigate", (e, url) => {
      if (isOwnUrl(url, ownBase)) return;
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    });
    win.webContents.on("did-create-window", (child, { url }) => {
      guardWindowNavigation(child, ownBase, shell);
      if (childWindowKind(url) !== "galaxy") return;
      galaxyWindow = child;
      if (readWindowState("galaxy")?.maximized) child.maximize();
      trackWindowState("galaxy", child);
      enableZoom(child);
      child.on("closed", () => {
        if (galaxyWindow === child) galaxyWindow = null;
      });
    });
  }

  /**
   * Opens a page window, or brings the open one forward.
   * @param {PageWindowSpec} spec
   * @param {ChildIcon} iconForChild
   */
  function openPageWindow(spec, iconForChild) {
    const runtime = getRuntime();
    if (!runtime) return { opened: false, error: "Server not ready yet." };
    const there = open.get(spec.key);
    if (there && !there.isDestroyed()) {
      if (there.isMinimized()) there.restore();
      there.show();
      there.focus();
      return { opened: true, focused: true };
    }
    const base = runtime.getLocalBaseUrl();
    if (!base) return { opened: false, error: "Server not ready yet." };
    const saved = readWindowState(spec.key);
    const area = screen.getPrimaryDisplay().workArea;
    const [w, h, shareW, shareH] = spec.size;
    const preloadPath = path.join(__dirname, "preload.cjs");
    /*
      The app's own title bar (owner, 2026-10-06, Tab view): no Windows caption, Windows' own minimise /
      maximise / close drawn over the page (titleBarOverlay), and the page's tab strip as the bar you drag.
      The page knows from --edexo-custom-titlebar (preload.cjs). Windows only: elsewhere the frame stays.
    */
    const customTitleBar = process.platform === "win32";
    const win = new BrowserWindow({
      width: saved?.width ?? Math.min(w, Math.round(area.width * shareW)),
      height: saved?.height ?? Math.min(h, Math.round(area.height * shareH)),
      ...(saved ? { x: saved.x, y: saved.y } : {}),
      minWidth: WINDOW_MIN[spec.key].w,
      minHeight: WINDOW_MIN[spec.key].h,
      backgroundColor: spec.background,
      autoHideMenuBar: true,
      title: spec.title,
      icon: iconForChild ?? undefined,
      ...(customTitleBar
        ? { titleBarStyle: "hidden", titleBarOverlay: { color: "#07060a", symbolColor: "#f0a050", height: 34 } }
        : {}),
      webPreferences: {
        additionalArguments: customTitleBar ? ["--edexo-custom-titlebar"] : [],
        /*
          Full speed while the game is in front: Shift+F1 / F2 took 2-3 s in game, at once with the app in front.
          A window that is not in front gets throttled timers and painting; these are meant to be read beside the
          game, as the HUDs are (hudWindows.cjs).
        */
        backgroundThrottling: false,
        // No spell-check: Electron can fetch its dictionaries from Google (owner, 2026-09-29).
        spellcheck: false,
        contextIsolation: true,
        nodeIntegration: false,
        partition: APP_WINDOW_PARTITION,
        preload: fs.existsSync(preloadPath) ? preloadPath : undefined,
      },
    });
    open.set(spec.key, win);
    spec.attach(win);
    getDiag()?.watchWindow(win, spec.key);
    if (saved?.maximized) win.maximize();
    trackWindowState(spec.key, win);
    enableZoom(win);
    attachAppPageLinks(win, base, iconForChild);
    win.on("closed", () => {
      if (open.get(spec.key) === win) open.delete(spec.key);
    });
    // Its page cannot tell on its own (preload.cjs): with full speed kept, a minimised window counts as visible.
    const tellMinimised = () => {
      if (!win.isDestroyed()) win.webContents.send("edexo:window-minimised", win.isMinimized());
    };
    // A maximised window comes back with "maximize", not "restore"; "focus" for whatever else brings it back.
    for (const event of ["minimize", "restore", "maximize", "show", "focus"]) {
      win.on(/** @type {"show"} */ (event), tellMinimised); // the typings take one name at a time
    }
    win.webContents.on("did-finish-load", tellMinimised);
    void win.loadURL(`${base}/${spec.query}`);
    return { opened: true, focused: false };
  }

  /** @param {ChildIcon} iconForChild */
  const openAppUiWindow = (iconForChild) =>
    openPageWindow(
      {
        key: "app",
        title: "EDEXO Compare",
        query: "",
        size: [1480, 940, 0.9, 0.9],
        background: "#050507",
        attach: (win) => {
          tabWindows.attachMain(win);
          // Closing it asks whether the launcher goes too (owner 2026-12-04, §4f; closeAsk.cjs).
          closeAsk?.attach(win);
          win.webContents.once("did-finish-load", () => void carryAppStorageOver(win));
          // The windows its tabs were dragged out into last time.
          win.webContents.once("did-finish-load", () => tabWindows.restore());
        },
      },
      iconForChild,
    );

  /**
   * Colonize (1.3.0, owner 2026-10-18): the launcher's second button, a window of its own with its own main page. Same
   * server, same journal reader, same session as the app window, so the colour scheme and the HUD's "an app window is
   * in front" rule (hudWindows.cjs) count it too. Its tabs move to and from Compare's windows (owner, 2026-10-22).
   *
   * @param {ChildIcon} iconForChild
   */
  const openColonizeWindow = (iconForChild) =>
    openPageWindow(
      {
        key: "colonize",
        title: "EDEXO Colonize",
        query: "?screen=colonize",
        size: [1400, 920, 0.85, 0.9],
        background: "#07060a",
        attach: (win) => tabWindows.attachColonize(win),
      },
      iconForChild,
    );

  /**
   * EDEXO Trader (plan-1.4.8 item 21, owner 2026-12-18: "own entry in the launcher"): its own window, as Colonize's.
   *
   * @param {ChildIcon} iconForChild
   */
  const openTraderWindow = (iconForChild) =>
    openPageWindow(
      {
        key: "trader",
        title: "EDEXO Trader",
        query: "?screen=trader",
        size: [1280, 860, 0.8, 0.85],
        background: "#07060a",
        attach: (win) => tabWindows.attachTrader(win),
      },
      iconForChild,
    );

  return {
    openAppUiWindow,
    openColonizeWindow,
    openTraderWindow,
    /**
     * A detached tab window's links and navigation, the same as the app window's (review 2026-11-10 D4).
     * @param {import("electron").BrowserWindow} win
     */
    attachLinks(win) {
      const base = ownBase();
      if (base) attachAppPageLinks(win, base, undefined);
    },
    /** The launcher's close: the app window goes with it, without asking (closeAsk.cjs). */
    closeAppWindow() {
      const win = open.get("app");
      if (!win || win.isDestroyed()) return;
      closeAsk?.release(win);
      win.close();
    },
  };
}

module.exports = { APP_WINDOW_PARTITION, createAppWindows };
