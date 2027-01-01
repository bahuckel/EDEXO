// @ts-check
"use strict";

/*
  The HUD in the cockpit (spec-hud-float-14122026 §13, step 3; ships from 1.4.8, plan-1.4.8 item 17).

  edexo_hud.dll (native/edexo-hud) sits in the game's d3d11 chain and draws a picture into a cockpit panel's own
  surface, so it rides the cockpit as the game's panels do. With `image = live` in its settings file it takes that
  picture from here: EDEXO's own HUD page, the same page and theme as the overlay windows, drawn off screen, each frame
  sent down a local pipe. Nothing runs while the settings file does not say `live` (checked every few seconds), and
  nothing is read from the game: the pipe only carries pictures out.

  Frame on the pipe: a 24-byte header (magic "EDXH", version 1, width, height, flags, byte count; little endian), then
  width x height BGRA pixels, alpha premultiplied (Chromium's off-screen frames). HUD slots (owner, 2026-12-15): each
  slot is a page of its own; slot 1's frames stay version 1, another slot's are version 2 with a 28-byte header (the
  slot, 0-based, after the byte count), sent only to a DLL that said "EDXC" + version 2 first (an older DLL drops a
  version it does not know). A DLL that said version 3 is also told when the HUD goes and comes back: a 24-byte header
  of version 3 with nothing after it, its width 1 (gone) or 0 (there), its height the fade in milliseconds. One that
  said version 4 is told how large to draw the panels too: a header of version 4, its width the size in thousandths.
  One that said version 5 gets, of a picture it has, only the part that changed: a 44-byte header of version 5 (the
  whole picture's width and height; after the byte count the slot, then x, y, width and height of the part), then its
  pixels. A whole picture is 5 to 10 MB. One that said version 6 turns the radar's sweep itself, in the game's own frames
  (with the game in front these pictures come unevenly, and the sweep in them jumped and crept): a header of version 6,
  its width the slot, its flags the colour (0xRRGGBB), then twelve floats, or none for no sweep (sweepMessage).
*/
const fs = require("fs");
const net = require("net");
const path = require("path");
const { HUD_MERGED_PAGE, HUD_PATH_BY_SECTION, HUD_SECTION_BY_PATH, hudSectionsOf } = require("./hudGeometry.cjs");
const { PLACE_KEYS, placeIn, slotsInScanner, ownText, ownFrom, isForScanner, isHidden, isShown } = require("./hudScannerSlots.cjs");
const { writeFileAtomic } = require("./atomicWrite.cjs");

const PIPE_NAME = "\\\\.\\pipe\\edexo-hud";
const FRAME_MAGIC = 0x48584445; // "EDXH"
const FRAME_VERSION = 1;
const FRAME_VERSION_SLOTS = 2;
const FRAME_VERSION_AWAY = 3;
const FRAME_VERSION_SIZE = 4;
const FRAME_VERSION_PART = 5;
const FRAME_VERSION_SWEEP = 6;
/** In a Rhino the panels come out smaller than in a ship: a third larger there (its drivers' reports). */
const RHINO_SIZE = 1.33;
/** How long the HUD takes to fade out and in (owner, 2026-12-23: "hidden with a short animation (200ms)"). */
const AWAY_FADE_MS = 200;
/** Out of a scanner, its profile is changed back well within this; after it the HUD comes back as it is. */
const SCREEN_LEFT_MS = 3000;
const FLAG_PREMULTIPLIED = 1;
const FLAG_BGRA = 2;
const HEADER_BYTES = 24;
const HEADER_BYTES_SLOTS = 28;
const HEADER_BYTES_PART = 44;
const HELLO_MAGIC = 0x43584445; // "EDXC": the DLL's hello
const HELLO_BYTES = 8;
/** How often the settings file is looked at (a changed `image` line starts or stops the feed). */
const CHECK_MS = 3000;
/** The page's own width (the overlay's), drawn 1.5 times over so the cockpit copy stays sharp. */
const CSS_WIDTH = 404;
const CSS_HEIGHT = 667;
const ZOOM = 1.5;
const FRAME_RATE = 30;
/** How often a second the DLL moves the radar's sweep on: however fast the game runs, never more. */
const SWEEP_RATE = 30;
/** Where the sweep is goes out with the picture of the same moment, or after this where none comes. */
const SWEEP_WAIT_MS = 150;
/*
  Every slot's page runs in one renderer process (each of its own took about 45 MB, a further page in a shared one a few).
  Chromium starts a page in a process of its own unless told "one process per site"; it is told so only while a cockpit
  page loads, and asks per session, which only these pages have. So no other window of the app shares.
*/
const ONE_PROCESS = "process-per-site";
const PAGE_SESSION = "hud-cockpit";
/** A page that never says it is loaded holds that up no longer than this. */
const LOAD_MS = 15_000;
/** After that process went away, its pages wait this long: a page that brings it down does not do so every few seconds. */
const GONE_REST_MS = 30_000;
/*
  The page's own size, as the overlay windows get it (owner, 2026-12-14: "HUD OVERLAY BY EDEXO part is also not
  visible even on max height limit": the page was cut at a fixed 667 css px). Its height follows the content, its width
  the HUD's Size setting (the windows widen by it too); looked at once a second.
*/
const FIT_MS = 1000;
/*
  A page is seen only once it is as it stays: loaded, with the game's data in it, at its zoom and its size. Before that it
  is an empty page at the starting size, then each step to its own, and with a change of profile the HUD jumped about for a
  second. Until then the picture from before stands; after a change of profile the HUD is away until every page is there.
  A page that does not get there is shown as it is after SETTLE_MOST_MS.
*/
const SETTLE_STEP_MS = 100;
const SETTLE_MOST_MS = 3000;
/** The DLL looks at its file every 300 ms: by now a slot is where the file says. */
const PLACED_MS = 400;
/** The DLL measures twice a second and writes once: after so long in sight, the numbers are those of a slot's new place. */
const MEASURED_MS = 2000;
/** The launcher holds the HUD away while it changes the profile; no longer than this if it never lets go. */
const HOLD_MOST_MS = 5000;
/** Places whose measurements are kept: a ship's profile and a scanner's, back and forth. */
const MOST_PLACES = 60;
const MAX_CSS_HEIGHT = 3000;
/** The largest side of a picture the DLL takes (overlay.cpp): on a larger one it hangs up, and every slot's HUD goes. */
const MAX_SIDE = 4096;
/**
 * The page's content height and HUD size (theme.ts puts the size on the root's font size, in %), the size of its window as
 * it sees it, whether it has the game's data, and whether something in it is still moving to its place (the distance
 * tracker folds away for half a second after loading; what blinks on and on does not count).
 */
const MEASURE_PAGE = `(() => {
  const s = document.querySelector(".shell");
  if (!s) return null;
  const sc = parseFloat(document.documentElement.style.fontSize) / 100;
  const data = !!(window.HUD && window.HUD.lastSnapshot);
  const moving = document.getAnimations().some((a) => a.playState === "running" && a.effect && a.effect.getTiming().iterations !== Infinity);
  return { h: Math.ceil(s.getBoundingClientRect().height) + 2, sc: sc > 0 ? sc : 1, w: innerWidth, wh: innerHeight, data, moving };
})()`;

/** The page's HUD size as measured (`sc`), within what theme.ts allows. @param {unknown} sc */
function pageScale(sc) {
  const n = Number(sc);
  return Number.isFinite(n) && n > 0 ? Math.min(2, Math.max(0.5, n)) : 1;
}

/**
 * The off-screen window's size for a page measured as `m` (device pixels: css px times the page zoom).
 * @param {{ h?: unknown, sc?: unknown } | null | undefined} m
 * @param {number} [zoom] the slot's page zoom (slotZoom), 1.5 until the DLL has measured the slot
 * @returns {{ width: number, height: number } | null}
 */
function cockpitWindowSize(m, zoom = ZOOM) {
  const h = Number(m && m.h);
  if (!Number.isFinite(h) || h <= 0) return null;
  return {
    width: Math.min(MAX_SIDE, Math.round(CSS_WIDTH * pageScale(m && m.sc) * zoom)),
    height: Math.min(MAX_SIDE, Math.round(pageHeight(h) * zoom)),
  };
}

/**
 * The page as asked for: the game's data is in it, nothing moves, and its zoom and its window's size have both arrived.
 * @param {{ h?: unknown, sc?: unknown, w?: unknown, wh?: unknown, data?: unknown, moving?: unknown } | null | undefined} m
 */
function pageFits(m) {
  if (!m || m.data !== true || m.moving) return false;
  return pageWide(m) && Math.abs(Number(m.wh) - pageHeight(Number(m.h))) <= 6;
}
/** Laid out as wide as a page is: at another zoom than its window's the text is drawn too small, or cut. @param {{ sc?: unknown, w?: unknown }} m */
function pageWide(m) {
  return Math.abs(Number(m.w) - CSS_WIDTH * pageScale(m.sc)) <= 3;
}

/** A page's content height as drawn. @param {number} h */
function pageHeight(h) {
  return Math.min(MAX_CSS_HEIGHT, Math.max(40, h));
}

/*
  A texel per screen pixel (owner 2026-12-15: the d3d11 HUD far softer than the Electron one; its picture was 970 px
  shown ~530 px wide, shrunk through mips). edexo_hud.dll measures how wide each slot shows (an occlusion query, its
  turn allowed for) and writes `slotK = <px>` to edexo_hud.seen beside its settings; each slot's page is drawn at the
  zoom that makes its picture that wide, so Chromium draws the text at the size it is seen.
*/
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
/*
  Steady (owner 2026-12-15: "the entire HUD jumps once every few seconds"; his log: 65 zoom changes in 5 minutes,
  0.5x to 1.16x, each one a new page size and a new picture in the DLL). The measured width follows the view: smaller
  when he looks away (the panel partly off screen is not counted) or sits back. So a slot is drawn for the largest width
  of the last minute, grows only when that is 15 % more for 3 s running, and shrinks only once a whole minute was 15 %
  smaller.
*/
const HOLD_MS = 60_000;
const ZOOM_BAND = 0.15;
const GROW_TICKS = 3;
/**
 * The picture drawn this much wider than it shows (owner 2026-12-15: "numbers misaligned, some higher others lower": the
 * slot shows at a slant, and crisp text one texel per pixel steps along a slanted line). 1 = sharpest; more = smoother
 * and softer. The d3d11 Look's Detail.
 */
const DETAIL_DEFAULT = 2; // owner 2026-12-18: "1.25 good but best at 2.0"
const DETAILS = [1, 1.25, 1.5, 2];

/**
 * One slot's zoom, steadied (see HOLD_MS): `st` keeps the widths seen in the last minute, the zoom in use and how long a
 * bigger one has been wanted. Returns the new zoom when it should change, else null.
 * @param {{ seen: { t: number, w: number }[], zoom: number | null, grow: number }} st
 * @param {number | undefined} width  the DLL's latest measurement (px on screen)
 * @param {unknown} sc  the page's HUD size
 * @param {number} detail
 * @param {number} now
 * @returns {number | null}
 */
function steadyZoom(st, width, sc, detail, now) {
  if (width && width > 0) st.seen.push({ t: now, w: width });
  st.seen = st.seen.filter((e) => now - e.t <= HOLD_MS);
  if (!st.seen.length) return null;
  const most = Math.max(...st.seen.map((e) => e.w));
  const z = slotZoom(Math.round((most * detail) / 8) * 8, sc);
  if (!z) return null;
  if (st.zoom == null) {
    st.zoom = z;
    st.grow = 0;
    return z;
  }
  if (z > st.zoom * (1 + ZOOM_BAND)) {
    if (++st.grow < GROW_TICKS) return null;
  } else if (!(z < st.zoom / (1 + ZOOM_BAND))) {
    st.grow = 0;
    return null;
  }
  st.zoom = z;
  st.grow = 0;
  return z;
}

/*
  No list past the edge of the screen (owner, 2026-12-23: "HUD goes outside of the screen"). The DLL also measures how
  tall each slot can be before it leaves the screen, by its width (`slotK.tall`, in thousandths); the page is told and
  shows fewer rows (src/client/hud/fitRows.ts). Where that edge lies moves as he looks around, so the middle value of the
  last minute counts, and only a real change of it moves the list.
*/
/** Under the edge: the DLL writes a new measurement only once it has moved by 4 %. */
const TALL_ROOM = 0.96;
/**
 * @param {{ seen: { t: number, r: number }[], use: number | null }} st
 * @param {number | undefined} ratio  the DLL's latest measurement (height by width)
 * @param {number} now
 * @returns {number | null} the ratio to keep to; null until something was measured
 */
function steadyTall(st, ratio, now) {
  if (ratio && ratio > 0) st.seen.push({ t: now, r: ratio });
  st.seen = st.seen.filter((e) => now - e.t <= HOLD_MS);
  if (!st.seen.length) return st.use;
  const sorted = st.seen.map((e) => e.r).sort((a, b) => a - b);
  const mid = /** @type {number} */ (sorted[Math.floor((sorted.length - 1) / 2)]);
  if (st.use == null || mid < st.use * 0.99 || mid > st.use * 1.08) st.use = mid;
  return st.use;
}

/** The page's greatest height (css px at HUD size 1) in a slot that can be `ratio` times as tall as wide. @param {number} ratio */
function pageMaxHeight(ratio) {
  return Math.max(80, Math.min(MAX_CSS_HEIGHT, Math.floor(ratio * CSS_WIDTH * TALL_ROOM)) - 2);
}

/**
 * The zoom a page is drawn at: the slot's (steadyZoom), smaller when the page is so tall that its picture would pass
 * MAX_SIDE. In tenths, and back up only for ZOOM_BAND more, so a line coming or going does not redraw it at a new size.
 * @param {number} wanted  the slot's zoom
 * @param {unknown} h  the page's content height
 * @param {number} current  the zoom in use; 0 when the slot's own has just changed, which is taken as it is
 */
function zoomThatFits(wanted, h, current) {
  const n = Number(h);
  const most = n > 0 ? Math.floor((MAX_SIDE / pageHeight(n)) * 10) / 10 : Infinity;
  const z = Math.min(wanted, most);
  return z > current && z <= current * (1 + ZOOM_BAND) ? current : z;
}

/**
 * The d3d11 HUD's own Look (owner 2026-12-15: "the electron controls are also affecting all of the d3d11 panels"):
 * one set for every slot, in the shape of the launcher's HUD settings (theme.ts serverPref reads it over them), kept
 * only what is valid. Not in the DLL's file: the launcher keeps it and hands it over at start and on each change.
 * @typedef {{ theme?: { preset?: string, accent?: string, text?: string }, opacity?: number,
 *   compact?: boolean, caps?: boolean, hudType?: string, credit?: string, detail?: number }} CockpitLook
 * @param {unknown} o
 * @returns {CockpitLook | null}
 */
function cleanCockpitLook(o) {
  if (!o || typeof o !== "object") return null;
  const v = /** @type {Record<string, unknown>} */ (o);
  /** @type {CockpitLook} */
  const out = {};
  const hex = (/** @type {unknown} */ c) => (typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : undefined);
  if (v.theme && typeof v.theme === "object") {
    const t = /** @type {Record<string, unknown>} */ (v.theme);
    /** @type {{ preset?: string, accent?: string, text?: string }} */
    const theme = {};
    if (typeof t.preset === "string" && /^[\w:-]{1,40}$/.test(t.preset)) theme.preset = t.preset;
    const accent = hex(t.accent);
    const text = hex(t.text);
    if (accent) theme.accent = accent;
    if (text) theme.text = text;
    out.theme = theme;
  }
  const num = (/** @type {unknown} */ x, /** @type {number} */ lo, /** @type {number} */ hi) =>
    typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : undefined;
  const opacity = num(v.opacity, 0, 1);
  if (opacity !== undefined) out.opacity = opacity;
  if (typeof v.compact === "boolean") out.compact = v.compact;
  if (typeof v.caps === "boolean") out.caps = v.caps;
  if (v.hudType === "original" || v.hudType === "title" || v.hudType === "elite") out.hudType = v.hudType;
  if (v.credit === "off" || v.credit === "top" || v.credit === "bottom") out.credit = v.credit;
  if (typeof v.detail === "number" && DETAILS.includes(v.detail)) out.detail = v.detail;
  return out;
}

/** `slotK = <px>` lines -> slot index (0-based) -> width. @param {string} text */
function readSeenWidths(text) {
  return readSeen(text, /^\s*slot(\d+)\s*=\s*(\d+)\s*$/);
}

/** `slotK.tall = <thousandths>` lines -> slot index (0-based) -> height by width. @param {string} text */
function readSeenTall(text) {
  return new Map([...readSeen(text, /^\s*slot(\d+)\.tall\s*=\s*(\d+)\s*$/)].map(([k, v]) => [k, v / 1000]));
}

/** @param {string} text @param {RegExp} form */
function readSeen(text, form) {
  /** @type {Map<number, number>} */
  const out = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = form.exec(line);
    if (!m) continue;
    const k = Number(m[1]) - 1;
    const w = Number(m[2]);
    if (k >= 0 && k < MAX_SLOTS && w > 0) out.set(k, w);
  }
  return out;
}

/**
 * The page zoom that draws a page of HUD size `sc` `width` device pixels wide (two decimals), or null without a width.
 * @param {number | undefined} width @param {unknown} sc
 */
function slotZoom(width, sc) {
  if (!width || !(width > 0)) return null;
  const z = width / (CSS_WIDTH * pageScale(sc));
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)) * 100) / 100;
}

/**
 * The frame header (see the top of the file): version 1 for slot 1 (0), version 2 with the slot for the others.
 * @param {number} width @param {number} height @param {number} flags @param {number} [slot]
 */
function frameHeader(width, height, flags, slot = 0) {
  const h = Buffer.alloc(slot > 0 ? HEADER_BYTES_SLOTS : HEADER_BYTES);
  h.writeUInt32LE(FRAME_MAGIC, 0);
  h.writeUInt32LE(slot > 0 ? FRAME_VERSION_SLOTS : FRAME_VERSION, 4);
  h.writeUInt32LE(width, 8);
  h.writeUInt32LE(height, 12);
  h.writeUInt32LE(flags, 16);
  h.writeUInt32LE(width * height * 4, 20);
  if (slot > 0) h.writeUInt32LE(slot, 24);
  return h;
}

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Part
 * What differs between two pictures of the same size (BGRA), null where nothing does. Compared pixel by pixel: Chromium
 * reports the whole panel as changed when a line of it moved.
 * @param {Buffer} was @param {Buffer} px @param {number} width @param {number} height
 * @returns {Part | null}
 */
function changedPart(was, px, width, height) {
  const row = width * 4;
  const same = (/** @type {number} */ y) => px.compare(was, y * row, (y + 1) * row, y * row, (y + 1) * row) === 0;
  let top = 0;
  while (top < height && same(top)) ++top;
  if (top === height) return null;
  let bottom = height - 1;
  while (same(bottom)) --bottom;
  // Pixels as whole numbers; a picture not laid out for that gives its rows whole.
  if (was.byteOffset % 4 || px.byteOffset % 4) return { x: 0, y: top, width, height: bottom - top + 1 };
  const a = new Uint32Array(was.buffer, was.byteOffset, width * height);
  const b = new Uint32Array(px.buffer, px.byteOffset, width * height);
  let left = width;
  let right = -1;
  for (let y = top; y <= bottom; ++y) {
    const at = y * width;
    let x = 0;
    while (x < left && a[at + x] === b[at + x]) ++x;
    left = x;
    x = width - 1;
    while (x > right && a[at + x] === b[at + x]) --x;
    right = x;
  }
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * The part of a picture as its message: header and pixels (see the top of the file).
 * @param {Buffer} px @param {number} width @param {number} height @param {number} flags @param {number} slot @param {Part} part
 * @returns {[Buffer, Buffer]}
 */
function partMessage(px, width, height, flags, slot, part) {
  const row = part.width * 4;
  const out = Buffer.allocUnsafe(row * part.height);
  for (let y = 0; y < part.height; ++y) {
    const from = ((part.y + y) * width + part.x) * 4;
    px.copy(out, y * row, from, from + row);
  }
  const h = Buffer.alloc(HEADER_BYTES_PART);
  [FRAME_MAGIC, FRAME_VERSION_PART, width, height, flags, out.length, slot, part.x, part.y, part.width, part.height].forEach((v, i) =>
    h.writeUInt32LE(v, i * 4),
  );
  return [h, out];
}

/**
 * For a slot with nothing in it. The DLL draws the slot's shadow behind the whole picture, clear or not. This one is
 * less than a pixel high in any slot up to MAX_SIDE wide, and the shadow is soft over its last ten.
 */
const CLEAR = Buffer.alloc(MAX_SIDE * 4);
/** Nothing in the picture: every pixel is clear. @param {Buffer} px */
function isClear(px) {
  if (px.byteOffset % 4) return px.every((b) => b === 0);
  return new Uint32Array(px.buffer, px.byteOffset, px.length >> 2).every((p) => p === 0);
}

/** The HUD gone or there again (see the top of the file). @param {boolean} away @param {number} fadeMs */
function awayMessage(away, fadeMs) {
  const h = Buffer.alloc(HEADER_BYTES);
  h.writeUInt32LE(FRAME_MAGIC, 0);
  h.writeUInt32LE(FRAME_VERSION_AWAY, 4);
  h.writeUInt32LE(away ? 1 : 0, 8);
  h.writeUInt32LE(fadeMs, 12);
  return h;
}

/** How large the panels are drawn, 1 as set (see the top of the file). @param {number} size */
function sizeMessage(size) {
  const h = Buffer.alloc(HEADER_BYTES);
  h.writeUInt32LE(FRAME_MAGIC, 0);
  h.writeUInt32LE(FRAME_VERSION_SIZE, 4);
  h.writeUInt32LE(Math.round(size * 1000), 8);
  return h;
}

/**
 * The radar's sweep of a slot for the DLL (see the top of the file), from what its page says (cockpitSweep.ts): the matrix
 * from the picture to the radar, the seconds a turn takes, the steps a second, how solid it is, and its colour.
 * @param {number} slot @param {unknown} said the page's JSON; anything else is no sweep
 */
function sweepMessage(slot, said) {
  let s = null;
  try {
    s = typeof said === "string" ? JSON.parse(said) : null;
  } catch {
    /* not ours */
  }
  const numbers = (/** @type {any} */ v, /** @type {number} */ n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
  const floats = s && numbers(s.to, 9) && numbers(s.colour, 3) ? [...s.to, s.turn, SWEEP_RATE, s.alpha] : [];
  const some = numbers(floats, 12);
  const h = Buffer.alloc(HEADER_BYTES + (some ? 48 : 0));
  const colour = some ? s.colour.reduce((/** @type {number} */ a, /** @type {number} */ c) => a * 256 + Math.min(255, Math.max(0, Math.round(c))), 0) : 0;
  [FRAME_MAGIC, FRAME_VERSION_SWEEP, slot, 0, colour, h.length - HEADER_BYTES].forEach((v, i) => h.writeUInt32LE(v, i * 4));
  if (some) floats.forEach((v, i) => h.writeFloatLE(v, HEADER_BYTES + i * 4));
  return h;
}

/**
 * The DLL's settings file as key -> value (`;` and `#` start comments, as the DLL reads them; the last line wins).
 * @param {string} text
 */
function iniValues(text) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/[;#].*$/, "");
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    if (key) out[key] = line.slice(eq + 1).trim();
  }
  return out;
}

/**
 * One HUD slot: a whole HUD page of its own, placed on its own in the cockpit (owner, 2026-12-15: "Hud Slots, you can
 * add new hud slots, selecting one from the top makes you able to control only that slot's position and parameters").
 * Slot 1 is the HUD of the one-panel mode; its keys are the file's top-level ones.
 * @typedef {CockpitHudSlot} CockpitSlot  (preload-bridge.d.ts)
 */

/** @typedef {CockpitHudSettings} CockpitSettings  the cockpit HUD's settings, as the launcher's d3d11 tab shows them */

const MAX_SLOTS = 8;
const COCKPIT_SURFACES = ["2048x1280", "1024x1534", "2200x1800", "3072x660"];

/** @type {Readonly<CockpitSlot>} */
const SLOT_DEFAULTS = Object.freeze({
  sections: [],
  surface: "2048x1280",
  // the owner's spot (2026-12-14): top right, placed through the right one of the two big upright panels
  x: 1.25,
  y: -0.45,
  width: 0.29,
  height: 0.79,
  turn: 0,
  tiltMode: "turn",
  tilt: 0,
  slant: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  depth: 0,
  brightness: 1,
  opacity: 1,
  shadow: 0.5,
  behind: false,
});

/** @type {Readonly<CockpitSettings>} */
const COCKPIT_DEFAULTS = Object.freeze({
  enabled: false,
  shown: true,
  place: "panel",
  colour: "auto",
  slotMode: false,
  edit: 0,
  giants: false,
  hideFocus: true,
  gameLight: false,
  ownOrder: false,
  slots: [SLOT_DEFAULTS],
});

/** @param {unknown} v @param {number} lo @param {number} hi @param {number} fallback */
function clampNumber(v, lo, hi, fallback) {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

/** Known sections only, each once, in the order given. @param {unknown} v @returns {string[]} */
function cleanSections(v) {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [];
  /** @type {string[]} */
  const out = [];
  for (const raw of list) {
    const s = String(raw).trim();
    if (s && Object.prototype.hasOwnProperty.call(HUD_PATH_BY_SECTION, s) && !out.includes(s)) out.push(s);
  }
  return out;
}

/**
 * One slot: `patch` over `base`, every value checked and clamped.
 * @param {Record<string, unknown>} patch
 * @param {CockpitSlot} base
 * @returns {CockpitSlot}
 */
function cleanSlot(patch, base) {
  const p = patch && typeof patch === "object" ? patch : {};
  const has = (/** @type {string} */ k) => Object.prototype.hasOwnProperty.call(p, k);
  return {
    sections: has("sections") ? cleanSections(p.sections) : [...base.sections],
    surface: has("surface") && COCKPIT_SURFACES.includes(String(p.surface)) ? String(p.surface) : base.surface,
    x: has("x") ? clampNumber(p.x, -4, 5, base.x) : base.x,
    y: has("y") ? clampNumber(p.y, -4, 5, base.y) : base.y,
    width: has("width") ? clampNumber(p.width, 0.02, 3, base.width) : base.width,
    height: has("height") ? clampNumber(p.height, 0.02, 5, base.height) : base.height,
    turn: has("turn") ? clampNumber(p.turn, -80, 80, base.turn) : base.turn,
    tiltMode:
      has("tiltMode") && (p.tiltMode === "turn" || p.tiltMode === "slant" || p.tiltMode === "rotate")
        ? p.tiltMode
        : (base.tiltMode ?? "turn"),
    tilt: has("tilt") ? clampNumber(p.tilt, -35, 35, base.tilt ?? 0) : (base.tilt ?? 0),
    slant: has("slant") ? clampNumber(p.slant, -15, 15, base.slant ?? 0) : (base.slant ?? 0),
    pitch: has("pitch") ? clampNumber(p.pitch, -80, 80, base.pitch ?? 0) : (base.pitch ?? 0),
    yaw: has("yaw") ? clampNumber(p.yaw, -80, 80, base.yaw ?? 0) : (base.yaw ?? 0),
    roll: has("roll") ? clampNumber(p.roll, -180, 180, base.roll ?? 0) : (base.roll ?? 0),
    depth: has("depth") ? clampNumber(p.depth, -1, 1, base.depth ?? 0) : (base.depth ?? 0),
    brightness: has("brightness") ? clampNumber(p.brightness, 0, 2, base.brightness) : base.brightness,
    opacity: has("opacity") ? clampNumber(p.opacity, 0, 1, base.opacity) : base.opacity,
    shadow: has("shadow") ? clampNumber(p.shadow, 0, 1, base.shadow ?? SLOT_DEFAULTS.shadow) : (base.shadow ?? SLOT_DEFAULTS.shadow),
    behind: has("behind") ? p.behind === true : base.behind === true,
    // only where it is so: a profile from before slots could be hidden is no other one for it
    ...((has("hidden") ? p.hidden === true : base.hidden === true) ? { hidden: true } : {}),
  };
}

/** The slot fields a patch may carry. */
const SLOT_KEYS = ["sections", "surface", "x", "y", "width", "height", "turn", "tiltMode", "tilt", "slant", "pitch", "yaw", "roll", "depth", "brightness", "opacity", "shadow", "behind", "hidden"];

/**
 * A new slot beside the last one: its size, look and panels, moved to the left by its width, showing the first
 * section no slot names yet (nor `taken`: what slot 1 shows when it follows the overlay windows).
 * @param {CockpitSlot[]} slots @param {string[]} taken
 * @returns {CockpitSlot}
 */
function newSlot(slots, taken) {
  const last = slots[slots.length - 1] ?? SLOT_DEFAULTS;
  const used = new Set([...taken, ...slots.flatMap((s) => s.sections)]);
  const free = Object.keys(HUD_PATH_BY_SECTION).find((k) => !used.has(k)) ?? "notices";
  return cleanSlot({ sections: [free], hidden: false, x: Math.round((last.x - last.width - 0.05) * 1000) / 1000 }, { ...last, sections: [] });
}

/**
 * A full, clean settings object: `patch` over `base`, every value checked and clamped. A patch may carry:
 * enabled, shown, place, colour, slotMode, edit, giants, hideFocus, gameLight; `slot: k` (1-based) with slot fields for that slot; `addSlot: true` (with
 * `taken`: sections a new slot should not start with); `removeSlot: k` (2 or more); or `slots: [...]` whole.
 * @param {Record<string, unknown>} patch
 * @param {CockpitSettings} [base]
 * @returns {CockpitSettings}
 */
function cleanCockpitSettings(patch, base = COCKPIT_DEFAULTS) {
  const p = patch && typeof patch === "object" ? patch : {};
  const has = (/** @type {string} */ k) => Object.prototype.hasOwnProperty.call(p, k);
  /** @type {CockpitSlot[]} */
  let slots = base.slots.length ? base.slots.map((s) => cleanSlot({}, s)) : [cleanSlot({}, SLOT_DEFAULTS)];
  if (Array.isArray(p.slots) && p.slots.length) {
    slots = p.slots.slice(0, MAX_SLOTS).map((s, i) => cleanSlot({ hidden: false, .../** @type {any} */ (s) }, slots[i] ?? slots[slots.length - 1] ?? SLOT_DEFAULTS));
  }
  let edit = has("edit") ? Math.round(clampNumber(p.edit, 0, MAX_SLOTS, base.edit)) : base.edit;
  const k = has("slot") ? Math.round(clampNumber(p.slot, 1, MAX_SLOTS, 0)) : 0;
  if (k >= 1 && k <= slots.length) {
    /** @type {Record<string, unknown>} */
    const fields = {};
    for (const key of SLOT_KEYS) if (has(key)) fields[key] = p[key];
    slots[k - 1] = cleanSlot(fields, /** @type {CockpitSlot} */ (slots[k - 1]));
  }
  if (p.addSlot === true && slots.length < MAX_SLOTS) {
    slots.push(newSlot(slots, cleanSections(p.taken)));
    edit = slots.length;
  }
  const gone = has("removeSlot") ? Math.round(clampNumber(p.removeSlot, 0, MAX_SLOTS, 0)) : 0;
  if (gone >= 2 && gone <= slots.length) {
    slots.splice(gone - 1, 1);
    if (edit === gone) edit = 0;
    else if (edit > gone) edit -= 1;
  }
  return {
    enabled: has("enabled") ? p.enabled === true : base.enabled,
    shown: has("shown") ? p.shown !== false : base.shown !== false,
    place: has("place") ? (p.place === "texture" ? "texture" : "panel") : base.place,
    colour: has("colour") ? (p.colour === "linear" || p.colour === "screen" ? p.colour : "auto") : base.colour,
    slotMode: has("slotMode") ? p.slotMode === true : base.slotMode,
    edit: Math.min(edit, slots.length),
    giants: has("giants") ? p.giants === true : base.giants,
    hideFocus: has("hideFocus") ? p.hideFocus === true : base.hideFocus,
    gameLight: has("gameLight") ? p.gameLight === true : base.gameLight,
    ownOrder: has("ownOrder") ? p.ownOrder === true : base.ownOrder === true,
    slots,
  };
}

/**
 * Each slot's cards in the order its page shows them. Up to 1.4.9 every slot followed the one card order; settings from
 * then get that order written into their slots, so nothing moves.
 * @param {CockpitSettings} s @param {string[]} order  the card order
 * @returns {CockpitSettings}
 */
function withOwnOrder(s, order) {
  return s.ownOrder ? s : { ...s, ownOrder: true, slots: s.slots.map((x) => ({ ...x, sections: inOrder(x.sections, order) })) };
}

/** `sections` by the card order; one it does not name keeps its place after the ones it does. @param {string[]} sections @param {string[]} order */
function inOrder(sections, order) {
  const rank = (/** @type {string} */ s) => {
    const i = order.indexOf(s);
    return i < 0 ? order.length : i;
  };
  return sections.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map((x) => x.s);
}

/**
 * One slot's keys in the file: `prefix` "" for slot 1 (the top-level keys), "slotK." for slot K.
 * @param {Record<string, string>} v @param {string} prefix
 * @returns {Record<string, unknown> | null}  null: no such slot (no rect)
 */
function slotFromIni(v, prefix) {
  const rect = String(v[prefix + "rect"] ?? "").split(/\s+/).map(Number);
  const hasRect = rect.length === 4 && rect.every(Number.isFinite);
  if (prefix && !hasRect) return null;
  /** @type {Record<string, unknown>} */
  const out = { sections: v[prefix + "sections"] ?? "" };
  for (const key of ["surface", "turn", "tilt", "slant", "depth", "brightness", "opacity", "shadow"]) if (v[prefix + key] !== undefined) out[key] = v[prefix + key];
  if (v[prefix + "tiltmode"] !== undefined) out.tiltMode = v[prefix + "tiltmode"];
  // 3D rotate's own values (EDEXO's keys; the DLL reads turn / pitch / roll, which are 0 outside 3D rotate)
  for (const [key, field] of [["rotpitch", "pitch"], ["rotyaw", "yaw"], ["rotroll", "roll"]])
    if (v[prefix + key] !== undefined) out[field] = v[prefix + key];
  for (const key of ["brightness", "opacity", "shadow"]) if (v[`${prefix}own${key}`] !== undefined) out[key] = v[`${prefix}own${key}`];
  out.behind = v[prefix + "behind"] === "1";
  out.hidden = v[prefix + "hidden"] === "1";
  if (hasRect) [out.x, out.y, out.width, out.height] = rect;
  return { ...out, ...ownFrom(v[prefix + "own"]) };
}

/**
 * The settings in the DLL's file (missing or odd values fall back to the defaults; slot K is there while
 * `slotK.rect` is, from 2 up).
 * @param {string} text
 * @returns {CockpitSettings}
 */
function readCockpitSettings(text) {
  const v = iniValues(text);
  /** @type {Record<string, unknown>[]} */
  const slots = [/** @type {Record<string, unknown>} */ (slotFromIni(v, ""))];
  for (let k = 2; k <= MAX_SLOTS; ++k) {
    const s = slotFromIni(v, `slot${k}.`);
    if (!s) break;
    slots.push(s);
  }
  /** @type {Record<string, unknown>} */
  const patch = {
    enabled: v.overlay !== "0" && String(v.image ?? "").toLowerCase() === "live",
    shown: v.shown !== "0",
    slotMode: v.slotmode === "1",
    giants: v.giants === "1",
    hideFocus: v.hidefocus !== "0", // a file from before 1.4.9 has no line
    gameLight: v.gamelight === "1",
    ownOrder: v.ownorder === "1", // a file from before 1.4.10 has no line
    slots,
  };
  if (v.place) patch.place = v.place;
  if (v.colour !== undefined) patch.colour = v.colour;
  if (v.edit !== undefined) patch.edit = v.edit;
  return cleanCockpitSettings(patch, { ...COCKPIT_DEFAULTS, slots: [SLOT_DEFAULTS] });
}

/*
  `gameLight`: the DLL takes the brightness of the game's own HUD from the game itself, in every frame (overlay.hlsl,
  Brightness). These stand in where it cannot: how bright the HUD has to be drawn to look as bright as the game's at full
  interface brightness (its bars and lines beside this HUD's in one picture: 0.72 of full light against 0.78 at 0.5),
  times the brightness the game saved last, and never darker than DARKEST: a HUD that is on has to be seen.
*/
const AS_THE_GAME = 0.46;
const DARKEST = 0.1;

/** @param {number} n */
const num = (n) => String(Math.round(n * 1000) / 1000);

/**
 * The DLL's settings file for these settings (the whole file, with its explanations; CRLF, as the DLL writes its own).
 * @param {CockpitSettings} s
 * @param {number | null} [light]  the game's HUD brightness as saved last (gameHudLight.cjs), for `gameLight`; null: not known
 * @param {boolean} [scanner]  the slots as a scanner shows them (slotsInScanner)
 */
function cockpitIniText(s, light = null, scanner = false) {
  /** The game's own, for every slot; null: each slot's own. */
  const same = s.gameLight && light !== null ? Math.max(DARKEST, AS_THE_GAME * light) : null;
  /** The DLL's turn. @param {CockpitSlot} slot */
  const turnOf = (slot) => (slot.tiltMode === "rotate" ? slot.yaw : 0);
  /** @param {CockpitSlot} slot @param {string} prefix @param {CockpitSlot} own */
  const slotLines = (slot, prefix, own) => {
    // 3D rotate: the DLL turns the picture; any other angle is the page's, and the DLL's stays flat
    const rotate = slot.tiltMode === "rotate";
    const gone = isHidden(s, slot);
    return [
    `${prefix}surface = ${slot.surface}`,
    `${prefix}rect = ${num(slot.x)} ${num(slot.y)} ${num(slot.width)} ${num(slot.height)}`,
    `${prefix}turn = ${num(turnOf(slot))}`,
    `${prefix}pitch = ${num(rotate ? slot.pitch : 0)}`,
    `${prefix}roll = ${num(rotate ? slot.roll : 0)}`,
    `${prefix}depth = ${num(slot.depth)}`,
    `${prefix}tiltmode = ${slot.tiltMode}`,
    `${prefix}tilt = ${num(slot.tilt)}`,
    `${prefix}slant = ${num(slot.slant)}`,
    `${prefix}rotpitch = ${num(slot.pitch)}`,
    `${prefix}rotyaw = ${num(slot.yaw)}`,
    `${prefix}rotroll = ${num(slot.roll)}`,
    `${prefix}brightness = ${num(same ?? slot.brightness)}`,
    ...(s.gameLight ? [`${prefix}ownbrightness = ${num(slot.brightness)}`] : []),
    `${prefix}opacity = ${num(gone ? 0 : slot.opacity)}`,
    `${prefix}shadow = ${num(gone ? 0 : slot.shadow)}`,
    ...(gone ? [`${prefix}ownopacity = ${num(slot.opacity)}`, `${prefix}ownshadow = ${num(slot.shadow)}`] : []),
    ...(slot.hidden ? [`${prefix}hidden = 1`] : []),
    `${prefix}behind = ${slot.behind ? 1 : 0}`,
    `${prefix}sections = ${slot.sections.join(",")}`,
    ...(slot === own ? [] : [`${prefix}own = ${ownText(own, turnOf(own))}`]),
    ];
  };
  return [
    "; EDEXO cockpit HUD. Written by EDEXO's launcher (Overlay > d3d11); the DLL reads it again",
    "; within a second when it changes, nothing to restart.",
    "; overlay: 1 draws the HUD, 0 stops. image: live (EDEXO's own HUD, while EDEXO runs) or a PNG beside this file.",
    "; place: panel (a panel of ours, placed through the nearest game panel; the rect may go past 0..1) or texture",
    ";   (drawn into the panel's own picture; slot 1 only). colour auto | linear | screen.",
    "; slotmode: 1 draws every HUD slot, 0 slot 1 only. edit: the slot with a green dotted outline (0 none).",
    "; Slot 1 is the top-level keys, slot K the slotK. ones: surface (which panel surface, by its shape at 4K); rect",
    ";   x y width height in that surface's units (the HUD keeps its shape from the width, cut at the height); turn,",
    ";   pitch, roll in degrees (3D rotate; 0 otherwise); depth toward the viewer in the surface's widths; brightness",
    ";   0..2; opacity 0..1; shadow 0..1 (a dark backing behind it, 0 none); behind 1 = behind the game's own HUD",
    ";   (place = panel); sections (EDEXO's pick; slot 1 empty = the open overlays'); tiltmode turn | slant | rotate,",
    ";   tilt and slant in degrees (EDEXO draws them into the page; the DLL skips them), rotpitch / rotyaw / rotroll",
    ";   3D rotate's values kept while another angle is picked (EDEXO's; the DLL skips them).",
    "; giants: 1 writes the colours of every gas giant the game draws to giant_scans.tsv beside this file, for EDEXO.",
    "; shown: 0 keeps the HUD out of sight (Show / hide in the launcher, or its key). hidden: 1 is a slot that is not",
    ";   shown now; ownopacity and ownshadow are its own meanwhile (EDEXO's; the DLL skips them all).",
    "; hidefocus: 1 fades the HUD out while the game shows a panel, a map or a menu (EDEXO's; the DLL skips it).",
    "; gamelight: 1 draws every slot as bright as the game's own HUD is at the moment, brightness where that cannot be",
    ";   told; ownbrightness is the slot's own meanwhile (EDEXO's; the DLL skips it).",
    "; ownorder: 1 shows each slot's sections in the order they are listed (EDEXO's; the DLL skips it).",
    "; own: where the slot is outside the scanner that is open now (EDEXO's; the DLL skips it).",
    "; A file named dump here saves the panel surfaces and their geometry to the log.",
    `overlay = ${s.enabled ? 1 : 0}`,
    "image = live",
    `shown = ${s.shown ? 1 : 0}`,
    `place = ${s.place}`,
    `colour = ${s.colour}`,
    `slotmode = ${s.slotMode ? 1 : 0}`,
    `edit = ${s.edit}`,
    `giants = ${s.giants ? 1 : 0}`,
    `hidefocus = ${s.hideFocus ? 1 : 0}`,
    `gamelight = ${s.gameLight ? 1 : 0}`,
    `ownorder = ${s.ownOrder ? 1 : 0}`,
    ...(scanner ? slotsInScanner(s) : s.slots).flatMap((slot, i) => slotLines(slot, i === 0 ? "" : `slot${i + 1}.`, s.slots[i] ?? slot)),
    "",
  ].join("\r\n");
}

/**
 * The page the cockpit shows: one merged HUD page with the cockpit's own sections when it has a pick, else those of
 * the open overlays (or of the last ones open), in their order; every section when none are known. `cockpit=1`: the
 * page has no place on a screen, so the Elite Style's angle is the one set (theme.ts currentScreenPlace), not the one
 * for wherever an off-screen window happens to sit.
 * The cards follow `order` (the launcher's card order, Overlay > Card order); without one they stay as listed.
 * @param {string[]} pathnames
 * @param {string[]} [own]
 * @param {string[]} [order]
 */
function cockpitPage(pathnames, own = [], order = []) {
  /** @type {string[]} */
  let sections = cleanSections(own);
  if (!sections.length)
    for (const p of pathnames) for (const s of hudSectionsOf(p)) if (!sections.includes(s)) sections.push(s);
  if (order.length) sections = inOrder(sections, order);
  return sections.length ? `${HUD_MERGED_PAGE}?s=${sections.join(",")}&cockpit=1` : `${HUD_MERGED_PAGE}?cockpit=1`;
}

/**
 * The card order as sections, from the HUD windows' layout order (page keys; the merged page's key names none).
 * @param {unknown} keys
 * @returns {string[]}
 */
function sectionOrderOf(keys) {
  /** @type {string[]} */
  const out = [];
  if (!Array.isArray(keys)) return out;
  for (const k of keys) {
    const s = /** @type {Record<string, string>} */ (HUD_SECTION_BY_PATH)[String(k).split("?")[0] ?? ""];
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** The DLL's settings file (log.cpp: %LOCALAPPDATA%\ED Exo Compare\hud-dll). */
function defaultIniPath() {
  const base = process.env.LOCALAPPDATA;
  return base ? path.join(base, "ED Exo Compare", "hud-dll", "edexo_hud.ini") : null;
}

/**
 * The pages the cockpit shows, by slot (0-based), for the slots it has (isShown). A slot's own pick is in its own order (withOwnOrder); slot 1 without one follows the overlays and their card
 * order.
 * @param {CockpitSettings} s @param {string[]} pathnames @param {string[]} [order]  the card order
 * @returns {Map<number, string>}
 */
function cockpitPages(s, pathnames, order = []) {
  /** @type {Map<number, string>} */
  const out = new Map();
  withOwnOrder(s, order).slots.forEach((slot, i) => {
    if (!isShown(s, slot, i)) return;
    out.set(i, i === 0 ? cockpitPage(pathnames, slot.sections, slot.sections.length ? [] : order) : cockpitPage([], slot.sections));
  });
  return out;
}

/**
 * @param {object} deps
 * @param {{ BrowserWindow: any, app?: { commandLine: { appendSwitch: (name: string) => void, removeSwitch: (name: string) => void } } }} deps.electron
 * @param {() => string | null} deps.getBaseUrl  the local server's address, null before it runs
 * @param {() => string[]} deps.getPathnames  the open overlays' pages, else the last ones open
 * @param {() => string[]} [deps.getOrder]  the card order, as sections
 * @param {() => number | null} [deps.getGameLight]  the game's own HUD brightness, 0 to 1 (gameHudLight.cjs)
 * @param {(what: string) => void} [deps.log]
 * @param {string | null} [deps.iniPath]
 * @param {string} [deps.pipeName]
 * @param {(fn: () => void, ms: number) => any} [deps.setInterval]
 * @param {() => number} [deps.now]  the clock (tests)
 */
function createHudCockpit(deps) {
  const log = deps.log ?? (() => {});
  const iniPath = deps.iniPath === undefined ? defaultIniPath() : deps.iniPath;
  const pipeName = deps.pipeName ?? PIPE_NAME;
  const every = deps.setInterval ?? setInterval;

  /**
   * One off-screen page per slot shown (0-based slot).
   * @typedef {{ win: any, page: string, fitTimer: ReturnType<typeof setInterval> | null, frames: number, slot: number, zoom: number, start: number, lookSent: string, steady: { seen: { t: number, w: number }[], zoom: number | null, grow: number }, tall: { seen: { t: number, r: number }[], use: number | null }, place: string, ready: boolean, fresh: boolean, fits: number, cap: any, sweep: (() => void) | null, clear: boolean, clearFrom: number, clearMs: number }} SlotPage
   *   `start`: its zoom until it is measured; `place`: where its measurements are from (placeOf); `ready`: its pictures go
   *   out; `fresh`: the HUD waits for it; `fits`: how often in a row it was as asked for; `clear`: there is nothing in its
   *   picture (setClear), since `clearFrom`, and for `clearMs` before that.
   * @type {Map<number, SlotPage>}
   */
  const pages = new Map();
  /** What was measured at a place (placeOf), so that coming back there nothing has to be found out again. @type {Map<string, { zoom: number, tall: number | null }>} */
  const known = new Map();
  /** From when on (inSight) a slot's measurements are those of its place, after it moved. @type {Map<number, number>} */
  const trustFrom = new Map();
  /** @type {net.Server | null} */
  let server = null;
  /**
   * The DLLs connected; `slots`: it said hello (version 2), so it takes the other slots' frames too; `away`: version 3,
   * so it fades; `size`: version 4, so it draws larger when told; `parts`: version 5, so of a picture it has only what
   * changed goes to it; `sweep`: version 6, so it turns the radar's sweep. `pending`: slots whose frame was skipped while the
   * pipe was full, sent again once it drains (a page paints only when it changes); `back`: to be told after them that the
   * HUD is there again.
   * @type {Map<net.Socket, { slots: boolean, away: boolean, size: boolean, parts: boolean, sweep: boolean, busy: boolean, back: boolean, pending: Set<number>, hello: Buffer }>}
   */
  const clients = new Map();
  /** Each slot's last picture, its header apart from it: put together they would be one more copy of 10 MB. @type {Map<number, [Buffer, Buffer]>} */
  const lastFrames = new Map();
  /** The hidden slots: with CLEAR in them, so that what they showed last is not seen again before something new is. */
  const emptied = new Set();
  /** Where each slot's radar has its sweep, as last told to the DLLs (sweepMessage). @type {Map<number, Buffer>} */
  const sweeps = new Map();
  /** Every DLL here turns it. With none connected too: then nobody sees a page's own. */
  const gameSweeps = () => [...clients.values()].every((i) => i.sweep);
  /** @param {number} slot @param {unknown} said */
  function putSweep(slot, said) {
    const m = sweepMessage(slot, said);
    if (sweeps.get(slot)?.equals(m) || (m.length === HEADER_BYTES && !sweeps.has(slot))) return;
    if (m.length === HEADER_BYTES) sweeps.delete(slot);
    else sweeps.set(slot, m);
    for (const [c, info] of clients) if (info.sweep && !c.destroyed) c.write(m);
  }
  let iniStamp = "";
  /** The game's HUD brightness that the file was last written for (`gameLight`). @type {number | null} */
  let lightWritten = null;
  /** The settings as they are seen now: in a scanner with its places for the slots (slotsInScanner). @type {CockpitSettings} */
  let settings = readCockpitSettings("");
  /** The settings as they are made. @type {CockpitSettings} */
  let chosen = settings;
  /** The file has a scanner's places. */
  let forScanner = false;
  let timer = /** @type {any} */ (null);
  /**
   * Another EDEXO (a dev run beside the installed app) already serves the pipe: wait a minute before trying again, and
   * draw nothing meanwhile (review 2026-12-18: it retried and logged every 3 s and kept painting for nobody).
   */
  let pipeBlockedUntil = 0;
  /** Slots whose paint came while every DLL was still reading the last frame: painted again on the drain. */
  const paintLater = new Set();

  /** What the game has in front (Status.json `GuiFocus`): 0 the view ahead, else a panel, a map or a menu. */
  let guiFocus = 0;
  let guiFocusAt = 0;
  /** Elite is the window in front, not the launcher. */
  let gameFront = false;
  /** The scanner (its `GuiFocus`) whose own HUD profile is in use, as the launcher says; 0: none (hudProfiles.js). */
  let screen = 0;
  /** The launcher is changing the profile (`hold`), and it was done a moment ago (PLACED_MS): their timers. */
  let held = /** @type {any} */ (null);
  let placing = /** @type {any} */ (null);
  let away = false;
  let awaySince = 0;
  /** How long the HUD was hidden, over the whole run. */
  let hiddenMs = 0;
  /**
   * The HUD out of the way while the game shows something else (owner, 2026-12-23: "if GuiFocus is something else that
   * isnt a 0, the EDEXO GUI gets hidden"): nothing doubled, nothing over or behind other text. Not while a slot is being
   * placed from the launcher: it has to be seen then. Back in the game it is as always, also with the launcher's dialog
   * left open. A scanner's own profile shows in that scanner and nowhere else: on the way in and
   * out the HUD stays away until the launcher has changed the profile, or for SCREEN_LEFT_MS if it never does. And so it
   * does while a profile changes, until its pages are as they stay (SETTLE_STEP_MS). Hidden by hand (`shown`), it is away
   * whatever else is so.
   */
  function lookAway() {
    if (screen && guiFocus !== screen && now() - guiFocusAt >= SCREEN_LEFT_MS) screen = 0;
    const covered = settings.hideFocus && (screen ? guiFocus !== screen : guiFocus > 0);
    const unsettled = !!placing || [...pages.values()].some((sp) => sp.fresh);
    const want = !settings.shown || !!held || (covered && !(settings.edit && !gameFront)) || (unsettled && !settings.edit);
    if (want === away) return;
    if (away) hiddenMs += now() - awaySince;
    else awaySince = now();
    away = want;
    for (const [c, info] of clients) tellAway(c, info);
    if (!away) repaintAll(); // what was painted meanwhile was not sent
  }
  /** Back only behind the pictures still waiting for the pipe. @param {net.Socket} c @param {{ away: boolean, back: boolean, pending: Set<number> }} info */
  function tellAway(c, info) {
    info.back = !away && info.pending.size > 0;
    if (info.away && !info.back && !c.destroyed) c.write(awayMessage(away, AWAY_FADE_MS));
  }
  /** The time the HUD has been in sight: it stands still while it is away. */
  const inSight = () => (away ? awaySince : now()) - hiddenMs;
  /**
   * Whether there is something in the slot. What the DLL measures of CLEAR is nothing to go by, so without it the slot's
   * time stands still, as it does while the HUD is away.
   * @param {SlotPage} sp @param {boolean} clear
   */
  function setClear(sp, clear) {
    if (clear === sp.clear) return;
    sp.clear = clear;
    if (clear) sp.clearFrom = inSight();
    else {
      sp.clearMs += inSight() - sp.clearFrom;
      trustFrom.set(sp.slot, Math.max(trustFrom.get(sp.slot) ?? 0, inSight() + MEASURED_MS));
    }
  }

  /**
   * The launcher changes the profile from here (`on`) to there. Then every page has to be as it stays, and the DLL to have
   * read where the slots are now, before the HUD is back. Into a scanner or out of it the HUD is on its way out already
   * (setGuiFocus): then what is left of the fade is waited for, or its last picture shows at the new profile's place.
   * @param {boolean} on
   * @returns {number} how long until the HUD is out of sight
   */
  function hold(on) {
    if (on && guiFocus !== screen) screen = 0; // out of it: what comes now is for the cockpit
    const faded = away ? now() - awaySince : 0; // negative: the clock was set back
    const was = held;
    clearTimeout(held);
    held = null;
    if (on) held = later(() => hold(false), HOLD_MOST_MS);
    else if (was) {
      waitPlaced();
      for (const sp of pages.values()) unsettle(sp, true);
    }
    lookAway();
    return on && clients.size > 0 ? AWAY_FADE_MS - Math.min(AWAY_FADE_MS, Math.max(0, faded)) : 0;
  }
  /** The HUD away until the DLL has read where the slots are now. */
  function waitPlaced() {
    clearTimeout(placing);
    placing = later(() => {
      placing = null;
      lookAway();
    }, PLACED_MS);
  }
  /** Whether the file has to have a scanner's places. @param {CockpitSettings} s */
  const wantsScanner = (s) => screen !== 0 && s.enabled && slotsInScanner(s) !== s.slots;
  /** A timer that keeps nothing running. @param {() => void} fn @param {number} ms */
  function later(fn, ms) {
    const t = setTimeout(fn, ms);
    if (typeof t.unref === "function") t.unref();
    return t;
  }

  /** Where a slot is and how it is drawn: what its measurements depend on. @param {number} slot */
  function placeOf(slot) {
    const s = settings.slots[slot] ?? SLOT_DEFAULTS;
    const angles = s.tiltMode === "rotate" ? [s.pitch, s.yaw, s.roll] : [];
    return JSON.stringify([size, look && look.detail, settings.place, s.surface, s.x, s.y, s.width, s.height, s.depth, ...angles]);
  }
  /** What was measured where a page is, kept. @param {SlotPage} sp */
  function keepMeasured(sp) {
    if (sp.steady.zoom == null || inSight() < (trustFrom.get(sp.slot) ?? 0)) return;
    known.delete(sp.place);
    known.set(sp.place, { zoom: sp.steady.zoom, tall: sp.tall.use });
    for (const old of known.keys()) if (known.size > MOST_PLACES) known.delete(old);
  }
  /** The slots that are somewhere else now, or drawn in another way: what is known of there counts, the last numbers do not. */
  function slotsMoved() {
    for (const sp of pages.values()) {
      const place = placeOf(sp.slot);
      if (place === sp.place) continue;
      keepMeasured(sp);
      sp.place = place;
      trustFrom.set(sp.slot, inSight() + MEASURED_MS);
      const k = known.get(place);
      sp.start = k?.zoom ?? sp.steady.zoom ?? sp.start;
      sp.steady = { seen: [], zoom: k?.zoom ?? null, grow: 0 };
      sp.tall = { seen: [], use: k ? k.tall : sp.tall.use };
    }
  }

  /** No picture of this page until it is as asked for; `fresh`: nor the HUD itself. @param {SlotPage} sp @param {boolean} fresh */
  function unsettle(sp, fresh) {
    const running = !sp.ready;
    sp.ready = false;
    sp.fresh ||= fresh;
    sp.fits = 0;
    if (running) return;
    sp.cap = later(() => {
      log(`cockpit: slot ${sp.slot + 1} shown as it is, not the size asked for after ${SETTLE_MOST_MS / 1000} s`);
      settled(sp);
    }, SETTLE_MOST_MS);
    void settle(sp);
  }
  /** @param {SlotPage} sp */
  async function settle(sp) {
    while (!sp.ready && pages.get(sp.slot) === sp) {
      await fitToPage(sp);
      if (sp.fits > 1) repaint(sp.slot); // the picture that makes it ready (paint)
      await new Promise((r) => setTimeout(r, SETTLE_STEP_MS));
    }
  }
  /** @param {SlotPage} sp */
  function settled(sp) {
    clearTimeout(sp.cap);
    if (sp.ready || pages.get(sp.slot) !== sp) return;
    sp.ready = true;
    sp.fresh = false;
    lookAway();
    repaint(sp.slot);
  }

  /** How large the DLL draws the panels. */
  let size = 1;
  /** @param {number} next */
  function setSize(next) {
    if (next === size) return;
    size = next;
    for (const [c, info] of clients) if (info.size && !c.destroyed) c.write(sizeMessage(size));
    slotsMoved();
    log(`cockpit: panels at ${size} times their size`);
  }

  /** Every page painted again: a DLL that just connected gets today's picture, not a stale or missing one. */
  function repaintAll() {
    for (const s of pages.keys()) repaint(s);
  }
  /** @param {number} slot */
  function repaint(slot) {
    const win = pages.get(slot)?.win;
    try {
      if (win && !win.isDestroyed() && typeof win.webContents.invalidate === "function") win.webContents.invalidate();
    } catch {
      /* a page going away */
    }
  }

  /**
   * The slot's last picture, or `part`: what changed in it since the one before. Every DLL here has that one, from its
   * hello on, or is busy: then the last one waits for it, whole.
   * @param {net.Socket} c @param {number} slot @param {[Buffer, Buffer] | null} [part]
   */
  function writeTo(c, slot, part = null) {
    const info = clients.get(c);
    const whole = lastFrames.get(slot);
    if (!info || !whole || c.destroyed || (slot > 0 && !info.slots)) return;
    if (info.busy) {
      info.pending.add(slot);
      return;
    }
    const frame = part && info.parts ? part : whole;
    c.write(frame[0]);
    if (!c.write(frame[1])) {
      info.busy = true;
      c.once("drain", () => {
        info.busy = false;
        const again = [...info.pending];
        info.pending.clear();
        for (const s of again) writeTo(c, s);
        if (info.back) tellAway(c, info);
        for (const s of paintLater) repaint(s);
        paintLater.clear();
      });
    }
  }

  /**
   * A slot's new picture to every DLL: all of it, or the part that changed where that is less than half. One like the
   * picture before is not sent.
   * @param {number} slot @param {Buffer} px @param {number} width @param {number} height
   */
  function send(slot, px, width, height) {
    const flags = FLAG_PREMULTIPLIED | FLAG_BGRA;
    const was = lastFrames.get(slot);
    const alike = !!was && was[0].readUInt32LE(8) === width && was[0].readUInt32LE(12) === height;
    const part = alike ? changedPart(was[1], px, width, height) : null;
    if (alike && !part) return;
    lastFrames.set(slot, [frameHeader(width, height, flags, slot), px]);
    const small = !!part && part.width * part.height * 2 < width * height && [...clients.values()].some((i) => i.parts);
    const message = small ? partMessage(px, width, height, flags, slot, part) : null;
    for (const c of clients.keys()) writeTo(c, slot, message);
  }

  function startPipe() {
    if (server) return;
    server = net.createServer((sock) => {
      const info = { slots: false, away: false, size: false, parts: false, sweep: false, busy: false, back: false, pending: new Set(), hello: Buffer.alloc(0) };
      clients.set(sock, info);
      log(`cockpit: the game's DLL connected (${clients.size})`);
      repaintAll();
      sock.on("error", () => {});
      sock.on("close", () => {
        clients.delete(sock);
        log("cockpit: the game's DLL left");
      });
      // A DLL that knows HUD slots says so first: "EDXC" and its version (2). An older one sends nothing and gets
      // slot 1 only, in the version-1 frames it reads.
      sock.on("data", (/** @type {Buffer} */ d) => {
        if (info.slots || info.hello.length >= HELLO_BYTES) return;
        info.hello = Buffer.concat([info.hello, d]).subarray(0, HELLO_BYTES);
        if (info.hello.length < HELLO_BYTES) return;
        if (info.hello.readUInt32LE(0) === HELLO_MAGIC && info.hello.readUInt32LE(4) >= FRAME_VERSION_SLOTS) {
          info.slots = true;
          info.away = info.hello.readUInt32LE(4) >= FRAME_VERSION_AWAY;
          info.size = info.hello.readUInt32LE(4) >= FRAME_VERSION_SIZE;
          info.parts = info.hello.readUInt32LE(4) >= FRAME_VERSION_PART;
          info.sweep = info.hello.readUInt32LE(4) >= FRAME_VERSION_SWEEP;
          log("cockpit: the DLL draws HUD slots");
          if (info.away && away) sock.write(awayMessage(true, 0));
          if (info.size && size !== 1) sock.write(sizeMessage(size));
          for (const s of lastFrames.keys()) if (s > 0) writeTo(sock, s);
          for (const m of sweeps.values()) if (info.sweep) sock.write(m);
          for (const sp of pages.values()) void sendLook(sp); // who turns the sweep
        }
      });
      writeTo(sock, 0);
    });
    server.on("error", (e) => {
      const code = e && /** @type {any} */ (e).code;
      server = null;
      if (code === "EADDRINUSE") {
        if (!pipeBlockedUntil) log("cockpit: another EDEXO already serves the cockpit HUD; trying again each minute");
        pipeBlockedUntil = Date.now() + 60_000;
        stopPages();
      } else log(`cockpit: pipe error ${code}`);
    });
    server.on("listening", () => {
      if (pipeBlockedUntil) log("cockpit: the pipe is ours again");
      pipeBlockedUntil = 0;
    });
    server.listen(pipeName);
  }

  function stopPipe() {
    for (const c of clients.keys()) c.destroy();
    clients.clear();
    if (server) server.close();
    server = null;
  }

  /** @type {CockpitLook | null} */
  let look = null;
  /**
   * What one slot's page is handed: the shared Look and that slot's own angle (swing / slant, owner 2026-12-15), in the
   * shape of the launcher's HUD settings (theme.ts serverPref), and how tall it can be (steadyTall).
   * @param {number} slot
   */
  function lookFor(slot) {
    const s = settings.slots[slot] ?? SLOT_DEFAULTS;
    const tall = pages.get(slot)?.tall.use;
    const place = { ...(look ?? {}), scale: 1, sweep: gameSweeps(), ...(tall ? { maxHeight: pageMaxHeight(tall) } : {}) };
    // HUD size 1: in the cockpit the slot's Width sizes it, and the page's size only moved the zoom (MEASURE_PAGE).
    // 3D rotate: the DLL turns the picture, so the page is drawn flat
    if (s.tiltMode === "rotate") return { ...place, tiltMode: "turn", tilt: 0, slant: 0 };
    return { ...place, tiltMode: s.tiltMode ?? "turn", tilt: s.tilt ?? 0, slant: s.slant ?? 0 };
  }
  /** The Look to one page, when it has another (the page's own hook, main.tsx). @param {SlotPage} sp */
  async function sendLook(sp) {
    const w = sp.win;
    if (!w || w.isDestroyed() || typeof w.webContents.executeJavaScript !== "function") return;
    const json = JSON.stringify(lookFor(sp.slot));
    if (sp.lookSent === json) return;
    try {
      const done = await w.webContents.executeJavaScript(
        `typeof window.__edexoCockpitLook === "function" ? (window.__edexoCockpitLook(${json}), 1) : 0`,
        true,
      );
      if (done === 1 && sp.win === w) sp.lookSent = json;
    } catch {
      // still loading: the next fit tries again
    }
  }

  const now = typeof deps.now === "function" ? deps.now : Date.now;
  const seenPath = iniPath ? path.join(path.dirname(iniPath), "edexo_hud.seen") : null;
  let seenStamp = "";
  /** Per slot: its picture's width on the screen, and how tall it can be by its width. */
  let seen = { widths: readSeenWidths(""), tall: readSeenTall("") };
  /** The DLL's measurements (edexo_hud.seen), read again when the file changed. */
  function readMeasured() {
    if (!seenPath) return seen;
    let stamp = "";
    try {
      const st = fs.statSync(seenPath);
      stamp = `${st.mtimeMs}:${st.size}`;
    } catch {
      stamp = "";
    }
    if (stamp !== seenStamp) {
      seenStamp = stamp;
      let text = "";
      try {
        text = stamp ? fs.readFileSync(seenPath, "utf8") : "";
      } catch {
        text = "";
      }
      seen = { widths: readSeenWidths(text), tall: readSeenTall(text) };
    }
    return seen;
  }

  let loading = 0;
  /** The next page to load joins the others' process, until the answer is called. @returns {() => void} */
  function joinProcess() {
    const line = deps.electron.app?.commandLine;
    if (loading++ === 0) line?.appendSwitch(ONE_PROCESS);
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(cap);
      if (--loading === 0) line?.removeSwitch(ONE_PROCESS);
    };
    const cap = setTimeout(end, LOAD_MS);
    if (typeof cap.unref === "function") cap.unref();
    return end;
  }
  /** When the pages' process last went away. */
  let goneAt = -Infinity;

  /** @param {number} slot @param {string} page */
  function startPage(slot, page) {
    const base = deps.getBaseUrl();
    if (!base) return;
    const had = pages.get(slot);
    if (had && had.win && !had.win.isDestroyed() && had.page === page) return;
    stopPage(slot);
    const place = placeOf(slot);
    const here = known.get(place);
    const zoom = here?.zoom ?? had?.zoom ?? ZOOM;
    const { BrowserWindow } = deps.electron;
    const win = new BrowserWindow({
      width: Math.round(CSS_WIDTH * zoom),
      height: Math.round(CSS_HEIGHT * zoom),
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      skipTaskbar: true,
      focusable: false,
      webPreferences: {
        offscreen: true,
        backgroundThrottling: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
        // Its zoom is its own (slotZoom): cockpitPreload.cjs.
        preload: path.join(__dirname, "cockpitPreload.cjs"),
        // Of the process, not of the page: the slots share one, so each page starts at this zoom and is told its own.
        additionalArguments: [`--edexo-cockpit-zoom=${ZOOM}`],
        // In memory, the slots' own (ONE_PROCESS).
        partition: PAGE_SESSION,
      },
    });
    /** @type {SlotPage} */
    const sp = {
      win,
      page,
      fitTimer: null,
      frames: 0,
      slot,
      zoom,
      start: zoom,
      lookSent: "",
      steady: { seen: [], zoom: here?.zoom ?? null, grow: 0 },
      tall: { seen: [], use: here?.tall ?? null },
      place,
      ready: true, // until unsettle, below
      fresh: false,
      fits: 0,
      cap: null,
      sweep: null,
      clear: emptied.delete(slot),
      clearFrom: inSight(),
      clearMs: 0,
    };
    // A page that has loaded has no Look yet, and the zoom every page starts with: handed over now, or on the next fit.
    win.webContents.on("did-finish-load", () => {
      sp.lookSent = "";
      if (sp.zoom !== ZOOM) win.webContents.send("cockpit-zoom", sp.zoom);
      void sendLook(sp);
    });
    win.webContents.on("ipc-message", (/** @type {any} */ _e, /** @type {string} */ what, /** @type {unknown} */ said) => {
      if (what !== "cockpit-sweep" || pages.get(slot) !== sp) return;
      const put = () => {
        if (sp.sweep !== put) return; // something newer was said, or it is out already
        sp.sweep = null;
        putSweep(slot, said);
      };
      sp.sweep = put;
      later(put, SWEEP_WAIT_MS);
    });
    // The other slots' pages went with it: each is made anew (check).
    win.webContents.on("render-process-gone", (/** @type {any} */ _e, /** @type {any} */ d) => {
      log(`cockpit: slot ${slot + 1}'s page gone (${d && d.reason})`);
      goneAt = now();
      if (pages.get(slot) === sp) stopPage(slot);
    });
    pages.set(slot, sp);
    win.webContents.setFrameRate(FRAME_RATE);
    win.webContents.on(
      "paint",
      /** @param {any} _e @param {any} _dirty @param {any} image */ (_e, _dirty, image) => {
        if (!sp.ready && sp.fits < 2) return;
        if (!clients.size) return settled(sp);
        // Hidden in every game: nobody sees this picture (lookAway asks for a fresh one). The one the HUD waits for has to
        // be there before it.
        if (sp.ready && away && [...clients.values()].every((i) => i.away)) return;
        // Every DLL still busy with the last frame: no copy now (8 MB a frame at Detail 2), a fresh paint on the drain.
        if ([...clients.values()].every((i) => i.busy)) {
          paintLater.add(slot);
          return;
        }
        const { width, height } = image.getSize();
        const px = image.toBitmap();
        if (!width || !height || px.length !== width * height * 4) return;
        if (width > MAX_SIDE || height > MAX_SIDE) return;
        setClear(sp, isClear(px));
        // The slot being placed is sent as it is: its outline has to be seen.
        if (sp.clear && settings.edit !== slot + 1) send(slot, CLEAR, MAX_SIDE, 1);
        else send(slot, px, width, height);
        sp.sweep?.();
        if (++sp.frames === 1) log(`cockpit: slot ${slot + 1} first frame ${width}x${height}`);
        settled(sp);
      },
    );
    // The page goes only to the local server; anything else it tries to open is refused.
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (/** @type {any} */ e) => e.preventDefault());
    const joined = joinProcess();
    win.loadURL(`${base}${page}`)
      .catch((/** @type {any} */ e) => log(`cockpit: page did not load (${e && e.message})`))
      .finally(joined);
    log(`cockpit: slot ${slot + 1} drawing ${page} off screen`);
    sp.fitTimer = setInterval(() => sp.ready && void fitToPage(sp), FIT_MS);
    if (sp.fitTimer && typeof sp.fitTimer.unref === "function") sp.fitTimer.unref();
    unsettle(sp, false);
  }

  /** The window as tall as the page's content and as wide as the HUD's size (see FIT_MS). @param {SlotPage} sp */
  async function fitToPage(sp) {
    const w = sp.win;
    if (!w || w.isDestroyed() || typeof w.webContents.executeJavaScript !== "function") return;
    /*
      A hidden HUD is not measured: its last value, often of the view already turned away, stood alone after a minute on
      a map and the page came back in another size. So the minute stands still with it.
    */
    const at = (sp.clear ? sp.clearFrom : inSight()) - sp.clearMs;
    const measured = away || sp.clear || inSight() < (trustFrom.get(sp.slot) ?? 0) ? null : readMeasured();
    steadyTall(sp.tall, measured?.tall.get(sp.slot), at);
    await sendLook(sp); // first: it changes the page's height
    let m = null;
    try {
      m = await w.webContents.executeJavaScript(MEASURE_PAGE, true);
    } catch {
      return; // still loading, or gone
    }
    if (w !== sp.win || w.isDestroyed()) return;
    const detail = look && typeof look.detail === "number" ? look.detail : DETAIL_DEFAULT;
    const picked = steadyZoom(sp.steady, measured?.widths.get(sp.slot), m && m.sc, detail, at);
    const z = zoomThatFits(sp.steady.zoom ?? sp.start, m && m.h, picked ? 0 : sp.zoom);
    sp.fits = z === sp.zoom && pageFits(m) ? sp.fits + 1 : 0;
    if (z !== sp.zoom) {
      sp.zoom = z;
      if (sp.ready) unsettle(sp, false); // its zoom and its window's size do not change in the same picture
      w.webContents.send("cockpit-zoom", z);
      log(`cockpit: slot ${sp.slot + 1} drawn at ${z}x (detail ${detail}x)`);
    }
    const want = cockpitWindowSize(m, sp.zoom);
    if (!want) return;
    const [cw, ch] = w.getSize();
    if (Math.abs(cw - want.width) <= 1 && Math.abs(ch - want.height) <= 2) {
      // Its window is right and it is laid out at another width all the same: its zoom never reached it.
      if (!pageWide(m)) w.webContents.send("cockpit-zoom", sp.zoom);
      return;
    }
    w.setSize(want.width, want.height);
    log(`cockpit: page ${want.width}x${want.height}`);
  }

  /** @param {number} slot */
  function stopPage(slot) {
    const sp = pages.get(slot);
    if (!sp) return;
    keepMeasured(sp);
    if (sp.fitTimer) clearInterval(sp.fitTimer);
    clearTimeout(sp.cap);
    if (sp.win && !sp.win.isDestroyed()) sp.win.destroy();
    pages.delete(slot);
    lastFrames.delete(slot);
    sp.sweep = null;
    putSweep(slot, null);
  }

  function stopPages() {
    for (const slot of [...pages.keys()]) stopPage(slot);
  }

  /** Read the settings file again when it changed; start or stop with it. */
  function check() {
    if (!iniPath) return;
    let stamp = "";
    try {
      const st = fs.statSync(iniPath);
      stamp = `${st.mtimeMs}:${st.size}`;
    } catch {
      stamp = "";
    }
    const text = stamp !== iniStamp ? readFile() : null;
    if (text !== null) {
      iniStamp = stamp;
      const next = readCockpitSettings(text);
      if (next.enabled !== settings.enabled) log(`cockpit: ${next.enabled ? "on" : "off"} (the DLL's settings)`);
      const placed = settings.edit !== next.edit;
      chosen = next;
      forScanner = isForScanner(text);
      settings = forScanner ? { ...next, slots: slotsInScanner(next) } : next;
      slotsMoved();
      if (placed) for (const sp of pages.values()) if (sp.clear) repaint(sp.slot);
    }
    if (settings.enabled && settings.gameLight) {
      const light = gameLight();
      if (light !== lightWritten) {
        lightWritten = light; // first: setSettings comes back here
        if (!setSettings({}).ok) lightWritten = null;
      }
    }
    if (settings.enabled && Date.now() < pipeBlockedUntil) {
      stopPages();
    } else if (settings.enabled) {
      startPipe();
      // also follows a change of the open overlays (slot 1 without its own pick)
      const want = cockpitPages(settings, deps.getPathnames(), cardOrder());
      for (const slot of [...pages.keys()]) {
        if (want.has(slot)) continue;
        if (isHidden(settings, settings.slots[slot])) {
          send(slot, CLEAR, MAX_SIDE, 1);
          emptied.add(slot);
        }
        stopPage(slot);
      }
      if (now() - goneAt >= GONE_REST_MS) for (const [slot, page] of want) startPage(slot, page);
    } else {
      stopPages();
      stopPipe();
    }
    lookAway(); // with the pages that are to come
    if (!held && wantsScanner(chosen) !== forScanner) setSettings({}); // EDEXO ended in a scanner, or the launcher never said they left
  }

  /** Empty when it is not there; null: it is, and another program holds it. Taken for empty, everything set would be gone. @returns {string | null} */
  function readFile() {
    try {
      return iniPath ? fs.readFileSync(iniPath, "utf8") : "";
    } catch (e) {
      return /** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT" ? "" : null;
    }
  }

  const gameLight = () => (deps.getGameLight ? deps.getGameLight() : null);

  /** The card order of the HUD over the game, as sections. */
  function cardOrder() {
    return deps.getOrder ? deps.getOrder() : [];
  }

  /**
   * The settings a patch goes over. Whole slots that do not say they are in their own order (a settings file saved by
   * 1.4.9) get the card order.
   * @param {CockpitSettings} s @param {any} patch
   */
  function basisFor(s, patch) {
    return { ...withOwnOrder(s, cardOrder()), ownOrder: !Array.isArray(patch?.slots) };
  }

  /**
   * Change some settings; the file is written again (atomically) only when they changed. Either way the pages are
   * looked at at once (an empty patch: after the card order changed).
   * @param {Record<string, unknown>} patch
   */
  function setSettings(patch) {
    if (patch && Object.prototype.hasOwnProperty.call(patch, "screen")) {
      const { screen: to, ...rest } = patch;
      screen = Number(to) || 0;
      if (!Object.keys(rest).length && wantsScanner(chosen) === forScanner) {
        lookAway();
        return { ok: true };
      }
      patch = rest;
    }
    if (patch && Object.prototype.hasOwnProperty.call(patch, "hold")) return { ok: true, wait: hold(patch.hold === true) };
    // The Look is not the DLL's: kept here, handed to the pages (cleanCockpitLook).
    if (patch && Object.prototype.hasOwnProperty.call(patch, "look")) {
      const next = cleanCockpitLook(patch.look);
      if (JSON.stringify(next) !== JSON.stringify(look)) {
        const detailChanged = (next && next.detail) !== (look && look.detail);
        look = next;
        for (const sp of pages.values()) {
          if (detailChanged) {
            keepMeasured(sp);
            sp.place = placeOf(sp.slot);
            sp.start = sp.steady.zoom ?? sp.start;
            sp.steady.zoom = null; // its size is picked again on the next fit
          }
          void sendLook(sp);
        }
      }
      const rest = { ...patch };
      delete rest.look;
      if (!Object.keys(rest).length) return { ok: true, settings: told(readCockpitSettings(readFile() ?? cockpitIniText(chosen))) };
      patch = rest;
    }
    if (!iniPath) return { ok: false, error: "no LOCALAPPDATA" };
    const before = readFile();
    if (before === null) return { ok: false, error: "another program holds the settings file; try again" };
    const was = readCockpitSettings(before);
    // One moved in a scanner goes from where it is seen, and the others stay beside it: now they are all there on purpose.
    const moves = patch && (patch.addSlot === true || (patch.slot !== undefined && PLACE_KEYS.some((k) => patch[k] !== undefined)));
    if (moves && wantsScanner(was)) was.slots = slotsInScanner(was).map((x, i) => ({ .../** @type {CockpitSlot} */ (was.slots[i]), ...placeIn(x) }));
    const next = withOwnOrder(cleanCockpitSettings(patch, basisFor(was, patch)), cardOrder());
    const scanner = wantsScanner(next);
    const text = cockpitIniText(next, next.gameLight ? gameLight() : null, scanner);
    if (text !== before)
      try {
        fs.mkdirSync(path.dirname(iniPath), { recursive: true });
        writeFileAtomic(iniPath, text);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    if (scanner !== isForScanner(before)) waitPlaced();
    check();
    for (const sp of pages.values()) void sendLook(sp); // a slot's angle
    return { ok: true, settings: told(next) };
  }

  /** What the launcher hears: the settings, and in a scanner where its panels have the slots now. @param {CockpitSettings} s */
  function told(s) {
    if (!screen) return { ...s, look };
    const seen = wantsScanner(s) ? slotsInScanner(s) : s.slots;
    return { ...s, look, inScanner: seen.map((x, i) => (x.surface === s.slots[i]?.surface ? null : placeIn(x))) };
  }

  return {
    start() {
      if (timer) return;
      // An outline left from a session that ended with the dialog open goes.
      const text = readFile();
      if (text && readCockpitSettings(text).edit) setSettings({ edit: 0 });
      // The DLL turns a slot only in 3D rotate (owner 2026-12-15): an older file's turn elsewhere is written back as 0.
      const had = text ? readCockpitSettings(text).slots : [];
      if (had.some((s) => s.turn !== 0 && s.tiltMode !== "rotate")) {
        setSettings({ slots: had.map((s) => ({ ...s, turn: 0 })) });
        log("cockpit: the DLL's turn set back to 0 (swing / slant replace it; 3D rotate has its own)");
      }
      check();
      timer = every(check, CHECK_MS);
      if (timer && typeof timer.unref === "function") timer.unref();
    },
    check,
    /** Status.json's `GuiFocus` changed. @param {number} focus */
    setGuiFocus(focus) {
      guiFocus = focus;
      guiFocusAt = now();
      lookAway();
    },
    /** Elite came to the front, or another window did. @param {boolean} front */
    setGameFront(front) {
      gameFront = front;
      lookAway();
    },
    /** The commander got into a Rhino, or out of it. @param {boolean} inside */
    setRhino(inside) {
      setSize(inside ? RHINO_SIZE : 1);
    },
    dispose() {
      if (timer) clearInterval(timer);
      timer = null;
      clearTimeout(held);
      clearTimeout(placing);
      stopPages();
      stopPipe();
    },
    state: () => ({
      wanted: settings.enabled,
      page: pages.get(0)?.page ?? "",
      pages: [...pages].map(([slot, sp]) => ({ slot: slot + 1, page: sp.page })),
      clients: clients.size,
      frames: pages.get(0)?.frames ?? 0,
    }),
    /** The settings as the launcher's d3d11 tab shows them (defaults when the file is not there; none while it is held). */
    getSettings() {
      const text = readFile();
      if (text === null) return { unavailable: true };
      return { ...told(withOwnOrder(readCockpitSettings(text), cardOrder())), file: iniPath, fileFound: text !== "" };
    },
    /** Change some settings (cleanCockpitSettings' patch): the whole file written again (atomically), looked at at once. */
    setSettings,
  };
}

module.exports = {
  createHudCockpit,
  changedPart,
  frameHeader,
  cockpitPage,
  cockpitPages,
  sectionOrderOf,
  readCockpitSettings,
  cleanCockpitSettings,
  cockpitIniText,
  cockpitWindowSize,
  readSeenWidths,
  readSeenTall,
  slotZoom,
  steadyZoom,
  steadyTall,
  pageMaxHeight,
  cleanCockpitLook,
  COCKPIT_DEFAULTS,
  MAX_SLOTS,
  FRAME_MAGIC,
  HELLO_MAGIC,
  FLAG_PREMULTIPLIED,
  FLAG_BGRA,
  FRAME_VERSION_AWAY,
  FRAME_VERSION_SIZE,
  FRAME_VERSION_PART,
  FRAME_VERSION_SWEEP,
  RHINO_SIZE,
  AWAY_FADE_MS,
};
