// @ts-check
"use strict";
/*
  How large a slot's page of the cockpit HUD is drawn: what is asked of the page (its content's height, whether it is as it
  stays), what edexo_hud.dll measured of it on the screen, and the zoom and the greatest height that follow from both
  (hudCockpit.cjs asks once a second and sets them).
*/
const { MAX_SLOTS } = require("./hudSlotPlaces.cjs");

/** The page's own width (the overlay's), drawn 1.5 times over so the cockpit copy stays sharp. */
const CSS_WIDTH = 404;
const CSS_HEIGHT = 667;
const ZOOM = 1.5;
/** As tall as a page is drawn. */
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
  A texel per screen pixel: a picture of 970 px shown about 530 px wide, shrunk through mips, is far softer than the HUD
  windows. edexo_hud.dll measures how wide each slot shows (an occlusion query, its turn allowed for) and writes
  `slotK = <px>` to edexo_hud.seen beside its settings; each slot's page is drawn at the zoom that makes its picture that
  wide, so Chromium draws the text at the size it is seen.
*/
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
/*
  Steady: every change of zoom is a new page size and a new picture in the DLL, seen as a jump, and the measured width
  follows the view (65 changes in 5 minutes when each one counted): smaller when they look away (the panel partly off
  screen is not counted) or sit back. So a slot is drawn for the largest width of the last minute, grows only when that is
  15 % more for 3 s running, and shrinks only once a whole minute was 15 % smaller.
*/
const HOLD_MS = 60_000;
const ZOOM_BAND = 0.15;
const GROW_TICKS = 3;
/**
 * The picture drawn this much wider than it shows: a slot shows at a slant, and crisp text one texel per pixel steps
 * along a slanted line (numbers one higher, one lower). 1 = sharpest; more = smoother and softer. The d3d11 Look's Detail.
 */
const DETAIL_DEFAULT = 2;
const DETAILS = [1, 1.25, 1.5, 2];

/**
 * One slot's zoom, steadied (see HOLD_MS): `st` keeps the widths seen in the last minute, the zoom in use and how long a
 * bigger one has been wanted. Returns the new zoom when it should change, else null.
 * @param {{ seen: { t: number, w: number }[], zoom: number | null, grow: number }} st
 * @param {number | undefined} width  the DLL's latest measurement (px on screen)
 * @param {unknown} sc  the page's HUD size
 * @param {number} detail
 * @param {number} now
 * @param {boolean} [flat]  on the screen: its width is known, and follows no view
 * @returns {number | null}
 */
function steadyZoom(st, width, sc, detail, now, flat = false) {
  if (flat) {
    const z = slotZoom(width, sc);
    if (!z || z === st.zoom) return null;
    st.zoom = z;
    return z;
  }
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
  No list past the edge of the screen. The DLL also measures how tall each slot can be before it leaves the screen, by its
  width (`slotK.tall`, in thousandths); the page is told and shows fewer rows (src/client/hud/fitRows.ts). Where that edge
  lies moves as they look around, so the middle value of the last minute counts, and only a real change of it moves the
  list.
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

module.exports = {
  CSS_WIDTH,
  CSS_HEIGHT,
  ZOOM,
  MAX_SIDE,
  DETAIL_DEFAULT,
  DETAILS,
  MEASURE_PAGE,
  cockpitWindowSize,
  pageFits,
  pageWide,
  steadyZoom,
  steadyTall,
  pageMaxHeight,
  zoomThatFits,
  readSeenWidths,
  readSeenTall,
  slotZoom,
};
