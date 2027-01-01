// @ts-check
"use strict";
/*
  Where the cockpit HUD's slots show. A slot hangs on one of the game's cockpit panels, and shows only while the game draws
  that panel. In a scanner (FSS, DSS) there are only Comms and Info, and on foot there is none at all: there a slot can be
  on the screen itself, flat, behind the suit's own HUD. So a slot set on what is not there is shown elsewhere meanwhile, or
  not at all; where it is set stays as it is (hudCockpit.cjs keeps it beside that in the DLL's file).
*/

/** @typedef {CockpitHudSlot} CockpitSlot  (preload-bridge.d.ts) */
/** @typedef {{ slotMode: boolean, slots: CockpitSlot[] }} Slots */
/**
 * Where they are: in a ship or vehicle; in a scanner; on foot with the HUD of the ship; on foot with a suit's own profile.
 * @typedef {"ship" | "scanner" | "foot" | "suit"} Where
 */

const MAX_SLOTS = 8;
/** The surface of a slot on the screen itself. */
const ON_SCREEN = "screen";
/** The game's panels that are there in a scanner too: Comms and Info. */
const SCANNER_SURFACES = ["1024x1534", "3072x660"];
/** What says where a slot is. */
const PLACE_KEYS = /** @type {const} */ (["surface", "x", "y", "width", "height", "turn", "tiltMode", "tilt", "slant", "pitch", "yaw", "roll", "depth", "behind"]);
/** What of a slot may be otherwise for a time. */
const OWN_KEYS = /** @type {const} */ ([...PLACE_KEYS, "opacity", "shadow"]);
/** @param {CockpitSlot} slot @returns {Partial<CockpitSlot>} */
const placeIn = (slot) => Object.fromEntries(PLACE_KEYS.map((k) => [k, slot[k]]));

const FLAT = { turn: 0, tiltMode: /** @type {const} */ ("turn"), tilt: 0, slant: 0, pitch: 0, yaw: 0, roll: 0, depth: 0, behind: false };
const GAP = 0.02;
/** Under the Comms panel's title, as wide as its text. */
const COMMS = { surface: "1024x1534", x: 0.09, y: 0.08, width: 0.91, height: 0.84 };
const COMMS_COLUMNS = 3;
/** At the right edge of the screen, above what the suit shows in the corner below. */
const SCREEN_EDGE = { surface: ON_SCREEN, x: 1, y: 0.07, width: 0.19, height: 0.66 };

/** The slot is kept and not shown: its eye in the launcher. Only among several. @param {{ slotMode: boolean }} s @param {CockpitSlot | undefined} slot */
const isHidden = (s, slot) => s.slotMode && slot?.hidden === true;
/** The HUD has this slot: slot 1 always, another while slots are on and it names a section. @param {{ slotMode: boolean }} s @param {CockpitSlot} slot @param {number} i */
const isShown = (s, slot, i) => !isHidden(s, slot) && (i === 0 || (s.slotMode && slot.sections.length > 0));

/** Side by side under Comms, in rows of three. @param {number} n @param {number} of */
function underComms(n, of) {
  const columns = Math.min(of, COMMS_COLUMNS);
  const rows = Math.ceil(of / columns);
  const width = (COMMS.width - (columns - 1) * GAP) / columns;
  const height = (COMMS.height - (rows - 1) * GAP) / rows;
  return { ...COMMS, x: COMMS.x + (n % columns) * (width + GAP), y: COMMS.y + Math.floor(n / columns) * (height + GAP), width, height };
}
/** The first at the right edge, the next at the left one, and so on down: the middle stays free. @param {number} n @param {number} of */
function atTheEdges(n, of) {
  const rows = Math.ceil(of / 2);
  const height = (SCREEN_EDGE.height - (rows - 1) * GAP) / rows;
  return { ...SCREEN_EDGE, x: n % 2 ? 0 : 1, y: SCREEN_EDGE.y + Math.floor(n / 2) * (height + GAP), height };
}

/**
 * The slots as they show where they are. With none set on what is there, a scanner and a suit's own profile lend them a
 * place. One that is set there was put there on purpose: then the others stay out of sight, or they would show for a
 * moment on the way out, when the cockpit's panels are back before the profile is.
 * @param {Where} where
 * @param {Slots} s
 * @returns {CockpitSlot[]}  the same list where nothing is different
 */
function slotsAt(where, s) {
  const there = (/** @type {CockpitSlot} */ x) =>
    where === "scanner" ? SCANNER_SURFACES.includes(x.surface) : where === "suit" ? x.surface === ON_SCREEN : where === "foot" || x.surface !== ON_SCREEN;
  const shows = s.slots.filter((x, i) => isShown(s, x, i));
  const gone = shows.filter((x) => !there(x));
  if (!gone.length) return s.slots;
  const lend = gone.length === shows.length && where !== "ship" ? (where === "scanner" ? underComms : atTheEdges) : null;
  return s.slots.map((x) => {
    const n = gone.indexOf(x);
    if (n < 0) return x;
    return lend ? { ...x, ...FLAT, ...lend(n, gone.length) } : { ...x, opacity: 0, shadow: 0 };
  });
}

/** Where a slot is set, as the file keeps it. @param {CockpitSlot} slot @param {number} turn  as the DLL has it */
const ownText = (slot, turn) => JSON.stringify({ ...Object.fromEntries(OWN_KEYS.map((k) => [k, slot[k]])), turn });
/** @param {string | undefined} text @returns {Record<string, unknown>} */
function ownFrom(text) {
  try {
    const v = JSON.parse(text ?? "");
    return Object.fromEntries(OWN_KEYS.filter((k) => v && v[k] !== undefined).map((k) => [k, v[k]]));
  } catch {
    return {};
  }
}
/** The DLL's file has slots elsewhere than they are set. @param {string} text */
const hasOwn = (text) => /^(?:slot\d+\.)?own *=/m.test(text);

module.exports = { MAX_SLOTS, ON_SCREEN, PLACE_KEYS, placeIn, slotsAt, ownText, ownFrom, hasOwn, isHidden, isShown };
