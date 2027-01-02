// @ts-check
/*
  The readers of the game's HUD in Overlay > Experimental. Which ones work goes by the HUD in use: with the cockpit HUD
  on, the one through EDEXO's DLL; with the HUD over the game, for which nobody needs the DLL, the two that look at the
  screen. Under the DLL's option, the numbers it reads beside the game's own file, asked for only while they can be seen.
*/
import { apiUrl } from "./network.js";

const ASK_MS = 400;

/** @typedef {import("../../shared/types").HudReadDTO} HudReadDTO */
/** @typedef {import("../../shared/types").HudNumbersDTO} HudNumbersDTO */

/** @param {number} n @param {number} decimals */
const fixed = (n, decimals) => n.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
/** @param {number} m */
const metres = (m) => (m >= 10000 ? fixed(m / 1000, 1) + " km" : fixed(m, 0) + " m");
/** @param {number} ls  Light seconds; what the game shows in Mm and km is said so. */
const far = (ls) => {
  const km = ls * 299792.458;
  return ls >= 0.1 ? fixed(ls, ls < 10 ? 2 : 0) + " ls" : km >= 1000 ? fixed(km / 1000, 1) + " Mm" : fixed(km, 1) + " km";
};

/** @type {[string, keyof HudNumbersDTO, (n: number) => string][]} */
export const HUD_READ_ROWS = [
  ["Pitch", "pitchDeg", (n) => fixed(n, 1) + "°"],
  ["Roll", "rollDeg", (n) => fixed(n, 1) + "°"],
  ["Heading", "headingDeg", (n) => fixed(n, 1) + "°"],
  ["Latitude", "latitude", (n) => fixed(n, 4)],
  ["Longitude", "longitude", (n) => fixed(n, 4)],
  ["Height", "altitudeM", metres],
  ["Gravity", "gravityG", (n) => fixed(n, 2) + " g"],
  ["Target", "distanceLs", far],
];

/** What the line above the numbers says. @param {HudReadDTO} r */
export function hudReadLine(r) {
  if (r.state === "waiting") return "Waiting for the game. It needs EDEXO's DLL (the cockpit HUD's) in its newest version, and the game started with it.";
  if (r.state === "busy") return "Another EDEXO on this PC reads the HUD. Close it, and this one goes on by itself.";
  if (r.state === "failed") return "Reading stopped. Switch this off and on to try again.";
  if (!r.perSecond) return "The game answers. Nothing to read now: the numbers are on the HUD in your ship or SRV, near a planet or with a target.";
  return "Read " + r.perSecond + " times in the last second" + (r.readMs != null ? ", " + Math.round(r.readMs) + " ms each." : ".");
}

let cockpitOn = false;
/** The cockpit HUD was switched on or off: whether that changes the readers in use. @param {boolean} on */
export function setCockpitInUse(on) {
  const changed = on !== cockpitOn;
  cockpitOn = on;
  if (changed) follow();
  return changed;
}
/** The HUD's settings as the app gets them: the readers of the other HUD are off. @param {Record<string, unknown>} prefs */
export const withReadersInUse = (prefs) => ({ ...prefs, ...(cockpitOn ? { pitchReader: false, distanceReader: false } : { dllReader: false }) });

let follow = () => {};
/** The option was set without a click: by a profile, a settings file. */
export const followHudReader = () => follow();

export function start() {
  const on = /** @type {HTMLInputElement | null} */ (document.getElementById("hudDllReader"));
  const box = document.getElementById("hudReadBox");
  const line = document.getElementById("hudReadState");
  const table = document.getElementById("hudReadTable");
  const rows = document.getElementById("hudReadRows");
  if (!on || !box || !line || !table || !rows) return;
  /** @type {HTMLElement[][]} */
  const cells = HUD_READ_ROWS.map(([name]) => {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = name;
    tr.append(th);
    const two = [0, 1].map(() => tr.appendChild(document.createElement("td")));
    rows.append(tr);
    return two;
  });
  let busy = false;
  const ask = async () => {
    box.hidden = !on.checked;
    if (!cockpitOn) {
      line.textContent = "Works with the cockpit HUD: switch it on above.";
      table.hidden = true;
      return;
    }
    // Folded in, in another tab or minimised: nobody looks.
    if (busy || !on.checked || document.hidden || !box.getClientRects().length) return;
    busy = true;
    try {
      const res = await fetch(apiUrl("/api/hud-read"));
      if (!res.ok) throw new Error(String(res.status));
      const r = /** @type {HudReadDTO} */ (await res.json());
      // The option goes to the server a moment after it is ticked.
      line.textContent = r.state === "off" ? "Starting." : hudReadLine(r);
      table.hidden = r.state !== "on";
      HUD_READ_ROWS.forEach(([, key, say], i) => {
        [r.dll, r.game].forEach((from, k) => {
          const v = from[key];
          const cell = cells[i]?.[k];
          if (cell) cell.textContent = v == null ? "–" : say(v);
        });
      });
    } catch {
      line.textContent = "EDEXO does not answer.";
      table.hidden = true;
    } finally {
      busy = false;
    }
  };
  /** @type {ReturnType<typeof setInterval> | undefined} */
  let timer;
  follow = () => {
    clearInterval(timer);
    if (on.checked && cockpitOn) timer = setInterval(() => void ask(), ASK_MS);
    void ask();
  };
  on.addEventListener("change", followHudReader);
  follow();
}
