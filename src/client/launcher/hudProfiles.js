// @ts-check
/*
  HUD profiles: the settings of both HUDs under a name, and the profile each ship or vehicle takes by itself.

  One profile is always in use and every change to the HUDs is a change to it, so there is nothing to save. The others
  are kept here as they were when they were last in use. Which one it is, the ship decides: another one, picked in the
  Overlay window to be seen and changed, is in use only until that window closes. A ship without a profile of its own
  takes Default, which is always there. What the HUDs hold is what a settings file holds (hudSettingsFile.js), without the saved colour schemes:
  those are for every profile, and so is whether the HUDs are hidden.

  On foot and in the two scanners nothing changes unless a profile is picked for it. One that is comes and goes with it:
  afterwards the HUDs are the ship's again.

  One is made for them, once: on foot the game has no cockpit panels, so "On foot" has the cockpit HUD's radar on the
  screen (makeFoot). It is a profile like any other, but for the HUD over the game: nobody asked for another one of that.
*/
import { ON_FOOT, SCREENS, SUITS } from "@shared/hudVessels";
import { FOOT_PANELS, FOOT_POSITION, load as loadCockpitTab, SCANNER_PANELS, SCANNER_POSITION, setUse } from "./hudCockpitTab.js";
import { fileText, readFileText, settingsNow, useSettings } from "./hudSettingsFile.js";
import { onStatus } from "./status.js";

const LS_PROFILES = "edexoHudProfiles";
const DEFAULT = "default";
const NAME_MAX = 32;
/** A part of a profile that cannot be set: tried again with the server's next words, so often, and at the next start. */
const MOST_TRIES = 3;
/** @type {("electron" | "d3d11")[]} */
const PARTS = ["electron", "d3d11"];

/** @typedef {import("./hudSettingsFile.js").HudSettings} HudSettings */
/** @typedef {import("../../shared/hudVessels").HudVesselsDTO} Vessels */
/** @typedef {import("../../shared/hudVessels").HudVessel} Vessel */
/**
 * @typedef {{ id: string, name: string, settings: HudSettings | null, foot?: boolean }} Profile
 *   settings: null until it was first left; foot: the one EDEXO made, without a HUD over the game of its own (settingsOf)
 */
/**
 * @typedef {{ key: string | null }} Before
 * @typedef {{ active: string, profiles: Profile[], ships: Record<string, string>, last: string | null, from: Before | null, half: typeof PARTS, over: string, footMade: boolean }} Store
 *   ships: a ship's, vehicle's, suit's or scanner's key to its profile's id; last: the one they were in; from: while
 *   that is a suit or a scanner, the ship they came from; half: the parts the change to
 *   `active` has not set yet (it failed, or the app was closed in it): what those HUDs show is not that profile's;
 *   over: the last one in use with a HUD over the game of its own; footMade: "On foot" was made, or is not needed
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

/** "All capitals" is newer than the first profiles: on in one kept without it, not as the profile before has it. @param {any} s */
const withCaps = (s) =>
  s && {
    ...s,
    ...(s.electron ? { electron: { ...s.electron, prefs: { caps: true, ...s.electron.prefs } } } : {}),
    ...(s.d3d11 ? { d3d11: { ...s.d3d11, look: { caps: true, ...s.d3d11.look } } } : {}),
  };

/**
 * The first of these that is there and has a HUD over the game of its own: what shows on foot too.
 * @param {Profile[]} profiles @param {unknown[]} ids
 */
const withOwnHud = (profiles, ids) => /** @type {string} */ (ids.find((id) => profiles.some((p) => p.id === id && !p.foot)) ?? DEFAULT);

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
    .map((/** @type {any} */ p) => ({ id: p.id, name: p.name, settings: withCaps(p.settings) ?? null, ...(p.foot === true ? { foot: true } : {}) }));
  if (!profiles.some((p) => p.id === DEFAULT)) profiles.unshift({ id: DEFAULT, name: "Default", settings: null });
  const known = (/** @type {unknown} */ id) => profiles.some((p) => p.id === id);
  const activeId = known(v?.active) ? v.active : DEFAULT;
  return {
    active: activeId,
    profiles,
    ships: Object.fromEntries(Object.entries(v?.ships ?? {}).filter(([, id]) => known(id))),
    last: typeof v?.last === "string" ? v.last : null,
    from: v?.from ? { key: typeof v.from.key === "string" ? v.from.key : null } : null,
    half: PARTS.filter((part) => v?.half === true || (Array.isArray(v?.half) && v.half.includes(part))),
    over: withOwnHud(profiles, [activeId, v?.over, v?.from?.id]), // not kept by a version before "On foot"
    footMade: v?.footMade === true,
  };
}

let store = read();
/** What the server said last. @type {Vessels | null} */
let vessels = null;
/** The form is for a new profile, or for the name of one. @type {"new" | "rename" | null} */
let form = null;
/** The profile that name, or the question to delete, is about: they may get into another ship before they answer. */
let about = DEFAULT;
/** How often what is `half` was tried again. */
let tries = 0;

const write = () => localStorage.setItem(LS_PROFILES, JSON.stringify(store));
const byId = (/** @type {string} */ id) => /** @type {Profile} */ (store.profiles.find((p) => p.id === id) ?? store.profiles[0]);
const active = () => byId(store.active);
/** A suit or a scanner: nothing changes there without a profile of its own. */
const isExtra = (/** @type {string | null} */ key) => /^(suit|screen)\b/.test(key ?? "");
const ofShip = (/** @type {string} */ key) => store.ships[key] ?? DEFAULT;
/** The most particular of what they are in: what "Always in the …" is about. */
const here = () => vessels?.screen ?? vessels?.now ?? vessels?.suit ?? null;
/** "in the Nomad", "on foot" @param {Vessel} v */
const whereText = (v) => (v.key === ON_FOOT.key ? "on foot" : `in the ${v.name}`);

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

/** The cockpit HUD switched on or off, in a copy. @param {HudSettings["d3d11"]} d @param {unknown} enabled */
const switched = (d, enabled) => d && { ...d, hud: { ...d.hud, enabled } };
/**
 * What a profile sets. "On foot" leaves what is over the game as the ship has it, and shows nothing in the cockpit's place
 * for who has the cockpit HUD off.
 * @param {Profile} p @returns {HudSettings | null}
 */
function settingsOf(p) {
  if (!p.foot) return p.settings;
  const ship = byId(store.over).settings;
  const own = p.settings?.d3d11;
  return { electron: ship?.electron, d3d11: ship?.d3d11?.hud.enabled === false ? switched(own, false) : own };
}

/** The HUDs as they are now, kept as the profile in use. What could not be read stays as it was kept before. */
async function keepActive() {
  const now = JSON.parse(JSON.stringify(await settingsNow()));
  const p = active();
  const was = settingsOf(p);
  const electron = store.half.includes("electron") ? was?.electron : { ...was?.electron, ...now.electron, schemes: [] };
  const d3d11 = (!store.half.includes("d3d11") && now.d3d11) || was?.d3d11;
  if (!p.foot) p.settings = { electron, d3d11 };
  else {
    const ship = byId(store.over);
    ship.settings = { ...ship.settings, electron };
    const off = ship.settings.d3d11?.hud.enabled === false && d3d11?.hud.enabled === false;
    p.settings = { d3d11: off ? switched(d3d11, p.settings?.d3d11?.hud.enabled) : d3d11 }; // off as the ship's is
  }
}

/** The cockpit HUD away while its slots change; it comes back once they are drawn as they stay. @param {boolean} hold */
async function outOfSight(hold) {
  const r = await window.edexoElectron?.setCockpitHud?.({ hold }).catch(() => null);
  if (r?.wait) await new Promise((done) => setTimeout(done, r.wait));
}

/** The HUDs as the profile in use has them; what is the same already is left alone, so that nothing blinks. */
async function bringActive() {
  const want = settingsOf(active());
  const now = JSON.parse(JSON.stringify(await settingsNow()));
  now.electron.schemes = [];
  // what cannot be read for a moment is set too: as "the same already" the last profile's would stay, and be kept as this one's
  const other = (/** @type {typeof PARTS[number]} */ part) => !!want?.[part] && (!now[part] || inOrder(want[part]) !== inOrder(now[part]));
  const inCockpit = store.half.includes("d3d11") && other("d3d11");
  /** @type {unknown} */
  let wrong = null;
  if (inCockpit) await outOfSight(true);
  // Before the slots are another profile's: what they are lent there is not for these. Out of sight, or they would be back
  // on the cockpit's panels for a moment.
  if (typeof toldScreen !== "number") await tell(0);
  for (const part of [...store.half]) {
    try {
      if (other(part)) await useSettings(readFileText(fileText({ [part]: want?.[part] })), { quiet: true });
      store.half = store.half.filter((x) => x !== part); // set: from here on it is theirs to change
    } catch (e) {
      wrong ??= e;
    }
  }
  if (inCockpit) await outOfSight(false);
  write();
  window.dispatchEvent(new Event("edexo:hud-profile"));
  if (wrong) throw wrong;
}

/** @param {string} id */
async function change(id) {
  if (id === store.active && !store.half.length) return;
  await keepActive();
  use(id);
  write(); // both are kept before the first setting changes: closed in the middle, the next start finishes it
  await bringActive();
}
/** In use from now on, and not set yet. @param {string} id @param {typeof PARTS} [parts] */
function use(id, parts = PARTS) {
  store.active = id;
  if (!active().foot) store.over = id;
  store.half = [...parts];
  tries = 0;
}

/** @typedef {number | "foot" | "suit"} Place */
/**
 * Where the cockpit HUD is, told to the app (electron/hudSlotPlaces.cjs slotsAt): the scanner whose own profile is in use,
 * by its `GuiFocus`, where the HUD shows though the game has a screen of its own in front; on foot, with a suit's own
 * profile ("suit") or without ("foot"). Undefined until it was told once: the app keeps running while the launcher loads
 * again for another commander, and may still have the last one's.
 * @type {Place | undefined}
 */
let toldScreen;
/** @returns {Place} */
function screenNow() {
  if (store.half.length) return 0;
  const scanner = SCREENS.find((s) => s.key === store.last);
  if (scanner) return scanner.focus;
  return !vessels?.suit || vessels.now ? 0 : /^suit\b/.test(store.last ?? "") ? "suit" : "foot";
}
/** @param {Place} place */
async function tell(place) {
  toldScreen = place;
  await window.edexoElectron?.setCockpitHud?.({ screen: place });
}
async function tellScreen() {
  const now = screenNow();
  if (now === toldScreen) return;
  await tell(now);
  await loadCockpitTab(); // the slots may show elsewhere
}

/** One after the other: a change waits for the one before it. */
let queue = Promise.resolve();
/** @param {() => Promise<void>} task */
function inTurn(task) {
  queue = queue
    .then(task)
    .finally(tellScreen)
    .catch((e) => say(e instanceof Error ? e.message : String(e), true))
    .then(render);
  return queue;
}

/** Where they are, and the profile that goes with it; null where the HUDs stay as they are. @returns {{ key: string, id: string } | null} */
function wanted() {
  const { screen, now, suit } = vessels ?? {};
  if (screen && store.ships[screen.key]) return { key: screen.key, id: store.ships[screen.key] };
  if (now) return { key: now.key, id: ofShip(now.key) };
  const id = suit && (store.ships[suit.key] ?? store.ships[ON_FOOT.key]);
  return suit && id ? { key: suit.key, id } : null;
}

/** The profile of the ship or vehicle they are in, or were in last. */
const ofLastShip = () => ofShip((vessels?.now ?? store.from ?? { key: store.last }).key ?? "");
/** The profile that goes with where they are. */
const theirs = () => wanted()?.id ?? ofLastShip();
const windowOpen = () => el("overlayPickModal")?.classList.contains("on") === true;
/** Another one than theirs is in use, and the window it was picked in is closed. */
const strayed = () => !!vessels && !windowOpen() && store.active !== theirs();

/** What changed since the last look: the profile to take now, and what to remember; null: nothing did. */
function moved() {
  const to = wanted();
  if (to && isExtra(to.key)) return to.key === store.last ? null : { last: to.key, id: to.id, from: store.from ?? { key: store.last } };
  const from = store.from;
  if (from && (!to || to.key === from.key)) return { last: from.key, id: ofShip(from.key ?? ""), from: null };
  return to && to.key !== store.last ? { last: to.key, id: to.id, from: null } : null;
}
/** Remembers where they are now. @returns {string | null} the profile that goes with it, null when they were there already */
function arrive() {
  const m = moved();
  if (!m) return null;
  store.last = m.last;
  store.from = m.from;
  return m.id;
}
const tryAgain = () => store.half.length > 0 && tries < MOST_TRIES;
let following = false;
/** The profile of what they got into, once per change: one picked in the open window stays until the next, or until it closes. */
function follow() {
  if (following || (!tryAgain() && !moved() && !strayed())) return;
  following = true;
  void inTurn(async () => {
    try {
      if (await restoring()) return; // looked at again with the server's next word
      if (tryAgain() && !moved()) {
        tries++;
        await bringActive();
        say("");
      }
      for (let id = arrive(); id; id = arrive()) {
        say("");
        if (id === store.active && !store.half.length) write();
        else await change(id);
      }
      if (strayed()) {
        say("");
        await change(theirs());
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

/** @param {string} key @param {string} id  "": none, for a suit or a scanner */
function giveShip(key, id) {
  if (!id || (id === DEFAULT && !isExtra(key))) delete store.ships[key];
  else store.ships[key] = id;
}

/** @param {Profile} p */
const slotsOf = (p) => /** @type {Partial<CockpitHudSlot>[]} */ (p.settings?.d3d11?.hud.slots ?? []);
const isSuit = (/** @type {string} */ key) => key.startsWith("suit");
/** The cockpit HUD is on, and none of its slots is on something that is there on foot, or in a scanner. @param {Profile} p @param {string} key */
const goneThere = (p, key) => p.settings?.d3d11?.hud.enabled === true && !slotsOf(p).some((s) => (isSuit(key) ? FOOT_PANELS : SCANNER_PANELS).includes(s.surface ?? ""));
/** Whether nothing else has it: only suits, or only scanners. @param {string} id @param {boolean} suits */
const forThese = (id, suits) => id !== DEFAULT && !Object.entries(store.ships).some(([key, its]) => its === id && !(suits ? isSuit(key) : key.startsWith("screen:")));
/** What gives a suit its profile: the one for any suit, where it has none of its own. @param {Vessel} v @returns {Readonly<Vessel>} */
const giverOf = (v) => (isSuit(v.key) && !store.ships[v.key] && store.ships[ON_FOOT.key] ? ON_FOOT : v);
/** What to say of a profile given to a suit or a scanner in which its cockpit HUD has no place of its own. @param {Vessel} v @param {string} id */
async function placeHint(v, id) {
  if (!isExtra(v.key) || !id) return "";
  if (id === store.active && !store.half.length) {
    await windowsBack();
    await keepActive(); // what is kept of the one in use may be older than it is
  }
  const p = byId(id);
  if (!goneThere(p, v.key)) return "";
  const alone = forThese(id, isSuit(v.key));
  if (isSuit(v.key))
    return (
      `On foot there are no game panels to hang it on, so the cockpit HUD of ${p.name} shows at the edge of the screen there. ` +
      (alone ? "Move it while you are on foot, and it stays where you put it." : "To choose the place yourself, give On foot a profile of its own.")
    );
  return (
    `The ${v.name} has only the game's Comms and Info panels, so the cockpit HUD of ${p.name} shows under Comms there. ` +
    (alone ? "Move it while you are in the scanner, and it stays where you put it." : "To choose the place yourself, give the scanner a profile of its own.")
  );
}
/** The cockpit HUD in a copy that shows there: one slot, in a scanner with the plants, on foot with the radar. @param {NonNullable<HudSettings["d3d11"]>} d @param {boolean} foot */
function oneSlot(d, foot) {
  const [first] = /** @type {Record<string, unknown>[]} */ (d.hud.slots ?? []);
  const slot = { ...first, ...(foot ? FOOT_POSITION : SCANNER_POSITION), hidden: false, sections: [foot ? "distance" : "candidates"] };
  return { ...d, hud: { ...d.hud, place: "panel", slotMode: true, ownOrder: true, slots: [slot] } };
}

/** An id nobody has. */
function newId() {
  let n = 1;
  while (store.profiles.some((p) => p.id === "p" + n)) n++;
  return "p" + n;
}
/** "On foot", once, for who has the cockpit HUD on and nothing picked for a suit. */
async function makeFoot() {
  if (store.footMade || store.half.length) return;
  if (!Object.keys(store.ships).some(isSuit)) {
    const cockpit = await window.edexoElectron?.getCockpitHud?.();
    if (!cockpit?.enabled) return; // looked at again with their next change of ship
    await windowsBack();
    const { d3d11 } = JSON.parse(JSON.stringify(await settingsNow()));
    if (!d3d11) return;
    const taken = store.profiles.some((p) => p.name.toLowerCase() === ON_FOOT.name.toLowerCase());
    const id = newId();
    store.profiles.push({ id, name: taken ? `${ON_FOOT.name} (radar)` : ON_FOOT.name, foot: true, settings: { d3d11: oneSlot(d3d11, true) } });
    store.ships[ON_FOOT.key] = id;
  }
  store.footMade = true;
  write();
}

/** A copy of the one in use, and in use from now on. @param {string} raw @param {boolean} forShip */
async function create(raw, forShip) {
  const name = nameFrom(raw);
  await windowsBack();
  if (store.half.length) await bringActive();
  await keepActive();
  const id = newId();
  const p = { id, name, settings: settingsOf(active()) };
  store.profiles.push(p);
  const at = here();
  if (at && forShip) giveShip(at.key, id);
  arrive(); // before the new one is in use: what was is what they come back to
  const d = p.settings?.d3d11;
  const other = !!at && isExtra(at.key) && forShip && !!d && goneThere(p, at.key);
  const foot = !!at && isSuit(at.key);
  if (other) p.settings = { ...p.settings, d3d11: oneSlot(d, foot) };
  use(id, other ? ["d3d11"] : []);
  write();
  if (other) await bringActive();
  else window.dispatchEvent(new Event("edexo:hud-profile"));
  say(
    (Object.values(store.ships).includes(id)
      ? `From now on your changes go into ${name} alone.`
      : `While ${name} is picked here, your changes go into it alone. Give it to a ship, vehicle, suit or scanner below, or it does not show after this window closes.`) +
      (!other
        ? ""
        : foot
          ? " On foot there are no game panels: the cockpit HUD starts with one slot at the right edge of the screen, with the radar."
          : " A scanner has only the game's Comms and Info panels: the cockpit HUD starts with one slot under Comms, with your Exo candidates."),
  );
}

/** This one goes; its ships take Default, its suits and scanners none. @param {string} id */
async function remove(id) {
  const gone = store.profiles.find((p) => p.id === id);
  if (!gone || id === DEFAULT) return;
  await windowsBack();
  if (active().foot) await keepActive(); // what was changed over the game is the ship's, not the one's that goes
  for (const [key, its] of Object.entries(store.ships)) if (its === id) delete store.ships[key];
  store.profiles = store.profiles.filter((p) => p !== gone);
  if (store.over === id) {
    store.over = withOwnHud(store.profiles, [ofLastShip()]);
    if (active().foot) use(store.active); // stays in use, with another one's over the game: that is not set yet
  }
  const back = arrive();
  if (store.active === id) use(theirs());
  else if (back) await change(back);
  write();
  if (store.half.length) await bringActive();
  say(`${gone.name} is deleted. ${active().name} is in use.`);
}

/* ---- in the Overlay dialog ------------------------------------------------------------------------------------------- */

/** @param {HTMLSelectElement} box @param {string} picked @param {string} [none] what having no profile is called, where that can be */
function fill(box, picked, none) {
  const options = store.profiles.map((p) => new Option(p.name, p.id, false, p.id === picked));
  box.replaceChildren(...(none ? [new Option(none, "", false, !picked), ...options] : options));
}

/** A row for a ship, vehicle, suit or scanner: its name, and which profile it takes. @param {Vessel} v */
function shipRow(v) {
  const row = document.createElement("div");
  row.className = "hud-set-row";
  const label = document.createElement("label");
  const box = document.createElement("select");
  box.id = "hudProfShip-" + v.key;
  label.htmlFor = box.id;
  label.textContent = v.name;
  if (here()?.key === v.key) {
    const mark = document.createElement("small");
    mark.textContent = v.key === ON_FOOT.key ? "now" : "you are in it";
    label.append(" ", mark);
  }
  if (isExtra(v.key)) fill(box, store.ships[v.key] ?? "", v.key.startsWith("suit:") ? "Same as any suit" : "Off");
  else fill(box, ofShip(v.key));
  box.addEventListener("change", () => {
    const id = box.value;
    void inTurn(async () => {
      const before = inOrder(wanted());
      giveShip(v.key, id);
      if (v.key === store.last && !wanted()) store.last = null; // they are out of it: the next time they get in, it takes this
      const to = inOrder(wanted()) === before ? null : (arrive() ?? wanted()?.id);
      write();
      say(await placeHint(v, id));
      if (!to) return;
      await windowsBack();
      await change(to);
    });
  });
  row.append(label, box);
  return row;
}

/** What the lists show now: drawn again only when it differs, so that an open select stays open. */
let drawn = "";
function renderShips() {
  const list = el("hudProfShips");
  const owned = el("hudProfOwnedList");
  if (!list || !owned) return;
  const now = inOrder([vessels, store.ships, store.profiles.map((p) => [p.id, p.name])]);
  if (now === drawn) return;
  drawn = now;
  const title = (/** @type {string} */ text) => Object.assign(document.createElement("h4"), { textContent: text, className: "ck-sections-title" });
  const hint = (/** @type {string} */ text) => Object.assign(document.createElement("p"), { textContent: text, className: "hud-hint" });
  const part = (/** @type {string} */ text, /** @type {readonly Vessel[]} */ all, /** @type {string} */ about = "") =>
    all.length ? [title(text), ...(about ? [hint(about)] : []), ...all.map(shipRow)] : [];
  owned.replaceChildren(...(vessels?.ships ?? []).map(shipRow));
  list.replaceChildren(
    ...part("Vehicles", vessels?.vehicles ?? []),
    ...part("On foot", [{ ...ON_FOOT, name: "Any suit" }, ...SUITS], "Off: the HUDs stay as they were. On foot there are no game panels: with a profile the cockpit HUD lies on the screen there, behind the suit's own."),
    ...part("Scanners", SCREENS, "Off: the HUDs stay as they were."),
  );
}

function render() {
  if (!el("hudProfiles")) return;
  const p = active();
  const own = p.id !== DEFAULT;
  const more = store.profiles.some((x) => x.id !== DEFAULT && !x.foot); // with "On foot" alone no ship has anything to choose
  const at = here();
  fill(select("hudProf"), p.id);
  const other = !!vessels && p.id !== theirs();
  const key = wanted()?.key;
  const whose = [vessels?.screen, vessels?.now, vessels?.suit].find((v) => v && v.key === key);
  show("hudProfBack", other);
  /** @type {HTMLElement} */ (el("hudProfBack")).textContent = other
    ? `You see and change ${p.name}. When you close this window, your HUDs are ${byId(theirs()).name} again${whose ? `, as picked for the ${whose.name}` : ""}.`
    : "";
  show("hudProfOwn", own);
  show("hudProfHereRow", (more || own) && form !== "new");
  show("hudProfAlways", !!at);
  show("hudProfOwned", more && !!vessels?.ships.length);
  show("hudProfShipsFold", store.profiles.length > 1 && !!vessels);
  if (at) {
    const always = input("hudProfHere");
    const giver = giverOf(at);
    always.checked = (isExtra(at.key) ? store.ships[giver.key] : ofShip(at.key)) === p.id;
    always.disabled = always.checked && !own && !isExtra(at.key); // Default is what a ship without one takes: nothing to untick
    /** @type {HTMLElement} */ (el("hudProfHereName")).textContent = whereText(always.checked ? giver : at); // what unticking is for
    /** @type {HTMLElement} */ (el("hudProfUseName")).textContent = whereText(at);
  }
  show("hudProfForm", form !== null);
  show("hudProfUseRow", form === "new" && !!at);
  const n = Object.keys(store.ships).filter((key) => isExtra(key) || vessels?.vehicles.some((v) => v.key === key)).length;
  const scanners = SCREENS.filter((s) => store.ships[s.key] === p.id).map((s) => s.key.slice("screen:".length).toUpperCase());
  const foot = Object.entries(store.ships).some(([key, id]) => id === p.id && isSuit(key));
  setUse({ scanners, foot, alone: (foot || scanners.length > 0) && forThese(p.id, foot) });
  /** @type {HTMLElement} */ (el("hudProfShipsOut")).textContent = n ? `${n} with ${n === 1 ? "its" : "their"} own` : "";
  renderShips();
}

/** @param {"new" | "rename" | null} what */
function openForm(what) {
  form = what;
  about = store.active;
  show("hudProfAsk", false);
  say("");
  if (what) {
    const its = here()?.name ?? "";
    const taken = store.profiles.some((p) => p.name.toLowerCase() === its.toLowerCase());
    input("hudProfName").value = what === "rename" ? active().name : taken ? "" : its;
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
  const id = about;
  void inTurn(async () => {
    if (was === "new") await create(name, forShip);
    else if (was === "rename") {
      byId(id).name = nameFrom(name, id);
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
      arrive();
      await change(id);
    });
  });
  input("hudProfHere").addEventListener("change", () => {
    const at = here();
    const on = input("hudProfHere").checked;
    void inTurn(async () => {
      if (!at) return;
      const extra = isExtra(at.key);
      if (on) giveShip(at.key, store.active);
      else giveShip(giverOf(at).key, extra ? "" : DEFAULT);
      const its = wanted(); // off for this suit: any suit's, where there is one
      const back = extra ? (arrive() ?? (its?.key === at.key ? its.id : null)) : null; // off: the HUDs go back to what they were before it
      write();
      say(on ? await placeHint(at, store.active) : extra ? "" : `The ${at.name} takes Default from when you close this window.`);
      if (back) await change(back);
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
    const its = Object.keys(store.ships).filter((key) => store.ships[key] === store.active);
    const n = its.filter((key) => !isExtra(key)).length;
    /** @type {HTMLElement} */ (el("hudProfAskText")).textContent =
      `Delete ${active().name}?` +
      (n ? ` ${n === 1 ? "The ship or vehicle that has it takes" : `The ${n} ships and vehicles that have it take`} Default.` : "") +
      (its.length > n ? " For the suits and scanners that have it, it is off." : "");
    show("hudProfAsk", true);
  });
  el("hudProfKeep")?.addEventListener("click", () => show("hudProfAsk", false));
  el("hudProfGone")?.addEventListener("click", () => {
    show("hudProfAsk", false);
    const id = about;
    void inTurn(() => remove(id));
  });

  // Closed (hudOverlays.js takes the `on` class away), after what was still picked in it.
  let open = windowOpen();
  new MutationObserver(() => {
    if (open === windowOpen()) return;
    open = !open;
    if (!open) void inTurn(async () => {}).then(follow);
  }).observe(/** @type {HTMLElement} */ (el("overlayPickModal")), { attributes: true, attributeFilter: ["class"] });

  onStatus((data) => {
    const v = /** @type {Vessels | null | undefined} */ (data.hudVessels);
    if (!v) return;
    const other = inOrder(v) !== inOrder(vessels);
    vessels = v;
    if (other) render();
    if (other && !store.footMade) void inTurn(makeFoot).then(follow);
    else follow();
    // in and out of the ship with the same profile, or started in the middle of a scanner
    if (!following && screenNow() !== toldScreen) void inTurn(async () => {});
  });
}
