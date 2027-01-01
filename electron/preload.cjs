"use strict";
/* global document, window */

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("edexoElectron", {
  /**
   * This is the app window with EDEXO's own title bar (main.cjs: no Windows caption, the window
   * buttons drawn over the page): the page's tab strip is the bar to drag the window by.
   */
  customTitleBar: process.argv.includes("--edexo-custom-titlebar"),
  /*
    Tab view's windows (tabWindows.cjs): report this window's tabs, find a tab in another window, drag
    one out into a new window, hand one over to another window, and hear what the others did.
  */
  tabs: {
    report: (tabs) => ipcRenderer.send("edexo:tabs-report", tabs),
    registry: () => ipcRenderer.invoke("edexo:tab-registry"),
    focus: (kind) => ipcRenderer.invoke("edexo:tab-focus", kind),
    showInMain: (front) => ipcRenderer.invoke("edexo:tab-show-main", front),
    detach: (req) => ipcRenderer.invoke("edexo:tab-detach", req),
    moved: (req) => ipcRenderer.send("edexo:tab-moved", req),
    windowEmpty: () => ipcRenderer.send("edexo:tab-window-empty"),
    dragging: (on) => ipcRenderer.send("edexo:tab-dragging", on === true),
    on: (cb) => {
      const reg = (_e, r) => cb({ type: "registry", registry: r });
      const rem = (_e, k) => cb({ type: "remove", kind: k });
      const act = (_e, k) => cb({ type: "activate", kind: k });
      const drag = (_e, on) => cb({ type: "dragging", on: on === true });
      const show = (_e, k) => cb({ type: "show", kind: k });
      ipcRenderer.on("edexo:tab-registry", reg);
      ipcRenderer.on("edexo:tab-show", show);
      ipcRenderer.on("edexo:tab-remove", rem);
      ipcRenderer.on("edexo:tab-activate", act);
      ipcRenderer.on("edexo:tab-dragging", drag);
      return () => {
        ipcRenderer.removeListener("edexo:tab-registry", reg);
        ipcRenderer.removeListener("edexo:tab-remove", rem);
        ipcRenderer.removeListener("edexo:tab-activate", act);
        ipcRenderer.removeListener("edexo:tab-dragging", drag);
        ipcRenderer.removeListener("edexo:tab-show", show);
      };
    },
  },
  /** @returns {Promise<{ opened: boolean; paths?: string[]; error?: string }>} */
  toggleHudOverlay: (opts) => ipcRenderer.invoke("edexo:toggle-hud-overlay", opts),
  /**
   * Open a HUD at this path, or, if a HUD with the same path (query string aside) is already open,
   * point that window at the new URL. The merged HUD uses it to change which sections it shows.
   *
   * @param {{ pathname: string, width?: number, height?: number, quiet?: boolean }} opts  quiet: hidden HUDs stay hidden
   * @returns {Promise<{ opened: boolean; paths?: string[]; error?: string }>}
   */
  setHudOverlay: (opts) => ipcRenderer.invoke("edexo:set-hud-overlay", opts),
  /**
   * Close the HUD at this path (query string aside), if open.
   *
   * @param {{ pathname: string }} opts
   * @returns {Promise<{ closed: boolean; paths?: string[] }>}
   */
  closeHudOverlay: (opts) => ipcRenderer.invoke("edexo:close-hud-overlay", opts),
  /** Where the HUD stack sits and in what order. @returns {Promise<{ corner: string; order: string[]; hidden: boolean; shortcut: string }>} */
  getHudLayout: () => ipcRenderer.invoke("edexo:get-hud-layout"),
  /** @param {{ corner?: string, order?: string[] }} opts */
  setHudLayout: (opts) => ipcRenderer.invoke("edexo:set-hud-layout", opts),
  /** Hide/show every HUD window; same as the global shortcut. @param {{ hidden?: boolean }} [opts] */
  toggleHudVisibility: (opts) => ipcRenderer.invoke("edexo:toggle-hud-visibility", opts),
  /** Free move: start or end placing the HUDs. @param {{ on: boolean }} opts @returns {Promise<{ moving: boolean }>} */
  setHudMoveMode: (opts) => ipcRenderer.invoke("edexo:set-hud-move-mode", opts),
  /** The screen marker over the game on or off. @param {{ on: boolean }} opts @returns {Promise<{ on: boolean }>} */
  setAimOverlay: (opts) => ipcRenderer.invoke("edexo:set-aim-overlay", opts),
  /** The screen marker's page: the game monitor's capture id (null for any other page). @returns {Promise<string | null>} */
  getAimCaptureSource: () => ipcRenderer.invoke("edexo:aim-capture-source"),
  /** The screen marker's page: whether the game runs and is in front (`true` / `false`), on every change. */
  onAimGameFront: (cb) => listen("edexo:aim-game-front", cb),
  /** The app's pages: the game itself in front (`true`), or not, on every change (motionCore.ts "rest"). */
  onGameFront: (cb) => listen("edexo:game-front", cb),
  /** The same, now. @returns {Promise<boolean>} */
  getGameFront: () => ipcRenderer.invoke("edexo:game-front-now"),
  /** A HUD page's drag while placing: "start", "move", "end", or "done" to finish placing. */
  hudDrag: (phase) => ipcRenderer.invoke("edexo:hud-drag", { phase }),
  /** HUD pages: placing mode on or off (`{ on }`). Returns an unsubscribe, as every `on…` here. */
  onHudMoveMode: (cb) => listen("edexo:hud-move-mode", cb),
  /** HUD pages while placing: chain this HUD with the one touching it (`"below"` / `"right"`), or a group apart. */
  hudChain: (dir) => ipcRenderer.invoke("edexo:hud-chain", { dir }),
  hudUnchain: () => ipcRenderer.invoke("edexo:hud-unchain"),
  /** HUD pages: `{ on, below, right, group }` — which chain buttons to show while placing. */
  onHudChainOffers: (cb) => listen("edexo:hud-chain-offers", cb),
  /** Close to tray: `{ enabled, available, reason? }` (owner, 2026-09-28; close, not minimise, since 2026-10-01). */
  getTrayPref: () => ipcRenderer.invoke("edexo:get-tray-pref"),
  /** @param {{ enabled: boolean }} opts */
  setTrayPref: (opts) => ipcRenderer.invoke("edexo:set-tray-pref", opts),
  /** The cockpit HUD's settings (hudCockpit.cjs; the launcher's Overlay > d3d11 tab). */
  getCockpitHud: () => ipcRenderer.invoke("edexo:get-cockpit-hud"),
  /** @param {Record<string, unknown>} patch  only the launcher's change counts */
  setCockpitHud: (patch) => ipcRenderer.invoke("edexo:set-cockpit-hud", patch),
  /** Closing the app window (plan-1.4.5.md §4f): `{ choice: "ask" | "both" | "app" }`. */
  getCloseAppPref: () => ipcRenderer.invoke("edexo:get-close-app-pref"),
  /** @param {{ choice: "ask" | "both" | "app" }} opts */
  setCloseAppPref: (opts) => ipcRenderer.invoke("edexo:set-close-app-pref", opts),
  /**
   * The X of the app window asks in the page (closeAsk.cjs, owner 2026-12-05: an EDEXO window, not the system's):
   * `{ id, title, message, detail, buttons, defaultId, cancelId, checkboxLabel }`; say it is shown, then answer.
   */
  onCloseAsk: (cb) => listen("edexo:close-ask", cb),
  /** @param {{ id: number }} r */
  closeAskShown: (r) => ipcRenderer.send("edexo:close-ask-shown", r),
  /** @param {{ id: number; response: number; checkboxChecked: boolean }} r */
  answerCloseAsk: (r) => ipcRenderer.send("edexo:close-ask-answer", r),
  /**
   * Hardware acceleration (electron/gpuSafeMode.cjs): `{ safeNow, why, safeNext, locked, auto, reason }`; a change
   * counts from the next start.
   */
  getGraphicsPref: () => ipcRenderer.invoke("edexo:get-graphics-pref"),
  /** @param {{ hardware: boolean }} opts */
  setGraphicsPref: (opts) => ipcRenderer.invoke("edexo:set-graphics-pref", opts),
  /** Whether the HUD hotkey could be registered: `{ shortcut, registered }`. */
  getHotkeyStatus: () => ipcRenderer.invoke("edexo:hotkey-status"),
  /** Key binds: `{ binds, status, actions }` (electron/keybinds.cjs). Launcher only. */
  getKeybinds: () => ipcRenderer.invoke("edexo:get-keybinds"),
  /** @param {Record<string, string | null>} next "" turns a bind off, null puts the default back. */
  setKeybinds: (next) => ipcRenderer.invoke("edexo:set-keybinds", next),
  /** While a new bind is being recorded the current ones are released (`{ on: true }`), then restored. */
  pauseKeybinds: (opts) => ipcRenderer.invoke("edexo:pause-keybinds", opts),
  /** How long a key bind took to reach the page and be drawn (main.cjs writes it to hud-events.log). */
  uiAck: (r) => ipcRenderer.send("edexo:ui-ack", r),
  /** Key binds for the app window's page (main.cjs uiCommandEverywhere): `{ cmd, dir }`. */
  onUiCommand: (cb) => listen("edexo:ui-command", cb),
  /** HUDs shown or hidden, however it was changed (hotkey, tray, launcher): `{ hidden, count }`. */
  onHudVisibility: (cb) => listen("edexo:hud-visibility", cb),
  onCockpitHud: (cb) => listen("edexo:cockpit-hud", cb),
  /**
   * The exobiology UI in its own window; the launcher stays open. Brings it forward when it is open.
   *
   * @returns {Promise<{ opened: boolean; focused?: boolean; error?: string }>}
   */
  openAppWindow: () => ipcRenderer.invoke("edexo:open-app-window"),
  /**
   * The Colonize window (1.3.0), beside the app window. Brings it forward when it is open.
   *
   * @returns {Promise<{ opened: boolean; focused?: boolean; error?: string }>}
   */
  openColonizeWindow: () => ipcRenderer.invoke("edexo:open-colonize-window"),
  openTraderWindow: () => ipcRenderer.invoke("edexo:open-trader-window"),
  /** `restoring`: the last run's HUDs are still coming back. @returns {Promise<{ paths: string[], restoring?: boolean }>} */
  getHudOverlayState: () => ipcRenderer.invoke("edexo:hud-overlay-state"),
  /**
   * Ask for this overlay's window to match its content height.
   *
   * @param {{ height: number }} opts
   * @returns {Promise<{ ok: boolean }>}
   */
  resizeHudOverlay: (opts) => ipcRenderer.invoke("edexo:resize-hud-overlay", opts),
  /**
   * Save text to a file the commander picks (Exomastery downloads). Only the launcher may call it.
   *
   * @param {{ defaultName: string, text: string }} opts
   * @returns {Promise<{ saved: boolean; path?: string; error?: string }>}
   */
  saveTextFile: (opts) => ipcRenderer.invoke("edexo:save-text-file", opts),
  /**
   * Choose a folder (the backups' folder, where to restore journals). Only the launcher may call it.
   *
   * @param {{ defaultPath?: string }} [opts]
   * @returns {Promise<{ path: string | null }>}
   */
  pickFolder: (opts) => ipcRenderer.invoke("edexo:pick-folder", opts),
  /*
    Screenshots (plan-1.4.8 item 14; electron/screenshots.cjs), launcher only: its settings for the key and the watch
    of the game's folder, a finished shot to convert, and the Recycle Bin for a converted original.
  */
  setScreenshotPrefs: (p) => ipcRenderer.invoke("edexo:screenshots-prefs", p),
  onScreenshotReady: (cb) => listen("edexo:screenshot-ready", cb),
  onScreenshotNote: (cb) => listen("edexo:screenshot-note", cb),
  trashFile: (p) => ipcRenderer.invoke("edexo:trash-file", p),
  /** Close and start the app again (a staged restore is applied at start). Launcher only. */
  relaunch: () => ipcRenderer.invoke("edexo:relaunch"),
  // "Download & Install": installs the downloaded, checked update on the way out (electron/updater.cjs).
  installUpdate: () => ipcRenderer.invoke("edexo:install-update"),
  /** Launcher → every HUD window, as a setting changes (the HUDs have their own session). */
  pushHudPrefs: (prefs) => ipcRenderer.send("edexo:push-hud-prefs", prefs),
  /** HUD side of {@link pushHudPrefs}. */
  onHudPrefs: (cb) => listen("edexo:hud-prefs", cb),
  /*
    The EDEXO browser's toolbar (plan 9, electron/browserTabs.cjs): one named call per thing the toolbar does,
    plain values in and out, each checked in the main process, which also refuses them from any window but the
    app's. Browsed pages never see this: they run without a preload.
  */
  browser: {
    start: () => browserCall({ op: "start" }),
    stop: () => browserCall({ op: "stop" }),
    state: () => browserCall({ op: "state" }),
    downloadLists: () => browserCall({ op: "downloadLists" }),
    /** A page's download that stopped on the way: go on where it was, or give it up. */
    downloadResume: (id) => browserCall({ op: "downloadResume", id }),
    downloadCancel: (id) => browserCall({ op: "downloadCancel", id }),
    /** Where the page goes in this window (CSS pixels), or null to hide it. */
    bounds: (rect) => browserCall({ op: "bounds", rect }),
    /** A still of the page in front, shown in its place while a menu covers it. */
    snapshot: () => browserCall({ op: "snapshot" }),
    open: (text) => browserCall({ op: "open", text }),
    close: (id) => browserCall({ op: "close", id }),
    select: (id) => browserCall({ op: "select", id }),
    go: (id, text) => browserCall({ op: "go", id, text }),
    back: (id) => browserCall({ op: "back", id }),
    forward: (id) => browserCall({ op: "forward", id }),
    reload: (id) => browserCall({ op: "reload", id }),
    halt: (id) => browserCall({ op: "halt", id }),
    home: (id) => browserCall({ op: "home", id }),
    plainHttp: (id) => browserCall({ op: "plainHttp", id }),
    siteBlocking: (id, on) => browserCall({ op: "siteBlocking", id, on }),
    siteRemember: (id, on) => browserCall({ op: "siteRemember", id, on }),
    forgetSite: (id) => browserCall({ op: "forgetSite", id }),
    clearAll: () => browserCall({ op: "clearAll" }),
    addLink: (name, url) => browserCall({ op: "addLink", name, url }),
    removeLink: (url) => browserCall({ op: "removeLink", url }),
    setEngine: (key, custom) => browserCall({ op: "setEngine", key, custom }),
    setKeepCache: (on) => browserCall({ op: "setKeepCache", on }),
    setRememberPasswords: (on) => browserCall({ op: "setRememberPasswords", on }),
    /** The save prompt's answer: "save", "never" (for this site) or "later". */
    passwordAnswer: (id, answer) => browserCall({ op: "passwordAnswer", id, answer }),
    /** Fills a saved login into the tab's page; the password never comes to this side. */
    passwordFill: (id, username) => browserCall({ op: "passwordFill", id, username }),
    /** EDEXO's links to Inara; the commodity search's tab offers "EDEXO — Read" (browserTabs.cjs openInara). */
    openInara: (url) => browserCall({ op: "openInara", url }),
    /** What became of a pop-up's read, shown in that page's pop-up. */
    inaraResult: (id, ok, text) => browserCall({ op: "inaraResult", id, ok, text }),
    passwordDelete: (origin, username) => browserCall({ op: "passwordDelete", origin, username }),
    passwordDeleteAll: () => browserCall({ op: "passwordDeleteAll" }),
    passwordNeverRemove: (origin) => browserCall({ op: "passwordNeverRemove", origin }),
    /** The optional master password over the saved logins (1.2.19). */
    masterUnlock: (password) => browserCall({ op: "masterUnlock", password }),
    masterLock: () => browserCall({ op: "masterLock" }),
    masterSet: (password, current) => browserCall({ op: "masterSet", password, current }),
    masterRemove: (current) => browserCall({ op: "masterRemove", current }),
    /**
     * The browser's state as it changes, "focusAddress" (Ctrl+L in a page) and "inaraRead" (an Inara pop-up's Read,
     * with what was read). Returns an unsubscribe.
     */
    on: (cb) => {
      const st = (_e, s) => cb({ type: "state", state: s });
      const ev = (_e, m) =>
        cb({ type: "event", event: m && typeof m.type === "string" ? m.type : "", data: m && m.type === "inaraRead" ? m.data : undefined });
      ipcRenderer.on("edexo:browser-state", st);
      ipcRenderer.on("edexo:browser-event", ev);
      return () => {
        ipcRenderer.removeListener("edexo:browser-state", st);
        ipcRenderer.removeListener("edexo:browser-event", ev);
      };
    },
  },
});

/*
  A minimised app window still counts as visible to its page (backgroundThrottling is off, appWindows.cjs), so it is
  told: a class on the page and an event when that changes (HeaderArt.tsx stops drawing).
*/
ipcRenderer.on("edexo:window-minimised", (_e, on) => {
  document.documentElement.classList.toggle("window-minimised", on === true);
  window.dispatchEvent(new Event("edexo:window-minimised"));
});

/** `cb` with each message on `channel` (the event left out); the returned function stops it (code review E). */
function listen(channel, cb) {
  const h = (_evt, v) => cb(v);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
}

/** Every browser call is one plain object to one channel; the main process checks the op and its values. */
function browserCall(msg) {
  return ipcRenderer.invoke("edexo:browser", msg);
}
