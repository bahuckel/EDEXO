// @ts-check
/*
  The HUDs' settings to a file and from one (owner 2026-12-23): one file for the Electron HUD and the d3d11 HUD, and on
  import a tick for each. A file may come from another commander, so everything in it is checked and clamped; what it does
  not name stays as it is.

  Not in the file: the d3d11 settings file's path (it holds the Windows user's name), the game's own HUD colour (a file
  of the game's), the gas giant scanner and the system map fix (what the DLL does besides the HUD).
*/
import { sanitizeHudPrefs } from "../../shared/hudPrefsSanitize";
import { activeSections, hudMergeOn, hudPaths, inHudQueue, isHudPath, mergedOpen, sectionsLine, showHudSet } from "./hudOverlays.js";
import { MOST_SCHEMES, hudPrefsNow, loadHudSettingsIntoModal, readSchemes, setHudPrefs, writeSchemes } from "./hudSettings.js";
import { cleanLook, readLook, setLook } from "./hudCockpitLook.js";
import { flush as flushCockpitTab, load as loadCockpitTab } from "./hudCockpitTab.js";
import { saveJsonFile } from "./saveFile.js";

const KIND = "edexo-hud-settings";
const FILE_NAME = "EDEXO-HUD-settings.json";
/** Far more than a full file holds (about 6 KB). */
const MAX_BYTES = 1_000_000;

/** @typedef {{ name: string, accent: string, text: string }} Scheme */
/**
 * @typedef {{ prefs: import("../../shared/types").HudPrefsDTO, schemes: Scheme[], screenMarker?: boolean,
 *   radarRangeM?: number, merged: boolean, open: string[], layout: Record<string, unknown> }} ElectronPart
 * @typedef {{ look: Partial<import("./hudCockpitLook.js").Look>, hud: Record<string, unknown> }} D3dPart
 * @typedef {{ electron?: ElectronPart, d3d11?: D3dPart }} HudSettings
 */

const el = (/** @type {string} */ id) => document.getElementById(id);
const isObject = (/** @type {unknown} */ v) => !!v && typeof v === "object" && !Array.isArray(v);
/** Only the named fields, and only those there. @param {unknown} from @param {string[]} keys */
function pick(from, keys) {
  const o = /** @type {Record<string, unknown>} */ (isObject(from) ? from : {});
  return Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
}
/** hudWindows.cjs setHudLayout checks each. */
const layoutOf = (/** @type {unknown} */ v) => pick(v, ["corner", "order", "freeOn", "free", "freeEach", "hideUnfocused"]);
/** hudCockpit.cjs cleanCockpitSettings checks each. */
const d3dHudOf = (/** @type {unknown} */ v) => pick(v, ["enabled", "place", "colour", "slotMode", "hideFocus", "gameLight", "ownOrder", "slots"]);
const markerBox = () => /** @type {HTMLInputElement | null} */ (el("hudAim"));
const rangeBox = () => /** @type {HTMLInputElement | null} */ (el("radarRadiusM"));

/** Both HUDs' settings as they are now: not in the middle of a change to the windows. @returns {Promise<HudSettings>} */
export const settingsNow = () => inHudQueue(readNow);
/** @returns {Promise<HudSettings>} */
async function readNow() {
  const ee = window.edexoElectron;
  const { sections: _open, ...prefs } = hudPrefsNow();
  const open = await hudPaths();
  /** @type {HudSettings} */
  const out = {
    electron: {
      // a value never set is not in hudPrefsNow: its default, so that the file has them all
      prefs: { scale: 1, opacity: 0.45, ...prefs },
      schemes: readSchemes(),
      screenMarker: markerBox()?.checked === true,
      radarRangeM: Number(rangeBox()?.value) || undefined, // the server's; empty until it has answered
      merged: hudMergeOn() || mergedOpen(open), // what is open goes before what was chosen: as "separate" it would be closed
      open,
      layout: layoutOf(await ee?.getHudLayout?.()),
    },
  };
  await flushCockpitTab();
  const cockpit = await ee?.getCockpitHud?.();
  if (cockpit && !cockpit.unavailable) out.d3d11 = { look: readLook(), hud: d3dHudOf(cockpit) };
  return out;
}

/** @param {HudSettings} s */
export const fileText = (s) => JSON.stringify({ kind: KIND, version: 1, ...s }, null, 2) + "\n";

/** What a settings file holds, checked. Throws when it is none. @param {string} text @returns {HudSettings} */
export function readFileText(text) {
  /** @type {any} */
  let raw = null;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    /* no JSON: said below */
  }
  /** @type {HudSettings} */
  const out = {};
  if (isObject(raw) && raw.kind === KIND) {
    const e = raw.electron;
    if (isObject(e))
      out.electron = {
        prefs: sanitizeHudPrefs(e.prefs) ?? {},
        schemes: (Array.isArray(e.schemes) ? e.schemes : [])
          .filter((/** @type {any} */ s) => isObject(s) && typeof s.name === "string" && s.name.trim())
          .map((/** @type {Scheme} */ s) => ({ name: s.name.trim().slice(0, 24), accent: s.accent, text: s.text })),
        screenMarker: typeof e.screenMarker === "boolean" ? e.screenMarker : undefined,
        radarRangeM: Number.isFinite(e.radarRangeM) ? e.radarRangeM : undefined,
        merged: e.merged === true,
        open: (Array.isArray(e.open) ? e.open : []).filter(isHudPath),
        layout: layoutOf(e.layout),
      };
    const d = raw.d3d11;
    // A file from before the game's brightness could be taken has its own.
    if (isObject(d)) out.d3d11 = { look: cleanLook(d.look), hud: { gameLight: false, ...d3dHudOf(d.hud) } };
  }
  if (!out.electron && !out.d3d11) throw new Error("This is not an EDEXO HUD settings file.");
  return out;
}

/**
 * @param {ElectronPart} p
 * @param {How} how
 * @returns {Promise<number>} colour schemes of the file there was no room for
 */
async function useElectron(p, { back = false, quiet = false }) {
  const ee = window.edexoElectron;
  const names = new Set(p.schemes.map((s) => s.name.toLowerCase()));
  const schemes = back ? p.schemes : [...readSchemes().filter((s) => !names.has(s.name.toLowerCase())), ...p.schemes];
  writeSchemes(schemes);
  setHudPrefs(p.prefs);
  const marker = markerBox();
  if (marker && !marker.disabled && p.screenMarker !== undefined && marker.checked !== p.screenMarker) {
    marker.checked = p.screenMarker;
    marker.dispatchEvent(new Event("change"));
  }
  const range = rangeBox();
  if (range && p.radarRangeM !== undefined && range.value !== String(p.radarRangeM)) {
    range.value = String(p.radarRangeM);
    range.dispatchEvent(new Event("change")); // options.js: the server clamps and keeps it
  }
  if (Object.keys(p.layout).length) await ee?.setHudLayout?.(p.layout);
  await loadHudSettingsIntoModal(); // reads the card order too, which a merged panel opens with
  await showHudSet(p.merged, p.open, quiet);
  return Math.max(0, schemes.length - MOST_SCHEMES);
}

/** @param {D3dPart} p */
async function useD3d(p) {
  setLook(p.look);
  // With the Look as setLook has made it, which itself is sent a moment later: a page is not drawn in two steps.
  const r = await window.edexoElectron?.setCockpitHud?.({ ...p.hud, look: readLook() });
  if (!r || !r.ok) throw new Error((r && r.error) || "The cockpit HUD is set from the EDEXO app.");
  await loadCockpitTab();
}

/**
 * @typedef {{ back?: boolean, quiet?: boolean }} How  back: an Undo, the saved colours exactly as they were, none added;
 *   quiet: a profile that came with the ship (hudProfiles.js), hidden HUDs stay hidden
 */
/** @param {HudSettings} s @param {How} [how] @returns {Promise<number>} as useElectron */
export async function useSettings(s, how = {}) {
  const leftOut = s.electron ? await useElectron(s.electron, how) : 0;
  if (s.d3d11) await useD3d(s.d3d11);
  return leftOut;
}

export function start() {
  const save = el("hudFileExport");
  const input = /** @type {HTMLInputElement | null} */ (el("hudFileInput"));
  const ask = el("hudFileAsk");
  const what = el("hudFileWhat");
  const msg = el("hudFileMsg");
  const undo = el("hudFileUndo");
  const boxE = /** @type {HTMLInputElement | null} */ (el("hudFileElectron"));
  const boxD = /** @type {HTMLInputElement | null} */ (el("hudFileD3d"));
  const use = /** @type {HTMLButtonElement | null} */ (el("hudFileUse"));
  if (!save || !input || !ask || !what || !msg || !undo || !boxE || !boxD || !use) return;

  /** The file's settings, until used or cancelled. @type {HudSettings} */
  let read = {};
  /** What an import replaced. @type {HudSettings | null} */
  let before = null;

  const say = (/** @type {string} */ text, bad = false) => {
    msg.textContent = text;
    msg.hidden = !text;
    msg.className = bad ? "hud-warn" : "hud-hint";
    undo.hidden = !before;
  };
  /** One at a time, an error said. @param {() => Promise<void>} task */
  const run = async (task) => {
    use.disabled = true;
    try {
      await task();
    } catch (e) {
      say(e instanceof Error ? e.message : String(e), true);
    }
    use.disabled = !boxE.checked && !boxD.checked;
  };

  // Another profile in use: what an import replaced was the last one's.
  window.addEventListener("edexo:hud-profile", () => {
    if (!before) return;
    before = null;
    say("");
  });

  save.addEventListener("click", () =>
    run(async () => {
      const path = await saveJsonFile(FILE_NAME, fileText(await settingsNow()));
      if (path) say("Saved: " + path);
    }),
  );
  el("hudFileImport")?.addEventListener("click", () => input.click());
  input.addEventListener("change", () =>
    run(async () => {
      const file = input.files && input.files[0];
      input.value = ""; // the same file again is a change again
      if (!file) return;
      ask.hidden = true;
      if (file.size > MAX_BYTES) throw new Error("This is not an EDEXO HUD settings file.");
      read = readFileText(await file.text());
      const e = read.electron;
      const slots = read.d3d11 && read.d3d11.hud.slotMode === true && Array.isArray(read.d3d11.hud.slots) ? read.d3d11.hud.slots.length : 1;
      what.textContent = "From " + file.name + ":";
      for (const [box, there, text] of /** @type {[HTMLInputElement, boolean, string][]} */ ([
        [boxE, !!e, e ? sectionsLine(activeSections(e.open)) : "not in this file"],
        [boxD, !!read.d3d11, read.d3d11 ? (slots === 1 ? "1 HUD" : slots + " slots") : "not in this file"],
      ])) {
        box.checked = there;
        box.disabled = !there;
        const out = el(box.id + "Out");
        if (out) out.textContent = text;
      }
      ask.hidden = false;
      say("");
    }),
  );
  for (const box of [boxE, boxD]) box.addEventListener("change", () => (use.disabled = !boxE.checked && !boxD.checked));
  el("hudFileCancel")?.addEventListener("click", () => (ask.hidden = true));
  use.addEventListener("click", () =>
    run(async () => {
      ask.hidden = true;
      const now = await settingsNow();
      /** @type {HudSettings} */
      const wanted = {};
      before = {};
      if (boxE.checked) [wanted.electron, before.electron] = [read.electron, now.electron];
      if (boxD.checked) [wanted.d3d11, before.d3d11] = [read.d3d11, now.d3d11];
      const leftOut = await useSettings(wanted);
      say("Settings imported." + (leftOut ? ` There is room for ${MOST_SCHEMES} colour schemes: ${leftOut} of the file's were left out.` : ""));
    }),
  );
  undo.addEventListener("click", () =>
    run(async () => {
      if (!before) return;
      await useSettings(before, { back: true });
      before = null;
      say("Back to the settings before the import.");
    }),
  );
}
