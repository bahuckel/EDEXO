/**
 * The game HUD skin of EDEXO's DLL (owner 2026-12-20: test arts with "shadows behind and text from those fields
 * included, just a different visual"; after the first look: fixed plates were "all over the place" and there was "no way
 * to change the style from launcher"). The DLL reads skin.ini in its folder within a second of a change
 * (native/edexo-hud overlay.cpp ReadSkinIni) and draws plates made each frame from the game's own panel cover, under
 * the game's text. A style is only colours: the presets live here, the DLL takes plain numbers.
 *
 * Only the launcher's keys are written; an `art` line set by hand (pictures per panel, a test) is kept.
 */
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";

export type HudSkinStyle = "none" | "crimson" | "smoke" | "grid";
export const HUD_SKIN_STYLES: readonly HudSkinStyle[] = ["none", "crimson", "smoke", "grid"];

type Rgba = readonly [number, number, number, number];
interface Preset {
  plate: Rgba;
  edge: Rgba;
  glow: Rgba;
  grid: Rgba;
}
const CLEAR: Rgba = [0, 0, 0, 0];

/** Colours r g b a (0..255), straight. */
export const HUD_SKIN_PRESETS: Record<Exclude<HudSkinStyle, "none">, Preset> = {
  // dark red plates, a red rim with a soft red glow outside it
  crimson: { plate: [40, 4, 8, 175], edge: [235, 45, 55, 235], glow: [255, 30, 40, 70], grid: CLEAR },
  // dark glass, a faint light rim
  smoke: { plate: [12, 14, 18, 180], edge: [210, 225, 245, 110], glow: CLEAR, grid: CLEAR },
  // navy plates with a blue grid and rim
  grid: { plate: [4, 18, 34, 175], edge: [110, 210, 255, 220], glow: [60, 160, 255, 50], grid: [70, 170, 255, 45] },
};

export interface HudSkin {
  style: HudSkinStyle;
  /** The dark halo right under the game's text, 0..1. */
  shadow: number;
  /** How far a plate reaches past the text: 1 tight .. 4 wide (the DLL's `size`). */
  reach: number;
}

export const HUD_SKIN_DEFAULT: HudSkin = { style: "none", shadow: 0, reach: 4 };

export function hudSkinFile(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "ED Exo Compare", "hud-dll", "skin.ini") : null;
}

const readText = (file: string) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};

function keys(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.replace(/[;#].*$/, "");
    const eq = l.indexOf("=");
    if (eq < 0) continue;
    out.set(l.slice(0, eq).trim().toLowerCase(), l.slice(eq + 1).trim());
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

export function readHudSkin(file: string): HudSkin {
  const k = keys(readText(file));
  const style = (k.get("style") ?? "none") as HudSkinStyle;
  return {
    style: HUD_SKIN_STYLES.includes(style) ? style : "none",
    shadow: k.has("shadow") ? clamp(Number(k.get("shadow")), 0, 1) : HUD_SKIN_DEFAULT.shadow,
    reach: k.has("size") ? Math.round(clamp(Number(k.get("size")), 1, 4)) : HUD_SKIN_DEFAULT.reach,
  };
}

const rgba = (c: Rgba) => c.join(" ");

/** The whole file for `skin` (the `art` value kept from `previous`). */
export function hudSkinText(skin: HudSkin, previous = ""): string {
  const art = keys(previous).get("art") ?? "none";
  const p = skin.style === "none" ? null : HUD_SKIN_PRESETS[skin.style];
  return [
    "; EDEXO's game HUD skin, written by EDEXO's launcher (Overlay > d3d11 > Game HUD skin). The DLL reads it again within",
    "; a second when it changes; nothing to restart.",
    "; plate / edge / glow / grid: r g b a (0..255) of the plates made behind the game's panel text, their rim, a glow",
    ";   outside them and grid lines on them; size 1..4: how far a plate reaches past the text; gain: how little text",
    ";   makes a plate. shadow 0..1: a dark halo right under the text; shadowsize 1..8 px.",
    "; art: a folder of pictures in skins\\ (one <W>x<H>.png per panel; a test), or none.",
    `style = ${skin.style}`,
    `plate = ${rgba(p?.plate ?? CLEAR)}`,
    `edge = ${rgba(p?.edge ?? CLEAR)}`,
    `glow = ${rgba(p?.glow ?? CLEAR)}`,
    `grid = ${rgba(p?.grid ?? CLEAR)}`,
    "gridpx = 16",
    `size = ${Math.round(clamp(skin.reach, 1, 4))}`,
    "gain = 10",
    `shadow = ${clamp(skin.shadow, 0, 1).toFixed(2)}`,
    "shadowsize = 3",
    `art = ${art}`,
    "",
  ].join("\r\n");
}

export function writeHudSkin(file: string, skin: HudSkin): void {
  const previous = readText(file);
  if (!previous) mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, hudSkinText(skin, previous));
}

/** A request body as a skin, or a reason it is not one. */
export function parseHudSkin(body: unknown): HudSkin | string {
  const b = (body ?? {}) as { style?: unknown; shadow?: unknown; reach?: unknown };
  if (typeof b.style !== "string" || !HUD_SKIN_STYLES.includes(b.style as HudSkinStyle))
    return `style: one of ${HUD_SKIN_STYLES.join(", ")}.`;
  if (typeof b.shadow !== "number" || !(b.shadow >= 0 && b.shadow <= 1)) return "shadow: 0..1.";
  if (typeof b.reach !== "number" || !Number.isInteger(b.reach) || b.reach < 1 || b.reach > 4) return "reach: 1..4.";
  return { style: b.style as HudSkinStyle, shadow: b.shadow, reach: b.reach };
}
