// @ts-check
/*
  HUD profiles: the settings of both HUDs under a name, and the profile each ship or vehicle takes by itself.

  One profile is always in use and every change to the HUDs is a change to it, so there is nothing to save. The others
  are kept here as they were when they were last in use. A ship without a profile of its own takes Default, which is
  always there. What the HUDs hold is what a settings file holds (hudSettingsFile.js), without the saved colour schemes:
  those are for every profile, and so is whether the HUDs are hidden.
*/
import { fileText, readFileText, settingsNow, useSettings } from "./hudSettingsFile.js";
import { onStatus } from "./status.js";

const LS_PROFILES = "edexoHudProfiles";
const DEFAULT = "default";
const NAME_MAX = 32;

/** @typedef {import("./hudSettingsFile.js").HudSettings} HudSettings */
/** @typedef {import("../../shared/hudVessels").HudVesselsDTO} Vessels */
/** @typedef {{ id: string, name: string, settings: HudSettings | null }} Profile  settings: null until it was first left */
/**
 * @typedef {{ active: string, profiles: Profile[], ships: Record<string, string>, last: string | null, half: boolean }} Store
 *   ships: a ship's or vehicle's key to its profile's id; last: the one they were in; half: the change to `active` was
 *   begun and not finished (the app was closed in it), so what the HUDs show is not that profile's yet
 */

const el = (/** @type {string} */ id) => document.getElementById(id);
const input = (/** @type {string} */ id) => /** @type {HTMLInputElement} */ (el(id));
const select = (/** @type {string} */ id) => /** @type {HTMLSelectElement} */ (el(id));
const show = (/** @type {string} */ id, /** @type {boolean} */ on) => {
  const e = el(id);
  if (e) e.hidden = !on;
};
/** The same settings give the same text, whatever order their fields are in. @param {unknown} v */
const inOrder = (v) =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x,
  );

/** "All capitals" is newer than the first profiles: off in one kept without it, not as the profile before has it. @param {any} s */
const withCaps = (s) =>
  s && {
    ...s,
    ...(s.electron ? { electron: { ...s.electron, prefs: { caps: false, ...s.electron.prefs } } } : {}),
    ...(s.d3d11 ? { d3d11: { ...s.d3d11, look: { caps: false, ...s.d3d11.look } } } : {}),
  };

/** @returns {Store} */
function read() {
  /** @type {any} */
  let v = null;
  try {
    v = JSON.parse(localStorage.getItem(LS_PROFILES) || "null");
  } catch {
    /* not readable: as if there were none */
  }
  /** @type {Profile[]} */
  const profiles = (Array.isArray(v?.profiles) ? v.profiles : [])
    .filter((/** @type {any} */ p) => p && typeof p.id === "string" && typeof p.name === "string")
    .map((/** @type {any} */ p) => ({ id: p.id, name: p.name, settings: withCaps(p.settings) ?? null }));
  if (!profiles.some((p) => p.id === DEFAULT)) profiles.unshift({ id: DEFAULT, name: "Default", settings: null });
  const known = (/** @type {unknown} */ id) => profiles.some((p) => p.id === id);
  return {
    active: known(v?.active) ? v.active : DEFAULT,
    profiles,
    ships: Object.fromEntries(Object.entries(v?.ships ?? {}).filter(([, id]) => known(id))),
    last: typeof v?.last === "string" ? v.last : null,
    half: v?.half === true,
  };
}

let store = read();
/** What the server said last. @type {Vessels | null} */
let vessels = null;
/** The form is for a new profile, or for the name of the one in use. @type {"new" | "rename" | null} */
let form = null;

const write = () => localStorage.setItem(LS_PROFILES, JSON.stringify(store));
const byId = (/** @type {string} */ id) => /** @type {Profile} */ (store.profiles.find((p) => p.id === id) ?? store.profiles[0]);
const active = () => byId(store.active);
const ofShip = (/** @type {string} */ key) => store.ships[key] ?? DEFAULT;

function say(/** @type {string} */ text, bad = false) {
  const msg = el("hudProfMsg");
  if (!msg) return;
  msg.textContent = text;
  msg.hidden = !text;
  msg.className = bad ? "hud-warn" : "hud-hint";
}

/* ---- changing profile ------------------------------------------------------------------------------------------------ */

const restoring = async () => (await window.edexoElectron?.getHudOverlayState?.())?.restoring === true;
/** At the start the last run's windows come back one by one: until then "what is open" is not what they have open. */
async function windowsBack() {
  for (let i = 0; await restoring(); i++) {
    if (i === 50) throw new Error("The HUDs are still starting. Try again in a moment.");
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** The HUDs as they are now, kept as the profile in use. What could not be read stays as it was kept before. */
async function keepActive() {
  if (store.half) return;
  const now = JSON.parse(JSON.stringify(await settingsNow()));
  const p = active();
  p.settings = { electron: { ...p.settings?.electron, ...now.electron, schemes: [] }, d3d11: now.d3d11 ?? p.settings?.d3d11 };
}

/** The HUDs as the profile in use has them; what is the same already is left alone, so that nothing blinks. */
async function bringActive() {
  const want = active().settings;
  if (want) {
    const now = JSON.parse(JSON.stringify(await settingsNow()));
    /** @type {HudSettings} */
    const change = {};
    if (want.electron && inOrder(want.electron) !== inOrder({ ...now.electron, schemes: [] })) change.electron = want.electron;
    if (want.d3d11 && now.d3d11 && inOrder(want.d3d11) !== inOrder(now.d3d11)) change.d3d11 = want.d3d11;
    if (change.electron || change.d3d11) await useSettings(readFileText(fileText(change)), { quiet: true });
  }
  store.half = false;
  write();
  window.dispatchEvent(new Event("edexo:hud-profile"));
}

/** @param {string} id */
async function change(id) {
  if (id === store.active && !store.half) return;
  await keepActive();
  store.active = id;
  store.half = true;
  write(); // both are kept before the first setting changes: closed in the middle, the next start finishes it
  await bringActive();
}

/** One after the other: a change waits for the one before it. */
let queue = Promise.resolve();
/** @param {() => Promise<void>} task */
function inTurn(task) {
  queue = queue
    .then(task)
    .catch((e) => say(e instanceof Error ? e.message : String(e), true))
    .then(render);
  return queue;
}

/** A change of ship or vehicle since the last look. On foot there is none: the HUDs stay as they are. */
const boarded = () => (vessels?.now && vessels.now.key !== store.last ? vessels.now : null);
let following = false;
/** The profile of the ship or vehicle they got into, once per change: one picked by hand stays until the next. */
function follow() {
  if (following || (!store.half && !boarded())) return;
  following = true;
  void inTurn(async () => {
    try {
      if (await restoring()) return; // looked at again with the server's next word
      if (store.half) await bringActive();
      for (let v = boarded(); v; v = boarded()) {
        store.last = v.key;
        const id = ofShip(v.key);
        say("");
        if (id === store.active) write();
        else await change(id);
      }
    } finally {
      following = false;
    }
  });
}

/* ---- the profiles themselves ----------------------------------------------------------------------------------------- */

/** A name nobody has yet, or why not. @param {string} raw @param {string} [but] the profile being renamed */
function nameFrom(raw, but) {
  const name = raw.trim().slice(0, NAME_MAX);
  if (!name) throw new Error("Give the profile a name.");
  const same = store.profiles.find((p) => p.id !== but && p.name.toLowerCase() === name.toLowerCase());
  if (same) throw new Error(`There is a profile "${same.name}" already.`);
  return name;
}

/** @param {string} key @param {string} id */
function giveShip(key, id) {
  if (id === DEFAULT) delete store.ships[key];
  else store.ships[key] = id;
}

/** A copy of the one in use, and in use from now on. @param {string} raw @param {boolean} forShip */
async function create(raw, forShip) {
  const name = nameFrom(raw);
  await windowsBack();
  if (store.half) await bringActive();
  await keepActive();
  let n = 1;
  while (store.profiles.some((p) => p.id === "p" + n)) n++;
  const id = "p" + n;
  store.profiles.push({ id, name, settings: active().settings });
  store.active = id;
  const here = vessels?.now;
  if (here && forShip) giveShip(here.key, id);
  write();
  window.dispatchEvent(new Event("edexo:hud-profile"));
  say(`From now on your changes go into ${name} alone.`);
}

/** The one in use goes; its ships take Default. */
async function remove() {
  const gone = active();
  if (gone.id === DEFAULT) return;
  await windowsBack();
  for (const [key, id] of Object.entries(store.ships)) if (id === gone.id) delete store.ships[key];
  store.active = vessels?.now ? ofShip(vessels.now.key) : DEFAULT;
  store.profiles = store.profiles.filter((p) => p !== gone);
  store.half = true;
  write();
  await bringActive();
  say(`${gone.name} is deleted. ${active().name} is in use.`);
}

/* ---- in the Overlay dialog ------------------------------------------------------------------------------------------- */

/** @param {HTMLSelectElement} box @param {string} picked */
function fill(box, picked) {
  box.replaceChildren(...store.profiles.map((p) => new Option(p.name, p.id, false, p.id === picked)));
}

/** A row for a ship or vehicle: its name, and which profile it takes. @param {{ key: string, name: string }} v */
function shipRow(v) {
  const row = document.createElement("div");
  row.className = "hud-set-row";
  const label = document.createElement("label");
  const box = document.createElement("select");
  box.id = "hudProfShip-" + v.key;
  label.htmlFor = box.id;
  label.textContent = v.name;
  const here = vessels?.now?.key === v.key;
  if (here) {
    const mark = document.createElement("small");
    mark.textContent = "you are in it";
    label.append(" ", mark);
  }
  fill(box, ofShip(v.key));
  box.addEventListener("change", () => {
    const id = box.value;
    void inTurn(async () => {
      giveShip(v.key, id);
      write();
      if (vessels?.now?.key !== v.key) return;
      await windowsBack();
      await change(id);
    });
  });
  row.append(label, box);
  return row;
}

/** What the ship list shows now: drawn again only when it differs, so that an open select stays open. */
let drawn = "";
function renderShips() {
  const list = el("hudProfShips");
  if (!list) return;
  const now = inOrder([vessels, store.ships, store.profiles.map((p) => [p.id, p.name])]);
  if (now === drawn) return;
  drawn = now;
  const title = (/** @type {string} */ text) => Object.assign(document.createElement("h4"), { textContent: text, className: "ck-sections-title" });
  const part = (/** @type {string} */ text, /** @type {{ key: string, name: string }[]} */ all) => (all.length ? [title(text), ...all.map(shipRow)] : []);
  list.replaceChildren(...part("Ships", vessels?.ships ?? []), ...part("Vehicles", vessels?.vehicles ?? []));
}

function render() {
  if (!el("hudProfiles")) return;
  const p = active();
  const own = p.id !== DEFAULT;
  const more = store.profiles.length > 1;
  const here = vessels?.now ?? null;
  fill(select("hudProf"), p.id);
  show("hudProfOwn", own);
  show("hudProfHereRow", more && form !== "new");
  show("hudProfAlways", !!here);
  show("hudProfShipsFold", more && !!vessels);
  if (here) {
    const always = input("hudProfHere");
    always.checked = ofShip(here.key) === p.id;
    always.disabled = always.checked && !own; // Default is what a ship without one takes: nothing to untick
    /** @type {HTMLElement} */ (el("hudProfHereName")).textContent = here.name;
    /** @type {HTMLElement} */ (el("hudProfUseName")).textContent = here.name;
  }
  show("hudProfForm", form !== null);
  show("hudProfUseRow", form === "new" && !!here);
  const n = Object.keys(store.ships).length;
  /** @type {HTMLElement} */ (el("hudProfShipsOut")).textContent = n ? `${n} with ${n === 1 ? "its" : "their"} own` : "";
  renderShips();
}

/** @param {"new" | "rename" | null} what */
function openForm(what) {
  form = what;
  show("hudProfAsk", false);
  say("");
  if (what) {
    const here = vessels?.now?.name ?? "";
    const taken = store.profiles.some((p) => p.name.toLowerCase() === here.toLowerCase());
    input("hudProfName").value = what === "rename" ? active().name : taken ? "" : here;
    input("hudProfUse").checked = true;
    /** @type {HTMLElement} */ (el("hudProfOk")).textContent = what === "new" ? "Create" : "Rename";
  }
  render();
  if (what) input("hudProfName").select();
}

function submitForm() {
  const name = input("hudProfName").value;
  const forShip = input("hudProfUse").checked;
  const was = form;
  void inTurn(async () => {
    if (was === "new") await create(name, forShip);
    else if (was === "rename") {
      active().name = nameFrom(name, store.active);
      write();
      say("");
    } else return;
    form = null; // not after an error: the name is still there to be changed
  });
}

export function start() {
  // Without the app there are no HUDs of its own to have profiles for.
  if (!el("hudProfiles") || typeof window.edexoElectron?.setHudOverlay !== "function") return;
  store = read();
  show("hudProfiles", true);
  render();

  select("hudProf").addEventListener("change", () => {
    const id = select("hudProf").value;
    say("");
    void inTurn(async () => {
      await windowsBack();
      if (vessels?.now) store.last = vessels.now.key;
      await change(id);
    });
  });
  input("hudProfHere").addEventListener("change", () => {
    const here = vessels?.now;
    const on = input("hudProfHere").checked;
    void inTurn(async () => {
      if (!here) return;
      giveShip(here.key, on ? store.active : DEFAULT);
      write();
      say(on ? "" : `From the next time you get in, the ${here.name} takes Default.`);
    });
  });
  el("hudProfNew")?.addEventListener("click", () => openForm("new"));
  el("hudProfRename")?.addEventListener("click", () => openForm("rename"));
  el("hudProfCancel")?.addEventListener("click", () => openForm(null));
  el("hudProfOk")?.addEventListener("click", submitForm);
  input("hudProfName").addEventListener("keydown", (e) => {
    if (e.key === "Enter") submitForm();
    if (e.key === "Escape") openForm(null);
  });
  el("hudProfDelete")?.addEventListener("click", () => {
    openForm(null);
    const n = Object.values(store.ships).filter((id) => id === store.active).length;
    /** @type {HTMLElement} */ (el("hudProfAskText")).textContent =
      `Delete ${active().name}?` + (n ? ` ${n === 1 ? "The ship or vehicle that has it takes" : `The ${n} ships and vehicles that have it take`} Default.` : "");
    show("hudProfAsk", true);
  });
  el("hudProfKeep")?.addEventListener("click", () => show("hudProfAsk", false));
  el("hudProfGone")?.addEventListener("click", () => {
    show("hudProfAsk", false);
    void inTurn(remove);
  });

  onStatus((data) => {
    const v = /** @type {Vessels | null | undefined} */ (data.hudVessels);
    if (!v) return;
    const other = inOrder(v) !== inOrder(vessels);
    vessels = v;
    if (other) render();
    follow();
  });
}
