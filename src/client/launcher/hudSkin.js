// @ts-check
/*
  The d3d11 tab's "Game HUD skin" row (owner 2026-12-20, after the first test skins: "no way to change the style from
  launcher"). A style for the plates EDEXO's DLL draws behind the game's own panel text (made each frame from what
  the panel shows), how far they reach, and the dark halo under the text. The server writes skin.ini
  (server/hudSkin.ts); the DLL picks it up within a second.
*/

/** @typedef {"none" | "crimson" | "smoke" | "grid"} Style */
/** @typedef {{ ok?: boolean, message?: string, style: Style, shadow: number, reach: number }} Skin */

/** @param {string} id */
const el = (id) => document.getElementById(id);

/** @returns {{ style: HTMLSelectElement, reach: HTMLSelectElement, shadow: HTMLInputElement, out: HTMLElement | null, msg: HTMLElement | null } | null} */
function controls() {
  const style = /** @type {HTMLSelectElement | null} */ (el("hudSkinStyle"));
  const reach = /** @type {HTMLSelectElement | null} */ (el("hudSkinReach"));
  const shadow = /** @type {HTMLInputElement | null} */ (el("hudSkinShadow"));
  if (!style || !reach || !shadow) return null;
  return { style, reach, shadow, out: el("hudSkinShadowOut"), msg: el("hudSkinMsg") };
}

/** @param {string} text @param {boolean} bad */
function say(text, bad) {
  const m = el("hudSkinMsg");
  if (!m) return;
  m.textContent = text;
  m.hidden = !text;
  m.classList.toggle("hud-warn", bad);
}

/** @param {Skin} s */
function show(s) {
  const c = controls();
  if (!c) return;
  c.style.value = s.style;
  c.reach.value = String(s.reach);
  c.shadow.value = String(Math.round(s.shadow * 100));
  if (c.out) c.out.textContent = `${c.shadow.value} %`;
  c.reach.disabled = s.style === "none";
}

async function load() {
  try {
    const r = await fetch("/api/hud-skin");
    const s = /** @type {Skin} */ (await r.json());
    if (!r.ok || !s.ok) {
      say(s.message ?? "The skin is set from the EDEXO app on this PC.", false);
      return;
    }
    show(s);
  } catch {
    say("The skin is set from the EDEXO app on this PC.", false);
  }
}

let timer = 0;

async function save() {
  const c = controls();
  if (!c) return;
  const body = { style: c.style.value, reach: Number(c.reach.value), shadow: Number(c.shadow.value) / 100 };
  c.reach.disabled = body.style === "none";
  try {
    const r = await fetch("/api/hud-skin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const s = /** @type {Skin} */ (await r.json().catch(() => ({ ok: false })));
    say(s.ok ? "" : s.message ?? "The skin could not be saved.", !s.ok);
  } catch {
    say("The skin could not be saved.", true);
  }
}

export function start() {
  const c = controls();
  if (!c) return;
  c.style.addEventListener("change", () => void save());
  c.reach.addEventListener("change", () => void save());
  c.shadow.addEventListener("input", () => {
    if (c.out) c.out.textContent = `${c.shadow.value} %`;
    clearTimeout(timer);
    timer = window.setTimeout(() => void save(), 250);
  });
  void load();
}
