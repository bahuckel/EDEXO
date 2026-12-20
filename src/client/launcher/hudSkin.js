// @ts-check
/*
  The d3d11 tab's "Game HUD skin" row (owner 2026-12-20, after the first test skins: "no way to change the style from
  launcher"). A style for the plates EDEXO's DLL draws behind the game's own panel text (made each frame from what
  the panel shows), how far they reach, and the dark halo under the text. The server writes skin.ini
  (server/hudSkin.ts); the DLL picks it up within a second.
*/

import { cardsPlaced, withCardSlots } from "./cockpitCardSlots.js";

/** @typedef {"none" | "crimson" | "smoke" | "grid"} Style */
/** @typedef {"game" | "zorgon"} Interior */
/** @typedef {{ ok?: boolean, message?: string, interior: Interior, style: Style, shadow: number, reach: number }} Skin */

/** @param {string} id */
const el = (id) => document.getElementById(id);

/** @returns {{ interior: HTMLSelectElement, style: HTMLSelectElement, reach: HTMLSelectElement, shadow: HTMLInputElement, out: HTMLElement | null, msg: HTMLElement | null } | null} */
function controls() {
  const interior = /** @type {HTMLSelectElement | null} */ (el("hudInterior"));
  const style = /** @type {HTMLSelectElement | null} */ (el("hudSkinStyle"));
  const reach = /** @type {HTMLSelectElement | null} */ (el("hudSkinReach"));
  const shadow = /** @type {HTMLInputElement | null} */ (el("hudSkinShadow"));
  if (!interior || !style || !reach || !shadow) return null;
  return { interior, style, reach, shadow, out: el("hudSkinShadowOut"), msg: el("hudSkinMsg") };
}

/** @param {string} text @param {boolean} bad */
function say(text, bad) {
  const m = el("hudSkinMsg");
  if (!m) return;
  m.textContent = text;
  m.hidden = !text;
  m.classList.toggle("hud-warn", bad);
}

/** @returns {any} */
function bridge() {
  const ee = /** @type {any} */ (window).edexoElectron;
  return ee && typeof ee.getCockpitHud === "function" && typeof ee.setCockpitHud === "function" ? ee : null;
}

/** The "Put the cards in place" button: shown with a maker's interior while a card has no HUD slot yet. */
async function syncPlace() {
  const btn = el("hudCardsPlace");
  const c = controls();
  const ee = bridge();
  if (!btn || !c) return;
  if (!ee || c.interior.value === "game") {
    btn.hidden = true;
    return;
  }
  try {
    const st = await ee.getCockpitHud();
    btn.hidden = cardsPlaced(st?.slots ?? []);
  } catch {
    btn.hidden = true;
  }
}

async function placeCards() {
  const ee = bridge();
  if (!ee) return;
  try {
    const st = await ee.getCockpitHud();
    const r = await ee.setCockpitHud({ enabled: true, slotMode: true, slots: withCardSlots(st?.slots ?? []) });
    say(r && r.ok ? "The cards have a slot each now: fine-tune them in the HUD slots below." : (r && r.error) || "The cards could not be put in place.", !(r && r.ok));
  } catch {
    say("The cards could not be put in place.", true);
  }
  void syncPlace();
}

/** @param {Skin} s */
function show(s) {
  const c = controls();
  if (!c) return;
  c.interior.value = s.interior;
  c.style.value = s.style;
  c.reach.value = String(s.reach);
  c.shadow.value = String(Math.round(s.shadow * 100));
  if (c.out) c.out.textContent = `${c.shadow.value} %`;
  c.reach.disabled = s.style === "none";
  void syncPlace();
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
  const body = { interior: c.interior.value, style: c.style.value, reach: Number(c.reach.value), shadow: Number(c.shadow.value) / 100 };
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
  c.interior.addEventListener("change", () => {
    void save();
    void syncPlace();
  });
  el("hudCardsPlace")?.addEventListener("click", () => void placeCards());
  c.style.addEventListener("change", () => void save());
  c.reach.addEventListener("change", () => void save());
  c.shadow.addEventListener("input", () => {
    if (c.out) c.out.textContent = `${c.shadow.value} %`;
    clearTimeout(timer);
    timer = window.setTimeout(() => void save(), 250);
  });
  void load();
}
