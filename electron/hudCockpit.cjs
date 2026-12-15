// @ts-check
"use strict";

/*
  The HUD in the cockpit (owner test only; docs/spec-hud-float-14122026.md §13, step 3).

  edexo_hud.dll (native/edexo-hud) sits in the game's d3d11 chain and draws a picture into a cockpit panel's own
  surface, so it rides the cockpit as the game's panels do. With `image = live` in its settings file it takes that
  picture from here: EDEXO's own HUD page, the same page and theme as the overlay windows, drawn off screen, each frame
  sent down a local pipe. Nothing runs while the settings file does not say `live` (checked every few seconds), and
  nothing is read from the game: the pipe only carries pictures out.

  Frame on the pipe: a 24-byte header (magic "EDXH", version 1, width, height, flags, byte count; little endian), then
  width x height BGRA pixels, alpha premultiplied (Chromium's off-screen frames). HUD slots (owner, 2026-12-15): each
  slot is a page of its own; slot 1's frames stay version 1, another slot's are version 2 with a 28-byte header (the
  slot, 0-based, after the byte count), sent only to a DLL that said "EDXC" + version 2 first (an older DLL drops a
  version it does not know).
*/
const fs = require("fs");
const net = require("net");
const path = require("path");
const { HUD_MERGED_PAGE, HUD_PATH_BY_SECTION, HUD_SECTION_BY_PATH, hudSectionsOf } = require("./hudGeometry.cjs");
const { writeFileAtomic } = require("./atomicWrite.cjs");

const PIPE_NAME = "\\\\.\\pipe\\edexo-hud";
const FRAME_MAGIC = 0x48584445; // "EDXH"
const FRAME_VERSION = 1;
const FRAME_VERSION_SLOTS = 2;
const FLAG_PREMULTIPLIED = 1;
const FLAG_BGRA = 2;
const HEADER_BYTES = 24;
const HEADER_BYTES_SLOTS = 28;
const HELLO_MAGIC = 0x43584445; // "EDXC": the DLL's hello
const HELLO_BYTES = 8;
/** How often the settings file is looked at (a changed `image` line starts or stops the feed). */
const CHECK_MS = 3000;
/** The page's own width (the overlay's), drawn 1.5 times over so the cockpit copy stays sharp. */
const CSS_WIDTH = 404;
const CSS_HEIGHT = 667;
const ZOOM = 1.5;
const FRAME_RATE = 30;
/*
  The page's own size, as the overlay windows get it (owner, 2026-12-14: "HUD OVERLAY BY EDEXO part is also not
  visible even on max height limit": the page was cut at a fixed 667 css px). Its height follows the content, its width
  the HUD's Size setting (the windows widen by it too); looked at once a second.
*/
const FIT_MS = 1000;
const MAX_CSS_HEIGHT = 3000;
/** The page's content height and HUD size (theme.ts puts the size on the root's font size, in %). */
const MEASURE_PAGE = `(() => {
  const s = document.querySelector(".shell");
  if (!s) return null;
  const sc = parseFloat(document.documentElement.style.fontSize) / 100;
  return { h: Math.ceil(s.getBoundingClientRect().height) + 2, sc: sc > 0 ? sc : 1 };
})()`;

/**
 * The off-screen window's size for a page measured as `m` (device pixels: css px times the page zoom).
 * @param {{ h?: unknown, sc?: unknown } | null | undefined} m
 * @returns {{ width: number, height: number } | null}
 */
function cockpitWindowSize(m) {
  const h = Number(m && m.h);
  const sc = Number(m && m.sc);
  if (!Number.isFinite(h) || h <= 0) return null;
  const scale = Number.isFinite(sc) && sc > 0 ? Math.min(2, Math.max(0.5, sc)) : 1;
  return {
    width: Math.round(CSS_WIDTH * scale * ZOOM),
    height: Math.round(Math.min(MAX_CSS_HEIGHT, Math.max(40, h)) * ZOOM),
  };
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
 * @typedef {object} CockpitSlot
 * @property {string[]} sections  EDEXO's own key (the DLL skips keys it does not know); slot 1 empty = the open
 *   overlays' sections, another slot empty = nothing to show
 * @property {string} surface     which game panels it is placed through, by their surface's shape at 4K (2048x1280)
 * @property {number} x           the rect, in that surface's units (place = panel: may go past 0..1)
 * @property {number} y
 * @property {number} width
 * @property {number} height      the cut: the HUD never reaches past it
 * @property {number} turn        degrees about its upright middle line, in 3D (the DLL), -80..80
 * @property {number} brightness  0..2
 * @property {number} opacity     0..1
 */

/**
 * The cockpit HUD's settings, as the launcher's d3d11 tab shows them.
 * @typedef {object} CockpitSettings
 * @property {boolean} enabled    overlay = 1 and image = live
 * @property {"panel" | "texture"} place  slot 1 only; the other slots are always panels of their own
 * @property {"auto" | "linear" | "screen"} colour
 * @property {boolean} slotMode   HUD slots on: every slot drawn; off: slot 1 only
 * @property {number} edit        the slot with a green dotted outline (being edited), 1-based; 0 none
 * @property {CockpitSlot[]} slots  1..MAX_SLOTS
 */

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
  brightness: 1,
  opacity: 1,
});

/** @type {Readonly<CockpitSettings>} */
const COCKPIT_DEFAULTS = Object.freeze({
  enabled: false,
  place: "panel",
  colour: "auto",
  slotMode: false,
  edit: 0,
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
    brightness: has("brightness") ? clampNumber(p.brightness, 0, 2, base.brightness) : base.brightness,
    opacity: has("opacity") ? clampNumber(p.opacity, 0, 1, base.opacity) : base.opacity,
  };
}

/** The slot fields a patch may carry. */
const SLOT_KEYS = ["sections", "surface", "x", "y", "width", "height", "turn", "brightness", "opacity"];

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
  return cleanSlot({ sections: [free], x: Math.round((last.x - last.width - 0.05) * 1000) / 1000 }, { ...last, sections: [] });
}

/**
 * A full, clean settings object: `patch` over `base`, every value checked and clamped. A patch may carry:
 * enabled, place, colour, slotMode, edit; `slot: k` (1-based) with slot fields for that slot; `addSlot: true` (with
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
    slots = p.slots.slice(0, MAX_SLOTS).map((s, i) => cleanSlot(/** @type {any} */ (s), slots[i] ?? slots[slots.length - 1] ?? SLOT_DEFAULTS));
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
    place: has("place") ? (p.place === "texture" ? "texture" : "panel") : base.place,
    colour: has("colour") ? (p.colour === "linear" || p.colour === "screen" ? p.colour : "auto") : base.colour,
    slotMode: has("slotMode") ? p.slotMode === true : base.slotMode,
    edit: Math.min(edit, slots.length),
    slots,
  };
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
  for (const key of ["surface", "turn", "brightness", "opacity"]) if (v[prefix + key] !== undefined) out[key] = v[prefix + key];
  if (hasRect) [out.x, out.y, out.width, out.height] = rect;
  return out;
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
    slotMode: v.slotmode === "1",
    slots,
  };
  if (v.place) patch.place = v.place;
  if (v.colour !== undefined) patch.colour = v.colour;
  if (v.edit !== undefined) patch.edit = v.edit;
  return cleanCockpitSettings(patch, { ...COCKPIT_DEFAULTS, slots: [SLOT_DEFAULTS] });
}

/** @param {number} n */
const num = (n) => String(Math.round(n * 1000) / 1000);

/**
 * The DLL's settings file for these settings (the whole file, with its explanations; CRLF, as the DLL writes its own).
 * @param {CockpitSettings} s
 */
function cockpitIniText(s) {
  /** @param {CockpitSlot} slot @param {string} prefix */
  const slotLines = (slot, prefix) => [
    `${prefix}surface = ${slot.surface}`,
    `${prefix}rect = ${num(slot.x)} ${num(slot.y)} ${num(slot.width)} ${num(slot.height)}`,
    `${prefix}turn = ${num(slot.turn)}`,
    `${prefix}brightness = ${num(slot.brightness)}`,
    `${prefix}opacity = ${num(slot.opacity)}`,
    `${prefix}sections = ${slot.sections.join(",")}`,
  ];
  return [
    "; EDEXO cockpit HUD (owner test only). Written by EDEXO's launcher (Overlay > d3d11); the DLL reads it again",
    "; within a second when it changes, nothing to restart.",
    "; overlay: 1 draws the HUD, 0 stops. image: live (EDEXO's own HUD, while EDEXO runs) or a PNG beside this file.",
    "; place: panel (a panel of ours, placed through the nearest game panel; the rect may go past 0..1) or texture",
    ";   (drawn into the panel's own picture; slot 1 only). colour auto | linear | screen.",
    "; slotmode: 1 draws every HUD slot, 0 slot 1 only. edit: the slot with a green dotted outline (0 none).",
    "; Slot 1 is the top-level keys, slot K the slotK. ones: surface (which panel surface, by its shape at 4K); rect",
    ";   x y width height in that surface's units (the HUD keeps its shape from the width, cut at the height); turn",
    ";   in degrees; brightness 0..2; opacity 0..1; sections (EDEXO's pick; slot 1 empty = the open overlays').",
    "; A file named dump here saves the panel surfaces and their geometry to the log.",
    `overlay = ${s.enabled ? 1 : 0}`,
    "image = live",
    `place = ${s.place}`,
    `colour = ${s.colour}`,
    `slotmode = ${s.slotMode ? 1 : 0}`,
    `edit = ${s.edit}`,
    ...s.slots.flatMap((slot, i) => slotLines(slot, i === 0 ? "" : `slot${i + 1}.`)),
    "",
  ].join("\r\n");
}

/**
 * Whether the DLL's settings ask for the live HUD: `image = live` and the overlay on.
 * @param {string} text
 */
function liveWanted(text) {
  return readCockpitSettings(text).enabled;
}

/**
 * The page the cockpit shows: one merged HUD page with the cockpit's own sections when it has a pick, else those of
 * the open overlays (or of the last ones open), in their order; every section when none are known. `cockpit=1`: the
 * page has no place on a screen, so the Elite Style's angle is the one set (theme.ts currentScreenPlace), not the one
 * for wherever an off-screen window happens to sit.
 * The cards follow `order` (the launcher's card order, the arrows of Overlay > Card order; owner 2026-12-15); a section
 * it does not name keeps its place after the ones it does.
 * @param {string[]} pathnames
 * @param {string[]} [own]
 * @param {string[]} [order]
 */
function cockpitPage(pathnames, own = [], order = []) {
  /** @type {string[]} */
  let sections = cleanSections(own);
  if (!sections.length)
    for (const p of pathnames) for (const s of hudSectionsOf(p)) if (!sections.includes(s)) sections.push(s);
  if (order.length) {
    const rank = (/** @type {string} */ s) => {
      const i = order.indexOf(s);
      return i < 0 ? order.length : i;
    };
    sections = sections.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map((x) => x.s);
  }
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
 * The pages the cockpit shows, by slot (0-based): slot 1 always, the others while HUD slots are on and they name a
 * section.
 * @param {CockpitSettings} s @param {string[]} pathnames @param {string[]} [order]  the card order
 * @returns {Map<number, string>}
 */
function cockpitPages(s, pathnames, order = []) {
  /** @type {Map<number, string>} */
  const out = new Map();
  s.slots.forEach((slot, i) => {
    if (i === 0) out.set(0, cockpitPage(pathnames, slot.sections, order));
    else if (s.slotMode && slot.sections.length) out.set(i, cockpitPage([], slot.sections, order));
  });
  return out;
}

/**
 * @param {object} deps
 * @param {{ BrowserWindow: any }} deps.electron
 * @param {() => string | null} deps.getBaseUrl  the local server's address, null before it runs
 * @param {() => string[]} deps.getPathnames  the open overlays' pages, else the last ones open
 * @param {() => string[]} [deps.getOrder]  the card order, as sections
 * @param {(what: string) => void} [deps.log]
 * @param {string | null} [deps.iniPath]
 * @param {string} [deps.pipeName]
 * @param {(fn: () => void, ms: number) => any} [deps.setInterval]
 */
function createHudCockpit(deps) {
  const log = deps.log ?? (() => {});
  const iniPath = deps.iniPath === undefined ? defaultIniPath() : deps.iniPath;
  const pipeName = deps.pipeName ?? PIPE_NAME;
  const every = deps.setInterval ?? setInterval;

  /**
   * One off-screen page per slot shown (0-based slot).
   * @typedef {{ win: any, page: string, fitTimer: ReturnType<typeof setInterval> | null, frames: number }} SlotPage
   * @type {Map<number, SlotPage>}
   */
  const pages = new Map();
  /** @type {net.Server | null} */
  let server = null;
  /**
   * The DLLs connected; `slots`: it said hello (version 2), so it takes the other slots' frames too. `pending`: slots
   * whose frame was skipped while the pipe was full, sent again once it drains (a page paints only when it changes).
   * @type {Map<net.Socket, { slots: boolean, busy: boolean, pending: Set<number>, hello: Buffer }>}
   */
  const clients = new Map();
  /** @type {Map<number, Buffer>} */
  const lastFrames = new Map();
  let iniStamp = "";
  /** @type {CockpitSettings} */
  let settings = readCockpitSettings("");
  let timer = /** @type {any} */ (null);

  /** @param {net.Socket} c @param {number} slot */
  function writeTo(c, slot) {
    const info = clients.get(c);
    const frame = lastFrames.get(slot);
    if (!info || !frame || c.destroyed || (slot > 0 && !info.slots)) return;
    if (info.busy) {
      info.pending.add(slot);
      return;
    }
    if (!c.write(frame)) {
      info.busy = true;
      c.once("drain", () => {
        info.busy = false;
        const again = [...info.pending];
        info.pending.clear();
        for (const s of again) writeTo(c, s);
      });
    }
  }

  /** @param {number} slot @param {Buffer} frame */
  function send(slot, frame) {
    lastFrames.set(slot, frame);
    for (const c of clients.keys()) writeTo(c, slot);
  }

  function startPipe() {
    if (server) return;
    server = net.createServer((sock) => {
      const info = { slots: false, busy: false, pending: new Set(), hello: Buffer.alloc(0) };
      clients.set(sock, info);
      log(`cockpit: the game's DLL connected (${clients.size})`);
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
          log("cockpit: the DLL draws HUD slots");
          for (const s of lastFrames.keys()) if (s > 0) writeTo(sock, s);
        }
      });
      writeTo(sock, 0);
    });
    server.on("error", (e) => {
      log(`cockpit: pipe error ${e && /** @type {any} */ (e).code}`);
      server = null;
    });
    server.listen(pipeName);
  }

  function stopPipe() {
    for (const c of clients.keys()) c.destroy();
    clients.clear();
    if (server) server.close();
    server = null;
  }

  /** @param {number} slot @param {string} page */
  function startPage(slot, page) {
    const base = deps.getBaseUrl();
    if (!base) return;
    const had = pages.get(slot);
    if (had && had.win && !had.win.isDestroyed() && had.page === page) return;
    stopPage(slot);
    const { BrowserWindow } = deps.electron;
    const win = new BrowserWindow({
      width: Math.round(CSS_WIDTH * ZOOM),
      height: Math.round(CSS_HEIGHT * ZOOM),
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
        zoomFactor: ZOOM,
        /*
          A session of its own, kept in memory: Chromium keeps one zoom per site per session, and this page is drawn at
          1.5 times (hudWindowOptions.cjs: the HUDs have their own session for the same reason).
        */
        partition: "hud-cockpit",
      },
    });
    /** @type {SlotPage} */
    const sp = { win, page, fitTimer: null, frames: 0 };
    pages.set(slot, sp);
    win.webContents.setFrameRate(FRAME_RATE);
    win.webContents.on(
      "paint",
      /** @param {any} _e @param {any} _dirty @param {any} image */ (_e, _dirty, image) => {
        if (!clients.size) return;
        const size = image.getSize();
        const px = image.toBitmap();
        if (!size.width || !size.height || px.length !== size.width * size.height * 4) return;
        send(slot, Buffer.concat([frameHeader(size.width, size.height, FLAG_PREMULTIPLIED | FLAG_BGRA, slot), px]));
        if (++sp.frames === 1) log(`cockpit: slot ${slot + 1} first frame ${size.width}x${size.height}`);
      },
    );
    // The page goes only to the local server; anything else it tries to open is refused.
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (/** @type {any} */ e) => e.preventDefault());
    win.loadURL(`${base}${page}`).catch((/** @type {any} */ e) => log(`cockpit: page did not load (${e && e.message})`));
    log(`cockpit: slot ${slot + 1} drawing ${page} off screen`);
    sp.fitTimer = setInterval(() => void fitToPage(sp), FIT_MS);
    if (sp.fitTimer && typeof sp.fitTimer.unref === "function") sp.fitTimer.unref();
  }

  /** The window as tall as the page's content and as wide as the HUD's size (see FIT_MS). @param {SlotPage} sp */
  async function fitToPage(sp) {
    const w = sp.win;
    if (!w || w.isDestroyed() || typeof w.webContents.executeJavaScript !== "function") return;
    let m = null;
    try {
      m = await w.webContents.executeJavaScript(MEASURE_PAGE, true);
    } catch {
      return; // still loading, or gone
    }
    if (w !== sp.win || w.isDestroyed()) return;
    const want = cockpitWindowSize(m);
    if (!want) return;
    const [cw, ch] = w.getSize();
    if (Math.abs(cw - want.width) <= 1 && Math.abs(ch - want.height) <= 2) return;
    w.setSize(want.width, want.height);
    log(`cockpit: page ${want.width}x${want.height}`);
  }

  /** @param {number} slot */
  function stopPage(slot) {
    const sp = pages.get(slot);
    if (!sp) return;
    if (sp.fitTimer) clearInterval(sp.fitTimer);
    if (sp.win && !sp.win.isDestroyed()) sp.win.destroy();
    pages.delete(slot);
    lastFrames.delete(slot);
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
    if (stamp !== iniStamp) {
      iniStamp = stamp;
      let text = "";
      try {
        text = stamp ? fs.readFileSync(iniPath, "utf8") : "";
      } catch {
        text = "";
      }
      const next = readCockpitSettings(text);
      if (next.enabled !== settings.enabled) log(`cockpit: ${next.enabled ? "on" : "off"} (the DLL's settings)`);
      settings = next;
    }
    if (settings.enabled) {
      startPipe();
      // also follows a change of the open overlays (slot 1 without its own pick)
      const want = cockpitPages(settings, deps.getPathnames(), deps.getOrder ? deps.getOrder() : []);
      for (const slot of [...pages.keys()]) if (!want.has(slot)) stopPage(slot);
      for (const [slot, page] of want) startPage(slot, page);
    } else {
      stopPages();
      stopPipe();
    }
  }

  /** @returns {string} */
  function readFile() {
    try {
      return iniPath ? fs.readFileSync(iniPath, "utf8") : "";
    } catch {
      return "";
    }
  }

  /**
   * Change some settings; the file is written again (atomically) only when they changed. Either way the pages are
   * looked at at once (an empty patch: after the card order changed).
   * @param {Record<string, unknown>} patch
   */
  function setSettings(patch) {
    if (!iniPath) return { ok: false, error: "no LOCALAPPDATA" };
    const before = readFile();
    const next = cleanCockpitSettings(patch, readCockpitSettings(before));
    const text = cockpitIniText(next);
    if (text !== before)
      try {
        fs.mkdirSync(path.dirname(iniPath), { recursive: true });
        writeFileAtomic(iniPath, text);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    check();
    return { ok: true, settings: next };
  }

  return {
    start() {
      if (timer) return;
      // An outline left from a session that ended with the dialog open goes.
      const text = readFile();
      if (text && readCockpitSettings(text).edit) setSettings({ edit: 0 });
      check();
      timer = every(check, CHECK_MS);
      if (timer && typeof timer.unref === "function") timer.unref();
    },
    check,
    dispose() {
      if (timer) clearInterval(timer);
      timer = null;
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
    /** The settings as the launcher's d3d11 tab shows them (defaults when the file is not there). */
    getSettings() {
      const text = readFile();
      return { ...readCockpitSettings(text), file: iniPath, fileFound: text !== "" };
    },
    /** Change some settings (cleanCockpitSettings' patch): the whole file written again (atomically), looked at at once. */
    setSettings,
  };
}

module.exports = {
  createHudCockpit,
  frameHeader,
  liveWanted,
  cockpitPage,
  cockpitPages,
  sectionOrderOf,
  readCockpitSettings,
  cleanCockpitSettings,
  cockpitIniText,
  cockpitWindowSize,
  COCKPIT_DEFAULTS,
  MAX_SLOTS,
  FRAME_MAGIC,
  HELLO_MAGIC,
  FLAG_PREMULTIPLIED,
  FLAG_BGRA,
};
