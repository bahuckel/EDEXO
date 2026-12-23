// @ts-check
/*
  Close to tray and hardware acceleration: the launcher's two app-level switches.
  Split out of public/launcher.js (discuss item 19, 1.3.1).
*/
import { noteOnSettings } from "./settings.js";

/* ------------------------------------------------------------------ close to tray */
var trayPrefRow = document.getElementById("trayPrefRow");
var trayPref = /** @type {HTMLInputElement | null} */ (document.getElementById("trayPref"));
var trayNote = document.getElementById("trayNote");
export var trayWhere = /Windows/i.test(navigator.userAgent)
  ? "Closing (X) keeps the app running in the tray: the ˄ arrow next to the clock, bottom right of the taskbar. Click it, then the EDEXO icon to bring the launcher back; right-click the icon to quit."
  : "Closing (X) keeps the app running in the tray, the icon area in your desktop's panel. Click the EDEXO icon there to bring the launcher back; right-click it to quit.";
/** @param {any} p  `{ enabled, available, reason? }` (main.cjs trayAvailability) */
export function renderTrayPref(p) {
  if (!trayPrefRow || !trayPref || !p) return;
  trayPrefRow.hidden = false;
  if (trayNote) {
    // Only while it is on: with it off the X quits, and there is nothing in the tray to find.
    trayNote.hidden = !p.available || !p.enabled;
    trayNote.textContent = trayWhere;
  }
  trayPref.checked = !!p.enabled && !!p.available;
  trayPref.disabled = !p.available;
  trayPrefRow.classList.toggle("is-off", !p.available);
  trayPrefRow.title = p.available
    ? "Minimise still goes to the taskbar. " + trayWhere
    : p.reason || "This system has no tray.";
}

/* ------------------------------------------------------------------ closing the app window */
/*
  Closing EDEXO Compare: ask whether the launcher goes too, close both, or keep the launcher (owner 2026-12-04,
  plan-1.4.5.md §4f; electron/closeAsk.cjs). The dialog's "Don't ask again" sets the same choice.
*/
var closeAppRow = document.getElementById("closeAppRow");
var closeAppPref = /** @type {HTMLSelectElement | null} */ (document.getElementById("closeAppPref"));
/** @param {any} p  `{ choice }` */
function renderCloseAppPref(p) {
  if (!closeAppRow || !closeAppPref || !p) return;
  closeAppRow.hidden = false;
  closeAppPref.value = p.choice === "both" || p.choice === "app" ? p.choice : "ask";
}

/*
  Hardware acceleration (electron/gpuSafeMode.cjs; L1, Linux ticket 2026-10-23). Ticked = the graphics card is used.
  It can have been turned off by itself (the GPU process died at start); the note says so and when. A change counts
  from the next start, so the note says that and offers the restart.
*/
var gfxPrefRow = document.getElementById("gfxPrefRow");
var gfxPref = /** @type {HTMLInputElement | null} */ (document.getElementById("gfxPref"));
var gfxNote = document.getElementById("gfxNote");
var gfxRestart = document.getElementById("gfxRestart");
/** @param {any} p  `{ safeNow, why, safeNext, locked, auto, reason }` (gpuSafeMode.cjs) */
function renderGfxPref(p) {
  if (!gfxPrefRow || !gfxPref || !p) return;
  gfxPrefRow.hidden = false;
  gfxPref.checked = !p.safeNext;
  gfxPref.disabled = !!p.locked;
  gfxPrefRow.classList.toggle("is-off", !!p.locked);
  gfxPrefRow.title = p.locked
    ? p.why === "env"
      ? "Off for every start while EDEXO_SAFE_GRAPHICS=1 is set."
      : "Off for this start: it was started with --disable-gpu."
    : "Uses the graphics card to draw the app and the galaxy map. Turn it off if the app crashes or its windows stay blank at start.";
  var pending = !!p.safeNow !== !!p.safeNext;
  var lines = [];
  if (p.safeNext && p.auto && p.reason)
    lines.push("Turned off by itself: the " + p.reason.replace(/^GPU process/, "graphics process") + ". Tick it to try the graphics card again.");
  noteOnSettings("graphics", p.safeNext && p.auto && p.reason ? "Hardware acceleration turned itself off" : "");
  if (p.safeNow && !pending) lines.push("Without it the galaxy map draws in software (slower) or falls back to the Classic map.");
  if (pending) lines.push(p.safeNext ? "Off from the next start." : "On from the next start.");
  if (gfxNote) {
    gfxNote.textContent = lines.join(" ");
    gfxNote.hidden = lines.length === 0;
  }
  if (gfxRestart) gfxRestart.hidden = !(pending && window.edexoElectron && typeof window.edexoElectron.relaunch === "function");
}

/** What ran when the page loaded, in the order it ran (main.js calls each module's in the file's old order). */
export function start() {
  (function () {
    var ee = window.edexoElectron;
    if (!ee || typeof ee.getTrayPref !== "function") return;
    const bridge = ee;
    bridge.getTrayPref().then(renderTrayPref).catch(function () {});
    if (trayPref) {
      const box = trayPref;
      box.addEventListener("change", function () {
        bridge.setTrayPref({ enabled: box.checked }).then(renderTrayPref).catch(function () {});
      });
    }
  })();
  (function () {
    var ee = window.edexoElectron;
    if (!ee || typeof ee.getCloseAppPref !== "function" || typeof ee.setCloseAppPref !== "function") return;
    const bridge = ee;
    const get = bridge.getCloseAppPref;
    const set = bridge.setCloseAppPref;
    if (!get || !set) return;
    get().then(renderCloseAppPref).catch(function () {});
    // The dialog's "Don't ask again" changes it while the launcher is open: read it again when the launcher is shown.
    window.addEventListener("focus", function () {
      get().then(renderCloseAppPref).catch(function () {});
    });
    if (closeAppPref) {
      const sel = closeAppPref;
      sel.addEventListener("change", function () {
        const choice = sel.value === "both" || sel.value === "app" ? sel.value : "ask";
        set({ choice }).then(renderCloseAppPref).catch(function () {});
      });
    }
  })();
  (function () {
    var ee = window.edexoElectron;
    if (!ee || typeof ee.getGraphicsPref !== "function") return;
    const bridge = ee;
    bridge.getGraphicsPref().then(renderGfxPref).catch(function () {});
    if (gfxPref) {
      const box = gfxPref;
      box.addEventListener("change", function () {
        bridge.setGraphicsPref({ hardware: box.checked }).then(renderGfxPref).catch(function () {});
      });
    }
    if (gfxRestart) {
      gfxRestart.addEventListener("click", function () {
        bridge.relaunch();
      });
    }
  })();
}
