// @ts-check
/*
  Key binds: Electron registers them globally (electron/keybinds.cjs); recording one pauses the others.
  The key held for a plant shot is no global bind (electron/keyHold.cjs asks Windows whether it is down when F10 goes):
  it is kept with the screenshots' settings and stands here among the others.
*/
import { keyCombination } from "../../shared/gameKeys";
import { DEFAULT_HOLD_KEY, holdKeyOf } from "./holdKey";
import { plantKeyBind } from "./screenshots.js";

const PLANT = "plantShot";

/**
 * What electron/keybinds.cjs `get` answers.
 * @typedef {{ binds: Record<string, string>, status: Record<string, string>, groups?: string[],
 *   actions: Record<string, { label: string, default: string, gameOnly: boolean, group: string }> }} KeybindState
 */

/** What ran when the page loaded, in the order it ran (main.js calls each module's in the file's old order). */
export function start() {

  /*
    Key binds (owner, 2026-10-02): Electron registers them globally (electron/keybinds.cjs). Recording
    a bind pauses the current ones, or a key that is already bound would never reach this page.
  */
  (function () {
    const ee = window.edexoElectron;
    const btn = document.getElementById("btnKeybinds");
    const modal = document.getElementById("keybindsModal");
    const rowsEl = document.getElementById("kbRows");
    var msgEl = document.getElementById("kbMsg");
    var closeBtn = document.getElementById("kbClose");
    if (!ee || typeof ee.getKeybinds !== "function" || !btn || !modal || !rowsEl) return;
    btn.hidden = false;
    // Checked just above; the function declarations below are hoisted and see only these.
    const bridge = ee;
    const modalEl = modal;
    /** @type {KeybindState | null} */
    var state = null;
    /** @type {string | null} the action whose keys are being recorded */
    var recording = null;
    /** What Elite's own key binds do with a key, by combination (server/gameKeys.ts). @type {Record<string, string[]>} */
    let inGame = {};
    /** @type {Record<string, string>} */
    var STATUS = {
      ok: "",
      off: "Off.",
      taken: "Another program already uses this key, so it does nothing here. Pick another.",
      duplicate: "Already bound to another action above.",
      invalid: "Not a key this app can bind.",
      // electron/keybinds.cjs `reserved`: the screenshot bind presses F10 / Alt+F10 itself.
      reserved: "The game's own screenshot key: EDEXO presses it for you, so it cannot start this too. Pick another.",
      // Registered only while Elite is in front, so the key keeps working in every other program.
      standby: "Works while Elite is in front; other programs keep the key.",
      // Never given to Windows (electron/keybinds.cjs windowOnly): the EDEXO page acts on it itself.
      hold: "Hold it while you press F10, Alt+F10 or your screenshot key: the picture then names the plant you scanned last. The game hears the key too.",
      window: "Works in an EDEXO window while you are not typing in a field; other programs keep the key.",
    };
    /** @param {string | null | undefined} acc */
    function pretty(acc) {
      if (!acc) return "None";
      return acc.replace(/^CommandOrControl\+|^CmdOrCtrl\+/, "Ctrl+").replace(/Control/g, "Ctrl").replace(/\+/g, " + ");
    }
    /** The binds as Electron has them, and the plant shot's key where the app can hear one. @param {KeybindState | null} r */
    function take(r) {
      state = r;
      if (!r || !plantKeyBind) return;
      const { on, key } = plantKeyBind;
      const label = "Plant shot (held)";
      state = {
        ...r,
        actions: { ...r.actions, [PLANT]: { label, default: DEFAULT_HOLD_KEY.name, gameOnly: true, group: "Screenshots" } },
        binds: { ...r.binds, [PLANT]: on ? key.name : "" },
        status: { ...r.status, [PLANT]: on ? "hold" : "off" },
      };
    }
    /** What the game has on this action's key too; "" for nothing, or for a key that only counts in EDEXO's window. @param {KeybindState} kb @param {string} k */
    function twice(kb, k) {
      const bind = (kb.binds[k] || "").replace(/^Num (\d)$/, "num$1");
      const theirs = bind && kb.status[k] !== "window" ? inGame[keyCombination(bind)] : undefined;
      if (!theirs) return "";
      const more = theirs.length > 3 ? ` and ${theirs.length - 3} more` : "";
      return `Elite's own key binds use it too: ${theirs.slice(0, 3).join(", ")}${more}.`;
    }
    /** @param {KeybindState} kb @param {string} k */
    const shown = (kb, k) => (k === PLANT ? kb.binds[k] || "None" : pretty(kb.binds[k]));
    /** @type {Record<string, string>} */
    var CODE = { Space: "Space", Tab: "Tab", Backspace: "Backspace", Delete: "Delete", Insert: "Insert", Enter: "Return",
      NumpadEnter: "Return", ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Home: "Home",
      End: "End", PageUp: "PageUp", PageDown: "PageDown", NumpadDecimal: "numdec", NumpadAdd: "numadd",
      NumpadSubtract: "numsub", NumpadMultiply: "nummult", NumpadDivide: "numdiv", Minus: "-", Equal: "=",
      BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'", Comma: ",", Period: ".",
      Slash: "/", Backquote: "`" };
    /** @param {KeyboardEvent} ev */
    function keyOf(ev) {
      var c = ev.code || "";
      if (/^Key[A-Z]$/.test(c)) return c.slice(3);
      if (/^Digit[0-9]$/.test(c)) return c.slice(5);
      if (/^F([1-9]|1[0-9]|2[0-4])$/.test(c)) return c;
      if (/^Numpad[0-9]$/.test(c)) return "num" + c.slice(6);
      return CODE[c] || null;
    }
    // Which sections are open, kept for the next time (a convenience: closed when it cannot be read).
    var OPEN_KEY = "edexo.kbGroupsOpen";
    function readOpen() {
      try {
        var v = JSON.parse(localStorage.getItem(OPEN_KEY) || "[]");
        return Array.isArray(v) ? v : [];
      } catch (e) {
        return [];
      }
    }
    /** @param {string[]} list */
    function writeOpen(list) {
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(list));
      } catch (e) {
        /* not kept */
      }
    }
    /** @param {string | undefined} code */
    function isWarn(code) {
      return code === "taken" || code === "duplicate" || code === "invalid" || code === "reserved";
    }
    /*
      One folding section per group (owner, 2026-10-06: "key-binds in launcher under collapsible
      categories"), in electron/keybinds.cjs GROUPS order. A closed section lists its keys; one with a
      key that does not work opens by itself.
    */
    function render() {
      const st = state;
      if (!st || !rowsEl) return;
      rowsEl.innerHTML = "";
      var keys = Object.keys(st.actions);
      var groups = (st.groups || []).slice();
      keys.forEach(function (k) {
        var g = st.actions[k].group || "Other";
        if (groups.indexOf(g) < 0) groups.push(g);
      });
      var open = readOpen();
      groups.forEach(function (g) {
        var inGroup = keys.filter(function (k) { return (st.actions[k].group || "Other") === g; });
        if (!inGroup.length) return;
        var warn = inGroup.some(function (k) { return isWarn(st.status[k]); });
        var det = document.createElement("details");
        det.className = "kb-group";
        det.open = warn || open.indexOf(g) >= 0 || (recording != null && inGroup.indexOf(recording) >= 0);
        var sum = document.createElement("summary");
        var title = document.createElement("span");
        title.textContent = g;
        var list = document.createElement("span");
        const both = inGroup.map((k) => twice(st, k)).filter(Boolean);
        list.className = "kb-group__keys" + (warn || both.length ? " kb-group__keys--warn" : "");
        list.title = both.join(" ");
        list.textContent = inGroup.map(function (k) { return shown(st, k); }).join(" · ");
        sum.appendChild(title);
        sum.appendChild(list);
        det.appendChild(sum);
        var grid = document.createElement("div");
        grid.className = "kb-rows";
        det.appendChild(grid);
        det.addEventListener("toggle", function () {
          var now = readOpen().filter(function (x) { return x !== g; });
          if (det.open) now.push(g);
          writeOpen(now);
        });
        rowsEl.appendChild(det);
        inGroup.forEach(function (k) { renderRow(st, grid, k); });
      });
    }
    /**
     * @param {NonNullable<typeof state>} kb
     * @param {HTMLElement} grid
     * @param {string} k
     */
    function renderRow(kb, grid, k) {
      {
        var a = kb.actions[k];
        var label = document.createElement("span");
        label.textContent = a.label;
        var key = document.createElement("button");
        key.type = "button";
        key.className = "btn-mini kb-key";
        key.textContent = recording === k ? "Press the keys… (Esc cancels)" : shown(kb, k);
        key.setAttribute("aria-pressed", recording === k ? "true" : "false");
        key.title = k === PLANT ? "Click, then press the key to hold" : "Click, then press the key or combination";
        key.addEventListener("click", function () { startRecording(k); });
        var def = document.createElement("button");
        def.type = "button";
        def.className = "btn-mini";
        def.textContent = "Default";
        def.title = "Back to " + pretty(a.default);
        def.addEventListener("click", function () { save(k, null); });
        var off = document.createElement("button");
        off.type = "button";
        off.className = "btn-mini";
        off.textContent = "Off";
        off.addEventListener("click", function () { save(k, ""); });
        var st = document.createElement("p");
        var code = kb.status[k] || "off";
        const both = twice(kb, k);
        st.className = "kb-status" + (isWarn(code) || both ? " kb-status--warn" : "");
        st.textContent = [STATUS[code], both].filter(Boolean).join(" ");
        grid.appendChild(label);
        grid.appendChild(key);
        grid.appendChild(def);
        grid.appendChild(off);
        if (st.textContent) grid.appendChild(st);
      }
    }
    function load() {
      return bridge.getKeybinds().then(function (r) { take(r); render(); }).catch(function () {});
    }
    /** @param {string} k @param {string | null} value  "" off, null the default */
    function save(k, value) {
      if (k === PLANT) {
        plantKeyBind?.set(value === null ? DEFAULT_HOLD_KEY : null);
        return load();
      }
      /** @type {Record<string, string | null>} */
      var next = {};
      next[k] = value;
      return bridge.setKeybinds(next).then(function (r) { take(r); recording = null; render(); }).catch(function () {});
    }
    function stopRecording() {
      if (!recording) return;
      recording = null;
      window.removeEventListener("keydown", onKey, true);
      void bridge.pauseKeybinds({ on: false }).then(function (r) { if (r) take(r); render(); });
    }
    /** @param {string} k */
    function startRecording(k) {
      if (recording) stopRecording();
      recording = k;
      if (msgEl) msgEl.textContent = "";
      void bridge.pauseKeybinds({ on: true });
      window.addEventListener("keydown", onKey, true);
      render();
    }
    /** @param {KeyboardEvent} ev */
    function onKey(ev) {
      if (!recording) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key === "Escape" && !ev.ctrlKey && !ev.altKey && !ev.shiftKey) {
        stopRecording();
        return;
      }
      if (/^(Control|Alt|Shift|Meta|OS)$/.test(ev.key)) return; // wait for the key itself
      if (recording === PLANT) {
        const hold = holdKeyOf(ev);
        if (hold) {
          plantKeyBind?.set(hold);
          stopRecording();
        } else if (msgEl) msgEl.textContent = "That key cannot be held for a plant shot: pick a letter, a number or a number-pad key.";
        return;
      }
      var key = keyOf(ev);
      if (!key) {
        if (msgEl) msgEl.textContent = "That key cannot be bound; try another.";
        return;
      }
      var parts = [];
      if (ev.ctrlKey) parts.push("Control");
      if (ev.altKey) parts.push("Alt");
      if (ev.shiftKey) parts.push("Shift");
      if (ev.metaKey) parts.push("Super");
      parts.push(key);
      if (parts.length > 3) {
        if (msgEl) msgEl.textContent = "Up to three keys: two of Ctrl, Alt, Shift and one key.";
        return;
      }
      var k = recording;
      window.removeEventListener("keydown", onKey, true);
      save(k, parts.join("+"));
    }
    function open() {
      modalEl.classList.add("on");
      void load();
      fetch("/api/game-keys")
        .then((r) => (r.ok ? r.json() : {}))
        .then((r) => {
          inGame = r;
          render();
        })
        .catch(() => {});
    }
    function close() {
      stopRecording();
      modalEl.classList.remove("on");
    }
    btn.addEventListener("click", open);
    // Every other key is off while one is recorded, so a launcher left that way (for the game, or to the tray) ends it.
    window.addEventListener("blur", stopRecording);
    document.addEventListener("visibilitychange", function () { if (document.hidden) stopRecording(); });
    // From another dialog, with the group it is about open.
    window.addEventListener("edexo:keybinds", function (e) {
      const group = /** @type {CustomEvent<string>} */ (e).detail;
      writeOpen(readOpen().filter(function (x) { return x !== group; }).concat(group));
      open();
    });
    if (closeBtn) closeBtn.addEventListener("click", close);
    modal.addEventListener("click", function (e) { if (e.target === modal) close(); });
  })();
}
