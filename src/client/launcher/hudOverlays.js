// @ts-check
/*
  The HUD overlays: separate windows or one merged panel, which sections are open, the phone HUD's sections, and Elite's display mode warning.
  Split out of public/launcher.js (discuss item 19, 1.3.1).
*/
import { btnOverlayMenu, launcherActionMsg, overlayPickClose, overlayPickModal } from "./status.js";
import { webOriginBase } from "./exomastery.js";
import { HUD_SECTION_KEYS } from "@shared/hudSections";
import { hudOrder, renderHudCards, syncHudPrefs } from "./hudSettings.js";

/*
  Two ways to show the same HUDs: separate click-through windows, or one merged window
  (/hud-overlay.html?s=…) whose sections are named in its query string. The merge checkbox
  picks the form; the rows toggle the same content either way. Every window asks for
  the same width so the stack lines up.
*/
export var HUD_W = 404;
export var HUD_MERGED = "/hud-overlay.html";
/** @type {Record<string, string>} */
export var HUD_SECTION_BY_PATH = {
  "/jump-overlay.html": "jump",
  "/fss-scan-overlay.html": "fss",
  "/exo-bodies-overlay.html": "bodies",
  "/exo-candidates-overlay.html": "candidates",
  "/distance-overlay.html": "distance",
  "/data-value-overlay.html": "datavalue",
  "/achievement-overlay.html": "achievement",
  "/notable-overlay.html": "notable",
  "/notices-overlay.html": "notices",
  "/colonize-overlay.html": "colonize",
  "/ship-overlay.html": "ship",
  "/carrier-overlay.html": "carrier",
};
// The HUD's own list and order (shared/hudSections.ts); the launcher kept a copy of it until 1.3.1.
/** @type {string[]} */
export var HUD_SECTION_ORDER = HUD_SECTION_KEYS.slice();
/** @type {Record<string, string>} */
export var HUD_SECTION_LABEL = {
  jump: "Next jump",
  fss: "Discovery scan",
  bodies: "Exo bodies",
  candidates: "Exo candidates",
  distance: "Exo-distance tracker",
  datavalue: "Data value",
  achievement: "Achievement",
  notable: "Notable planets",
  notices: "Notices",
  colonize: "Colonize",
  ship: "Ship",
  carrier: "Carrier",
};
/** What each card is, on its row's hover. @type {Record<string, string>} */
export var HUD_SECTION_HINT = {
  jump: "Target system and star class: scoopable, no fuel, black hole, neutron",
  fss: "Bodies found vs total after the honk (D-Scan)",
  bodies: "Every body with exobiology and its best value; the body keys move the choice",
  candidates: "Genus · species · scan progress for the targeted or current body",
  distance: "Radar, sample distances and payout while on foot",
  datavalue: "Unsold exobiology plus optional scan data, as in the header",
  achievement: "The tracked achievement's progress and which plants here count toward it",
  notable: "This system's Earth-likes, water and ammonia worlds, terraformables, with your unread notices",
  notices: "What the app's bell collects (Options → Notices), for 20 seconds as it arrives",
  colonize: "Your construction sites, what to unload when docked at one, and the haul plan's next stop",
  ship: "Your ship drawn part by part: hull and module damage, worst first",
  carrier: "Your fleet carrier's jump: countdown to lockdown and departure, then the cooldown",
};
/** How tall a card opens in a browser window, without the app round it (px). @type {Record<string, number>} */
var BROWSER_HEIGHT = {
  jump: 160,
  fss: 212,
  bodies: 110,
  candidates: 480,
  distance: 330,
  datavalue: 268,
  achievement: 220,
  notable: 160,
  notices: 140,
  colonize: 260,
  ship: 300,
  carrier: 140,
};
/** @type {Record<string, string>} */
export var HUD_PATH_BY_SECTION = {};

/**
 * "3 on: Discovery scan, Next jump, Exo-distance tracker": what a HUD slot shows, on its button's hover.
 * @param {string[]} sections
 */
export function sectionsLine(sections) {
  if (!sections.length) return "none on";
  var names = sections.map(function (s) { return HUD_SECTION_LABEL[/** @type {keyof typeof HUD_SECTION_LABEL} */ (s)] || s; });
  return sections.length + " on: " + names.slice(0, 3).join(", ") + (names.length > 3 ? ", …" : "");
}
var LS_HUD_MERGE = "edexoHudMerge";
const ovMerge = /** @type {HTMLInputElement | null} */ (document.getElementById("ovMerge"));
export function hudMergeOn() {
  try {
    return localStorage.getItem(LS_HUD_MERGE) === "1";
  } catch (e) {
    return false;
  }
}
/** @returns {Promise<string[]>} */
export async function hudPaths() {
  var ee = window.edexoElectron;
  try {
    if (ee && typeof ee.getHudOverlayState === "function") {
      var st = await ee.getHudOverlayState();
      return (st && st.paths) || [];
    }
  } catch (e) {
    /* fall through */
  }
  return [];
}
/** The sections of one merged page (`?s=`; every section when absent). @param {string} p */
function sectionsOfMerged(p) {
  var m = /[?&]s=([^&]*)/.exec(p);
  if (!m) return HUD_SECTION_ORDER.slice();
  return decodeURIComponent(m[1]).split(",").filter(function (s) {
    return HUD_SECTION_ORDER.indexOf(s) >= 0;
  });
}
/*
  Chained groups (owner, 2026-11-01): the merged page with some sections and an id, /hud-overlay.html?s=jump,fss&g=2,
  made by the chain buttons while placing (electron/hudWindows.cjs). Several can be open beside separate HUDs.
*/
/** @param {string[]} paths */
function groupPaths(paths) {
  return paths.filter(function (p) {
    return String(p).indexOf(HUD_MERGED) === 0 && /[?&]g=\d+/.test(String(p));
  });
}
/** The whole merged panel is open. @param {string[]} paths */
export const mergedOpen = (paths) => paths.some((p) => p.indexOf(HUD_MERGED) === 0 && !groupPaths([p]).length);
/** Sections in every merged window: the whole panel and the chained groups. @param {string[]} paths */
function mergedSections(paths) {
  /** @type {string[]} */
  var out = [];
  for (var i = 0; i < paths.length; i++) {
    var p = String(paths[i]);
    if (p.indexOf(HUD_MERGED) !== 0) continue;
    sectionsOfMerged(p).forEach(function (s) {
      if (out.indexOf(s) < 0) out.push(s);
    });
  }
  return out;
}
/** Sections active right now, in either form. @param {string[]} paths */
export function activeSections(paths) {
  var out = mergedSections(paths);
  Object.keys(HUD_SECTION_BY_PATH).forEach(function (p) {
    if (paths.indexOf(p) >= 0 && out.indexOf(HUD_SECTION_BY_PATH[p]) < 0) out.push(HUD_SECTION_BY_PATH[p]);
  });
  return HUD_SECTION_ORDER.filter(function (s) {
    return out.indexOf(s) >= 0;
  });
}
/*
  One HUD change at a time (owner, 2026-10-05: "Merge into one panel does not save what was
  selected when I click it twice"). Each change reads which sections are open from the windows that
  exist, so a second click while the first was still opening and closing windows read a half-made
  set (hud-events.log: the merged panel came back with Discovery scan and Next jump only). Queued,
  each change starts from the finished state of the one before.
*/
/** @type {Promise<unknown>} */
var hudChain = Promise.resolve();
/**
 * @template T
 * @param {() => T | Promise<T>} task
 * @returns {Promise<T>}
 */
export function inHudQueue(task) {
  var run = hudChain.then(task);
  hudChain = run.catch(function () {});
  return run;
}

/** @param {string[]} sections */
export async function showSections(sections) {
  var ee = window.edexoElectron;
  if (!ee) return;
  var paths = await hudPaths();
  if (hudMergeOn()) {
    for (var i = 0; i < paths.length; i++) {
      // The separate HUDs and any chained groups give way to the one panel.
      var isGroup = groupPaths([paths[i]]).length > 0;
      if ((HUD_SECTION_BY_PATH[paths[i]] || isGroup) && typeof ee.closeHudOverlay === "function") {
        await ee.closeHudOverlay({ pathname: paths[i] });
      }
    }
    if (!sections.length) {
      if (typeof ee.closeHudOverlay === "function") await ee.closeHudOverlay({ pathname: HUD_MERGED });
    } else if (typeof ee.setHudOverlay === "function") {
      var ordered = (hudOrder || HUD_SECTION_ORDER).filter(function (/** @type {string} */ x) {
        return sections.indexOf(x) >= 0;
      });
      var r = await ee.setHudOverlay({
        pathname: HUD_MERGED + "?s=" + ordered.join(","),
        width: HUD_W,
        height: 330,
      });
      if (r && r.error) throw new Error(r.error);
    }
  } else {
    if (typeof ee.closeHudOverlay === "function") await ee.closeHudOverlay({ pathname: HUD_MERGED });
    /** @type {Record<string, boolean>} */
    var want = {};
    sections.forEach(function (s) {
      want[s] = true;
    });
    /*
      A chained group keeps the sections still wanted: two or more stay a group (the same id, so its spot), one goes
      back to its own window below, none closes it.
    */
    /** @type {Record<string, boolean>} */
    var inGroup = {};
    var groups = groupPaths(paths);
    for (var gi = 0; gi < groups.length; gi++) {
      var gp = String(groups[gi]);
      var had = sectionsOfMerged(gp);
      var keep = had.filter(function (x) {
        return !!want[x];
      });
      // groupPaths kept only the pages with a group id.
      var gid = /** @type {RegExpExecArray} */ (/[?&]g=(\d+)/.exec(gp))[1];
      if (keep.length >= 2) {
        keep.forEach(function (x) {
          inGroup[x] = true;
        });
        if (keep.length !== had.length && typeof ee.setHudOverlay === "function") {
          await ee.setHudOverlay({ pathname: HUD_MERGED + "?s=" + keep.join(",") + "&g=" + gid, width: HUD_W, height: 330 });
        }
      } else if (typeof ee.closeHudOverlay === "function") {
        await ee.closeHudOverlay({ pathname: gp });
      }
    }
    paths = await hudPaths();
    for (var p in HUD_SECTION_BY_PATH) {
      var open = paths.indexOf(p) >= 0;
      var should = !!want[HUD_SECTION_BY_PATH[p]] && !inGroup[HUD_SECTION_BY_PATH[p]];
      if (open !== should && typeof ee.toggleHudOverlay === "function") {
        var rt = await ee.toggleHudOverlay({ pathname: p, width: HUD_W, height: 330 });
        if (rt && rt.error) throw new Error(rt.error);
      }
    }
  }
}

/** Whether a page is one of the HUDs: a section's own, or the merged one with known sections. @param {unknown} p */
export function isHudPath(p) {
  if (typeof p !== "string") return false;
  if (Object.prototype.hasOwnProperty.call(HUD_SECTION_BY_PATH, p)) return true;
  return /^\/hud-overlay\.html(\?s=[a-zA-Z,]+(&g=\d{1,3})?)?$/.test(p) && sectionsOfMerged(p).length > 0;
}

/**
 * The HUDs of a settings file (hudSettingsFile.js): merged or separate, and which pages, chained groups included. The
 * wanted ones open before the others close: with none left open, the app would bring back the last ones.
 * @param {boolean} merged @param {string[]} pages
 * @param {boolean} [quiet]  nobody asked to see them (a profile that came with the ship): hidden HUDs stay hidden
 */
export function showHudSet(merged, pages, quiet = false) {
  return inHudQueue(async function () {
    var ee = window.edexoElectron;
    try {
      localStorage.setItem(LS_HUD_MERGE, merged ? "1" : "0");
    } catch (e) {
      /* ignore */
    }
    if (ee && typeof ee.setHudOverlay === "function") {
      var active = activeSections(pages);
      // Separate HUDs: the whole merged panel is none of them, a chained group is.
      var wanted = pages.filter(function (p) {
        return p.indexOf(HUD_MERGED) !== 0 || groupPaths([p]).length > 0;
      });
      if (merged)
        wanted = active.length
          ? [HUD_MERGED + "?s=" + (hudOrder || HUD_SECTION_ORDER).filter(function (/** @type {string} */ s) { return active.indexOf(s) >= 0; }).join(",")]
          : [];
      for (var i = 0; i < wanted.length; i++) {
        var r = await ee.setHudOverlay({ pathname: wanted[i], width: HUD_W, height: 330, quiet: quiet });
        if (r && r.error) throw new Error(r.error);
      }
      var open = await hudPaths();
      for (var k = 0; k < open.length; k++) {
        if (wanted.indexOf(open[k]) < 0) await ee.closeHudOverlay({ pathname: open[k] });
      }
    }
    await refreshOverlayMenuChecks();
  });
}

async function refreshOverlayMenuChecks() {
  var paths = await hudPaths();
  var active = activeSections(paths);
  renderHudCards(
    HUD_SECTION_ORDER.filter(function (s) {
      return picking.has(s) ? picking.get(s) === true : active.indexOf(s) >= 0;
    }),
  );
  if (ovMerge) ovMerge.checked = hudMergeOn();
  void refreshPhoneSections();
}

/*
  The phone HUD shows what the app has open, in the app's stack order (owner, 2026-10-15: it showed every section
  in its own order). Read from the windows that exist, so a HUD opened or closed any way — the picker, merge, the
  windows restored at start — reaches the phone on the next look; sent with the other HUD settings.
*/
/** @type {string[] | null} */
export var hudPhoneSections = null;

/** The cards the HUD over the game shows now, in the order they have there. */
export async function shownSections() {
  var ee = window.edexoElectron;
  var order = hudOrder || HUD_SECTION_ORDER;
  try {
    if (ee && typeof ee.getHudLayout === "function") {
      var lay = await ee.getHudLayout();
      if (lay && Array.isArray(lay.order) && lay.order.length) {
        var secs = lay.order.map(function (/** @type {string} */ k) { return HUD_SECTION_BY_PATH[k]; }).filter(Boolean);
        order = secs.concat(HUD_SECTION_ORDER.filter(function (s) { return secs.indexOf(s) < 0; }));
      }
    }
  } catch (e) {
    /* the launcher's own list */
  }
  var active = activeSections(await hudPaths());
  return order.filter(function (/** @type {string} */ s) {
    return active.indexOf(s) >= 0;
  });
}

export async function refreshPhoneSections() {
  var ee = window.edexoElectron;
  if (!ee || typeof ee.getHudOverlayState !== "function") return;
  var list = await shownSections();
  if (hudPhoneSections && hudPhoneSections.join(",") === list.join(",")) return;
  hudPhoneSections = list;
  syncHudPrefs();
}

/** A HUD page in a browser window of its own (no app around it). @param {string} pathname @param {number} width @param {number} height */
function openHudInBrowser(pathname, width, height) {
  var base = webOriginBase();
  var name = "edexoHud" + String(pathname).replace(/[^\w-]+/g, "_");
  window.open(
    base + pathname,
    name,
    "noopener,noreferrer,width=" + width + ",height=" + height,
  );
}

/** The cards ticked or unticked whose windows are still opening or closing: the list shows them as picked. @type {Map<string, boolean>} */
var picking = new Map();

/** Shows a card of the HUD over the game, or takes it off. @param {string} section @param {boolean} on */
export function pickOverlay(section, on) {
  picking.set(section, on);
  return inHudQueue(async function () {
    // The picker stays open: with a dozen HUDs and the settings below, one pick per open was a chore.
    try {
      var ee = window.edexoElectron;
      if (ee && typeof ee.setHudOverlay === "function") {
        // An earlier click's run took the tick as it is now along already.
        if (!picking.has(section)) return;
        var active = activeSections(await hudPaths());
        // A later click may have changed it back while this waited: follow the tick as it is now.
        var want = picking.get(section) !== false;
        await showSections(
          HUD_SECTION_ORDER.filter(function (s) {
            return s === section ? want : active.indexOf(s) >= 0;
          }),
        );
        if (picking.get(section) !== want) return;
      } else if (on) {
        openHudInBrowser(HUD_PATH_BY_SECTION[section], HUD_W, BROWSER_HEIGHT[section] || 330);
      }
    } catch (eOv) {
      launcherActionMsg.className = "msg-launcher err";
      launcherActionMsg.textContent = eOv instanceof Error ? eOv.message : String(eOv);
    }
    picking.delete(section);
    await refreshOverlayMenuChecks();
  });
}

/*
  Elite's display mode decides whether a HUD can be seen at all: an always-on-top window
  draws over a borderless game and cannot draw over an exclusive fullscreen one, which is a
  Windows rule and not something this app can work around. The server reads the game's own
  DisplaySettings.xml, so this says nothing unless the file actually says Fullscreen -- a
  commander whose Elite lives somewhere this cannot find is not warned on a guess.

  Asked on every open rather than once at boot: he changes the setting mid-session, and that
  is exactly when he comes looking for this menu.
*/
function refreshDisplayModeWarning() {
  const el = document.getElementById("hudDisplayWarn");
  if (!el) return;
  fetch("/api/elite-display-mode")
    .then(function (r) {
      return r.ok ? r.json() : null;
    })
    .then(function (j) {
      var msg = j && typeof j.warning === "string" ? j.warning : "";
      el.textContent = msg;
      el.hidden = !msg;
    })
    .catch(function () {
      el.hidden = true;
    });
}

/** What ran when the page loaded, in the order it ran (main.js calls each module's in the file's old order). */
export function start() {
  Object.keys(HUD_SECTION_BY_PATH).forEach(function (p) {
    HUD_PATH_BY_SECTION[HUD_SECTION_BY_PATH[p]] = p;
  });
  setTimeout(function () {
    void refreshPhoneSections();
  }, 3000);
  setInterval(function () {
    void refreshPhoneSections();
  }, 10000);

  if (ovMerge) {
    ovMerge.checked = hudMergeOn();
    ovMerge.addEventListener("change", function () {
      try {
        localStorage.setItem(LS_HUD_MERGE, ovMerge.checked ? "1" : "0");
      } catch (e) {
        /* ignore */
      }
      // Re-show whatever is open in the newly chosen form, after any change still under way.
      var wantMerge = ovMerge.checked;
      void inHudQueue(async function () {
        try {
          // A later click may have flipped it back while this waited: follow the box as it is now.
          if (ovMerge.checked !== wantMerge) return;
          var active = activeSections(await hudPaths());
          if (active.length) await showSections(active);
          await refreshOverlayMenuChecks();
        } catch (eM) {
          launcherActionMsg.className = "msg-launcher err";
          launcherActionMsg.textContent = eM instanceof Error ? eM.message : String(eM);
        }
      });
    });
  }

  if (btnOverlayMenu && overlayPickModal) {
    btnOverlayMenu.addEventListener("click", function () {
      overlayPickModal.classList.add("on");
      void refreshOverlayMenuChecks();
      refreshDisplayModeWarning();
    });
  }
  if (overlayPickClose && overlayPickModal) {
    overlayPickClose.addEventListener("click", function () {
      overlayPickModal.classList.remove("on");
    });
  }
  if (overlayPickModal) {
    overlayPickModal.addEventListener("click", function (e) {
      if (e.target === overlayPickModal) overlayPickModal.classList.remove("on");
    });
  }
}
