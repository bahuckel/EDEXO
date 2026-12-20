// @ts-check
/*
  The game's own HUD colour (owner 2026-12-20: "Only replacing orange with red/blue/yellow/custom HEX color from a
  palette"; earlier: "changing our HUD color also changes the game's HUD ... when EDHM is installed ours get less
  priority"). A palette beside the HUD colours: the game's orange (off), red, blue, yellow, the same colour as EDEXO's
  HUD, or a hex of one's own. The server writes the game's GraphicsConfigurationOverride.xml (server/gameHudColour.ts);
  the game shows it from its next start. With EDHM active the palette is off and says why.
*/
import { PRESETS } from "../hud/presets";
import { GAME_HUD_PRESETS } from "../../shared/gameHudColour";

const LS = "edexoGameHudColour";
const ORANGE = "#fc6c04";

/** @typedef {"off" | "red" | "blue" | "yellow" | "follow" | "custom"} Mode */
/** @typedef {{ mode: Mode, hex: string }} Choice */
/** @typedef {{ ok?: boolean, message?: string, hex: string | null, own: boolean, edhm: string | null, pending: boolean, support: "default" | "undo" | "unsupported" }} Status */

/** @type {{ mode: Mode, label: string, title: string }[]} */
const SWATCHES = [
  { mode: "off", label: "Game's orange", title: "The game's own colours (and a colour your settings file had before EDEXO, put back)." },
  { mode: "red", label: "Red", title: "The HUD's orange drawn red." },
  { mode: "blue", label: "Blue", title: "The HUD's orange drawn blue. The game's setting moves every colour at once: the shields' blue turns orange-ish." },
  { mode: "yellow", label: "Yellow", title: "The HUD's orange drawn yellow." },
  { mode: "follow", label: "Same as this HUD", title: "The colour of EDEXO's HUD above; changes with it." },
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

/** EDEXO's HUD accent now (hudSettings.js's theme: a preset or a custom accent). */
function hudAccent() {
  try {
    const t = JSON.parse(localStorage.getItem("edexoHudTheme") || "{}") || {};
    if (t.preset === "custom" && isHex(t.accent)) return t.accent;
    const p = PRESETS[t.preset || "orange"];
    return p ? p.accent : PRESETS.orange.accent;
  } catch (e) {
    return PRESETS.orange.accent;
  }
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
    else if (s.hex && s.pending) lines.push("Shows from the next game start.");
    else if (s.hex) lines.push("Set in the game's settings file.");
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
    const colour = sw.mode === "off" ? ORANGE : sw.mode === "follow" ? hudAccent() : GAME_HUD_PRESETS[/** @type {"red" | "blue" | "yellow"} */ (sw.mode)];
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
    pick.value = c.hex;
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

/** @param {string | null} hex @returns {Promise<Status | null>} */
async function send(hex) {
  try {
    const r = await fetch("/api/game-hud-colour", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hex }) });
    return /** @type {Status} */ (await r.json());
  } catch (e) {
    return null;
  }
}

/** @param {Choice} c */
async function choose(c) {
  writeChoice(c);
  render();
  const s = await send(hexOf(c));
  if (s) status = s;
  render();
  showNote(s, s?.message);
}

async function refresh() {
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
  pick?.addEventListener("change", () => void choose({ mode: "custom", hex: pick.value.toLowerCase() }));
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
  // EDEXO's HUD colour changed (hudSettings.js writeTheme): the game's follows when "Same as this HUD" is on.
  window.addEventListener("edexo:hud-theme", () => {
    const c = readChoice();
    render();
    if (c.mode === "follow" && !status?.edhm) void choose(c);
  });
  void refresh();
}
