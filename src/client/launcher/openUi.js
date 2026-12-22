// @ts-check
/*
  Open Compare and Open Colonize: where each opens (app window, browser), their menus, and the streamer view links.
  Split out of public/launcher.js (discuss item 19, 1.3.1).
*/
import { btnColonize, btnColonizeSub, btnMainUi, btnMainUiMenu, btnMainUiSub, launcherActionMsg, mainUiMenu, mainUiSplit } from "./status.js";
import { LS_OPEN_MODE, apiUrl, lastPort } from "./network.js";

/*
  Where "Open Compare" and "Open Colonize" open: each app its own choice, remembered apart (owner, 2026-10-22: choosing
  Phone for Compare opened Compare's phone view, then Colonize had to be clicked again).

  Three destinations, one remembered choice, the app window by default (owner, 2026-10-22: "in-app, default on top").
  The app window is a window of its own, so closing it leaves the launcher where it was. The streamer view is an action
  in each menu, not a choice.

  Opening the system browser needs the server: window.open inside Electron makes another Electron window, not a
  browser. The route takes a name rather than a URL, so it can only ever open this app's own views.
*/

/**
 * @typedef {object} OpenableApp
 * @property {string} name  as the messages call it
 * @property {string} storageKey  this profile's copy of the choice
 * @property {string} route  the choice in user data, where a rebuilt or moved exe still finds it
 * @property {boolean} [carryOver]  this profile's choice goes to user data once when nothing is saved there yet
 * @property {Record<string, { sub: string, view: string | null, page: string }>} modes  `page`: opened in a new tab
 *   when the server has no such route or there is no Electron
 * @property {"openAppWindow" | "openColonizeWindow"} open  the bridge's opener
 * @property {string} item  the menu items' data attribute, as dataset names it
 * @property {HTMLElement | null} button
 * @property {HTMLElement | null} sub  the line under the button's name
 * @property {HTMLElement | null} menuButton
 * @property {HTMLElement | null} menu
 * @property {HTMLElement | null} split  button and menu: a click outside it closes the menu
 */

/** @type {OpenableApp} */
const COMPARE = {
  name: "the app window",
  storageKey: LS_OPEN_MODE,
  route: "/api/launcher/open-mode",
  carryOver: true,
  modes: {
    browser: { sub: "In your browser", view: "app", page: "/" },
    window: { sub: "In an app window", view: null, page: "/" },
    phone: { sub: "Phone view — read-only triage", view: "phone", page: "/?screen=triage" },
  },
  open: "openAppWindow",
  item: "openMode",
  button: btnMainUi,
  sub: btnMainUiSub,
  menuButton: btnMainUiMenu,
  menu: mainUiMenu,
  split: mainUiSplit,
};

/** @type {OpenableApp} */
const COLONIZE = {
  name: "Colonize",
  storageKey: "edexo.launcher.colonizeOpenMode",
  route: "/api/launcher/open-mode?app=colonize",
  modes: {
    browser: { sub: "Your construction sites and the haul plan · in your browser", view: "colonize", page: "/?screen=colonize" },
    window: { sub: "Your construction sites and the haul plan · in an app window", view: null, page: "/?screen=colonize" },
    phone: { sub: "Phone view — read-only sites and plan", view: "colonize-phone", page: "/?screen=colonize&phone=1" },
  },
  open: "openColonizeWindow",
  item: "colonizeMode",
  button: btnColonize,
  sub: btnColonizeSub,
  menuButton: document.getElementById("btnColonizeMenu"),
  menu: document.getElementById("colonizeMenu"),
  split: document.getElementById("colonizeSplit"),
};

const APPS = [COMPARE, COLONIZE];

/** @param {OpenableApp} app */
function readMode(app) {
  try {
    const v = localStorage.getItem(app.storageKey);
    if (v && app.modes[v]) return v;
  } catch {
    /* private window, or storage disabled: the default is still correct */
  }
  return "window";
}

/** Keeps the choice in this profile and shows it. @param {OpenableApp} app @param {string} mode */
function applyMode(app, mode) {
  try {
    localStorage.setItem(app.storageKey, mode);
  } catch {
    /* the choice still applies for this session */
  }
  showMode(app, mode);
}

/** @param {OpenableApp} app @param {string} mode */
function showMode(app, mode) {
  if (app.sub) app.sub.textContent = app.modes[mode].sub;
  for (const item of app.menu ? app.menu.querySelectorAll("button") : [])
    if (item.dataset[app.item]) item.setAttribute("aria-current", item.dataset[app.item] === mode ? "true" : "false");
}

/** @param {OpenableApp} app @param {string} mode */
function setMode(app, mode) {
  applyMode(app, mode);
  fetch(apiUrl(app.route), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: mode }),
  }).catch(function () {
    /* localStorage still has it */
  });
}

/** The choice saved in user data wins; a server without it (or none saved yet) keeps this profile's. @param {OpenableApp} app */
function loadSavedMode(app) {
  fetch(apiUrl(app.route))
    .then(function (r) {
      return r.ok ? r.json() : null;
    })
    .then(function (j) {
      if (j && j.mode && app.modes[j.mode]) return applyMode(app, j.mode);
      const local = readMode(app);
      if (app.carryOver && j && j.ok && local !== "window") setMode(app, local);
    })
    .catch(function () {
      /* offline server: the local choice stands */
    });
}

/** @param {string} text @param {boolean} [failed] */
function say(text, failed) {
  launcherActionMsg.className = failed ? "msg-launcher err" : "msg-launcher";
  launcherActionMsg.textContent = text;
}

/** @param {unknown} e */
const errorText = (e) => (e instanceof Error ? e.message : String(e));

/**
 * One of the app windows through Electron; in a browser (CLI server) a new tab is the nearest thing to a window.
 * @param {"openAppWindow" | "openColonizeWindow" | "openTraderWindow"} open @param {string} name @param {string} page
 */
function openWindow(open, name, page) {
  const bridge = window.edexoElectron;
  if (!bridge || typeof bridge[open] !== "function") {
    window.open(page, "_blank", "noopener");
    return;
  }
  const failed = function (/** @type {unknown} */ e) {
    say("Could not open " + name + (e ? ": " + errorText(e) : "."), true);
  };
  bridge[open]().then(function (r) {
    if (!r || !r.opened) failed(r && r.error);
  }, failed);
}

/** Opens one of the app's views in the commander's browser. @param {string | null} view */
function openExternal(view) {
  return fetch(apiUrl("/api/ui/open-external"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ view: view }),
  }).then(function (r) {
    return r.json().then(function (j) {
      if (!r.ok || !j.ok) throw new Error((j && j.error) || r.statusText);
    });
  });
}

/** @param {OpenableApp} app */
function openApp(app) {
  const mode = readMode(app);
  const { view, page } = app.modes[mode];
  if (mode === "window") return openWindow(app.open, app.name, page);
  say("");
  // On a build with no such route the commander still gets the view, in a new tab.
  openExternal(view).catch(function (e) {
    window.open(page, "_blank", "noopener");
    say("Opened in a new tab (" + errorText(e) + ")");
  });
}

/** @param {OpenableApp} app @param {boolean} open */
function showMenu(app, open) {
  if (app.menu) app.menu.hidden = !open;
  if (app.menuButton) app.menuButton.setAttribute("aria-expanded", open ? "true" : "false");
}

/** @param {OpenableApp} app */
function startApp(app) {
  const { menu, menuButton, button, split } = app;
  showMode(app, readMode(app));
  loadSavedMode(app);
  if (button)
    button.addEventListener("click", function () {
      openApp(app);
    });
  if (!menu || !menuButton) return;
  menuButton.addEventListener("click", function (ev) {
    ev.stopPropagation();
    // The other app's menu closes: stopPropagation kept its click-outside from seeing this (review 2026-10-24).
    for (const other of APPS) if (other !== app) showMenu(other, false);
    showMenu(app, menu.hidden);
  });
  menu.addEventListener("click", function (ev) {
    const item = /** @type {Element} */ (ev.target).closest("button");
    const mode = item && item.dataset[app.item];
    if (!mode) return;
    setMode(app, mode);
    showMenu(app, false);
    // Choosing is also asking for it: nobody opens this menu to browse it.
    openApp(app);
  });
  document.addEventListener("click", function (ev) {
    if (split && !split.contains(/** @type {Node | null} */ (ev.target))) showMenu(app, false);
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") showMenu(app, false);
  });
}

/**
 * A streamer view: the page with nothing clickable, for a Browser source in OBS on this PC (owner, 2026-10-01). The link
 * is copied for OBS and the view opens in the browser too, so what the viewers will see is on screen at once.
 *
 * @param {string} button @param {OpenableApp} app @param {{ page: string, view: string, name: string, how: string }} stream
 */
function startStreamLink(button, app, stream) {
  const el = document.getElementById(button);
  if (!el) return;
  el.addEventListener("click", function () {
    showMenu(app, false);
    const url = "http://127.0.0.1:" + (lastPort || 7111) + stream.page;
    const tell = function (/** @type {boolean} */ copied) {
      say((copied ? "Copied: " : stream.name + ": ") + url + " — in OBS add a Browser source with this URL" + stream.how);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(
        function () {
          tell(true);
        },
        function () {
          tell(false);
        },
      );
    } else {
      tell(false);
    }
    // A launcher in a browser (CLI server), or an older server: a new tab shows it instead.
    openExternal(stream.view).catch(function () {
      window.open(stream.page, "_blank", "noopener");
    });
  });
}

/** What ran when the page loaded, in the order it ran (main.js calls each module's in the file's old order). */
export function start() {
  for (const app of APPS) startApp(app);
  // EDEXO Trader (plan-1.4.8 item 21): its own app window, no choice.
  const btnTrader = document.getElementById("btnTrader");
  if (btnTrader)
    btnTrader.addEventListener("click", function () {
      openWindow("openTraderWindow", "Trader", "/?screen=trader");
    });
  startStreamLink("btnStreamLink", COMPARE, {
    page: "/?view=stream",
    view: "stream",
    name: "Streamer view",
    how:
      " (1280×800 or larger). It follows the game and your body-tab keys." +
      " Add &cmdr=0 to hide your name, &zoom=1.25 to scale it, &bg=transparent to drop the backdrop.",
  });
  startStreamLink("btnColonizeStreamLink", COLONIZE, {
    page: "/?screen=colonize&view=stream",
    view: "colonize-stream",
    name: "Colonize streamer view",
    how:
      ". It follows your sites, the hold and the plan's ticks." +
      " Add &zoom=1.25 to scale it, &bg=transparent to drop the backdrop.",
  });
}
