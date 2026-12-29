// @ts-check
/*
  The d3d11 (cockpit) HUD's own Look (owner 2026-12-15: "the electron controls are also affecting all of the d3d11
  panels"): one set for every HUD slot, apart from the window HUD's Look. Kept here (localStorage) and handed to
  Electron (setCockpitHud { look }), which hands it to each slot's page (hudCockpit.cjs, theme.ts serverPref). The first
  time, it starts from the window HUD's look; "Same as the HUD over the game" copies it again.
*/
import { PRESETS, schemeColours } from "../hud/presets";
import { GAME_THEME, GAME_THEME_LABEL } from "../../shared/appThemes";
import { sanitizeHudPrefs } from "../../shared/hudPrefsSanitize";
import { askGameColour } from "../gameColour";
import { apiUrl } from "./network.js";
import { hudPrefsNow } from "./hudSettings.js";

const LS_LOOK = "edexoCockpitLook";
const SEND_MS = 150;
const DETAIL_DEFAULT = 2; // owner 2026-12-18: "best at 2.0" (hudCockpit.cjs DETAIL_DEFAULT)
const DETAILS = [1, 1.25, 1.5, 2];

/** @param {string} where @param {unknown} e */
function caught(where, e) {
  console.warn("[cockpit look] " + where, e);
}
const el = (/** @type {string} */ id) => document.getElementById(id);

/**
 * @typedef {{ theme: { preset?: string, accent?: string, text?: string }, opacity: number,
 *   compact: boolean, caps: boolean, hudType: string, credit: string, detail: number }} Look
 */

/** The window HUD's look, in the same shape. @returns {Look} */
function fromElectron() {
  const p = /** @type {Record<string, unknown>} */ (hudPrefsNow());
  const theme = p.theme && typeof p.theme === "object" ? /** @type {Look["theme"]} */ ({ ...p.theme }) : {};
  return {
    theme,
    opacity: typeof p.opacity === "number" ? p.opacity : 0.45,
    compact: p.compact === true,
    caps: p.caps !== false,
    hudType: typeof p.hudType === "string" ? p.hudType : "original",
    credit: typeof p.credit === "string" ? p.credit : "off",
    detail: DETAIL_DEFAULT, // the cockpit's own (hudCockpit.cjs DETAIL_DEFAULT)
  };
}

/** @returns {Look} */
export function readLook() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_LOOK) || "null");
    if (v && typeof v === "object") return { ...fromElectron(), caps: true, ...v }; // caps: on in a Look kept before there was one
  } catch (e) {
    caught("read " + LS_LOOK, e);
  }
  return fromElectron();
}

/** @param {Look} look */
function writeLook(look) {
  try {
    localStorage.setItem(LS_LOOK, JSON.stringify(look));
  } catch (e) {
    caught("save " + LS_LOOK, e);
  }
}

/** @type {ReturnType<typeof setTimeout> | null} */
let timer = null;
/** To Electron, a moment after the last change (a slider dragged). @param {Look} look */
function send(look) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    const ee = /** @type {any} */ (window).edexoElectron;
    if (!ee || typeof ee.setCockpitHud !== "function") return;
    Promise.resolve(ee.setCockpitHud({ look })).catch((/** @type {unknown} */ e) => caught("send", e));
  }, SEND_MS);
}

const pct = (/** @type {number} */ v) => Math.round(v * 100) + " %";

/** The controls as the Look says. @param {Look} look */
function render(look) {
  const type = /** @type {HTMLSelectElement | null} */ (el("ckLookType"));
  const preset = /** @type {HTMLSelectElement | null} */ (el("ckLookPreset"));
  const accent = /** @type {HTMLInputElement | null} */ (el("ckLookAccent"));
  const text = /** @type {HTMLInputElement | null} */ (el("ckLookText"));
  const detail = /** @type {HTMLSelectElement | null} */ (el("ckLookDetail"));
  const shade = /** @type {HTMLInputElement | null} */ (el("ckLookShade"));
  const compact = /** @type {HTMLInputElement | null} */ (el("ckLookCompact"));
  const caps = /** @type {HTMLInputElement | null} */ (el("ckLookCaps"));
  const credit = /** @type {HTMLSelectElement | null} */ (el("ckLookCredit"));
  const scheme = schemeColours(look.theme.preset);
  const name = look.theme.preset && (look.theme.preset === "custom" || scheme) ? look.theme.preset : "orange";
  if (type) type.value = look.hudType;
  if (preset) preset.value = name;
  if (accent) accent.value = (name === "custom" ? look.theme.accent : scheme && scheme.accent) || "#ff8a1f";
  if (text) text.value = look.theme.text || (scheme && scheme.text) || "#ffe6cf";
  if (detail) detail.value = String(look.detail ?? DETAIL_DEFAULT);
  if (shade) shade.value = String(Math.round(look.opacity * 100));
  if (compact) compact.checked = look.compact;
  if (caps) caps.checked = look.caps;
  if (credit) credit.value = look.credit;
  const ho = el("ckLookShadeOut");
  if (ho) ho.textContent = pct(look.opacity);
  const shadeRow = el("ckLookShadeRow");
  if (shadeRow) shadeRow.hidden = look.hudType === "elite"; // its background is the shadow
}

/** What is valid in a settings file's Look (hudSettingsFile.js). @param {any} v @returns {Partial<Look>} */
export function cleanLook(v) {
  const { theme, opacity, compact, caps, hudType, credit } = sanitizeHudPrefs(v) ?? {};
  const detail = v && DETAILS.includes(v.detail) ? v.detail : undefined;
  const all = { theme, opacity, compact, caps, hudType, credit, detail };
  return Object.fromEntries(Object.entries(all).filter(([, x]) => x !== undefined));
}

/** A change to the Look: kept, shown and sent. Set at start. @type {(change: (l: Look) => Look) => void} */
let update = () => {};
/** @param {Partial<Look>} l */
export const setLook = (l) => update((had) => ({ ...had, ...l }));

export function start() {
  const preset = /** @type {HTMLSelectElement | null} */ (el("ckLookPreset"));
  if (!preset) return;
  for (const name of Object.keys(PRESETS)) {
    const o = document.createElement("option");
    o.value = name;
    o.textContent = name.charAt(0).toUpperCase() + name.slice(1);
    preset.appendChild(o);
  }
  for (const [value, label] of [[GAME_THEME, GAME_THEME_LABEL], ["custom", "Custom accent"]]) {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    preset.appendChild(o);
  }

  let look = readLook();
  render(look);
  send(look); // Electron keeps no copy of its own: it gets the Look at every start
  void askGameColour(apiUrl("/api/game-colour")).then(() => render(look));

  update = (change) => {
    look = change(look);
    writeLook(look);
    render(look);
    send(look);
    window.dispatchEvent(new Event("edexo:cockpit-look")); // the d3d11 tab's angle hint
  };
  const on = (/** @type {string} */ id, /** @type {string} */ ev, /** @type {(t: any) => void} */ fn) => {
    const c = el(id);
    if (c) c.addEventListener(ev, () => fn(c));
  };
  on("ckLookType", "change", (c) => update((l) => ({ ...l, hudType: c.value })));
  on("ckLookPreset", "change", (c) =>
    update((l) => ({ ...l, theme: { ...l.theme, preset: c.value, ...(c.value === "custom" ? { accent: l.theme.accent || "#ff8a1f" } : {}) } })),
  );
  on("ckLookAccent", "input", (c) => update((l) => ({ ...l, theme: { ...l.theme, preset: "custom", accent: c.value } })));
  on("ckLookText", "input", (c) => update((l) => ({ ...l, theme: { ...l.theme, text: c.value } })));
  on("ckLookTextReset", "click", () =>
    update((l) => {
      const { text: _t, ...rest } = l.theme;
      return { ...l, theme: rest };
    }),
  );
  on("ckLookDetail", "change", (c) => update((l) => ({ ...l, detail: Number(c.value) })));
  on("ckLookShade", "input", (c) => update((l) => ({ ...l, opacity: Number(c.value) / 100 })));
  on("ckLookCompact", "change", (c) => update((l) => ({ ...l, compact: !!c.checked })));
  on("ckLookCaps", "change", (c) => update((l) => ({ ...l, caps: !!c.checked })));
  on("ckLookCredit", "change", (c) => update((l) => ({ ...l, credit: c.value })));
  // the window HUD's look; the Detail is the cockpit's own and stays
  on("ckLookCopy", "click", () => update((l) => ({ ...fromElectron(), detail: l.detail })));
}
