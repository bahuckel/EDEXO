// @ts-check
"use strict";
/*
  The cockpit HUD's slots while a scanner (FSS, DSS) is open. The game draws only its Comms and Info panels there, and a
  slot shows only on a panel that the game draws. So a slot set on another one is shown elsewhere meanwhile, or not at all;
  where it is set stays as it is (hudCockpit.cjs keeps it beside that in the DLL's file).
*/

/** @typedef {CockpitHudSlot} CockpitSlot  (preload-bridge.d.ts) */

/** The game's panels that are there in a scanner too: Comms and Info. */
const SCANNER_SURFACES = ["1024x1534", "3072x660"];
/** What says where a slot is. */
const PLACE_KEYS = /** @type {const} */ (["surface", "x", "y", "width", "height", "turn", "tiltMode", "tilt", "slant", "pitch", "yaw", "roll", "depth", "behind"]);
/** What of a slot a scanner may have otherwise. */
const OWN_KEYS = /** @type {const} */ ([...PLACE_KEYS, "opacity", "shadow"]);
/** @param {CockpitSlot} slot @returns {Partial<CockpitSlot>} */
const placeIn = (slot) => Object.fromEntries(PLACE_KEYS.map((k) => [k, slot[k]]));

/** Under the Comms panel's title, as wide as its text, and flat; slots beside and below each other are LENT_GAP apart. */
const LENT = { surface: "1024x1534", x: 0.09, y: 0.08, width: 0.91, height: 0.84 };
const FLAT = { turn: 0, tiltMode: /** @type {const} */ ("turn"), tilt: 0, slant: 0, pitch: 0, yaw: 0, roll: 0, depth: 0, behind: false };
const LENT_GAP = 0.02;
const LENT_COLUMNS = 3;
/** The slot is kept and not shown: its eye in the launcher. Only among several. @param {{ slotMode: boolean }} s @param {CockpitSlot | undefined} slot */
const isHidden = (s, slot) => s.slotMode && slot?.hidden === true;
/** The HUD has this slot: slot 1 always, another while slots are on and it names a section. @param {{ slotMode: boolean }} s @param {CockpitSlot} slot @param {number} i */
const isShown = (s, slot, i) => !isHidden(s, slot) && (i === 0 || (s.slotMode && slot.sections.length > 0));
/**
 * The slots as a scanner shows them. With none on a panel that is there, they share the Comms panel, side by side. One
 * that is there was put there on purpose: then the others stay out of sight, or they would show for a moment on the way
 * out, when the cockpit's panels are back before the profile is.
 * @param {{ slotMode: boolean, slots: CockpitSlot[] }} s
 * @returns {CockpitSlot[]}  the same list where nothing is different
 */
function slotsInScanner(s) {
  const shows = s.slots.filter((x, i) => isShown(s, x, i));
  const gone = shows.filter((x) => !SCANNER_SURFACES.includes(x.surface));
  if (!gone.length) return s.slots;
  const columns = Math.min(gone.length, LENT_COLUMNS);
  const rows = Math.ceil(gone.length / columns);
  const width = (LENT.width - (columns - 1) * LENT_GAP) / columns;
  const height = (LENT.height - (rows - 1) * LENT_GAP) / rows;
  return s.slots.map((x) => {
    const n = gone.indexOf(x);
    if (n < 0) return x;
    if (gone.length < shows.length) return { ...x, opacity: 0, shadow: 0 };
    const at = { x: LENT.x + (n % columns) * (width + LENT_GAP), y: LENT.y + Math.floor(n / columns) * (height + LENT_GAP) };
    return { ...x, ...FLAT, ...LENT, ...at, width, height };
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
/** The DLL's file has the slots as a scanner shows them. @param {string} text */
const isForScanner = (text) => /^(?:slot\d+\.)?own *=/m.test(text);

module.exports = { PLACE_KEYS, placeIn, slotsInScanner, ownText, ownFrom, isForScanner, isHidden, isShown };
