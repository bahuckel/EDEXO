// @ts-check
"use strict";

/*
  The HUD overlay windows (split out of main.cjs, owner 2026-09-28): the stack in its corner, the
  layout file, hide and show (the hotkey), keeping them above the game, putting them back when the
  display changes, opening / navigating / closing one, and the pages' own height reports.

  All of the state lives inside `createHudWindows`. main.cjs passes in what it owns — Electron's
  `app`, `BrowserWindow` and `screen`, the running server, the diagnostics hook, the preload path —
  and wires the IPC channels and the HTTP bridge to the object this returns. Passing Electron in is
  also what lets tests/hudWindows.test.ts drive the stack with fakes.
*/
const path = require("path");
const fs = require("fs");
const { writeFileAtomic } = require("./atomicWrite.cjs");
// The pure geometry and request coercion, and the window's options (audit 2026-10-22: moved out, re-exported below).
const {
  HUD_STACK_GAP,
  HUD_MIN_HEIGHT,
  HUD_MAX_HEIGHT,
  HUD_DEFAULT_HEIGHT,
  hudPathFrom,
  hudWidthFrom,
  hudHeightFrom,
  hudSlotKey,
  freePointFrom,
  freeEachFrom,
  HUD_PATH_BY_SECTION,
  HUD_SECTION_BY_PATH,
  hudSectionsOf,
  hudGroupOf,
  hudGroupPath,
  hudChainOffers,
  HUD_MERGED_PAGE,
  splitIntoColumns,
  columnX,
  savedHudList,
} = require("./hudGeometry.cjs");
const { hudWindowOptions } = require("./hudWindowOptions.cjs");
const { createHudHost } = require("./hudHost.cjs");

/**
 * Room for every HUD at once (the owner's wish) and the merged page. Counted, not written down: a fixed 9 stayed behind
 * when Ship, Carrier and Exo bodies came, and opening a tenth closed the oldest without a word.
 */
const MAX_HUD_OVERLAYS = Object.keys(HUD_SECTION_BY_PATH).length + 1;
/** Ctrl+Alt+H hides and shows every HUD window at once (menus, screenshots), checked free by the owner. */
const HUD_TOGGLE_SHORTCUT = "Control+Alt+H";
/**
 * How often the visible HUDs re-assert the top of the z-order: a safety net. The main raise is the
 * moment the game comes to the front ({@link raiseVisible}, from the foreground watcher); every 4 s
 * was eight SetWindowPos calls on the game's thread, around the clock (plan 2.1, Fable C10).
 */
const HUD_KEEP_ON_TOP_MS = 15_000;

/**
 * One HUD window in the stack. `key` is the page without its query string (hudSlotKey); `height` the one its page
 * last reported, `width` the one it was opened with.
 * @typedef {object} HudSlot
 * @property {import("electron").BrowserWindow} win
 * @property {string} pathname
 * @property {string} key
 * @property {number} width
 * @property {number} height
 * @property {number} [loadSeq]  the newest page change for this window (requestHudOverlaySlot `set`)
 * @property {boolean} [idle]  its page has nothing to show right now
 */
/** A HUD in the saved lists (`open`, `lastOpen`). @typedef {{ pathname: string, width: number, height: number }} HudListEntry */
/** A free-move spot (DIP): the left edge, and the top edge, or the bottom one when `bottom`. @typedef {{ x: number, y: number, bottom: boolean }} FreePoint */
/** @typedef {{ x: number, y: number, width: number, height: number }} Rect */
/** What opening, toggling or pointing a HUD answers. @typedef {{ opened: boolean, paths: string[], error?: string }} HudRequestResult */

/**
 * @param {{
 *   electron: { app: any, BrowserWindow: any, screen: any },
 *   getRuntime: () => ({ getLocalBaseUrl: () => string | null } | null),
 *   getDiag?: () => ({ watchWindow: (win: import("electron").BrowserWindow, kind: string) => void } | null),
 *   preloadPath: string,
 *   shareRenderer?: boolean,
 *   guardWindow?: (win: import("electron").BrowserWindow) => void,
 *   onChange?: () => void,
 *   getShortcut?: () => string,
 *   onDisplayChange?: () => void,
 * }} deps
 */
function createHudWindows(deps) {
  const { app, BrowserWindow, screen } = deps.electron;
  const getDiag = deps.getDiag ?? (() => null);
  const onChange = deps.onChange ?? (() => {});
  /** The hide key as it is set now ("" when switched off). */
  const getShortcut = deps.getShortcut ?? (() => HUD_TOGGLE_SHORTCUT);
  const onDisplayChange = deps.onDisplayChange ?? (() => {});

  /** @type {HudSlot[]} */
  let hudOverlayStack = [];
  /*
    Set when the app quits (`dispose`). A HUD still loading then, or one a restore loop asks for
    after it, used to be created anyway and outlive the rest (review O-18).
  */
  let disposed = false;

  /*
    Where the stack lives and in what order — the owner's choice, remembered across launches in
    userData/hud-layout.json. `corner` is tl / tr / bl / br; `order` lists page keys (query string
    aside), first = outermost (top of a top-anchored stack, bottom of a bottom-anchored one). Pages not
    in the list follow in the order they were opened.
  */
  /** @type {{ corner: string, order: string[], freeOn: boolean, free: FreePoint | null, freeEach: Record<string, FreePoint> }} */
  let hudLayout = { corner: "tr", order: [], freeOn: false, free: null, freeEach: {} };
  let hudHidden = false;
  /*
    On foot there is no cockpit, so these windows are the only HUD there is, also for who hides them in the ship and has
    the one in the cockpit. While a suit's HUD profile is in use (the launcher says so), Show / Hide is a choice of its
    own: shown until it is hidden there, saved beside the ship's.
  */
  let footHidden = false;
  let onFoot = false;
  const chosenHidden = () => (onFoot ? footHidden : hudHidden);
  /** @param {boolean} hidden */
  const chooseHidden = (hidden) => {
    if (onFoot) footHidden = hidden;
    else hudHidden = hidden;
  };
  /*
    Free move (owner, 2026-10-02: "place the HUD anywhere on any screen"). With `freeOn` the stack
    hangs from `free` instead of a corner: `{ x, y, bottom }` in screen coordinates (DIP), the
    stack's left edge and its top edge, or its bottom edge when `bottom` (dropped in the lower half
    of a screen, so it grows upwards there). `free` is kept while `freeOn` is off, so switching back
    finds the old spot. Unmerged (more than one window), each HUD dragged gets a spot of its own in `freeEach`,
    by page key (owner, 2026-11-01: "every module is moved separately"); the ones never dragged stay stacked
    from `free`. Merged, the one window keeps `free`. `moving` is the placing mode: the windows take the mouse, show a frame and
    follow a drag; never saved, and it shows the HUDs whatever hides them.
  */
  let moving = false;
  /** @type {unknown} The app icon the HUD windows were opened with, for the ones placing makes again. */
  let lastIcon = null;
  /**
   * The drag in progress: the cursor and the stack's (or, unmerged, the one window's) top-left when it started.
   * @type {{ key?: string, cx: number, cy: number, x: number, y: number } | null}
   */
  let drag = null;
  /*
    The game is not running (journal Shutdown, or no EliteDangerous64 process): the overlays step
    aside. Kept apart from `hudHidden`, which is the commander's own choice (the hotkey) and is saved;
    this is not saved and is never written into it. Guild tester report, 2026-09-30: the overlays
    stayed on top of the desktop after the game closed.
  */
  let gameAway = false;
  /*
    Elite is running but another window is in front (owner, 2026-09-30: "hide the HUD when the game
    is not running or not in focus"). Only counts while `hideUnfocused` is on — a saved launcher
    option, on by default. Like `gameAway`, never written into `hudHidden`.
  */
  let focusAway = false;
  let hideUnfocused = true;
  /*
    Shown only while Elite, the launcher or an app window is in front, whether the game runs or not (owner,
    2026-10-21: "HUD should be visible only when Elite or the Launcher/In-app GUI are in focus"). From 2026-10-02
    to 1.2.20 a HUD shown by hand with the game closed stayed up over every other window; that exception is gone.
    The hotkey still shows them at once and forgets the away state, until the next window change.
  */
  const hiddenNow = () => !moving && (chosenHidden() || gameAway || (hideUnfocused && focusAway));
  /*
    A window whose page has nothing to show right now ("Only when relevant", guild tester report,
    2026-09-30): hidden and left out of the stack, so the others close up. The page says so through
    `resizeFromPage` (`idle`); the hotkey and the game-away state never show an idle window, and it
    comes back on its own the moment its page has something again.
  */
  const isIdle = (/** @type {HudSlot} */ s) => s.idle === true;
  /*
    Out of the stack and hidden: an idle window, except while placing (owner, 2026-10-05: "sometimes I
    am unable to move it unless I split it to different windows and then merge it again"). Placing
    shows every HUD, idle ones too — an idle stack left nothing on screen to grab, and only a split
    made fresh windows that showed until their pages reported idle again.
  */
  const outOfStack = (/** @type {HudSlot} */ s) => !moving && isIdle(s);
  /*
    What the HUD windows did and why, one line each, in hud-events.log beside the layout file (owner,
    2026-10-02: "the HUD still appears-disappears every ~4 sec", which nothing here does on a timer).
    Transitions only — shown, hidden, the away states, idle pages, the window in front — so a quiet
    session writes nothing. Restarted past 256 KB. The path is kept only once the server has said where the
    layout lives: a line before that (2026-11-23, the port move) kept the Electron folder for the whole run.
  */
  /** @type {string | null} */
  let hudLogPath = null;
  /** @param {string} what */
  function hudLog(what) {
    try {
      const where = hudLogPath ?? path.join(path.dirname(hudLayoutPath()), "hud-events.log");
      if (resolveHudLayoutPathFromBundle) hudLogPath = where;
      try {
        if (fs.statSync(where).size > 256 * 1024) fs.rmSync(where, { force: true });
      } catch {
        /* not there yet */
      }
      fs.appendFileSync(where, `${new Date().toISOString()} ${what}\n`);
    } catch {
      /* a log must never be why a HUD misbehaves */
    }
  }
  /*
    A caught error that changes nothing on screen still leaves a line (review 2026-11-10 E6: the empty catches here
    hid why a HUD misbehaved). Once per place, then again at 10, 100, 1,000 with the count, so a window going away
    a thousand times writes four lines.
  */
  /** @type {Map<string, number>} */
  const caughtCounts = new Map();
  /** @param {string} where @param {unknown} e */
  function caught(where, e) {
    const n = (caughtCounts.get(where) ?? 0) + 1;
    caughtCounts.set(where, n);
    if (n === 1 || /^10+$/.test(String(n)))
      hudLog(`caught ${where} (${n}×): ${e instanceof Error ? e.message : String(e)}`);
  }
  const slotName = (/** @type {unknown} */ win) => hudOverlayStack.find((s) => s.win === win)?.pathname ?? "?";

  /** @param {import("electron").BrowserWindow} win */
  function hideWin(win) {
    try {
      if (win.isVisible()) hudLog(`hide ${slotName(win)}`);
    } catch {
      /* the log is a bystander */
    }
    try {
      win.hide();
    } catch (e) {
      caught("hide", e); /* ignore */
    }
  }
  /** The HUD size multiplier from the launcher's slider; the pages report it, the stack width follows. */
  let hudScale = 1;

  /*
    The panel windows share one renderer process (hudHost.cjs; owner, 2026-10-26: memory), when main.cjs asks for it
    (`shareRenderer`). Its process gone takes every panel with it: they are made again.
  */
  const hudHost = deps.shareRenderer
    ? createHudHost({
        BrowserWindow,
        windowOptions: (w, h, icon) => hudWindowOptions(w, h, icon ?? lastIcon ?? hudChildIcon, deps.preloadPath),
        baseUrl: () => deps.getRuntime()?.getLocalBaseUrl() ?? null,
        log: (m) => hudLog(m),
        onGone: () => void reopenAfterHostGone(),
      })
    : null;

  /**
   * The HUDs that were open when the app last ran, restored on the next launch in the state they
   * were left in — shown or hidden (owner, 2026-09-28; until then always hidden, 2026-09-13). Same
   * file as the layout.
   */
  /** @type {HudListEntry[]} */
  let hudRestoreList = [];
  /** Restores under way, the one every start begins with included: until then `paths` is not what the commander has open. */
  let restoring = 1;
  /**
   * The last set of HUDs the commander actually had open.
   *
   * Kept apart from `hudRestoreList`, which `restoreHudOverlays` consumes, and never overwritten with
   * an empty list: the stack is pruned as windows are destroyed, so a shutdown can leave it empty
   * while the commander's intent — "these four HUDs" — has not changed at all. This is what the
   * hotkey reopens when it is pressed and there is nothing on screen to show.
   */
  /** @type {HudListEntry[]} */
  let hudRememberedOpen = [];
  /** @type {unknown} The icon child windows are created with, stashed at boot so the hotkey can open one later. */
  let hudChildIcon;
  /**
   * Set by {@link startEdexo}'s bundle once it is loaded; see `src/server/paths.ts`.
   *
   * Held in a variable rather than required at call time because this file is loaded before the server
   * bundle is, and a HUD path resolved too early would silently disagree with the one everything else
   * uses.
   */
  /** @type {(() => string) | null} */
  let resolveHudLayoutPathFromBundle = null;

  function hudPathsFiltered() {
    return hudOverlayStack.filter((s) => s.win && !s.win.isDestroyed()).map((s) => s.pathname);
  }

  /** @param {import("electron").BrowserWindow | null | undefined} win */
  function destroyHudWindow(win) {
    if (!win || win.isDestroyed()) return;
    try {
      win.destroy();
    } catch {
      try {
        win.close();
      } catch (e) {
        caught("close", e); /* ignore */
      }
    }
  }

  /** @param {import("electron").BrowserWindow} win */
  function removeHudSlotForWindow(win) {
    const next = hudOverlayStack.filter((s) => s.win !== win);
    if (next.length === hudOverlayStack.length) return;
    hudOverlayStack = next;
    relayoutHudStack();
  }

  function destroyAllHudOverlays() {
    for (const s of hudOverlayStack) destroyHudWindow(s.win);
    hudOverlayStack = [];
  }

  /** Quitting: every HUD goes, and none opens after this. */
  function disposeHudOverlays() {
    disposed = true;
    destroyAllHudOverlays();
    hudHost?.dispose();
  }

  /**
   * Where the HUD layout lives.
   *
   * It used to be Electron's own `app.getPath("userData")` — the one piece of app state that
   * `EDEXO_USER_DATA_DIR` did not cover, so an "isolated" second instance rewrote the real app's
   * overlay set. It sits beside the rest of the user data now.
   *
   * The Electron directory is still the fallback for the moment before the bundle is loaded, and
   * {@link carryHudLayoutOver} moves an existing file across once.
   */
  function hudLayoutPath() {
    if (resolveHudLayoutPathFromBundle) {
      try {
        return resolveHudLayoutPathFromBundle();
      } catch (e) {
        caught("layout path from the server", e); /* fall through to the Electron directory */
      }
    }
    return legacyHudLayoutPath();
  }

  function legacyHudLayoutPath() {
    return path.join(app.getPath("userData"), "hud-layout.json");
  }

  /**
   * Carry a layout written before the move, once.
   *
   * Copied rather than moved: a failed delete must not look like a failed migration, and the old file
   * costs nothing once nothing reads it. Never over an existing layout — on an upgrade the commander's
   * current one wins.
   */
  function carryHudLayoutOver() {
    try {
      const live = hudLayoutPath();
      const legacy = legacyHudLayoutPath();
      if (live === legacy) return;
      if (fs.existsSync(live) || !fs.existsSync(legacy)) return;
      fs.mkdirSync(path.dirname(live), { recursive: true });
      fs.copyFileSync(legacy, live);
      console.info("[edexo-compare] carried the HUD layout over from", legacy);
    } catch (e) {
      caught("carry the layout over", e); /* an unreadable or unwritable location just means the defaults */
    }
  }
  function loadHudLayout() {
    try {
      /*
        Strip a byte-order mark before parsing.

        `JSON.parse` throws on a leading BOM, and every Windows tool that might touch this file writes
        one — Notepad, and PowerShell's own `Set-Content -Encoding utf8`. The throw is caught below and
        looks exactly like "no layout saved", so a commander who opened the file to look at it would
        silently lose their overlay arrangement with nothing to explain it.
      */
      const j = JSON.parse(fs.readFileSync(hudLayoutPath(), "utf8").replace(/^\uFEFF/, ""));
      if (j && typeof j === "object") {
        setHudLayout(j, false);
        // The commander's last choice, shown or hidden: restored as it was (owner, 2026-09-28).
        hudHidden = j.hidden === true;
        footHidden = j.hiddenOnFoot === true;
        hideUnfocused = j.hideUnfocused !== false;
        if (Number.isFinite(Number(j.scale))) hudScale = Math.min(2, Math.max(0.5, Number(j.scale)));
        if (Array.isArray(j.lastOpen)) hudRememberedOpen = savedHudList(j.lastOpen, MAX_HUD_OVERLAYS);
        if (Array.isArray(j.open)) {
          hudRestoreList = savedHudList(j.open, MAX_HUD_OVERLAYS);
          if (hudRestoreList.length && !hudRememberedOpen.length) hudRememberedOpen = hudRestoreList.slice();
        }
      }
    } catch (e) {
      caught("read the layout", e); /* first run, or unreadable: defaults */
    }
  }
  function persistHudFile() {
    try {
      const open = hudOverlayStack
        .filter((s) => s.win && !s.win.isDestroyed())
        .map((s) => ({ pathname: s.pathname, width: s.width, height: s.height }));
      // Only ever remember a real set. An empty `open` is usually windows going away at shutdown, not
      // the commander deciding he wants no HUDs, and forgetting on every quit is how the hotkey ended
      // up with nothing to show.
      if (open.length) hudRememberedOpen = open;
      writeFileAtomic(
        hudLayoutPath(),
        JSON.stringify({
          ...hudLayout,
          open,
          lastOpen: hudRememberedOpen,
          hidden: hudHidden,
          hiddenOnFoot: footHidden,
          hideUnfocused,
          scale: hudScale,
        }),
        "utf8",
      );
    } catch (e) {
      caught("save the layout", e); /* ignore */
    }
  }
  /**
   * @param {any} next  the layout file's or the launcher's object, each field checked
   * @param {boolean} persist
   */
  function setHudLayout(next, persist) {
    const corner =
      typeof next.corner === "string" && /^(tl|tr|bl|br)$/.test(next.corner) ? next.corner : hudLayout.corner;
    const order = Array.isArray(next.order)
      ? next.order.filter((/** @type {unknown} */ k) => typeof k === "string").slice(0, 16)
      : hudLayout.order;
    const freeOn = typeof next.freeOn === "boolean" ? next.freeOn : hudLayout.freeOn;
    const free = next.free === null ? null : (freePointFrom(next.free) ?? hudLayout.free);
    const freeEach = next.freeEach === null ? {} : (freeEachFrom(next.freeEach) ?? hudLayout.freeEach);
    hudLayout = { corner, order, freeOn, free, freeEach };
    // Switched on with no spot saved yet: it stays where it is now instead of jumping.
    /*
      Only from windows on the screen. Read from the file at start there are none yet, and the fallback spot (the top
      left of the main screen) was taken and saved as the commander's (owner, 2026-10-26: "always top right ... I had
      to move it" after each rebuild; a layout file missing `free` came from the Tauri test shell). Free move with no
      spot keeps the corner until the stack is placed.
    */
    if (freeOn && !free) {
      const here = placedStackPoint();
      if (here) hudLayout.free = here;
    }
    if (!freeOn && moving) setMoveMode(false);
    if (typeof next.hideUnfocused === "boolean" && next.hideUnfocused !== hideUnfocused) {
      hideUnfocused = next.hideUnfocused;
      applyAway();
    }
    if (persist) persistHudFile();
    relayoutHudStack();
    return hudLayout;
  }
  /**
   * Reopen last session's HUDs in the state they were left in (`hidden`, read by `loadHudLayout`).
   *
   * Until 2026-09-28 this always hid them afterwards, and the hide lost a race: a window shows
   * itself at `ready-to-show`, which can come after the load this waited for. The HUDs were then on
   * screen while `hudHidden` said hidden, so the first press of the hotkey "showed" what was already
   * showing and looked like the keys doing nothing — the owner's "sometimes does not work". Now the
   * flag is set before any window opens, and every window consults it when it first paints.
   */
  /** @param {unknown} iconForChild */
  async function restoreHudOverlays(iconForChild) {
    const list = hudRestoreList;
    hudRestoreList = [];
    for (const o of list) {
      try {
        await requestHudOverlaySlot(o.pathname, o.width, o.height, iconForChild, "open");
      } catch (e) {
        caught("restore a HUD", e); /* a page that no longer exists: skip it */
      }
    }
    restoring = Math.max(0, restoring - 1);
    if (!list.length) return;
    /*
      A restore that opened none of its set leaves nothing hidden: recording "hidden" over an empty
      stack spends the next press of the hotkey un-hiding nothing.
    */
    if (chosenHidden() && !hudOverlayStack.some((s) => s.win && !s.win.isDestroyed())) {
      chooseHidden(false);
      persistHudFile();
      onChange();
    }
  }

  /**
   * Put one HUD back on top, and keep it there.
   *
   * Always-on-top is not a property Windows guarantees for the rest of a window's life. A game taking
   * the foreground -- Elite does it on every alt-tab, and borderless with Fullscreen Optimizations
   * behaves the same way as exclusive here -- can push every other topmost window below it. The flag
   * is still set; the z-order says otherwise.
   *
   * This was asserted exactly once, at `ready-to-show`, so the first time Elite came forward the HUDs
   * went behind it and nothing ever put them back. The commander's report reads as the hotkey failing
   * ("does not appear"), and the tell that it is not the hotkey is that the same press works with the
   * game minimised: the window is created, shown and positioned, and is simply underneath.
   */
  /** @param {import("electron").BrowserWindow | null | undefined} win */
  function raiseHudWindow(win) {
    if (!win || win.isDestroyed()) return;
    let visible = false;
    try {
      visible = win.isVisible();
    } catch (e) {
      caught("isVisible", e); /* treat as hidden */
    }
    /*
      Shown only when it is not: showing a window that is already up repaints it, and coming back to
      the game ran this several times in a row — the owner saw the HUD blink 3-4 times (2026-10-02).
    */
    if (!visible) {
      hudLog(`show ${slotName(win)}`);
      try {
        win.showInactive();
      } catch {
        try {
          win.show();
        } catch {
          return;
        }
      }
      /*
        Click-through again after every show (owner, 2026-10-05: a HUD that would not move until it
        was split and merged). After the hide / show of each trip away from the game, the window took
        the clicks on placing — they went to the game behind it (hud-events.log: the game came to the
        front each time) — while a freshly made window did not. The flag is set again here, in the
        state the moment wants, rather than trusted to survive the hide.
      */
      setClickThrough(win, !moving);
    }
    // `screen-saver` is the highest level Electron offers; `floating` is the fallback for a platform
    // that refuses it. Re-set rather than assumed: the level travels with the assertion.
    try {
      win.setAlwaysOnTop(true, "screen-saver");
    } catch {
      try {
        win.setAlwaysOnTop(true, "floating");
      } catch (e) {
        caught("always on top", e); /* ignore */
      }
    }
    try {
      win.moveTop();
    } catch (e) {
      caught("moveTop", e); /* ignore */
    }
  }

  /** @param {import("electron").BrowserWindow} win @param {boolean} on */
  function setClickThrough(win, on) {
    try {
      win.setIgnoreMouseEvents(on);
    } catch (e) {
      caught("click-through", e); /* a window closing */
    }
  }

  /**
   * Re-assert the whole visible stack, on a timer.
   *
   * Nothing tells an application that it has been pushed down the z-order, so the only way to hold the
   * top is to ask for it again. Every few seconds is enough to be back before the commander looks, and
   * cheap: three calls per window, none of which move focus -- `showInactive`, `setAlwaysOnTop` and
   * `moveTop` all leave the foreground window alone, which matters when the foreground window is a
   * game that would notice losing it.
   *
   * Stops itself whenever the HUDs are hidden or the stack empties, so an idle app runs no timer.
   */
  /** @type {ReturnType<typeof setInterval> | null} */
  let hudKeepOnTopTimer = null;
  function keepHudsOnTop() {
    if (hudKeepOnTopTimer) return;
    hudKeepOnTopTimer = setInterval(() => {
      const live = hudOverlayStack.filter((s) => s.win && !s.win.isDestroyed());
      if (hiddenNow() || live.length === 0) {
        stopKeepingHudsOnTop();
        return;
      }
      for (const s of live) if (!outOfStack(s)) raiseHudWindow(s.win);
    }, HUD_KEEP_ON_TOP_MS);
    if (typeof hudKeepOnTopTimer.unref === "function") hudKeepOnTopTimer.unref();
  }
  /** Raise every visible HUD now: the game has just come to the front and may have covered them. */
  let raisedAt = 0;
  function raiseVisible() {
    if (hiddenNow()) return;
    // Coming back to the game raises them through applyAway already; once is enough.
    if (Date.now() - raisedAt < 400) return;
    raisedAt = Date.now();
    for (const s of hudOverlayStack) if (s.win && !s.win.isDestroyed() && !outOfStack(s)) raiseHudWindow(s.win);
  }
  function stopKeepingHudsOnTop() {
    if (!hudKeepOnTopTimer) return;
    clearInterval(hudKeepOnTopTimer);
    hudKeepOnTopTimer = null;
  }

  /*
    The height a window should have: what its page last reported (`resizeFromPage`), else what it was
    opened with. Never read back from the window to be set again. On a monitor whose scaling differs
    from the primary's, Windows can land a set size scaled by the ratio of the two; read back and set
    on every relayout, that scaled it again each time — a commander's merged HUD grew to the height of
    his second screen, and unmerged the windows piled on top of each other (2026-10-02).
  */
  /** @param {HudSlot} slot @returns {number | null} */
  function slotHeight(slot) {
    if (Number.isFinite(slot.height) && slot.height > 0) return slot.height;
    try {
      return slot.win.getSize()[1];
    } catch {
      return null;
    }
  }

  /**
   * Put a window at a rect, and say how tall it really is. If the size did not take (the mixed-scaling
   * case above), it is asked once more: the window is on that monitor now, and a second set lands.
   * Whatever it ends up as, the caller spaces the next window by the larger of the two, so a window
   * that came out taller still never covers the one below it.
   */
  /*
    The tall HUD on a 125 % screen (a user's report via the owner, 2026-10-03: screens at 125 % and
    100 %, the HUD fine on a 100 % one and tall once dragged to the 125 % one). Windows resizes a
    window that lands on a monitor of another scaling *after* setBounds returns (WM_DPICHANGED), so the
    check just below sees the size it asked for and the window grows a moment later, for good. Look
    again once that has had time to arrive, and put it back; twice at most, so a monitor that never
    takes the size cannot start a loop.
  */
  /** @type {WeakMap<import("electron").BrowserWindow, ReturnType<typeof setTimeout>>} */
  const settleTimers = new WeakMap();
  /** @param {import("electron").BrowserWindow} win @param {Rect} rect */
  function settleLater(win, rect, tries = 2) {
    const prev = settleTimers.get(win);
    if (prev) clearTimeout(prev);
    const t = setTimeout(() => {
      settleTimers.delete(win);
      try {
        if (!win || win.isDestroyed()) return;
        const b = win.getBounds();
        if (Math.abs(b.width - rect.width) <= 2 && Math.abs(b.height - rect.height) <= 2) return;
        hudLog(`settle: ${b.width}x${b.height} back to ${rect.width}x${rect.height}`);
        win.setBounds(rect, false); // animate is the second argument (macOS only)
        if (tries > 1) settleLater(win, rect, tries - 1);
      } catch (e) {
        caught("settle", e); /* a window going away */
      }
    }, 120);
    settleTimers.set(win, t);
  }

  /** @param {import("electron").BrowserWindow} win @param {Rect} rect @returns {number} the height to space the next window by */
  function placeWindow(win, rect) {
    // Already there: no setBounds, which repaints a transparent window over the game even when it
    // changes nothing (the blinks on coming back to the game, 2026-10-02).
    try {
      const b0 = win.getBounds();
      if (b0.x === rect.x && b0.y === rect.y && b0.width === rect.width && b0.height === rect.height) return rect.height;
    } catch (e) {
      caught("place: read bounds", e); /* set it */
    }
    win.setBounds(rect, false); // animate is the second argument (macOS only)
    let actual = rect.height;
    try {
      const b = win.getBounds();
      if (Math.abs(b.width - rect.width) > 2 || Math.abs(b.height - rect.height) > 2) {
        win.setBounds(rect, false); // animate is the second argument (macOS only)
      }
      actual = win.getBounds().height;
    } catch (e) {
      caught("place: check bounds", e); /* a window going away */
    }
    settleLater(win, rect);
    return Math.max(rect.height, actual);
  }

  let lastPlacementLog = "";
  /** One hud-events.log line per new arrangement: the screen, its scaling, and each window asked vs got. */
  /** @param {Rect} area @param {HudSlot[]} ordered */
  function logPlacement(area, ordered) {
    /** @type {string | number} */
    let scale = "?";
    try {
      const d = screen.getDisplayNearestPoint({ x: area.x + 1, y: area.y + 1 });
      if (d && d.scaleFactor) scale = d.scaleFactor;
    } catch {
      /* the log is a bystander */
    }
    const parts = ordered.map((s) => {
      try {
        const b = s.win.getBounds();
        return `${slotName(s.win)} ${b.x},${b.y} ${b.width}x${b.height} (asked h ${slotHeight(s)})`;
      } catch {
        return "?";
      }
    });
    const line = `layout on ${area.x},${area.y} ${area.width}x${area.height} @${scale}: ${parts.join(" | ")}`;
    if (line === lastPlacementLog) return;
    lastPlacementLog = line;
    hudLog(line);
  }

  /** The visible stack in its order, and the column width. */
  function orderedStack() {
    hudOverlayStack = hudOverlayStack.filter((s) => s.win && !s.win.isDestroyed());
    const rank = (/** @type {HudSlot} */ s) => {
      const i = hudLayout.order.indexOf(s.key);
      return i < 0 ? 1000 + hudOverlayStack.indexOf(s) : i;
    };
    const ordered = hudOverlayStack
      .filter((s) => !outOfStack(s))
      .sort((a, b) => rank(a) - rank(b));
    const w = Math.round((Math.max(0, ...hudOverlayStack.map((s) => s.width || 0)) || 404) * hudScale);
    return { ordered, w };
  }

  /** Where the stack's top-left is now (its highest window's corner), as a free spot. */
  function currentStackPoint() {
    const top = placedStackPoint();
    if (top) return top;
    const wa = screen.getPrimaryDisplay().workArea;
    return { x: wa.x + 14, y: wa.y + 14, bottom: false };
  }

  /** The stack's top-left from windows that are on the screen, or null when none is (at start, before the restore). */
  function placedStackPoint() {
    const { ordered } = orderedStack();
    /** @type {{ x: number, y: number } | null} */
    let top = null;
    for (const s of stackedOf(ordered)) {
      try {
        const b = s.win.getBounds();
        if (!top || b.y < top.y) top = { x: b.x, y: b.y };
      } catch (e) {
        caught("stack top", e); /* a window going away */
      }
    }
    return top ? { x: top.x, y: top.y, bottom: false } : null;
  }

  /*
    Unmerged, the windows placed on spots of their own (dragged one by one); merged, none. Told by the window's page,
    not by how many are showing (code review 2026-11-02): with the others idle a lone separate HUD went back to the
    shared spot and returned when they came back, and two HUDs combined into one group lost the group's spot.
  */
  const separate = (/** @type {HudSlot} */ s) => s.key !== HUD_MERGED_PAGE;
  const ownSpot = (/** @type {HudSlot} */ s) => (separate(s) ? hudLayout.freeEach[s.key] : undefined);
  /** The windows that stack from the shared spot. */
  const stackedOf = (/** @type {HudSlot[]} */ ordered) => ordered.filter((s) => !ownSpot(s));

  /** One window on its own spot, on the screen nearest it and clamped into it. */
  /** @param {HudSlot} s @param {FreePoint} f @param {number} w */
  function placeOwn(s, f, w) {
    let area;
    try {
      area = screen.getDisplayNearestPoint({ x: Math.round(f.x + w / 2), y: f.bottom ? f.y - 1 : f.y }).bounds;
    } catch {
      area = screen.getPrimaryDisplay().workArea;
    }
    const h = Math.min(slotHeight(s) ?? HUD_DEFAULT_HEIGHT, area.height);
    const fit = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));
    const x = fit(f.x, area.x, Math.max(area.x, area.x + area.width - w));
    const y = fit(f.bottom ? f.y - h : f.y, area.y, Math.max(area.y, area.y + area.height - h));
    try {
      placeWindow(s.win, { x, y, width: w, height: h });
    } catch (e) {
      caught("fit", e); /* ignore */
    }
  }

  /**
   * The free-move stack: hung from its saved spot, top to bottom in the chosen order, on the screen
   * nearest that spot and clamped into it. A monitor unplugged or a resolution changed brings it
   * back onto a screen that exists rather than leaving it somewhere nobody can reach. Unmerged, a window
   * with a spot of its own goes there instead, and the others close up.
   */
  function relayoutFreeStack() {
    const all = orderedStack();
    const w = all.w;
    for (const s of all.ordered) {
      const own = ownSpot(s);
      if (own) placeOwn(s, own, w);
    }
    const ordered = stackedOf(all.ordered);
    const f = hudLayout.free || currentStackPoint();
    const probe = { x: Math.round(f.x + w / 2), y: f.bottom ? f.y - 1 : f.y };
    let area;
    try {
      area = screen.getDisplayNearestPoint(probe).bounds;
    } catch {
      area = screen.getPrimaryDisplay().workArea;
    }
    // No window taller than the screen it is on (a 768 px monitor is shorter than HUD_MAX_HEIGHT).
    const sizes = ordered.map((s) => {
      const h = slotHeight(s);
      return h == null ? null : Math.min(h, area.height);
    });
    const fit = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));
    const x0 = fit(f.x, area.x, Math.max(area.x, area.x + area.width - w));
    // A second column goes right, unless there is no room for it there.
    const leftwards = x0 + 2 * w + HUD_STACK_GAP > area.x + area.width;
    splitIntoColumns(sizes, area.height).forEach((col, c) => {
      // A column holds only the windows with a size (splitIntoColumns skips the nulls).
      const total = col.reduce((a, i) => a + (sizes[i] ?? 0), 0) + HUD_STACK_GAP * Math.max(0, col.length - 1);
      const x = columnX(x0, c, w, area, leftwards);
      let y = fit(f.bottom ? f.y - total : f.y, area.y, Math.max(area.y, area.y + area.height - total));
      for (const i of col) {
        const h = sizes[i] ?? 0;
        let used = h;
        try {
          used = placeWindow(ordered[i].win, { x, y, width: w, height: h });
        } catch (e) {
          caught("columns: place", e); /* ignore */
        }
        y += used + HUD_STACK_GAP;
      }
    });
    if (!drag) logPlacement(area, ordered);
    if (moving && !drag) sendChainOffers();
  }

  /**
   * Placing mode on or off. On: every HUD shows (whatever hides them), takes the mouse and draws its
   * "drag to place" frame; off: back to click-through, and the hidden / away states apply again.
   */
  /** @param {unknown} on @returns {boolean} whether placing is on */
  function setMoveMode(on) {
    const next = on === true && hudLayout.freeOn;
    if (next === moving) return moving;
    hudLog(`placing ${next ? "on" : "off"}`);
    moving = next;
    drag = null;
    if (moving) void renewForPlacing();
    for (const s of hudOverlayStack) {
      if (!s.win || s.win.isDestroyed()) continue;
      // Through both states, so the window's style is written again even if it already "was" this.
      if (moving) setClickThrough(s.win, true);
      setClickThrough(s.win, !moving);
      try {
        s.win.webContents.send("edexo:hud-move-mode", { on: moving });
      } catch (e) {
        caught("send move mode", e); /* a window closing mid-send */
      }
    }
    sendChainOffers();
    applyAway();
    return moving;
  }

  /*
    Chain buttons (owner, 2026-11-01: "if two panels of HUD are close to each other, a 'chain' button appears there,
    allowing you to click it and merge only those panels"). While placing, each separate window is told which HUD
    touches it below and to the right (hudGeometry.cjs `hudChainOffers`), and whether it is a group (its Unchain).
    Sent only when that changes, per window.
  */
  /** @type {WeakMap<import("electron").BrowserWindow, string>} */
  const chainSent = new WeakMap();
  function sendChainOffers() {
    const { ordered } = orderedStack();
    /** @type {{ key: string, x: number, y: number, width: number, height: number }[]} */
    const rects = [];
    if (moving && ordered.length > 1) {
      for (const s of ordered) {
        try {
          const b = s.win.getBounds();
          rects.push({ key: s.key, x: b.x, y: b.y, width: b.width, height: slotHeight(s) ?? b.height });
        } catch (e) {
          caught("chain offers: bounds", e); /* a window going away */
        }
      }
    }
    const offers = hudChainOffers(rects);
    for (const s of hudOverlayStack) {
      if (!s.win || s.win.isDestroyed()) continue;
      const o = offers[s.key] || { below: null, right: null };
      const msg = { on: moving, below: o.below != null, right: o.right != null, group: hudGroupOf(s.pathname) != null };
      const text = JSON.stringify(msg);
      if (chainSent.get(s.win) === text) continue;
      chainSent.set(s.win, text);
      try {
        s.win.webContents.send("edexo:hud-chain-offers", msg);
      } catch (e) {
        caught("send chain offers", e); /* closing */
      }
    }
  }

  /** The sections of two windows as one list, in the stack's order (the launcher's order list), else the HUD's. */
  /** @param {string[]} sections */
  function chainOrder(sections) {
    const rank = (/** @type {string} */ sec) => {
      const i = hudLayout.order.indexOf(HUD_PATH_BY_SECTION[sec]);
      return i < 0 ? 1000 : i;
    };
    const base = Object.keys(HUD_PATH_BY_SECTION);
    return [...new Set(sections)].sort((a, b) => rank(a) - rank(b) || base.indexOf(a) - base.indexOf(b));
  }

  /**
   * Chain the window clicked with the one touching it (`dir`: below / right): both close, one group opens where the
   * upper (left) one was, its sections in the stack's order. A group chained again keeps its id.
   */
  /** @param {import("electron").BrowserWindow | null} win  the window whose page asked @param {unknown} dir */
  async function chainFromPage(win, dir) {
    if (!moving || (dir !== "below" && dir !== "right")) return { ok: false };
    const { ordered } = orderedStack();
    const a = ordered.find((x) => x.win === win);
    if (!a || ordered.length < 2) return { ok: false };
    const rects = ordered.map((x) => {
      const b = x.win.getBounds();
      return { key: x.key, x: b.x, y: b.y, width: b.width, height: slotHeight(x) ?? b.height };
    });
    const otherKey = hudChainOffers(rects)[a.key]?.[dir];
    const b = otherKey ? ordered.find((x) => x.key === otherKey) : null;
    if (!b) return { ok: false };
    const sections = chainOrder([...hudSectionsOf(a.pathname), ...hudSectionsOf(b.pathname)]);
    if (sections.length < 2) return { ok: false };
    const used = new Set(hudOverlayStack.map((x) => hudGroupOf(x.pathname)).filter((g) => g != null));
    let g = hudGroupOf(a.pathname) ?? hudGroupOf(b.pathname);
    if (g == null) for (g = 1; used.has(g); g++);
    const path = hudGroupPath(sections, g);
    const at = a.win.getBounds();
    const width = Math.max(a.width || 404, b.width || 404);
    const height = (slotHeight(a) ?? 330) + (slotHeight(b) ?? 330);
    hudLog(`chain ${a.pathname} + ${b.pathname} -> ${path}`);
    // Where the upper one was; the old windows' own spots go with them.
    const each = { ...hudLayout.freeEach };
    delete each[a.key];
    delete each[b.key];
    each[hudSlotKey(path)] = { x: at.x, y: at.y, bottom: false };
    hudLayout.freeEach = each;
    closeHudOverlayByPath(a.pathname);
    closeHudOverlayByPath(b.pathname);
    const r = await requestHudOverlaySlot(path, width, height, hudChildIcon || lastIcon, "open");
    persistHudFile();
    onChange();
    return { ok: !!r.opened, path };
  }

  /** A group back into its separate HUDs: the first where the group was, the rest under it. */
  /** @param {import("electron").BrowserWindow | null} win */
  async function unchainFromPage(win) {
    if (!moving) return { ok: false };
    const slot = hudOverlayStack.find((x) => x.win === win);
    if (!slot || hudGroupOf(slot.pathname) == null) return { ok: false };
    const sections = hudSectionsOf(slot.pathname);
    let at;
    try {
      at = slot.win.getBounds();
    } catch {
      return { ok: false };
    }
    hudLog(`unchain ${slot.pathname}`);
    const each = { ...hudLayout.freeEach };
    delete each[slot.key];
    hudLayout.freeEach = each;
    closeHudOverlayByPath(slot.pathname);
    let y = at.y;
    for (const sec of sections) {
      const path = HUD_PATH_BY_SECTION[sec];
      if (!path) continue;
      hudLayout.freeEach = { ...hudLayout.freeEach, [hudSlotKey(path)]: { x: at.x, y, bottom: false } };
      await requestHudOverlaySlot(path, slot.width || 404, 330, hudChildIcon || lastIcon, "open");
      const opened = hudOverlayStack.find((x) => x.key === hudSlotKey(path));
      y += (opened ? (slotHeight(opened) ?? 330) : 330) + HUD_STACK_GAP;
    }
    relayoutHudStack();
    persistHudFile();
    onChange();
    return { ok: true };
  }

  /**
   * Placing gets fresh windows (owner, 2026-10-05: the HUD would not move "unless I split it to
   * different windows and then merge it again"). hud-events.log, every time: placing on, the page's
   * frame up, the mouse over it — and no press ever arriving from a window made before placing, while
   * one made during placing (what un-merging and merging back gives) took the drag at once. So each
   * HUD window is made again, in placing state, and swapped in for the old one when its page has
   * loaded; the old one goes.
   */
  let renewing = false;
  async function renewForPlacing() {
    const rt = deps.getRuntime();
    if (renewing || disposed || !rt) return;
    renewing = true;
    try {
      const slots = hudOverlayStack.filter((s) => s.win && !s.win.isDestroyed());
      await Promise.all(
        slots.map(async (slot) => {
          const old = slot.win;
          const fresh = await createHudOverlayWindow(slot.width || 404, slot.height || 330, lastIcon);
          try {
            await loadHudUrlWithRetry(fresh, `${rt.getLocalBaseUrl()}${slot.pathname}`);
          } catch {
            destroyHudWindow(fresh);
            return;
          }
          // Placing ended, the app is closing, or the slot changed while it loaded: keep the old one.
          if (!moving || disposed || slot.win !== old || !hudOverlayStack.includes(slot)) {
            destroyHudWindow(fresh);
            return;
          }
          try {
            fresh.setBounds(old.getBounds());
          } catch (e) {
            caught("renew: bounds", e); /* the relayout below places it */
          }
          slot.win = fresh;
          destroyHudWindow(old);
          // Its load already did both (did-finish-load); said again, the page ignores a second "on".
          setClickThrough(fresh, false);
          try {
            fresh.webContents.send("edexo:hud-move-mode", { on: true });
          } catch (e) {
            caught("renew: send move mode", e); /* closing */
          }
          hudLog(`renewed ${slot.pathname} for placing`);
        }),
      );
      relayoutHudStack();
      sendChainOffers();
      applyAway();
    } finally {
      renewing = false;
    }
  }

  /**
   * A drag from a HUD page in placing mode. The cursor is read here (`getCursorScreenPoint`, DIP on
   * every monitor) rather than taken from the page, whose coordinates are in its own window's scale.
   * The stack follows the cursor; on release the spot is saved, by its bottom edge when it was
   * dropped in the lower half of a screen.
   */
  let dragMoves = 0;
  /** @param {import("electron").BrowserWindow | null} win @param {unknown} phase  start / move / end / done, or frame / hover (logged) */
  function dragFromPage(win, phase) {
    if (phase !== "move") hudLog(`drag ${phase}${moving ? "" : " (not placing)"}${hudOverlayStack.some((s) => s.win === win) ? "" : " (not a HUD window)"}`);
    if (!moving || !hudOverlayStack.some((s) => s.win === win)) return { ok: false };
    // Log only: the page's frame is up, the mouse reached it (the line above wrote it).
    if (phase === "frame" || phase === "hover") return { ok: true };
    if (phase === "done") {
      setMoveMode(false);
      onChange();
      return { ok: true };
    }
    let cur;
    try {
      cur = screen.getCursorScreenPoint();
    } catch {
      return { ok: false };
    }
    if (phase === "start") {
      const { ordered } = orderedStack();
      // Unmerged: the window grabbed moves alone, from where it is now (owner, 2026-11-01).
      const slot = ordered.find((s) => s.win === win && separate(s));
      if (slot) {
        let b = null;
        try {
          b = slot.win.getBounds();
        } catch {
          return { ok: false };
        }
        drag = { key: slot.key, cx: cur.x, cy: cur.y, x: b.x, y: b.y };
        dragMoves = 0;
        hudLog(`drag ${slot.key} alone from cursor ${cur.x},${cur.y}, window at ${b.x},${b.y}`);
        return { ok: true };
      }
      const p = currentStackPoint();
      drag = { cx: cur.x, cy: cur.y, x: p.x, y: p.y };
      dragMoves = 0;
      hudLog(`drag from cursor ${cur.x},${cur.y}, stack at ${p.x},${p.y}`);
      return { ok: true };
    }
    if (!drag) return { ok: false };
    if (drag.key) {
      const spot = { x: drag.x + cur.x - drag.cx, y: drag.y + cur.y - drag.cy, bottom: false };
      hudLayout.freeEach = { ...hudLayout.freeEach, [drag.key]: spot };
      relayoutFreeStack();
      if (phase === "move") dragMoves += 1;
      if (phase === "end") {
        const key = drag.key;
        drag = null;
        // Dropped in the lower half of a screen: kept by its bottom edge, as the stack is.
        const slot = hudOverlayStack.find((s) => s.key === key);
        try {
          if (!slot) throw new Error("the window went away");
          const b = slot.win.getBounds();
          const area = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).bounds;
          const h = slotHeight(slot) ?? b.height;
          const lower = b.y + h / 2 > area.y + area.height / 2;
          hudLayout.freeEach = { ...hudLayout.freeEach, [key]: lower ? { x: b.x, y: b.y + h, bottom: true } : { x: b.x, y: b.y, bottom: false } };
        } catch (e) {
          caught("drag end: snap", e); /* keep the spot as dragged */
        }
        hudLog(`drag ${key} end after ${dragMoves} moves`);
        // The drop is where the buttons are worked out: during the drag they are not (owner, 2026-11-01: sometimes no
        // button by a HUD dropped next to another, or one that did nothing — the offers were from before the drag).
        relayoutFreeStack();
        persistHudFile();
        onChange();
      }
      return { ok: true };
    }
    const asked = { x: drag.x + cur.x - drag.cx, y: drag.y + cur.y - drag.cy, bottom: false };
    hudLayout.free = asked;
    relayoutFreeStack();
    if (phase === "move") dragMoves += 1;
    if (phase === "end") {
      hudLog(`drag end after ${dragMoves} moves: cursor ${cur.x},${cur.y}, asked ${asked.x},${asked.y}`);
      drag = null;
      const top = currentStackPoint();
      let bottomEdge = top.y;
      for (const s of orderedStack().ordered) {
        try {
          const b = s.win.getBounds();
          bottomEdge = Math.max(bottomEdge, b.y + (slotHeight(s) ?? b.height));
        } catch (e) {
          caught("drag end: stack bottom", e); /* ignore */
        }
      }
      let area = null;
      try {
        area = screen.getDisplayNearestPoint({ x: top.x, y: top.y }).bounds;
      } catch (e) {
        caught("drag end: display", e); /* no display API: keep the top edge */
      }
      const lower = area ? (top.y + bottomEdge) / 2 > area.y + area.height / 2 : false;
      hudLayout.free = lower ? { x: top.x, y: bottomEdge, bottom: true } : top;
      sendChainOffers();
      persistHudFile();
      onChange();
    }
    return { ok: true };
  }

  /*
    The monitor the game is on, from the foreground watcher (a point in screen pixels; main.cjs). The
    corner stack used to go to the primary monitor whatever the game was on, so with Elite on a second
    screen the HUD sat on the other one (plan 2.1, Fable C12). Free move keeps the spot it was given.
  */
  /** @type {{ x: number, y: number } | null} */
  let gamePoint = null;
  /** @param {any} p  a point in screen pixels, checked */
  function setGamePoint(p) {
    const next = p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
    if ((next && gamePoint && next.x === gamePoint.x && next.y === gamePoint.y) || (!next && !gamePoint)) return;
    gamePoint = next;
    if (!hudLayout.freeOn) scheduleHudRelayout();
  }
  function stackDisplay() {
    if (gamePoint) {
      try {
        const dip = typeof screen.screenToDipPoint === "function" ? screen.screenToDipPoint(gamePoint) : gamePoint;
        const d = screen.getDisplayNearestPoint(dip);
        if (d && d.workArea) return d;
      } catch (e) {
        caught("stack display", e); /* the primary, as before */
      }
    }
    return screen.getPrimaryDisplay();
  }

  /**
   * Stack the HUD windows in the chosen corner, in the chosen order.
   *
   * Every HUD in the stack gets the same width — the widest one asked for — so the panels line up
   * as one column instead of four different boxes. The pages fill whatever width they are given.
   */
  function relayoutHudStack() {
    if (hudLayout.freeOn && hudLayout.free) {
      relayoutFreeStack();
      return;
    }
    const d = stackDisplay();
    const wa = d.workArea;
    const margin = 14;
    const { ordered, w } = orderedStack();
    const atBottom = hudLayout.corner.startsWith("b");
    const atRight = hudLayout.corner.endsWith("r");
    const x = atRight ? Math.floor(wa.x + wa.width - margin - w) : wa.x + margin;
    /*
      Clamped into the work area, always.

      A stack taller than the screen used to run off the bottom (or off the top, anchored at a bottom
      corner) and the windows down there are simply gone — click-through, frameless, no taskbar entry,
      nothing to drag back. The same arithmetic put every window off the side when the work area
      shrank under it, which is the failure this clamp exists for: see the display listener below.
    */
    const fit = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.max(lo, Math.min(hi, v));
    const sizes = ordered.map((s) => {
      const full = slotHeight(s);
      return full == null ? null : Math.min(full, wa.height);
    });
    const x0 = fit(x, wa.x, Math.max(wa.x, wa.x + wa.width - w));
    splitIntoColumns(sizes, wa.height - 2 * margin).forEach((col, c) => {
      const cx = columnX(x0, c, w, wa, atRight);
      let y = atBottom ? wa.y + wa.height - margin : wa.y + margin;
      for (const i of col) {
        const h = sizes[i] ?? 0;
        if (atBottom) y -= h;
        let used = h;
        try {
          used = placeWindow(ordered[i].win, {
            x: cx,
            y: fit(y, wa.y, Math.max(wa.y, wa.y + wa.height - h)),
            width: w,
            height: h,
          });
        } catch (e) {
          caught("split: place", e); /* ignore */
        }
        y = atBottom ? y - HUD_STACK_GAP : y + used + HUD_STACK_GAP;
      }
    });
    logPlacement(wa, ordered);
  }

  /**
   * Put the stack back on the screen when the screen changes underneath it.
   *
   * The HUDs are positioned from `screen.getPrimaryDisplay().workArea` and were only ever repositioned
   * when something in the app happened to call {@link relayoutHudStack}. Nothing listened to the
   * display itself — so when the work area changed, the windows stayed at coordinates computed for a
   * screen that no longer existed, which on a shrink means **off the edge and unreachable**.
   *
   * Elite does this routinely: it changes resolution going fullscreen, changes it back on exit, and a
   * monitor waking or sleeping does the same. That is the "now and again" in the owner's report — the
   * overlay disappears, the hotkey cannot bring it back because hiding and showing does not move
   * anything, and the only way out is to make a *new* window, which is what unticking "merge into one
   * panel" and re-ticking it does.
   *
   * Coalesced, because Windows emits several of these for one resolution change.
   */
  /** @type {ReturnType<typeof setTimeout> | null} */
  let relayoutTimer = null;
  function scheduleHudRelayout() {
    if (relayoutTimer) clearTimeout(relayoutTimer);
    relayoutTimer = setTimeout(() => {
      relayoutTimer = null;
      relayoutHudStack();
      // The screen marker's window covers the game's monitor: it follows the same changes (review 2026-11-07: a
      // resolution change or the game moving monitors left it, and the readers' crop, at the old bounds).
      onDisplayChange();
    }, 250);
  }

  function watchDisplaysForHudRelayout() {
    for (const ev of ["display-metrics-changed", "display-added", "display-removed"]) {
      try {
        screen.on(ev, scheduleHudRelayout);
      } catch (e) {
        caught("display events", e); /* a platform without it: the stack simply keeps its position */
      }
    }
  }

  /**
   * Reopen the remembered HUDs, for a hotkey press that has nothing to show.
   *
   * Deliberately not `restoreHudOverlays`: that one consumes its list and hides the stack afterwards,
   * which is right at boot and exactly wrong here — this is somebody asking to see them now.
   */
  async function reopenRememberedHuds() {
    const list = hudRememberedOpen.slice();
    for (const o of list) {
      try {
        await requestHudOverlaySlot(o.pathname, o.width, o.height, hudChildIcon, "open");
      } catch (e) {
        caught("reopen a HUD", e); /* a page that no longer exists: skip it, the others still come back */
      }
    }
    relayoutHudStack();
    for (const s of hudOverlayStack) raiseHudWindow(s.win);
    keepHudsOnTop();
  }

  /** Hide or show every HUD window (the global shortcut). Windows keep their state; only visibility changes. */
  /**
   * @param {unknown} [force]  true hides, false shows, else the other way round
   * @param {boolean} [reopen]  with none open, showing brings back the last ones; not when one is being opened anyway
   */
  function toggleHudVisibility(force, reopen = true) {
    // The hotkey toggles what the commander sees: overlays hidden because the game is away count as
    // hidden, so the press shows them — and a show overrides the game-away state until it changes.
    const hide = typeof force === "boolean" ? force : !hiddenNow();
    chooseHidden(hide);
    if (!hide) {
      gameAway = false;
      focusAway = false;
    }
    persistHudFile();
    onChange();

    /*
      Showing when there is nothing on screen has to *open* something.

      The hotkey only ever flipped a flag and looped over `hudOverlayStack`. When that stack is empty
      the loop does nothing, so the commander presses the keys, sees no HUD, presses again, and the
      flag simply flips back — forever. Nothing else in the app reopens them, which is why the only
      way out was toggling a HUD off and on in the picker until one got created.

      The stack is empty more often than it looks: it is pruned as windows are destroyed, and a
      restore that failed leaves it empty while `hudHidden` says the HUDs are merely hidden.
    */
    const live = hudOverlayStack.filter((s) => s.win && !s.win.isDestroyed());
    if (!hide && reopen && live.length === 0 && hudRememberedOpen.length) {
      void reopenRememberedHuds();
      return hide;
    }

    for (const s of hudOverlayStack) {
      if (!s.win || s.win.isDestroyed()) continue;
      if (hide || outOfStack(s)) {
        hideWin(s.win);
        continue;
      }
      // Showing is the moment the game most likely owns the top of the z-order, so this asks for it
      // back rather than only making the window visible underneath.
      raiseHudWindow(s.win);
    }
    if (hide) stopKeepingHudsOnTop();
    else keepHudsOnTop();
    /*
      Showing is also a rescue, so it repositions.

      The hotkey is what a commander reaches for when a HUD is not where it should be, and hiding and
      showing a window parked off the edge of a changed work area brings back exactly nothing — which
      is what the owner reported. One relayout here means the reflex works.
    */
    if (!hide) relayoutHudStack();
    return hide;
  }

  /**
   * The game has gone (true) or is back (false). Hides every overlay without touching the commander's
   * own hidden/shown choice, and brings them back — raised and laid out — when the game returns.
   */
  /** @param {unknown} away */
  function setGameAway(away) {
    const next = away === true;
    if (gameAway === next) return;
    hudLog(`game ${next ? "not running" : "running"}`);
    gameAway = next;
    applyAway();
  }

  /** Elite has lost (true) or regained (false) the foreground; hides only while `hideUnfocused` is on. */
  /** @param {unknown} away */
  function setFocusAway(away) {
    const next = away === true;
    if (focusAway === next) return;
    hudLog(`focus ${next ? "away from the game" : "back on the game"}`);
    const before = hiddenNow();
    focusAway = next;
    if (hiddenNow() !== before) applyAway();
  }

  /** A suit's HUD profile is in use (true), or a ship's again. @param {unknown} on */
  function setOnFoot(on) {
    const next = on === true;
    if (onFoot === next) return;
    const before = hiddenNow();
    onFoot = next;
    hudLog(`${next ? "on foot" : "no longer on foot"}: HUDs ${chosenHidden() ? "hidden" : "shown"}`);
    if (hiddenNow() !== before) applyAway();
    else onChange();
  }

  /** Brings the windows in line with the away states: hidden, or raised and laid out. */
  function applyAway() {
    onChange();
    for (const s of hudOverlayStack) {
      if (!s.win || s.win.isDestroyed()) continue;
      if (hiddenNow() || outOfStack(s)) hideWin(s.win);
      else raiseHudWindow(s.win);
    }
    if (!hiddenNow()) raisedAt = Date.now();
    if (hiddenNow()) stopKeepingHudsOnTop();
    else {
      keepHudsOnTop();
      relayoutHudStack();
    }
  }

  /** @param {number} width @param {number} height @param {unknown} iconForChild @returns {Promise<import("electron").BrowserWindow>} */
  async function createHudOverlayWindow(width, height, iconForChild) {
    // No `parent`: a child window is minimised together with its parent on Windows, which took every
    // HUD off the screen whenever the launcher was minimised (owner, 2026-09-12). The HUDs are
    // always-on-top, click-through windows of their own; the launcher closing still closes them
    // through the app's own shutdown path.
    const shared = hudHost ? await hudHost.open(width, height, iconForChild) : null;
    /** @type {import("electron").BrowserWindow} */
    const win = shared ?? new BrowserWindow(hudWindowOptions(width, height, iconForChild, deps.preloadPath));
    getDiag()?.watchWindow(win, "hud");
    if (typeof deps.guardWindow === "function") deps.guardWindow(win);

    try {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } catch {
      try {
        win.setVisibleOnAllWorkspaces(true);
      } catch (e) {
        caught("all workspaces", e); /* ignore */
      }
    }

    /*
      A window paints when it is ready, which may be after the stack was hidden (a restore, or the
      hotkey pressed while pages load). Raising it then put a HUD on screen behind the flag's back.
    */
    /*
      A window from the shared host has shown its blank page before its panel's page loads, so its one ready-to-show
      can pass before this listens: the panel page's first load does the same, once.
    */
    let readied = false;
    const onReady = () => {
      if (readied || !win || win.isDestroyed()) return;
      readied = true;
      relayoutHudStack();
      if (hiddenNow() || hudOverlayStack.some((s) => s.win === win && outOfStack(s))) {
        try {
          win.hide();
        } catch (e) {
          caught("ready: hide", e); /* ignore */
        }
        return;
      }
      raiseHudWindow(win);
      keepHudsOnTop();
    };
    win.once("ready-to-show", onReady);

    win.on("closed", () => {
      removeHudSlotForWindow(win);
    });

    win.webContents.on("did-finish-load", () => {
      if (!win || win.isDestroyed()) return;
      if (shared && win.webContents.getURL() !== "about:blank") onReady();
      try {
        win.setIgnoreMouseEvents(!moving);
      } catch (e) {
        caught("ready: click-through", e); /* ignore */
      }
      // A window opened (or a page reloaded) while placing gets the frame too.
      if (moving) {
        try {
          win.webContents.send("edexo:hud-move-mode", { on: true });
        } catch (e) {
          caught("ready: send move mode", e); /* ignore */
        }
      }
      // A new page starts with no Combine / Split buttons: what the old one was sent counts for nothing
      // (code review 2026-11-02: a `set` reloading a group while placing lost them).
      chainSent.delete(win);
      if (moving) sendChainOffers();
    });

    return win;
  }

  /**
   * Load a HUD overlay's page, retrying a couple of times before giving up.
   *
   * The owner hit `ERR_FAILED (-2) loading 'http://127.0.0.1:7111/fss-scan-overlay.html'` on a server
   * that serves that page perfectly well a second later. `runtime` being set means the HTTP server
   * has been created, not that the listening socket is answering yet, and opening the merged stack
   * fires several `loadURL` calls at once — so the first one through can lose a race it would win on
   * any later attempt.
   *
   * One failed load used to destroy the window and report the raw Chromium string, which put the
   * commander in front of an error for something that had not actually gone wrong. Three attempts
   * over roughly half a second; a page that is genuinely missing still fails, just three times.
   *
   * A load that is no longer wanted — a newer section change for the same window, or the app
   * quitting — stops without retrying: its retry used to load the older page over the newer one
   * (review O-18, two quick section changes).
   *
   * @param {import("electron").BrowserWindow} win
   * @param {string} url
   * @param {() => boolean} [wanted]
   * @returns {Promise<boolean>} false when it stopped because it was no longer wanted
   */
  async function loadHudUrlWithRetry(win, url, wanted = () => true) {
    const ATTEMPTS = 3;
    const BACKOFF_MS = 200;
    let last;
    for (let i = 0; i < ATTEMPTS; i += 1) {
      if (win.isDestroyed()) throw last ?? new Error("Overlay window closed while loading.");
      if (disposed || !wanted()) return false;
      try {
        await win.loadURL(url);
        return true;
      } catch (e) {
        if (disposed || !wanted()) return false;
        last = e;
        if (i < ATTEMPTS - 1) {
          console.warn(`[edexo-compare] HUD overlay load attempt ${i + 1} failed, retrying:`, url, String(e));
          await new Promise((r) => setTimeout(r, BACKOFF_MS * (i + 1)));
        }
      }
    }
    throw last ?? new Error("Overlay failed to load.");
  }

  /**
   * Pages whose window is being made: key -> the request's answer.
   * @type {Map<string, Promise<HudRequestResult>>}
   */
  const creating = new Map();

  /** The shared host's process went away and every panel window with it: make them again (hudHost.cjs). */
  async function reopenAfterHostGone() {
    if (disposed) return;
    const lost = hudOverlayStack
      .filter((s) => s.win)
      .map((s) => ({ pathname: s.pathname, width: s.width || 404, height: s.height || 330 }));
    hudLog(`hud host gone: reopening ${lost.length} window(s)`);
    restoring += 1;
    for (const s of hudOverlayStack) destroyHudWindow(s.win);
    hudOverlayStack = [];
    await new Promise((r) => setTimeout(r, 500));
    for (const o of lost) {
      try {
        await requestHudOverlaySlot(o.pathname, o.width, o.height, hudChildIcon, "open");
      } catch (e) {
        caught("reopen after host", e); /* the rest still come back */
      }
    }
    restoring -= 1;
  }

  /**
   * @param {string} pathNorm
   * @param {number} width
   * @param {number} height
   * @param {unknown} iconForChild
   * @param {"toggle" | "open" | "set" | "swap"} mode toggle: same page closes; open: already-open page is a
   *   no-op; set: an already-open page is pointed at the new URL (query string changes); swap: as set, for a HUD
   *   profile that changes with the ship (nobody asked to see it, so hidden HUDs stay hidden)
   * @returns {Promise<HudRequestResult>}
   */
  async function requestHudOverlaySlot(pathNorm, width, height, iconForChild, mode) {
    if (iconForChild) lastIcon = iconForChild;
    if (disposed) return { opened: false, paths: [], error: "The app is closing." };
    const runtime = deps.getRuntime();
    if (!runtime) return { opened: false, paths: hudPathsFiltered(), error: "Server not ready yet." };

    /*
      Asking for a HUD is asking to see it.

      `restoreHudOverlays` reopens last session's set and then hides the stack, so the hotkey brings
      back exactly what the commander left. That leaves `hudHidden` true for the rest of the run, and
      nothing in the launcher used to clear it. So every
      overlay opened from the picker was hidden the instant it loaded (see the `hudHidden` check further
      down), the picker ticked it as on, and the commander saw nothing. Toggling anything else in the
      picker only opened more invisible windows.

      `open` is exempt because that *is* the restore path, and un-hiding there would defeat the point of
      restoring quietly; `swap` because it comes with the ship. A `toggle` or a `set` is somebody clicking.
    */
    if ((mode === "toggle" || mode === "set") && hiddenNow()) toggleHudVisibility(false, false);

    const key = hudSlotKey(pathNorm);
    /*
      A dead window must not answer for a live one.

      `closed` prunes the slot when a window is destroyed normally, but a renderer that goes away some
      other way leaves the slot behind — and then `set` finds it, sees the pathname already matches,
      and returns `opened: true` having done nothing at all. The launcher ticks the row, the commander
      sees nothing, and no amount of clicking helps because every click takes the same early return.
    */
    hudOverlayStack = hudOverlayStack.filter((s) => s.win && !s.win.isDestroyed());
    const existing = hudOverlayStack.findIndex((s) => s.key === key);
    if (existing >= 0) {
      const slot = hudOverlayStack[existing];
      if (mode === "toggle") {
        hudOverlayStack.splice(existing, 1);
        destroyHudWindow(slot.win);
        relayoutHudStack();
        persistHudFile();
        onChange();
        return { opened: false, paths: hudPathsFiltered() };
      }
      if ((mode === "set" || mode === "swap") && slot.pathname !== pathNorm) {
        slot.pathname = pathNorm;
        slot.width = Math.max(slot.width || 0, width);
        slot.height = Math.max(slot.height || 0, height);
        // Only the newest change for this window may load or retry (review O-18).
        const seq = (slot.loadSeq = (slot.loadSeq || 0) + 1);
        try {
          const done = await loadHudUrlWithRetry(slot.win, `${runtime.getLocalBaseUrl()}${pathNorm}`, () => slot.loadSeq === seq);
          if (!done) return { opened: !disposed, paths: hudPathsFiltered() };
          relayoutHudStack();
          persistHudFile();
        } catch (e) {
          return {
            opened: true,
            paths: hudPathsFiltered(),
            error: e instanceof Error ? e.message : String(e),
          };
        }
      }
      return { opened: true, paths: hudPathsFiltered() };
    }

    /*
      Making a window waits on the shared host (hudHost.cjs), so a second ask for the same page meanwhile (the HTTP
      bridge, a double click) would make a second window: it gets the first one's answer instead.
    */
    const making = creating.get(key);
    if (making) return making;
    const made = (async () => {
      while (hudOverlayStack.length >= MAX_HUD_OVERLAYS) {
        const drop = hudOverlayStack.shift();
        if (drop) destroyHudWindow(drop.win);
      }

      const url = `${runtime.getLocalBaseUrl()}${pathNorm}`;
      const win = await createHudOverlayWindow(width, height, iconForChild);
      hudOverlayStack.push({ win, pathname: pathNorm, key, width, height });
      onChange();

      win.webContents.on("did-fail-load", (_e, code, desc) => {
        // Logged at every attempt, not just the first: a retry that succeeds leaves one of these behind
        // and it should not read like the failure that was reported to the commander.
        console.error("[edexo-compare] HUD overlay failed to load:", url, code, desc);
      });

      try {
        await loadHudUrlWithRetry(win, url);
        if (disposed) {
          // Quitting began while it loaded: it goes with the rest.
          destroyHudWindow(win);
          hudOverlayStack = hudOverlayStack.filter((s) => s.win !== win);
          return { opened: false, paths: [], error: "The app is closing." };
        }
        relayoutHudStack();
        if (hiddenNow()) win.hide();
        persistHudFile();
        return { opened: true, paths: hudPathsFiltered() };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const idx = hudOverlayStack.findIndex((s) => s.win === win);
        if (idx >= 0) hudOverlayStack.splice(idx, 1);
        destroyHudWindow(win);
        relayoutHudStack();
        return { opened: false, paths: hudPathsFiltered(), error: msg };
      }
    })();
    creating.set(key, made);
    try {
      return await made;
    } finally {
      creating.delete(key);
    }
  }

  /** Close one overlay by page. Returns the same shape the IPC channel always returned. */
  /** @param {string} pathname */
  function closeHudOverlayByPath(pathname) {
    const key = hudSlotKey(pathname);
    const idx = hudOverlayStack.findIndex((s) => s.key === key);
    if (idx < 0) return { closed: false, paths: hudPathsFiltered() };
    const slot = hudOverlayStack[idx];
    hudOverlayStack.splice(idx, 1);
    destroyHudWindow(slot.win);
    relayoutHudStack();
    persistHudFile();
    onChange();
    return { closed: true, paths: hudPathsFiltered() };
  }

  /** @param {unknown} prefs */
  function pushPrefs(prefs) {
    if (!prefs || typeof prefs !== "object") return;
    for (const slot of hudOverlayStack) {
      try {
        if (slot.win && !slot.win.isDestroyed()) slot.win.webContents.send("edexo:hud-prefs", prefs);
      } catch (e) {
        caught("send prefs", e); /* a window closing mid-send */
      }
    }
  }

  /**
   * An overlay reporting how tall it actually is.
   *
   * The page is the only thing that knows: its height depends on what the game is doing — a sample
   * in progress draws rows an idle one does not. Width is left alone, because that *is* a layout
   * choice and a HUD that changes width as data arrives would be unreadable.
   */
  /** @param {import("electron").BrowserWindow | null | undefined} win @param {any} opts  the page's report, each field checked */
  function resizeFromPage(win, opts) {
    if (!win || win.isDestroyed()) return { ok: false };
    // Only a HUD window sizes itself this way: the app or galaxy window could be squeezed to 90 px.
    if (!hudOverlayStack.some((s) => s.win === win)) return { ok: false };
    const idle = opts && typeof opts === "object" ? opts.idle : undefined;
    if (typeof idle === "boolean") {
      const slot = hudOverlayStack.find((s) => s.win === win);
      if (slot && isIdle(slot) !== idle) {
        hudLog(`${idle ? "idle" : "relevant"} ${slot.pathname}`);
        slot.idle = idle;
        if (idle && !moving) hideWin(win);
        else if (!hiddenNow()) raiseHudWindow(win);
        relayoutHudStack();
        onChange();
      }
      if (idle) return { ok: true };
    }
    const raw = Number(opts && typeof opts === "object" ? opts.height : NaN);
    if (!Number.isFinite(raw)) return { ok: false };
    const height = Math.max(HUD_MIN_HEIGHT, Math.min(HUD_MAX_HEIGHT, Math.ceil(raw)));
    // The page's scale rides along; a change widens every window in the stack together.
    const sc = Number(opts && typeof opts === "object" ? opts.scale : NaN);
    let scaleChanged = false;
    if (Number.isFinite(sc)) {
      const next = Math.min(2, Math.max(0.5, sc));
      if (Math.abs(next - hudScale) > 0.004) {
        hudScale = next;
        scaleChanged = true;
        persistHudFile();
      }
    }
    try {
      const slot = hudOverlayStack.find((s) => s.win === win);
      // A pixel or two of jitter from a font metric must not start a resize loop. Compared with the
      // height asked for last, not the window's: on a monitor at another scaling those differ for good.
      if (!scaleChanged && slot && Math.abs((slotHeight(slot) ?? 0) - height) <= 2) return { ok: true };
      if (slot) slot.height = height;
      relayoutHudStack();
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  return {
    /** Pages of the open overlays, in stack order. */
    paths: hudPathsFiltered,
    /** The windows of the last run (or of a host that went away) are still coming back. */
    isRestoring: () => restoring > 0,
    count: () => hudOverlayStack.filter((s) => s.win && !s.win.isDestroyed()).length,
    isHidden: chosenHidden,
    setOnFoot,
    layout: () => ({
      ...hudLayout,
      hidden: chosenHidden(),
      onFoot,
      gameAway,
      focusAway,
      hideUnfocused,
      moving,
      count: hudOverlayStack.filter((s) => s.win && !s.win.isDestroyed()).length,
      shortcut: getShortcut(),
    }),
    /** Free move's placing mode (only while free move is on). Returns whether it is on. */
    setMoveMode: (/** @type {unknown} */ on) => {
      const r = setMoveMode(on);
      onChange();
      return r;
    },
    isMoving: () => moving,
    dragFromPage,
    chainFromPage,
    unchainFromPage,
    setLayout: (/** @type {unknown} */ next) => ({
      ...setHudLayout(next || {}, true),
      hidden: chosenHidden(),
      shortcut: getShortcut(),
    }),
    request: requestHudOverlaySlot,
    close: closeHudOverlayByPath,
    toggleVisibility: toggleHudVisibility,
    setGameAway,
    isGameAway: () => gameAway,
    setFocusAway,
    isFocusAway: () => focusAway,
    /** Pages of the overlays their page has declared idle ("only when relevant"). */
    idlePaths: () => hudOverlayStack.filter((s) => s.win && !s.win.isDestroyed() && isIdle(s)).map((s) => s.pathname),
    restore: restoreHudOverlays,
    destroyAll: destroyAllHudOverlays,
    dispose: disposeHudOverlays,
    pushPrefs,
    resizeFromPage,
    /** Where the game's window is (screen pixels), so the corner stack goes to its monitor. */
    setGamePoint,
    /** The game's monitor (the corner stack's): the screen marker covers it (aimWindow.cjs). */
    gameDisplay: stackDisplay,
    raiseVisible,
    /** One line in hud-events.log (main.cjs adds the foreground window's changes). */
    log: hudLog,
    /** Boot: where the layout file lives once the server bundle is loaded, then read it. */
    /** @param {unknown} fn */
    setLayoutPathResolver(fn) {
      resolveHudLayoutPathFromBundle = typeof fn === "function" ? /** @type {() => string} */ (fn) : null;
    },
    layoutPath: hudLayoutPath,
    loadLayout() {
      carryHudLayoutOver();
      loadHudLayout();
    },
    watchDisplays: watchDisplaysForHudRelayout,
    /** @param {unknown} icon */
    setChildIcon(icon) {
      hudChildIcon = icon;
    },
    childIcon: () => hudChildIcon,
    /** For tests: lay the stack out now. */
    relayout: relayoutHudStack,
  };
}

module.exports = {
  createHudWindows,
  hudPathFrom,
  hudWidthFrom,
  hudHeightFrom,
  hudSlotKey,
  HUD_TOGGLE_SHORTCUT,
  HUD_MIN_HEIGHT,
  HUD_MAX_HEIGHT,
  MAX_HUD_OVERLAYS,
};
