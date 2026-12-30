// @ts-check
/*
  Settings, Game: what EDEXO changes in the game itself, in one dialog. This module opens it, sets the graphics beyond the
  game's own menu (the size of a high-resolution shot in the Screenshots dialog), and lists the copies of the game's
  settings (server/gameSettings.ts). The HUD colour is gameHudColour.js's, the DLL's switches are hudDllInstall.js's and
  the scanner's is hudCockpitTab.js's; all are asked again when the dialog opens.
*/
import { sendJson } from "../http";
import { refresh as refreshColour } from "./gameHudColour.js";
import { load as loadCockpit } from "./hudCockpitTab.js";
import { refresh as refreshDll } from "./hudDllInstall.js";

/** @typedef {"Bindings" | "Graphics" | "Player" | "Audio"} Folder */
/** @typedef {{ id: string, at: string, differs: Folder[] }} Copy */
/** @typedef {import("../../shared/gameTweaks").GameTweaks} Tweaks */
/** @typedef {"off" | "in" | "waiting" | "missing"} Closed */
/** @typedef {{ ok?: boolean, message?: string, tweaks: Tweaks, found: boolean, running: boolean | null, preset: string | null, draw: Closed, drawProblem: string | null, shots: Closed, shotsProblem: string | null, nextStart: boolean, kept: string[], copies: Copy[] }} Status */

/** @type {Record<Folder, string>} */
const FOLDERS = { Bindings: "Key binds", Graphics: "Graphics", Player: "Gameplay", Audio: "Audio" };

/** @param {string} id */
const el = (id) => document.getElementById(id);
/** @param {string} id */
const select = (id) => /** @type {HTMLSelectElement | null} */ (el(id));

/** The switches with a tick, by their part of the choices. @type {{ [id: string]: "lessGlare" | "noFlares" | "noStreaks" }} */
const TICKS = { gameGlare: "lessGlare", gameFlares: "noFlares", gameStreaks: "noStreaks" };

/** While something waits for the game to close, the dialog looks again now and then. */
let again = 0;

/**
 * What a value waits for that goes in while the game is closed; "" when it does not.
 * @param {Status} s @param {string} what @param {Closed} state @param {string | null} problem
 */
function waits(s, what, state, problem) {
  if (state !== "waiting") return "";
  if (s.running) return `${what} changes when you close the game, and shows from its next start.`;
  return s.running === null ? `${what} waits: EDEXO cannot tell whether the game is closed.` : `${what} is not in the game's file yet. ${problem ?? ""}`.trim();
}

/** Under the size of a high-resolution shot. @param {Status} s */
const shotsNote = (s) =>
  !s.found
    ? "The game's settings folder was not found: start the game once on this PC."
    : s.shots === "missing"
      ? "Needs the game's Settings.xml: apply its graphics menu once."
      : waits(s, "The size", s.shots, s.shotsProblem);

/** @param {Status} s @returns {string[]} */
function notes(s) {
  if (!s.found) return ["The game's settings folder was not found: start the game once on this PC."];
  /** @type {string[]} */
  const lines = [];
  const { drawDistance } = s.tweaks;
  const draw = waits(s, "The draw distance", s.draw, s.drawProblem);
  if (drawDistance && s.preset && s.preset !== "Custom")
    lines.push(`The game is on its "${s.preset}" preset, which has a draw distance of its own: choose Custom in its graphics menu.`);
  if (draw) lines.push(draw);
  if (s.draw === "missing") lines.push("The draw distance needs the Custom preset: change one setting in the game's graphics menu and apply it, once.");
  if (s.nextStart) lines.push("The rest of what you changed here shows at the game's next start.");
  if (s.kept.length)
    lines.push(`Values of your own in GraphicsConfigurationOverride.xml stay as they are: ${s.kept.map((k) => k.replaceAll("/", " ")).join(", ")}.`);
  return lines;
}

/** @param {string} at */
const when = (at) => new Date(at).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** @param {string} text */
function sayCopy(text) {
  const m = el("gameCopyMsg");
  if (m) m.textContent = text;
}

/** One folder of a copy, put back on the second click. @param {Copy} c @param {Folder} f */
function backButton(c, f) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "btn-mini";
  b.textContent = FOLDERS[f];
  b.title = `Put the ${FOLDERS[f].toLowerCase()} of this copy back. How they are now is copied first.`;
  let sure = 0;
  b.addEventListener("click", async () => {
    if (!sure) {
      b.textContent = "Put back?";
      sure = window.setTimeout(() => {
        sure = 0;
        b.textContent = FOLDERS[f];
      }, 4_000);
      return;
    }
    clearTimeout(sure);
    b.disabled = true;
    await act("/api/game-settings/put-back", { id: c.id, folder: f });
    b.disabled = false; // still there when nothing was put back
    b.textContent = FOLDERS[f];
    sure = 0;
    if (f === "Graphics") void refreshColour();
  });
  return b;
}

/** @param {Copy[]} copies */
function renderCopies(copies) {
  const list = el("gameCopies");
  if (!list) return;
  list.replaceChildren(
    ...copies.map((c) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = when(c.at);
      const meta = document.createElement("em");
      meta.textContent = c.differs.length ? "Different now. Put back:" : "The same as now";
      const acts = document.createElement("span");
      acts.className = "backup-actions";
      acts.append(...c.differs.map((f) => backButton(c, f)));
      li.append(name, acts, meta);
      return li;
    }),
  );
  if (!copies.length) {
    const li = document.createElement("li");
    li.textContent = "No copy yet.";
    list.append(li);
  }
}

const inShots = () => !!el("screenshotsModal")?.classList.contains("on");

/** @param {Status | null} s @param {string} [failed] why a change was not made */
function render(s, failed = "") {
  const note = el("gameNote");
  const draw = select("gameDraw");
  const sky = select("gameSky");
  const planets = select("gamePlanets");
  const shots = select("gameShots");
  const ticks = Object.entries(TICKS).map(([id, key]) => ({ box: /** @type {HTMLInputElement | null} */ (el(id)), key }));
  for (const x of [draw, sky, planets, shots, ...ticks.map((t) => t.box)]) if (x) x.disabled = !s?.found;
  const shotsSay = el("gameShotsNote");
  if (shotsSay) {
    shotsSay.textContent = s ? shotsNote(s) || (failed && inShots() ? failed : "") : "";
    shotsSay.hidden = !shotsSay.textContent;
  }
  const shotsRow = el("gameShotsRow");
  if (shotsRow) shotsRow.hidden = !s; // on a phone: the game is not there
  if (!s) {
    if (note) note.textContent = "Set from the EDEXO app on the PC the game runs on.";
    return;
  }
  if (draw) draw.value = s.tweaks.drawDistance ? String(s.tweaks.drawDistance) : "";
  if (sky) sky.value = s.tweaks.sky;
  if (planets) planets.value = s.tweaks.planets;
  if (shots) shots.value = s.tweaks.shotScale ? String(s.tweaks.shotScale) : "";
  for (const { box, key } of ticks) if (box) box.checked = s.tweaks[key];
  if (note) note.textContent = failed || notes(s).join(" ");
  renderCopies(s.copies);
  clearTimeout(again);
  if ((s.draw === "waiting" || s.shots === "waiting") && s.running && (el("gameModal")?.classList.contains("on") || inShots())) again = window.setTimeout(() => void load(), 5_000);
}

async function load() {
  /** @type {Status | null} */
  let s = null;
  try {
    const r = await fetch("/api/game-settings");
    s = r.ok ? await r.json() : null;
  } catch (e) {
    s = null;
  }
  render(s);
}

/** @param {string} path @param {object} [body] */
async function act(path, body = {}) {
  try {
    const r = await sendJson(path, body);
    const s = /** @type {Status} */ (await r.json());
    if (!s.tweaks) return sayCopy(s.message ?? "That did not work.");
    render(s);
    sayCopy(s.message ?? "");
  } catch (e) {
    sayCopy("EDEXO's server did not answer; nothing was changed.");
  }
}

/** @param {{ [part: string]: string | number | boolean | null }} change */
async function set(change) {
  try {
    const r = await sendJson("/api/game-settings", change);
    const s = /** @type {Status} */ (await r.json());
    if (s.tweaks) return render(s, s.ok === false ? s.message : "");
    const note = el("gameNote");
    if (note) note.textContent = s.message ?? "That could not be changed.";
  } catch (e) {
    for (const note of [el("gameNote"), el("gameShotsNote")]) {
      if (!note) continue;
      note.textContent = "EDEXO's server did not answer; nothing was changed.";
      note.hidden = false;
    }
  }
}

export function start() {
  const button = el("btnGame");
  const dialog = el("gameModal");
  if (!button || !dialog) return;
  const show = (/** @type {boolean} */ on) => {
    dialog.classList.toggle("on", on);
    if (!on) return void clearTimeout(again);
    sayCopy("");
    void load();
    void refreshColour();
    void refreshDll();
    void loadCockpit();
  };
  button.addEventListener("click", () => show(true));
  // The size of a high-resolution shot is in the Screenshots dialog.
  el("btnScreenshots")?.addEventListener("click", () => void load());
  el("gameClose")?.addEventListener("click", () => show(false));
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) show(false);
  });
  const draw = select("gameDraw");
  draw?.addEventListener("change", () => void set({ drawDistance: draw.value ? Number(draw.value) : null }));
  const sky = select("gameSky");
  sky?.addEventListener("change", () => void set({ sky: sky.value }));
  const planets = select("gamePlanets");
  planets?.addEventListener("change", () => void set({ planets: planets.value }));
  const shots = select("gameShots");
  shots?.addEventListener("change", () => void set({ shotScale: shots.value ? Number(shots.value) : null }));
  for (const [id, key] of Object.entries(TICKS)) {
    const box = /** @type {HTMLInputElement | null} */ (el(id));
    box?.addEventListener("change", () => void set({ [key]: box.checked }));
  }
  el("gameCopyNow")?.addEventListener("click", () => void act("/api/game-settings/copy"));
  el("gameCopyOpen")?.addEventListener("click", () => void sendJson("/api/game-settings/open", {}).catch(() => sayCopy("The folder could not be opened.")));
  // Where the DLL is installed: the Overlay's cockpit tab.
  el("gameDllInstall")?.addEventListener("click", () => {
    show(false);
    el("settingsClose")?.click();
    el("btnOverlayMenu")?.click();
    el("ovTabD3d")?.click();
  });
}
