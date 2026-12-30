/**
 * The HUD colours EDHM (Elite Dangerous HUD Mod, a shader mod) draws the pitch boxes and the target's distance in, read
 * from its own files, for the screen marker's readers (owner 2026-11-07: "reading the .ini files" instead of thousands of
 * photos).
 *
 * EDHM-UI's `%USERPROFILE%\EDHM_UI\Settings.json` names the active game instance and its folder; the game folder holds
 * `d3dx.ini` (3Dmigoto, EDHM installed) and `EDHM-ini\Advanced.ini`, whose "Planetary Landing Reticle" section has
 *   x95 / y95 / z95 — Text in Reticle Boxes (the pitch and heading boxes' digits),
 *   x209 / y209 / z209 — Planetary Landing Reticle (the boxes' outline and the pitch ladder),
 * and "Orange Text Color Swap" x77 / y77 / z77 — the main text colour (the target's name and distance under its
 * bracket: the hue the distance reader learned on 10 of his 12 EDHM themes; Orokin Vision Black drew it red against a
 * gold x77), used only when `Startup-Profile.ini` sets w75 = 100 (custom); w75 = 199 tints the game's orange with the
 * XML colour matrix of `XML-Profile.ini` (x150-z152, rows red, green, blue: his Interstellar Ultra Blue, cyan), 200 is
 * the game's own orange. All as linear 0-1 channels through the sRGB curve: EDHM-UI's 165 / 255 orange is stored as
 * 0.3763 (a plain 2.2 power gives 164). Measured on the owner's 1,036 F10 shots in 22 themes (EDHM-UI's History
 * snapshots by time): the screen shows each colour's hue, not its brightness (ini 243 grey on screen 150 gear up, 239
 * gear down), so the readers take it as a hint for finding the text and learn the exact colour from it (hudTextLook.ts
 * hueLook).
 *
 * EDEXO's own colours set to "Same as the game" follow the colour the theme is known by (edhmThemeColour), which is
 * often another one than the main text's.
 *
 * Re-read only when a file's time changes (F11 in game reloads a theme; the capture asks every 5 s). Null without EDHM.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { edhmIsAside } from "./gameFolderDlls.js";
import type { Rgb } from "../shared/hudTextLook.js";

export interface EdhmColours {
  /** The pitch and heading boxes' digits. */
  pitchText: Rgb;
  /** The boxes' outline and the pitch ladder. */
  pitchFrame: Rgb;
  /** The main text (the target's distance), null when it is the game's own orange. */
  targetText: Rgb | null;
}

/** The game folder EDHM-UI is set to (its active instance), or null. */
export function edhmGameFolder(home = os.homedir()): string | null {
  try {
    const s = JSON.parse(readFileSync(path.join(home, "EDHM_UI", "Settings.json"), "utf8")) as {
      ActiveInstance?: unknown;
      GameInstances?: { games?: { instance?: unknown; path?: unknown }[] }[];
    };
    for (const gi of s.GameInstances ?? [])
      for (const g of gi.games ?? [])
        if (g.instance === s.ActiveInstance && typeof g.path === "string" && g.path.trim()) return g.path.trim();
  } catch {
    /* no EDHM-UI */
  }
  return null;
}

/** `key = number` lines of an EDHM ini. */
export function parseEdhmIni(text: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([xyzw]\d+)\s*=\s*(-?[0-9.]+)\s*$/.exec(line);
    if (m) out.set(m[1]!, Number(m[2]));
  }
  return out;
}

type Ini = Map<string, number>;

/** An EDHM ini's keys, empty when the file is missing. */
const readIni = (file: string): Ini => (existsSync(file) ? parseEdhmIni(readFileSync(file, "utf8")) : new Map());

/** The game's own text orange, linear (EDHM's "Elite default" x77). */
const GAME_ORANGE: readonly number[] = [1, 0.3763, 0];

/** Linear 0-1 to an sRGB 0-255 channel. */
const toSrgb = (v: number) => {
  const c = Math.max(0, Math.min(1, v));
  return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
};

/** An ini colour (`x<n>`, `y<n>`, `z<n>`, linear 0-1) as the screen shows it, or null when a channel is missing. */
export function edhmColour(ini: Map<string, number>, n: number): Rgb | null {
  const ch = (k: string) => {
    const v = ini.get(`${k}${n}`);
    return v == null || !Number.isFinite(v) ? null : toSrgb(v);
  };
  const r = ch("x");
  const g = ch("y");
  const b = ch("z");
  return r == null || g == null || b == null ? null : [r, g, b];
}

/** The game's orange through EDHM's XML matrix (each input channel adds its row), or null without a whole matrix. */
function edhmTint(xml: Ini): Rgb | null {
  const rows = [150, 151, 152].map((n) => ["x", "y", "z"].map((a) => xml.get(`${a}${n}`)));
  if (rows.some((r) => r.some((v) => v == null || !Number.isFinite(v)))) return null;
  const out = [0, 1, 2].map((j) => toSrgb(GAME_ORANGE.reduce((sum, c, i) => sum + c * rows[i]![j]!, 0)));
  return [out[0]!, out[1]!, out[2]!];
}

/**
 * A part's colour by its mode in Startup-Profile: 100 custom (its number in Advanced), 199 the game's orange through the
 * XML matrix, 200 or unset the game's own (null).
 */
function partColour(mode: number | undefined, n: number, advanced: Ini, xml: Ini): Rgb | null {
  if (mode === 100) return edhmColour(advanced, n);
  return mode === 199 ? edhmTint(xml) : null;
}

/** The main text colour, null for the game's own orange. */
export const edhmTargetText = (startup: Ini, advanced: Ini, xml: Ini): Rgb | null => partColour(startup.get("w75"), 77, advanced, xml);

/** The parts of the HUD one sees most: the mode's key in Startup-Profile, the colour's number in Advanced, the weight. */
const THEME_PARTS: readonly (readonly [mode: string, colour: number, weight: number])[] = [
  ["z104", 204, 2], // the lower panels' lines
  ["w206", 208, 2], // the info panel's lines
  ["x75", 76, 2], // the main lines
  ["y106", 237, 1], // the radar's grid
  ["x136", 221, 1], // the speed and heat bars
  ["x141", 55, 1], // the combat HUD
  ["z75", 53, 1], // the icons
];
/** A coloured hue has to weigh this much, or the theme counts as a white one. */
const THEME_MIN = 2;
const NEAR_HUE = 25;

/** Hue in degrees, or null for a colour too pale or too dark to have one the eye would name. */
function hueOf([r, g, b]: Rgb): number | null {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (max < 0.3 * 255 || d < 0.25 * max) return null;
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/**
 * The colour a theme is known by, or null when that is the game's own orange: the hue most of its lines, bars and icons
 * share, and the main text's only in a theme with hardly a colour. The text alone will not do: in half of EDHM-UI's 272
 * themes it is white over coloured lines. Against the themes' own pictures (162 with a coloured HUD) this finds the
 * picture's main colour in 117, the text in 56.
 */
export function edhmThemeColour(startup: Ini, advanced: Ini, xml: Ini): Rgb | null {
  const own = GAME_ORANGE.map(toSrgb) as unknown as Rgb;
  const tint = edhmTint(xml);
  const parts = THEME_PARTS.map(([mode, n, weight]) => ({ colour: partColour(startup.get(mode), n, advanced, xml), weight }));
  if (tint) parts.push({ colour: tint, weight: 1 }); // whatever has no colour of its own is drawn in it
  const coloured = parts.map((p) => ({ ...p, hue: hueOf(p.colour ?? own) })).filter((p): p is typeof p & { hue: number } => p.hue != null);
  let best = 0;
  let pick: Rgb | null | undefined;
  for (const p of coloured) {
    const weight = coloured.reduce((sum, o) => {
      const d = Math.abs(o.hue - p.hue);
      return Math.min(d, 360 - d) <= NEAR_HUE ? sum + o.weight : sum;
    }, 0);
    if (weight > best) [best, pick] = [weight, p.colour];
  }
  return pick !== undefined && best >= THEME_MIN ? pick : edhmTargetText(startup, advanced, xml);
}

/** The colour the theme of the EDHM in this game folder is known by, or null when that is the game's own orange. */
export function readEdhmThemeColour(game: string): Rgb | null {
  const [startup, advanced, xml] = ["Startup-Profile.ini", "Advanced.ini", "XML-Profile.ini"].map((f) => readIni(path.join(game, "EDHM-ini", f))) as [Ini, Ini, Ini];
  return edhmThemeColour(startup, advanced, xml);
}

let memo: { key: string; value: EdhmColours | null } | null = null;

/** EDHM's pitch box and text colours on this PC, or null (no EDHM-UI, no EDHM in the game folder or set aside, keys missing). */
export function readEdhmColours(home = os.homedir()): EdhmColours | null {
  const game = edhmGameFolder(home);
  if (!game || !existsSync(path.join(game, "d3dx.ini")) || edhmIsAside(game)) return null;
  const dir = path.join(game, "EDHM-ini");
  const [advanced, startup, xml] = ["Advanced.ini", "Startup-Profile.ini", "XML-Profile.ini"].map((f) => path.join(dir, f)) as [string, string, string];
  let key: string;
  try {
    key = [advanced, startup, xml].map((f) => `${f}|${existsSync(f) ? statSync(f).mtimeMs : "-"}`).join("|");
  } catch {
    return null;
  }
  if (memo?.key === key) return memo.value;
  let value: EdhmColours | null = null;
  try {
    const ini = readIni(advanced);
    const pitchText = edhmColour(ini, 95);
    const pitchFrame = edhmColour(ini, 209);
    value = pitchText && pitchFrame ? { pitchText, pitchFrame, targetText: edhmTargetText(readIni(startup), ini, readIni(xml)) } : null;
  } catch {
    value = null;
  }
  memo = { key, value };
  return value;
}
