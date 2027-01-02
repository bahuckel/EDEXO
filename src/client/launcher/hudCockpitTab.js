// @ts-check
/*
  The Overlay dialog's two tabs (owner, 2026-12-14: "2 separate tabs under the 'overlay' button. one for Electron and
  one for d3d11") and the d3d11 one's controls: the cockpit HUD drawn by edexo_hud.dll in the game
  (electron/hudCockpit.cjs; spec-hud-float-14122026 §13). Its settings live in the DLL's own settings file;
  Electron reads and writes it (getCockpitHud / setCockpitHud), the DLL takes every change within a second.

  HUD slots (owner, 2026-12-15, §13.11): several cockpit HUDs, each with its own sections and spot. The slot picked at
  the top is the one every control moves; while the dialog shows this tab, the game draws a green dotted outline round
  it (`edit` in the file), gone when the dialog closes or the tab changes.
*/
import { addPad, arrowButton } from "./hudCockpitPad.js";
import { drawCardList, wholeOrder } from "./cardList.js";
import { activeSections, hudPaths, sectionsLine, shownSections } from "./hudOverlays.js";
import { setCockpitInUse } from "./hudReadNow.js";
import { syncHudPrefs } from "./hudSettings.js";

const LS_TAB = "edexoOverlayTab";
/** The owner's spot (2026-12-14): top right, through the right one of the two big upright panels. */
const DEFAULT_POSITION = { x: 1.25, y: -0.45, width: 0.29, height: 0.79, turn: 0 };
const FLAT = { depth: 0, turn: 0, tiltMode: "turn", tilt: 0, slant: 0, pitch: 0, yaw: 0, roll: 0, behind: false };
/** In a scanner: under the Comms panel's title (electron/hudSlotPlaces.cjs COMMS). */
export const SCANNER_POSITION = { surface: "1024x1534", x: 0.09, y: 0.08, width: 0.91, height: 0.84, ...FLAT };
/** On foot: at the right edge of the screen (electron/hudSlotPlaces.cjs SCREEN_EDGE). */
export const FOOT_POSITION = { surface: "screen", x: 1, y: 0.07, width: 0.19, height: 0.66, ...FLAT };
/** What there is to hang a slot on, by its surface: Comms and Info in a scanner, the screen itself on foot. */
export const SCANNER_PANELS = ["1024x1534", "3072x660"];
export const FOOT_PANELS = ["screen"];
/** A slider's change is sent once it rests this long (dragging sends a few, not one per pixel). */
const SEND_MS = 120;
/** What an arrow or a joystick moves goes out this often while it is held; the DLL follows as fast (overlay.cpp). */
const STEP_MS = 50;

/** @type {Map<string, number>} */
const caughtCounts = new Map();
/** @param {string} where @param {unknown} e */
function caught(where, e) {
  const n = (caughtCounts.get(where) || 0) + 1;
  caughtCounts.set(where, n);
  if (n === 1 || /^10+$/.test(String(n)))
    console.warn("Cockpit HUD: caught " + where + " (" + n + "×): " + (e instanceof Error ? e.message : String(e)));
}

/** @param {string} id */
const el = (id) => document.getElementById(id);

/** @typedef {CockpitHudSlot} CockpitSlot  one HUD slot (preload-bridge.d.ts) */
/** @typedef {CockpitHudSettings} CockpitSettings */

/** @type {CockpitSettings | null} */
let current = null;
/** The slot the controls move (1-based). */
let picked = 1;
/** "Show hidden" is pressed: the hidden slots have their buttons too. */
let hiddenListed = false;

// ---- the tabs ---------------------------------------------------------------------------------------------------------
/** @param {"electron" | "d3d11"} which */
function showTab(which) {
  const tabs = /** @type {[string, string, "electron" | "d3d11"][]} */ ([
    ["ovTabElectron", "ovPaneElectron", "electron"],
    ["ovTabD3d", "ovPaneD3d", "d3d11"],
  ]);
  for (const [tabId, paneId, name] of tabs) {
    const tab = el(tabId);
    const pane = el(paneId);
    const on = name === which;
    if (tab) {
      tab.setAttribute("aria-selected", on ? "true" : "false");
      tab.setAttribute("aria-pressed", on ? "true" : "false");
      tab.tabIndex = on ? 0 : -1;
    }
    if (pane) pane.hidden = !on;
    // the shared settings (look, content, sound…) go with the open tab: one set of controls for both HUDs
    const shared = el("ovSharedSettings");
    if (on && pane && shared && shared.parentElement !== pane) pane.appendChild(shared);
  }
  try {
    localStorage.setItem(LS_TAB, which);
  } catch (e) {
    caught("save " + LS_TAB, e);
  }
  if (which === "d3d11") void load();
  else syncOutline();
}

// ---- the d3d11 tab ----------------------------------------------------------------------------------------------------
/** @returns {any} */
function bridge() {
  const ee = /** @type {any} */ (window).edexoElectron;
  return ee && typeof ee.getCockpitHud === "function" && typeof ee.setCockpitHud === "function" ? ee : null;
}

/** The sliders and the joysticks' number fields: id, the slot's setting, how a slider's value reads. */
const SLIDERS = /** @type {[string, "x" | "y" | "width" | "height" | "depth" | "tilt" | "slant" | "pitch" | "yaw" | "roll" | "brightness" | "opacity" | "shadow", (v: number) => string][]} */ ([
  ["ckX", "x", (v) => v.toFixed(2)],
  ["ckY", "y", (v) => v.toFixed(2)],
  ["ckWidth", "width", (v) => v.toFixed(2)],
  ["ckHeight", "height", (v) => v.toFixed(2)],
  ["ckDepth", "depth", (v) => (v > 0 ? "+" : "") + v.toFixed(2)],
  ["ckTilt", "tilt", (v) => Math.round(v) + "°"],
  ["ckSlant", "slant", (v) => Math.round(v) + "°"],
  ["ckPitch", "pitch", (v) => Math.round(v) + "°"],
  ["ckYaw", "yaw", (v) => Math.round(v) + "°"],
  ["ckRoll", "roll", (v) => Math.round(v) + "°"],
  ["ckBrightness", "brightness", (v) => Math.round(v * 100) + " %"],
  ["ckOpacity", "opacity", (v) => Math.round(v * 100) + " %"],
  ["ckShadow", "shadow", (v) => (v > 0 ? Math.round(v * 100) + " %" : "off")],
]);

/** @param {string} msg */
function showError(msg) {
  const box = el("ckError");
  if (!box) return;
  box.textContent = msg;
  box.hidden = !msg;
}

/** Whether the dialog shows the d3d11 tab now (the outline's condition). */
function d3dShown() {
  const modal = el("overlayPickModal");
  const pane = el("ovPaneD3d");
  return !!modal && modal.classList.contains("on") && !!pane && !pane.hidden;
}

/** The green dotted outline: on the picked slot while the dialog shows this tab with slots on, else none. */
function syncOutline() {
  if (!current || !bridge()) return;
  const want = current.slotMode && d3dShown() ? Math.min(picked, current.slots.length) : 0;
  if (want !== current.edit) void send({ edit: want });
}

/*
  A slot's settings hold the cards it shows, in their order. The list has every card, so where the others stand is kept
  here, by slot; a slot never touched has its shown ones on top.
*/
const LS_CARDS = "edexoCockpitCards";
/** @returns {string[][]} */
function savedCards() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_CARDS) || "[]");
    return Array.isArray(v) ? v.map((o) => (Array.isArray(o) ? o.filter((k) => typeof k === "string") : [])) : [];
  } catch (e) {
    caught("read " + LS_CARDS, e);
    return [];
  }
}
/** @param {string[][]} v */
function saveCards(v) {
  try {
    localStorage.setItem(LS_CARDS, JSON.stringify(v));
  } catch (e) {
    caught("save " + LS_CARDS, e);
  }
}

/** By slot: the cards picked and not answered yet, so an answer to an earlier pick does not undo a later one. @type {Map<number, string[]>} */
const cardsAsked = new Map();

/** The picked slot's cards: every one in one list, ticked when the slot shows it. @param {CockpitSlot} slot */
function drawCards(slot) {
  const list = el("ckSections");
  if (!list) return;
  const k = picked;
  const shown = cardsAsked.get(k) ?? slot.sections;
  const keys = wholeOrder(savedCards()[k - 1] || [], shown);
  /** @param {string[]} order @param {string[]} next */
  const set = async (order, next) => {
    const saved = savedCards();
    while (saved.length < k) saved.push([]);
    saved[k - 1] = order;
    saveCards(saved);
    if (next.join() === shown.join()) return drawCards(slot);
    cardsAsked.set(k, next);
    drawCards(slot);
    await send({ slot: k, sections: next });
    if (cardsAsked.get(k) !== next) return; // picked again since: its own answer is still to come
    cardsAsked.delete(k);
    if (current) render(current);
  };
  drawCardList(list, {
    keys,
    shown,
    keepOne: true,
    toggle: (key, on) => void set(keys, keys.filter((c) => (c === key ? on : shown.includes(c)))),
    move: (from, to) => {
      const order = keys.slice();
      order.splice(to, 0, ...order.splice(from, 1));
      void set(order, order.filter((c) => shown.includes(c)));
    },
  });
}

/** The slot buttons: one per slot, the picked one lit. @param {CockpitSettings} s */
function renderSlotBar(s) {
  const row = el("ckSlotRow");
  const bar = el("ckSlotBar");
  const hint = el("ckSlotHint");
  if (row) row.hidden = !s.slotMode;
  if (hint) hint.hidden = !s.slotMode;
  if (!bar) return;
  while (bar.childElementCount > s.slots.length) bar.lastElementChild?.remove();
  for (let i = 0; i < s.slots.length; ++i) {
    const k = i + 1;
    let b = /** @type {HTMLButtonElement | undefined} */ (bar.children[i]);
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.className = "hud-vis-btn";
      b.setAttribute("role", "tab");
      b.addEventListener("click", function () {
        picked = k;
        if (current) render(current);
        syncOutline();
      });
      bar.appendChild(b);
    }
    const slot = /** @type {CockpitSlot} */ (s.slots[i]);
    b.textContent = "Slot " + k;
    // the picked one stays until another is, so that its eye can be pressed again
    b.hidden = slot.hidden === true && !hiddenListed && k !== picked;
    b.classList.toggle("is-hidden", slot.hidden === true);
    b.title = (slot.hidden ? "Hidden: " : "") + (slot.sections.length ? sectionsLine(slot.sections) : k === 1 ? "Same as the HUD over the game" : "Nothing to show yet");
    b.setAttribute("aria-pressed", k === picked ? "true" : "false");
    b.setAttribute("aria-selected", k === picked ? "true" : "false");
  }
  const add = /** @type {HTMLButtonElement | null} */ (el("ckSlotAdd"));
  if (add) add.disabled = s.slots.length >= 8;
  const remove = /** @type {HTMLButtonElement | null} */ (el("ckSlotRemove"));
  if (remove) remove.disabled = picked < 2;
  const n = s.slots.filter((x) => x.hidden).length;
  const list = el("ckSlotHidden");
  if (list) {
    list.hidden = n === 0;
    list.textContent = `Show hidden (${n})`;
    list.setAttribute("aria-pressed", hiddenListed ? "true" : "false");
  }
  const eye = el("ckSlotEye");
  if (!eye) return;
  const gone = s.slots[picked - 1]?.hidden === true;
  const what = gone ? `Show slot ${picked} in the game again.` : `Hide slot ${picked} in the game. It keeps its cards and its place.`;
  eye.hidden = !s.slotMode;
  eye.setAttribute("aria-pressed", gone ? "true" : "false");
  eye.setAttribute("aria-label", what);
  eye.title = what;
}
/** Show / Hide for all of it. @param {CockpitSettings} s */
function renderShown(s) {
  const on = s.shown !== false;
  el("ckShow")?.setAttribute("aria-pressed", on ? "true" : "false");
  el("ckHide")?.setAttribute("aria-pressed", on ? "false" : "true");
  const text = el("ckShownText");
  if (text) text.textContent = on ? "The cockpit HUD is shown" : "The cockpit HUD is hidden";
}

/**
 * What the profile in use is for (hudProfiles.js): the scanners that have it ("FSS"), whether a suit has it, and whether
 * anything else has too.
 * @type {{ scanners: string[], foot: boolean, alone: boolean }}
 */
let usedFor = { scanners: [], foot: false, alone: false };
/** @param {typeof usedFor} use */
export function setUse(use) {
  usedFor = use;
  if (current) showPlaceHints(current);
}
/**
 * Said for as long as it is so: which slots have nothing to hang on where the profile is used, and what becomes of them
 * there (electron/hudSlotPlaces.cjs slotsAt).
 * @param {CockpitSettings} s
 */
function showPlaceHints(s) {
  const shows = s.slots.map((slot, i) => ({ slot, k: i + 1 })).filter(({ slot, k }) => !(s.slotMode && slot.hidden) && (k === 1 || (s.slotMode && slot.sections.length > 0)));
  const without = (/** @type {string[]} */ panels) => shows.filter(({ slot }) => !panels.includes(slot.surface)).map(({ k }) => k);
  const named = (/** @type {number[]} */ ks) => (ks.length > 1 ? `slots ${ks.slice(0, -1).join(", ")} and ${ks.at(-1)} do` : `slot ${ks[0]} does`);
  /** @param {number[]} gone @param {{ where: string, why: string, many: string, one: string, there: string, own: string }} t */
  const text = (gone, t) => {
    const many = gone.length > 1;
    if (gone.length < shows.length) return `${t.where}, ${named(gone)} not show: ${t.why} (Position, Placed on).`;
    return (
      `${t.where}, ${many ? t.many : t.one}: ${t.why}. ` +
      (usedFor.alone ? `Move ${many ? "one" : "it"} while you are ${t.there}, and ${many ? "they stay where they are then" : "it stays where you put it"}.` : t.own)
    );
  };
  const say = (/** @type {string} */ id, /** @type {string} */ what) => {
    const hint = el(id);
    if (!hint) return;
    hint.hidden = !what;
    hint.textContent = what;
  };
  const inScanner = usedFor.scanners.length ? without(SCANNER_PANELS) : [];
  say(
    "ckScannerHint",
    inScanner.length
      ? text(inScanner, {
          where: "In the " + usedFor.scanners.join(" and the "),
          why: "a scanner has only the game's Comms and Info panels",
          many: "these slots show side by side under Comms",
          one: "this shows under Comms",
          there: "in there",
          own: "To choose the place yourself, give the scanner a profile of its own.",
        })
      : "",
  );
  const onFoot = usedFor.foot ? without(FOOT_PANELS) : [];
  const onScreen = usedFor.foot && usedFor.alone ? [] : shows.filter(({ slot }) => slot.surface === "screen").map(({ k }) => k);
  say(
    "ckFootHint",
    onFoot.length
      ? text(onFoot, {
          where: "On foot",
          why: "there are no game panels there",
          many: "these slots show at the edges of the screen",
          one: "this shows at the right edge of the screen",
          there: "on foot",
          own: "To choose the place yourself, give On foot a profile of its own.",
        })
      : onScreen.length
        ? `In a ship, ${s.slotMode ? named(onScreen) : "this does"} not show: on the screen is for on foot (Position, Placed on).`
        : "",
  );
}

/** @param {CockpitSettings} s */
function render(s) {
  current = s;
  if (setCockpitInUse(s.enabled)) syncHudPrefs();
  if (!s.slotMode) picked = 1;
  if (picked > s.slots.length) picked = s.slots.length;
  // in a scanner or on foot, where it shows there: that is what an arrow moves on from
  const slot = /** @type {CockpitSlot} */ ({ ...s.slots[picked - 1], ...s.lent?.[picked - 1] });
  const flat = slot.surface === "screen";
  const on = /** @type {HTMLInputElement | null} */ (el("ckOn"));
  if (on) on.checked = s.enabled;
  const setup = el("ckSetup");
  if (setup) setup.hidden = !s.enabled;
  const giants = /** @type {HTMLInputElement | null} */ (el("ckGiants"));
  if (giants) giants.checked = s.giants === true;
  const mode = /** @type {HTMLInputElement | null} */ (el("ckSlotMode"));
  if (mode) mode.checked = s.slotMode;
  const hide = /** @type {HTMLInputElement | null} */ (el("ckHideFocus"));
  if (hide) hide.checked = s.hideFocus !== false;
  const light = /** @type {HTMLInputElement | null} */ (el("ckGameLight"));
  if (light) light.checked = s.gameLight === true;
  renderShown(s);
  renderSlotBar(s);
  showPlaceHints(s);
  // slot 1 may follow the windows; another slot always has its own pick
  const follow = /** @type {HTMLInputElement | null} */ (el("ckFollow"));
  if (follow) {
    follow.checked = picked === 1 && slot.sections.length === 0;
    const row = /** @type {HTMLElement | null} */ (follow.closest(".hud-set-row"));
    if (row) row.hidden = picked !== 1;
  }
  const following = picked === 1 && slot.sections.length === 0;
  const title = el("ckSectionsTitle");
  if (title) title.textContent = !s.slotMode ? "Shown in the cockpit" : slot.hidden ? `Slot ${picked} (hidden)` : "Shown in slot " + picked;
  // following the windows, the list is theirs: nothing to pick here
  const grid = el("ckSections");
  if (grid) grid.hidden = following;
  if (!following) drawCards(slot);
  // the screen ends at its edges; beside a panel there is room
  for (const [id, min, max] of /** @type {[string, string, string][]} */ (flat ? [["ckX", "0", "1"], ["ckY", "0", "0.95"]] : [["ckX", "-2", "3"], ["ckY", "-2", "2"]])) {
    const input = /** @type {HTMLInputElement | null} */ (el(id));
    if (input) [input.min, input.max] = [min, max];
  }
  for (const [id, key, fmt] of SLIDERS) {
    const input = /** @type {HTMLInputElement | null} */ (el(id));
    const out = el(id + "Out");
    // an older main process has no depth / pitch / yaw / roll
    const v = waiting.get(picked + key) ?? slot[key] ?? 0;
    if (input && document.activeElement !== input) {
      if (input.type === "number") putNumber(input, v);
      else input.value = String(v);
    }
    if (out) out.textContent = fmt(v);
  }
  // as bright as the game's own HUD: the slider rests, its value stays
  const own = /** @type {HTMLInputElement | null} */ (el("ckBrightness"));
  if (own) own.disabled = s.gameLight === true;
  const ownOut = el("ckBrightnessOut");
  if (ownOut && s.gameLight) ownOut.textContent = "the game's";
  // the angle: swing, slant or 3D rotate, the picked one's sliders shown; a hint when swing / slant lack the Elite Style
  const tiltMode = /** @type {HTMLSelectElement | null} */ (el("ckTiltMode"));
  const angle = slot.tiltMode === "slant" || (slot.tiltMode === "rotate" && !flat) ? slot.tiltMode : "turn";
  if (tiltMode) {
    tiltMode.value = angle;
    for (const o of tiltMode.options) if (o.value === "rotate") o.disabled = flat; // in the cockpit only
  }
  for (const [id, on] of /** @type {[string, boolean][]} */ ([
    ["ckTiltRow", angle === "turn"],
    ["ckSlantRow", angle === "slant"],
    ["ckPitchRow", angle === "rotate"],
    ["ckYawRow", angle === "rotate"],
    ["ckRollRow", angle === "rotate"],
    ["ckDepthRow", !flat],
  ])) {
    const row = el(id);
    if (row) row.hidden = !on;
  }
  shownMode = angle;
  anglePad?.sideways(angle !== "rotate");
  showAngleHint();
  const colour = /** @type {HTMLSelectElement | null} */ (el("ckColour"));
  if (colour) colour.value = s.colour;
  const place = /** @type {HTMLSelectElement | null} */ (el("ckPlace"));
  if (place) {
    place.value = s.slotMode || flat ? "panel" : s.place;
    place.disabled = s.slotMode || flat; // slots are panels of their own
  }
  const behind = /** @type {HTMLInputElement | null} */ (el("ckBehind"));
  if (behind) {
    behind.checked = slot.behind === true || flat; // on the screen always: the suit's HUD is drawn after it
    behind.disabled = flat || (!s.slotMode && s.place === "texture"); // drawn into a game panel's picture: part of that panel
  }
  const surface = /** @type {HTMLSelectElement | null} */ (el("ckSurface"));
  if (surface) surface.value = slot.surface;
  const file = el("ckFile");
  if (file)
    file.textContent = s.file ? "Settings file: " + s.file + (s.fileFound ? "" : " (made on the first change)") : "";
}

/** Slot 1 at the top right of the cockpit, another slot in a row leftward from there. @param {number} k */
const cockpitSpot = (k) => ({ ...DEFAULT_POSITION, x: Math.round((DEFAULT_POSITION.x - (k - 1) * 0.34) * 100) / 100 });
/** From the screen's edges inward: the middle stays free for as long as it can. */
const SCREEN_COLUMNS = [1, 0, 0.74, 0.26, 0.5];
/** On the screen, in the first column no other slot is in, or a slot would lie on top of it; with all taken, a step lower. @param {number} k */
function screenSpot(k) {
  const taken = (current?.slotMode ? current.slots : []).map((s, i) => ({ ...s, ...current?.lent?.[i] })).filter((s, i) => i !== k - 1 && s.surface === "screen");
  const x = SCREEN_COLUMNS.find((c) => !taken.some((s) => Math.abs(s.x - c) < 0.2));
  if (x !== undefined) return { ...FOOT_POSITION, x };
  return { ...FOOT_POSITION, y: Math.round((FOOT_POSITION.y + taken.length * 0.03) * 100) / 100 };
}

/** The shown slot's angle: 3D rotate needs no Elite Style (the DLL turns the picture). */
let shownMode = "turn";

/** The swing / slant need the Elite Style: said when the d3d11 Look has another (hudCockpitLook.js). */
function showAngleHint() {
  const hint = el("ckAngleHint");
  if (!hint) return;
  if (shownMode === "rotate") {
    hint.hidden = true;
    return;
  }
  let type = "original";
  try {
    const v = JSON.parse(localStorage.getItem("edexoCockpitLook") || "null");
    if (v && typeof v.hudType === "string") type = v.hudType;
  } catch (e) {
    caught("read edexoCockpitLook", e);
  }
  hint.hidden = type === "elite";
}

/** The settings read again and shown. */
export async function load() {
  const ee = bridge();
  const noApp = el("ckNoApp");
  const pane = el("ovPaneD3d");
  if (noApp) noApp.hidden = !!ee;
  if (pane)
    pane
      .querySelectorAll(
        "#ckOn, #ckShow, #ckHide, #ckSlotMode, #ckFollow, #ckSlotAdd, #ckSlotRemove, #ckSlotHidden, #ckSlotEye, #ckPosReset, .ck-arrow, .ck-pad-arrow, .ck-knob, input[id^=ck], select[id^=ck]",
      )
      .forEach((c) => (/** @type {HTMLInputElement} */ (c).disabled = !ee));
  const giants = /** @type {HTMLInputElement | null} */ (el("ckGiants")); // in Settings, Game
  if (giants) giants.disabled = !ee;
  if (!ee) return;
  try {
    const s = await ee.getCockpitHud();
    if (s && !s.unavailable && Array.isArray(s.slots)) {
      showError("");
      // not on a hidden slot while another is there to be seen
      if (s.slotMode && !hiddenListed && s.slots[picked - 1]?.hidden) picked = s.slots.findIndex((/** @type {CockpitSlot} */ x) => !x.hidden) + 1 || picked;
      render(s);
      syncOutline();
    }
  } catch (e) {
    caught("read the cockpit settings", e);
    showError("Could not read the cockpit HUD's settings.");
  }
}

/** @param {Record<string, unknown>} patch @returns {Promise<string>} what went wrong; empty when it is saved */
async function send(patch) {
  const ee = bridge();
  if (!ee) return "";
  let wrong = "";
  try {
    const r = await ee.setCockpitHud(patch);
    if (r && r.ok && r.settings) render({ ...r.settings, file: current ? current.file : null, fileFound: true });
    else if (r && r.error) wrong = "Not saved: " + r.error;
  } catch (e) {
    caught("save the cockpit settings", e);
    wrong = "Could not save the cockpit HUD's settings.";
  }
  showError(wrong);
  return wrong;
}

/** By slot: when its changes go out, when the last one did, and whether it is still being answered. @type {Record<number, { timer?: ReturnType<typeof setTimeout>, at?: number, busy?: boolean }>} */
const sending = {};
/** By slot: what moved and is not sent yet. @type {Map<number, Record<string, number>>} */
const unsent = new Map();
/**
 * By slot and slider: the value it was moved to, until the main process has answered it. An answer to an earlier step
 * must not put the slider back, or the next step would start from there.
 * @type {Map<string, number>}
 */
const waiting = new Map();

/** How long the next step of a held arrow or joystick waits: one goes out each STEP_MS. @param {number} slot */
const nextStep = (slot) => Math.max(0, (sending[slot]?.at ?? 0) + STEP_MS - Date.now());

/** @param {number} slot @param {number} ms */
function sendSoon(slot, ms) {
  const s = (sending[slot] ??= {});
  clearTimeout(s.timer);
  s.timer = setTimeout(async function () {
    s.timer = undefined;
    const patch = unsent.get(slot);
    if (!patch || s.busy) return;
    unsent.delete(slot);
    s.busy = true;
    s.at = Date.now();
    await send({ slot, ...patch });
    s.busy = false;
    const later = unsent.get(slot) || {}; // moved again meanwhile
    for (const key of Object.keys(patch)) if (!(key in later)) waiting.delete(slot + key);
    if (unsent.has(slot)) {
      if (!s.timer) sendSoon(slot, nextStep(slot));
    } else if (current) render(current);
  }, ms);
}

/** What waits to be sent, sent and answered now: before the settings are read, or are another profile's. */
export async function flush() {
  while (unsent.size || Object.values(sending).some((s) => s.busy)) {
    for (const slot of [...unsent.keys()]) if (!sending[slot]?.busy) sendSoon(slot, 0);
    await new Promise((r) => setTimeout(r, 5));
  }
}

/**
 * One of the picked slot's values moved: shown at once and sent soon, together with whatever else moved.
 * @param {(typeof SLIDERS)[number]} row
 * @param {HTMLInputElement} input
 * @param {boolean} [steps]  by an arrow or a joystick: what waits already goes out in time with the newest value, so the
 *   HUD moves along while it is held
 */
function moved([id, key, fmt], input, steps = false) {
  const v = parseFloat(input.value);
  if (!Number.isFinite(v)) return;
  const out = el(id + "Out");
  if (out) out.textContent = fmt(v);
  const slot = picked;
  waiting.set(slot + key, v);
  unsent.set(slot, { ...unsent.get(slot), [key]: v });
  if (!steps) sendSoon(slot, SEND_MS);
  else if (!sending[slot]?.timer && !sending[slot]?.busy) sendSoon(slot, nextStep(slot));
}

/** Moves a value by whole steps of its own, not past its ends. @param {(typeof SLIDERS)[number]} row @param {HTMLInputElement} input @param {number} n */
function nudge(row, input, n) {
  const was = input.value;
  if (n < 0) input.stepDown(-n);
  else if (n > 0) input.stepUp(n);
  if (input.type === "number") putNumber(input, parseFloat(input.value));
  if (input.value !== was) moved(row, input, true);
}

/** A number field reads "1.20", not "1.2": its digits stand still while it runs. @param {HTMLInputElement} input @param {number} v */
function putNumber(input, v) {
  input.value = v.toFixed(input.step === "1" ? 0 : 2);
}

/**
 * An arrow at each end of a position slider: one step of the slider (0.01, or a degree), and on while it is held down.
 * @param {(typeof SLIDERS)[number]} row
 * @param {HTMLInputElement} input
 */
function addArrows(row, input) {
  const name = (input.labels?.[0]?.firstChild?.textContent || "").trim();
  const box = document.createElement("span");
  box.className = "ck-slider";
  input.replaceWith(box);
  const arrow = (/** @type {-1 | 1} */ way) => {
    const title = (way < 0 ? "−" : "+") + input.step + (input.step === "1" ? "°" : "");
    return arrowButton(way < 0 ? "ck-arrow" : "ck-arrow ck-arrow--more", title, name + ": " + title, () => nudge(row, input, way));
  };
  box.append(arrow(-1), input, arrow(1));
}

/** The angle's joystick: left and right only for the swing and the slant. @type {ReturnType<typeof addPad> | null} */
let anglePad = null;

/** The two joysticks: the position, and the angle (whichever kind is picked). */
function addPads() {
  const at = (/** @type {string} */ id, /** @type {number} */ n) => {
    const row = SLIDERS.find((r) => r[0] === id);
    const input = /** @type {HTMLInputElement | null} */ (el(id));
    if (row && input) nudge(row, input, n);
  };
  const place = el("ckPadPlace");
  if (place)
    addPad(place, {
      name: "Position",
      step: "0.01",
      most: 120, // the big panel's width in under a second
      push(right, down) {
        at("ckX", right);
        at("ckY", down);
      },
    });
  const angle = el("ckPadAngle");
  if (angle)
    anglePad = addPad(angle, {
      name: "Angle",
      step: "1°",
      most: 60,
      // the edge the stick is pushed to goes away from you, in every kind
      push(right, down) {
        at(shownMode === "rotate" ? "ckYaw" : shownMode === "slant" ? "ckSlant" : "ckTilt", right);
        if (shownMode === "rotate") at("ckPitch", down);
      },
    });
}

export function start() {
  const tabE = el("ovTabElectron");
  const tabD = el("ovTabD3d");
  if (!tabE || !tabD) return;
  for (const row of SLIDERS) {
    const input = /** @type {HTMLInputElement | null} */ (el(row[0]));
    if (!input) continue;
    if (input.type === "number") {
      // typed: taken when it is done, within its ends
      input.addEventListener("change", function () {
        const v = parseFloat(input.value);
        if (!Number.isFinite(v)) return void (current && render(current));
        putNumber(input, Math.min(Number(input.max), Math.max(Number(input.min), v)));
        moved(row, input);
      });
      continue;
    }
    input.addEventListener("input", () => moved(row, input));
    if (input.closest('[data-group="cockpit-position"]')) addArrows(row, input);
  }
  addPads();
  tabE.addEventListener("click", () => showTab("electron"));
  tabD.addEventListener("click", () => showTab("d3d11"));
  // arrow keys move between the two tabs (a tab list's keys)
  for (const t of [tabE, tabD])
    t.addEventListener("keydown", function (ev) {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
      ev.preventDefault();
      const to = t === tabE ? tabD : tabE;
      to.focus();
      to.click();
    });
  let saved = "electron";
  try {
    saved = localStorage.getItem(LS_TAB) === "d3d11" ? "d3d11" : "electron";
  } catch (e) {
    caught("read " + LS_TAB, e);
  }
  showTab(/** @type {"electron" | "d3d11"} */ (saved));
  // the readers go by whether the cockpit HUD is on, whichever tab is open
  if (saved !== "d3d11") void load();
  const btn = el("btnOverlayMenu");
  if (btn)
    btn.addEventListener("click", () => {
      const pane = el("ovPaneD3d");
      if (pane && !pane.hidden) void load();
    });
  // the dialog opening or closing: the outline follows (hudOverlays.js opens and closes it with the `on` class)
  const modal = el("overlayPickModal");
  if (modal && typeof MutationObserver === "function")
    new MutationObserver(() => syncOutline()).observe(modal, { attributes: true, attributeFilter: ["class"] });
  // the card order changed (hudSettings.js draws the list again): the cockpit pages follow at once, not on their
  // next look at the file
  const orderList = el("hudCardList");
  if (orderList && typeof MutationObserver === "function") {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let orderTimer;
    new MutationObserver(() => {
      clearTimeout(orderTimer);
      orderTimer = setTimeout(() => {
        if (current && current.enabled) void send({});
      }, 300);
    }).observe(orderList, { childList: true });
  }

  const on = /** @type {HTMLInputElement | null} */ (el("ckOn"));
  if (on) on.addEventListener("change", () => void send({ enabled: on.checked }));
  el("ckShow")?.addEventListener("click", () => void send({ shown: true }));
  el("ckHide")?.addEventListener("click", () => void send({ shown: false }));
  window.edexoElectron?.onCockpitHud?.((/** @type {any} */ s) => current && Array.isArray(s?.slots) && render(s)); // its key
  el("ckSlotEye")?.addEventListener("click", () => void send({ slot: picked, hidden: !current?.slots[picked - 1]?.hidden }));
  el("ckSlotHidden")?.addEventListener("click", () => {
    hiddenListed = !hiddenListed;
    if (current) render(current);
  });
  const giants = /** @type {HTMLInputElement | null} */ (el("ckGiants"));
  if (giants)
    giants.addEventListener("change", async () => {
      const wrong = await send({ giants: giants.checked });
      const line = el("gameDllMsg"); // this dialog's own (hudDllInstall.js writes there too)
      if (!line) return;
      line.textContent = wrong;
      line.hidden = !wrong;
    });
  const mode = /** @type {HTMLInputElement | null} */ (el("ckSlotMode"));
  if (mode)
    mode.addEventListener("change", function () {
      if (!mode.checked) picked = 1;
      void send({ slotMode: mode.checked, edit: mode.checked && d3dShown() ? picked : 0 });
    });
  const add = el("ckSlotAdd");
  if (add)
    add.addEventListener("click", async function () {
      // a new slot starts with a section slot 1 does not show (the windows' when slot 1 follows them)
      /** @type {string[]} */
      let taken = [];
      try {
        taken = activeSections(await hudPaths());
      } catch (e) {
        caught("read the open HUD windows", e);
      }
      const before = current ? current.slots.length : 1;
      await send({ addSlot: true, taken });
      if (current && current.slots.length > before) {
        picked = current.slots.length;
        render(current);
        syncOutline();
      }
    });
  const remove = el("ckSlotRemove");
  if (remove)
    remove.addEventListener("click", async function () {
      if (picked < 2) return;
      const gone = picked;
      picked = gone - 1;
      cardsAsked.clear();
      saveCards(savedCards().filter((_, i) => i !== gone - 1)); // the slots after it move up one
      await send({ removeSlot: gone });
      syncOutline();
    });
  const follow = /** @type {HTMLInputElement | null} */ (el("ckFollow"));
  if (follow)
    follow.addEventListener("change", async function () {
      if (follow.checked) return void send({ slot: 1, sections: [] });
      // its own pick, starting from what the windows show now (or the scan, the jump and the tracker)
      /** @type {string[]} */
      let first = [];
      try {
        first = await shownSections();
      } catch (e) {
        caught("read the open HUD windows", e);
      }
      void send({ slot: 1, sections: first.length ? first : ["fss", "jump", "distance"] });
    });
  const tiltMode = /** @type {HTMLSelectElement | null} */ (el("ckTiltMode"));
  if (tiltMode) tiltMode.addEventListener("change", () => void send({ slot: picked, tiltMode: tiltMode.value }));
  window.addEventListener("edexo:cockpit-look", showAngleHint);
  const colour = /** @type {HTMLSelectElement | null} */ (el("ckColour"));
  if (colour) colour.addEventListener("change", () => void send({ colour: colour.value }));
  const place = /** @type {HTMLSelectElement | null} */ (el("ckPlace"));
  if (place) place.addEventListener("change", () => void send({ place: place.value }));
  const hide = /** @type {HTMLInputElement | null} */ (el("ckHideFocus"));
  if (hide) hide.addEventListener("change", () => void send({ hideFocus: hide.checked }));
  const light = /** @type {HTMLInputElement | null} */ (el("ckGameLight"));
  if (light) light.addEventListener("change", () => void send({ gameLight: light.checked }));
  const behind = /** @type {HTMLInputElement | null} */ (el("ckBehind"));
  if (behind) behind.addEventListener("change", () => void send({ slot: picked, behind: behind.checked }));
  const surface = /** @type {HTMLSelectElement | null} */ (el("ckSurface"));
  if (surface)
    surface.addEventListener("change", () => {
      // between the cockpit and the screen: from the one's own spot, a place on the other is none here
      const was = { ...current?.slots[picked - 1], ...current?.lent?.[picked - 1] }.surface;
      const to = surface.value;
      const spot = to === "screen" ? screenSpot(picked) : was === "screen" ? cockpitSpot(picked) : {};
      void send({ slot: picked, ...spot, surface: to });
    });
  const reset = el("ckPosReset");
  if (reset)
    reset.addEventListener("click", function () {
      const k = picked;
      const at = { ...current?.slots[k - 1], ...current?.lent?.[k - 1] };
      void send({ slot: k, ...(current?.where === "scanner" ? SCANNER_POSITION : at.surface === "screen" ? screenSpot(k) : cockpitSpot(k)) });
    });
}
