// @ts-check
"use strict";

/*
  Key binds (owner, 2026-10-02): global keys that work while Elite has the focus, set in the launcher.

  "Idea behind it, the user won't have to alt tab to the browser window in order to switch bodies, or
  if they have a single key stroke they want to bind the HUD to, they can."

  The actions (ACTIONS below; the main ones): show / hide the HUDs (it was Ctrl+Alt+H, fixed), previous and next body tab (F1 and F2
  by default), clear the notices on the bell (F5; owner, 2026-10-05), and boxel scanning (owner,
  2026-10-06; server/boxelRun.ts): copy the next system to fly (F6), start / finish a boxel run (F7),
  and step to the previous / next system still to fly (F8 / F9); previous / next screen tab (Shift+F1 /
  Shift+F2; owner, 2026-10-06); clear this planet's radar marks (none by default; owner, 2026-11-04). A bind is an Electron accelerator of up to three keys — modifiers and one key, or one key
  on its own — or "" for none. They are global: Windows hands the key to us and not to the game, so a
  key the commander uses in Elite should not be bound here; the launcher says so beside the field.

  Saved as edexo-keybinds.json beside the HUD layout (the user data folder).

  The body tabs and Clear the notices hold their keys only while Elite is in front (owner, 2026-10-05:
  F5 "blocks my keystrokes in my browser, it should only work while the game is in focus"): a global
  key is taken from every program, so these are registered when the game comes to the front and let
  go when anything else does. The HUD toggle stays global (Ctrl+Alt+H by default) — it is what shows
  the HUDs from outside the game.
*/

const { writeFileAtomic } = require("./atomicWrite.cjs");

/*
  `group` is the launcher's folding section (owner, 2026-10-06: "key-binds in launcher under collapsible
  categories"), in the order of GROUPS.
*/
const GROUPS = ["HUD", "Body tabs", "Screen tabs", "Notices", "Radar", "Boxels", "Screenshots", "In the EDEXO window"];
/*
  `windowOnly` (plan-1.4.6 §92, owner 2026-12-10: "/ is fine as default ... add to keybinds in EDEXO launcher for users
  to customize"): never registered with Windows, which would take "/" from Discord, browsers and the game's chat. The
  EDEXO page reads the bind (getKeybinds) and acts on it itself, only while it has the focus and no field is typed in
  (src/client/windowKeys.ts). Still checked for a duplicate of a global bind, which would never reach the page.
*/
/** @type {Record<string, { default: string, label: string, gameOnly?: boolean, windowOnly?: boolean, reserved?: string[], group: string }>} */
const ACTIONS = {
  hudToggle: { default: "Control+Alt+H", label: "Show / hide the HUDs over the game", group: "HUD" },
  // None until one is set: most have only one of the two HUDs.
  cockpitToggle: { default: "", label: "Show / hide the HUD in the cockpit", gameOnly: true, group: "HUD" },
  bodyPrev: { default: "F1", label: "Previous body tab", gameOnly: true, group: "Body tabs" },
  bodyNext: { default: "F2", label: "Next body tab", gameOnly: true, group: "Body tabs" },
  // Tab view (owner, 2026-10-06): the main window's screen tabs from inside the game.
  tabPrev: { default: "Shift+F1", label: "Previous screen tab", gameOnly: true, group: "Screen tabs" },
  tabNext: { default: "Shift+F2", label: "Next screen tab", gameOnly: true, group: "Screen tabs" },
  noticesClear: { default: "F5", label: "Clear the notices (the bell)", gameOnly: true, group: "Notices" },
  // Owner, 2026-11-04: off by default; press twice within 3 s (server/exoOrganicTracker.ts pressClearMarksHere).
  planetMarksClear: { default: "", label: "Clear this planet's scan and sample marks (press twice)", gameOnly: true, group: "Radar" },
  // Boxel scanning (owner, 2026-10-06): the next system of the saved boxel he is in, to paste in the galaxy map.
  boxelCopyNext: { default: "F6", label: "Copy the next system to fly (boxel, neutron route)", gameOnly: true, group: "Boxels" },
  boxelRun: { default: "F7", label: "Start / finish a boxel run", gameOnly: true, group: "Boxels" },
  boxelPrev: { default: "F8", label: "Copy the previous boxel system", gameOnly: true, group: "Boxels" },
  boxelNext: { default: "F9", label: "Copy the next boxel system after that", gameOnly: true, group: "Boxels" },
  // Screenshots (plan-1.4.8 item 14): presses the game's own F10 for him, then the launcher converts the shot.
  // Never F10 / Alt+F10 (review 2026-12-18): the bind presses them, so it would swallow the game's own key and start
  // itself again on its own press.
  screenshot: {
    default: "",
    label: "Take a screenshot (the game's F10, saved in your format)",
    gameOnly: true,
    reserved: ["F10", "Alt+F10"],
    group: "Screenshots",
  },
  searchOpen: { default: "/", label: "Open the system search", windowOnly: true, group: "In the EDEXO window" },
  // Compare's Simple / Advanced look (plan-1.4.8 item 18; src/client/SimpleLook.tsx).
  compareLook: { default: "Shift+L", label: "Switch Compare's Simple / Advanced look", windowOnly: true, group: "In the EDEXO window" },
};

const MODIFIERS = new Set(["Control", "Ctrl", "CommandOrControl", "CmdOrCtrl", "Alt", "Shift", "Super", "Meta"]);
const KEY = /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Space|Tab|Backspace|Delete|Insert|Return|Enter|Up|Down|Left|Right|Home|End|PageUp|PageDown|Escape|Esc|Plus|num[0-9]|numdec|numadd|numsub|nummult|numdiv|[`\-=[\]\\;',./])$/;

/**
 * An accelerator string we accept: 1-3 parts, modifiers first, exactly one non-modifier key last.
 * @param {unknown} acc
 * @returns {acc is string}
 */
function validAccelerator(acc) {
  if (typeof acc !== "string") return false;
  if (acc === "") return true;
  const parts = acc.split("+");
  if (parts.length < 1 || parts.length > 3) return false;
  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  if (!KEY.test(key)) return false;
  if (mods.some((m) => !MODIFIERS.has(m))) return false;
  return new Set(mods).size === mods.length;
}

/**
 * @param {{
 *   globalShortcut: { register: (a: string, cb: () => void) => boolean, unregister: (a: string) => void },
 *   fs: typeof import("fs"),
 *   filePath: () => string,
 *   handlers: Record<string, () => void>,
 * }} deps
 */
function createKeybinds(deps) {
  let binds = Object.fromEntries(Object.entries(ACTIONS).map(([k, v]) => [k, v.default]));
  /**
   * What each action's bind did when applied: ok, taken (another program has it), duplicate, invalid, off.
   * @type {Record<string, string>}
   */
  let status = {};
  /** @type {string[]} */
  let registered = [];
  /** Elite is the window in front: the game-only binds are registered (see the note at the top). */
  let gameFocused = false;
  let paused = false;

  function load() {
    try {
      const raw = deps.fs.readFileSync(deps.filePath(), "utf8");
      // A byte-order mark (Notepad writes one) would make JSON.parse throw and read as "no binds saved".
      const j = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
      const saved = j && typeof j === "object" && j.binds && typeof j.binds === "object" ? j.binds : {};
      for (const k of Object.keys(ACTIONS)) {
        if (typeof saved[k] === "string" && validAccelerator(saved[k])) binds[k] = saved[k];
      }
    } catch {
      /* first run, or unreadable: the defaults */
    }
  }

  function save() {
    try {
      // Flushed, and renamed with a retry while Windows holds the file (plan 1.3).
      writeFileAtomic(deps.filePath(), JSON.stringify({ binds }, null, 2), "utf8");
    } catch {
      /* the binds still work this session */
    }
  }

  function apply() {
    for (const acc of registered) {
      try {
        deps.globalShortcut.unregister(acc);
      } catch {
        /* ignore */
      }
    }
    registered = [];
    status = {};
    const seen = new Set();
    for (const k of Object.keys(ACTIONS)) {
      const acc = binds[k];
      if (!acc) {
        status[k] = "off";
        continue;
      }
      if (!validAccelerator(acc)) {
        status[k] = "invalid";
        continue;
      }
      if (ACTIONS[k].reserved?.some((r) => r.toLowerCase() === acc.toLowerCase())) {
        status[k] = "reserved";
        continue;
      }
      if (seen.has(acc.toLowerCase())) {
        status[k] = "duplicate";
        continue;
      }
      seen.add(acc.toLowerCase());
      if (ACTIONS[k].windowOnly) {
        status[k] = "window";
        continue;
      }
      if (ACTIONS[k].gameOnly && !gameFocused) {
        status[k] = "standby";
        continue;
      }
      let ok = false;
      try {
        ok = deps.globalShortcut.register(acc, () => {
          try {
            deps.handlers[k]?.();
          } catch {
            /* a handler failing must not take the key with it */
          }
        });
      } catch {
        ok = false;
      }
      status[k] = ok ? "ok" : "taken";
      if (ok) registered.push(acc);
    }
    return status;
  }

  /**
   * Replace some binds ("" turns one off, null puts the default back), save, and register again.
   * @param {unknown} next  `{ [action]: string | null }` from the launcher
   */
  function set(next) {
    if (next && typeof next === "object") {
      for (const k of Object.keys(ACTIONS)) {
        if (!(k in next)) continue;
        const v = /** @type {Record<string, unknown>} */ (next)[k];
        if (v === null) binds[k] = ACTIONS[k].default;
        else if (typeof v === "string" && validAccelerator(v)) binds[k] = v;
      }
    }
    // A recorded bind ends the recording: the launcher pauses the binds while it listens and never un-pauses on a
    // save, which left `paused` set and the game-only binds frozen for the rest of the run (1.2.19 review).
    paused = false;
    save();
    apply();
    return get();
  }

  function get() {
    return {
      binds: { ...binds },
      status: { ...status },
      actions: Object.fromEntries(
        Object.entries(ACTIONS).map(([k, v]) => [
          k,
          { label: v.label, default: v.default, gameOnly: v.gameOnly === true, windowOnly: v.windowOnly === true, group: v.group },
        ]),
      ),
      groups: [...GROUPS],
    };
  }

  /** The game came to the front (true) or something else did: game-only binds follow it. */
  /** @param {boolean} on */
  function setGameFocused(on) {
    const next = on === true;
    if (next === gameFocused) return;
    gameFocused = next;
    if (!paused) apply();
  }

  /*
    While the launcher records a new bind, the current ones step aside: a registered global key never
    reaches any window, so pressing F1 to keep F1 would otherwise record nothing.
  */
  /** @param {unknown} on */
  function pause(on) {
    paused = !!on;
    if (on) {
      for (const acc of registered) {
        try {
          deps.globalShortcut.unregister(acc);
        } catch {
          /* ignore */
        }
      }
      registered = [];
      return get();
    }
    apply();
    return get();
  }

  return {
    load,
    apply,
    set,
    get,
    pause,
    setGameFocused,
    bindFor: (/** @type {string} */ k) => binds[k] ?? "",
    statusFor: (/** @type {string} */ k) => status[k] ?? "off",
  };
}

module.exports = { createKeybinds, validAccelerator, KEYBIND_ACTIONS: ACTIONS, KEYBIND_GROUPS: GROUPS };
