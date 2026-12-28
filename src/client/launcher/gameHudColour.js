// @ts-check
/*
  The game's own HUD colour, in Settings, Game: the game's orange (off), red, blue, yellow, the same colour as EDEXO's
  HUD, or one's own. The server writes it into the game's settings file and hands it to EDEXO's DLL
  (server/gameHudColour.ts): with the DLL in the running game it shows at once, also while a colour is being picked;
  without it, from the game's next start. With EDHM active the palette is off and says why.
*/
import { GAME_HUD_PRESETS } from "../../shared/gameHudColour";
import { sendJson } from "../http";
import { HUD_PRESETS, readTheme } from "./hudSettings.js";

const LS = "edexoGameHudColour";
const ORANGE = "#fc6c04";

/** @typedef {"off" | "red" | "blue" | "yellow" | "follow" | "custom"} Mode */
/** @typedef {{ mode: Mode, hex: string }} Choice */
/** @typedef {{ ok?: boolean, message?: string, hex: string | null, own: boolean, edhm: string | null, pending: boolean, live: boolean, support: "default" | "undo" | "unsupported" }} Status */

/** @type {{ mode: Mode, label: string, title: string }[]} */
const SWATCHES = [
  { mode: "off", label: "Game's orange", title: "The game's own colours (and a colour your settings file had before EDEXO, put back)." },
  { mode: "red", label: "Red", title: "The HUD's orange drawn red." },
  { mode: "blue", label: "Blue", title: "The HUD's orange drawn blue. The game's setting moves every colour at once: the shields' blue turns orange-ish." },
  { mode: "yellow", label: "Yellow", title: "The HUD's orange drawn yellow." },
  { mode: "follow", label: "Same as EDEXO's HUD", title: "The colour of EDEXO's own HUD (Overlay); changes with it." },
];

/** @param {string} id */
const el = (id) => document.getElementById(id);
const isHex = (/** @type {unknown} */ v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v);

/** @returns {Choice} */
function readChoice() {
  try {
    const v = JSON.parse(localStorage.getItem(LS) || "{}");
    const mode = ["off", "red", "blue", "yellow", "follow", "custom"].includes(v.mode) ? v.mode : "off";
    return { mode, hex: isHex(v.hex) ? v.hex : GAME_HUD_PRESETS.red };
  } catch (e) {
    return { mode: "off", hex: GAME_HUD_PRESETS.red };
  }
}

/** @param {Choice} c */
function writeChoice(c) {
  try {
    localStorage.setItem(LS, JSON.stringify(c));
  } catch (e) {
    /* storage off: kept for this session only */
  }
}

/** EDEXO's HUD accent now (hudSettings.js's theme: a preset or a custom accent). @returns {string} */
function hudAccent() {
  const t = readTheme();
  if (t.preset === "custom" && isHex(t.accent)) return t.accent;
  return HUD_PRESETS[t.preset || "orange"] ?? HUD_PRESETS.orange;
}

/** @param {Choice} c @returns {string | null} */
function hexOf(c) {
  if (c.mode === "off") return null;
  if (c.mode === "follow") return hudAccent();
  if (c.mode === "custom") return c.hex;
  return GAME_HUD_PRESETS[c.mode];
}

/** @type {Status | null} */
let status = null;

/** The DLL finds the game's colour within a second of the first one set: asked again then, for the note. */
let again = 0;

/*
  A colour on its way through the palette: in the running game at once, one at a time, the last one always. Nothing is
  kept by it; the palette closed without a choice, the one chosen before goes out again.
*/
/** @type {string | null} */
let trying = null;
let tryingNow = false;
/** The palette is open and moved about in: an answer that comes in meanwhile leaves its colour alone. */
let picking = false;
/** @param {Status | null} s @param {string} [message] */
function showNote(s, message) {
  const note = el("gameHudNote");
  if (!note) return;
  const c = readChoice();
  /** @type {string[]} */
  const lines = [];
  if (!s) lines.push("EDEXO's server did not answer; nothing was changed.");
  else if (s.edhm) lines.push(`EDHM is active (${s.edhm}): it colours the HUD, so EDEXO leaves the game's colour alone.`);
  else {
    if (message) lines.push(message);
    else if (s.hex) lines.push(s.live ? "The game shows it now." : s.pending ? "Shows from the next game start." : "Set in the game's settings file.");
    else if (s.pending) lines.push("The game's own colours come back at its next start.");
    if (s.own && c.mode === "off") lines.push("Your settings file has a HUD colour of its own: picking one here keeps it, and Game's orange puts it back.");
    if (s.hex && s.support === "unsupported") lines.push("EDEXO's pitch reader cannot read the HUD in this colour; pick another to keep it.");
  }
  note.textContent = lines.join(" ");
}

function render() {
  const box = el("gameHudSwatches");
  if (!box) return;
  const c = readChoice();
  const off = !!status?.edhm;
  box.innerHTML = "";
  for (const sw of SWATCHES) {
    const wrap = document.createElement("span");
    wrap.className = "hud-scheme";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "hud-swatch";
    b.title = sw.title;
    b.disabled = off;
    const colour = hexOf({ mode: sw.mode, hex: c.hex }) ?? ORANGE;
    b.style.background = sw.mode === "follow" ? `linear-gradient(135deg, ${colour} 58%, ${ORANGE} 58%)` : colour;
    b.setAttribute("role", "radio");
    b.setAttribute("aria-label", sw.label);
    b.setAttribute("aria-pressed", c.mode === sw.mode ? "true" : "false");
    b.addEventListener("click", () => void choose({ mode: sw.mode, hex: c.hex }));
    const label = document.createElement("span");
    label.textContent = sw.label;
    wrap.appendChild(b);
    wrap.appendChild(label);
    box.appendChild(wrap);
  }
  const pick = /** @type {HTMLInputElement | null} */ (el("gameHudHex"));
  const text = /** @type {HTMLInputElement | null} */ (el("gameHudHexText"));
  const use = /** @type {HTMLButtonElement | null} */ (el("gameHudHexUse"));
  if (pick) {
    if (!picking) pick.value = c.hex;
    pick.disabled = off;
  }
  if (text) {
    if (document.activeElement !== text) text.value = c.hex;
    text.disabled = off;
  }
  if (use) {
    use.disabled = off;
    use.setAttribute("aria-pressed", c.mode === "custom" ? "true" : "false");
  }
}

async function preview() {
  if (tryingNow) return;
  tryingNow = true;
  while (trying) {
    const hex = trying;
    trying = null;
    try {
      await sendJson("/api/game-hud-colour", { hex, preview: true });
    } catch (e) {
      trying = null;
    }
  }
  tryingNow = false;
}

/** @param {string | null} hex @returns {Promise<Status | null>} */
async function send(hex) {
  try {
    // The reply's JSON on a 400 too: its message says what was wrong.
    const r = await sendJson("/api/game-hud-colour", { hex });
    return /** @type {Status} */ (await r.json());
  } catch (e) {
    return null;
  }
}

/** @param {Choice} c */
async function choose(c) {
  writeChoice(c);
  render();
  trying = null;
  const s = await send(hexOf(c));
  if (s) status = s;
  render();
  showNote(s, s?.ok === false ? s.message : "");
  clearTimeout(again);
  if (s?.ok && !s.live) again = window.setTimeout(() => void refresh(), 1_500);
}

export async function refresh() {
  try {
    const r = await fetch("/api/game-hud-colour");
    status = /** @type {Status} */ (await r.json());
  } catch (e) {
    status = null;
  }
  render();
  // The colour picked and the file apart (EDEXO's HUD colour changed while the launcher was closed, or EDHM went):
  // written again, or taken out while EDHM is active.
  const c = readChoice();
  const want = hexOf(c);
  if (status && !status.edhm && want && status.hex !== want.toLowerCase()) return void choose(c);
  showNote(status);
}

export function start() {
  if (!el("gameHudSwatches")) return;
  const pick = /** @type {HTMLInputElement | null} */ (el("gameHudHex"));
  const text = /** @type {HTMLInputElement | null} */ (el("gameHudHexText"));
  const use = el("gameHudHexUse");
  pick?.addEventListener("input", () => {
    if (status?.edhm) return;
    trying = pick.value.toLowerCase();
    picking = true;
    void preview();
  });
  pick?.addEventListener("change", () => {
    picking = false;
    void choose({ mode: "custom", hex: pick.value.toLowerCase() });
  });
  pick?.addEventListener("blur", () => {
    if (!picking) return;
    picking = false;
    void choose(readChoice());
  });
  const fromText = () => {
    const v = (text?.value || "").trim();
    const hex = (v.startsWith("#") ? v : "#" + v).toLowerCase();
    if (!isHex(hex)) return void showNote(status, "Type a colour as #RRGGBB, for example #ff3b2f.");
    void choose({ mode: "custom", hex });
  };
  use?.addEventListener("click", fromText);
  text?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") fromText();
  });
  // EDEXO's HUD colour changed (hudSettings.js writeTheme): the game's follows when it is set to.
  window.addEventListener("edexo:hud-theme", () => {
    const c = readChoice();
    render();
    if (c.mode === "follow" && !status?.edhm) void choose(c);
  });
  void refresh();
}
