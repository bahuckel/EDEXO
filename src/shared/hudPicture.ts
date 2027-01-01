/**
 * The game's HUD alone, as EDEXO's DLL hands it over (native/edexo-hud/src/hudread.h): what the game draws of its HUD in
 * one frame, on black, without the world behind it. One number a pixel, how bright it is there, so a HUD in any colour
 * looks the same. This file holds what its reader (hudPictureReader.ts) is made of: the pieces of light in it, a piece
 * of it turned upright, and the characters of the HUD's own font, which all stand as wide as each other.
 */

import { BIAS, BOLD, HUD_CHARACTERS, THIN, WEIGHTS, WEIGHT_SCALE } from "./hudPictureGlyphs.js";

/** A part of the screen: `w` x `h` pixels from `x`, `y` of a picture `screenW` x `screenH`. */
export interface HudPicture {
  w: number;
  h: number;
  x: number;
  y: number;
  screenW: number;
  screenH: number;
  /** A byte a pixel: 0 where the HUD draws nothing. */
  ink: Uint8Array;
}

/** Pixels that touch each other, with the line through them. */
export interface Piece {
  id: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  n: number;
  /** Its middle. */
  cx: number;
  cy: number;
  /** The direction it is longest in, degrees from level, -90 to 90 (positive: falls to the right). */
  slant: number;
  /** How long it is that way, and across. */
  long: number;
  short: number;
}

export interface Pieces {
  list: Piece[];
  /** The piece each pixel belongs to, by its id (0: none). */
  of: Int32Array;
}

const RAD = Math.PI / 180;

/** The pieces of at least `least` pixels as bright as `level`. */
export function findPieces(pic: HudPicture, level: number, least = 4): Pieces {
  const { w, h, ink } = pic;
  const of = new Int32Array(w * h);
  const list: Piece[] = [];
  let stack = new Int32Array(1024);
  let id = 0;
  for (let start = 0; start < ink.length; start++) {
    if (ink[start]! < level || of[start]) continue;
    id++;
    let top = 0;
    let n = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    let x0 = w;
    let y0 = h;
    let x1 = 0;
    let y1 = 0;
    stack[top++] = start;
    of[start] = id;
    while (top) {
      const i = stack[--top]!;
      const y = (i / w) | 0;
      const x = i - y * w;
      n++;
      sx += x;
      sy += y;
      sxx += x * x;
      syy += y * y;
      sxy += x * y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (top + 8 > stack.length) {
        const more = new Int32Array(stack.length * 2);
        more.set(stack);
        stack = more;
      }
      for (let dy = -1; dy <= 1; dy++) {
        const v = y + dy;
        if (v < 0 || v >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const u = x + dx;
          if (u < 0 || u >= w) continue;
          const j = v * w + u;
          if (of[j] || ink[j]! < level) continue;
          of[j] = id;
          stack[top++] = j;
        }
      }
    }
    if (n < least) continue;
    const cx = sx / n;
    const cy = sy / n;
    const vx = sxx / n - cx * cx + 1 / 12;
    const vy = syy / n - cy * cy + 1 / 12;
    const c = sxy / n - cx * cy;
    const half = Math.sqrt(((vx - vy) / 2) ** 2 + c * c);
    list.push({
      id,
      x0,
      y0,
      x1,
      y1,
      n,
      cx,
      cy,
      slant: (0.5 * Math.atan2(2 * c, vx - vy)) / RAD,
      long: Math.sqrt(12 * ((vx + vy) / 2 + half)),
      short: Math.sqrt(12 * Math.max(0, (vx + vy) / 2 - half)),
    });
  }
  return { list, of };
}

/** A part of the picture turned upright: `w` x `h` values, 0 to 255. */
export interface Patch {
  w: number;
  h: number;
  v: Float32Array;
}

/**
 * The part round `cx`, `cy`, `w` wide and `h` high along a line slanted `slant` degrees, upright, `scale` values for each
 * pixel. `only`: which pieces show: all but the one (the frame round a number), or none but those (one line of several).
 */
export function uprightPatch(
  pic: HudPicture,
  at: { cx: number; cy: number; w: number; h: number; slant: number; scale?: number },
  only?: { of: Int32Array; not: number } | { of: Int32Array; these: ReadonlySet<number> },
): Patch {
  const s = at.scale ?? 1;
  const pw = Math.max(1, Math.round(at.w * s));
  const ph = Math.max(1, Math.round(at.h * s));
  const v = new Float32Array(pw * ph);
  const cos = Math.cos(at.slant * RAD) / s;
  const sin = Math.sin(at.slant * RAD) / s;
  const { w, h, ink } = pic;
  const value = (x: number, y: number): number => {
    if (x < 0 || y < 0 || x >= w || y >= h) return 0;
    const i = y * w + x;
    if (only) {
      const id = only.of[i]!;
      if ("not" in only ? id === only.not : id !== 0 && !only.these.has(id)) return 0;
    }
    return ink[i]!;
  };
  for (let j = 0; j < ph; j++) {
    const b = j - (ph - 1) / 2;
    for (let i = 0; i < pw; i++) {
      const a = i - (pw - 1) / 2;
      const x = at.cx + a * cos - b * sin;
      const y = at.cy + a * sin + b * cos;
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const fx = x - xi;
      const fy = y - yi;
      v[j * pw + i] =
        (value(xi, yi) * (1 - fx) + value(xi + 1, yi) * fx) * (1 - fy) + (value(xi, yi + 1) * (1 - fx) + value(xi + 1, yi + 1) * fx) * fy;
    }
  }
  return { w: pw, h: ph, v };
}

/** A character's square: every one as high and as wide as the others, whatever stands in it. */
export const CELL_H = 16;
export const CELL_W = 12;
/** The columns on either side that are not compared: the glow of its neighbours falls there. */
const RIM = 1;
const CORE_W = CELL_W - 2 * RIM;
const CORE = CORE_W * CELL_H;
/** A character's width in heights of a figure. */
const ADVANCE = 0.72;
/** The figures' own rows within the square: one left free above, one below. */
const FIGURE_H = CELL_H - 2;

/** One of the font's two weights: each character's square as it is compared. */
export type HudFont = readonly { ch: string; v: Float32Array }[];

const bytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** About its own mean and of length 1, in place, so that two of them are compared by one sum. False: nothing in it. */
function normalise(v: Float32Array): boolean {
  let m = 0;
  for (let i = 0; i < v.length; i++) m += v[i]!;
  m /= v.length;
  let s = 0;
  for (let i = 0; i < v.length; i++) s += (v[i]! - m) * (v[i]! - m);
  if (!(s > 1)) return false;
  const k = 1 / Math.sqrt(s);
  for (let i = 0; i < v.length; i++) v[i] = (v[i]! - m) * k;
  return true;
}

function fontOf(squares: string): HudFont {
  const b = bytes(squares);
  return Array.from({ length: b.length / (CELL_W * CELL_H) }, (_, n) => {
    const v = new Float32Array(CORE);
    for (let j = 0, k = 0; j < CELL_H; j++) for (let i = RIM; i < CELL_W - RIM; i++) v[k++] = b[(n * CELL_H + j) * CELL_W + i]!;
    normalise(v);
    return { ch: HUD_CHARACTERS[n]!, v };
  });
}
export const HUD_THIN = fontOf(THIN);
export const HUD_BOLD = fontOf(BOLD);

const weights = Float32Array.from(new Int8Array(bytes(WEIGHTS).buffer), (w) => w * WEIGHT_SCALE);

/** Which character a square holds, and by how much it is that one rather than the next best (2 and more: sure). */
function tell(v: Float32Array, allowed: string): { ch: string; clear: number } {
  let one = -Infinity;
  let two = -Infinity;
  let ch = "?";
  for (let c = 0; c < HUD_CHARACTERS.length; c++) {
    if (!allowed.includes(HUD_CHARACTERS[c]!)) continue;
    let d = BIAS[c]!;
    for (let i = 0, k = c * CORE; i < CORE; i++) d += v[i]! * weights[k + i]!;
    if (d > one) {
      two = one;
      one = d;
      ch = HUD_CHARACTERS[c]!;
    } else if (d > two) two = d;
  }
  return { ch, clear: one - two };
}

interface Ink {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The rows and columns of a patch with light in them. */
export function inked(p: Patch, level: number): Ink | null {
  let x0 = p.w;
  let y0 = p.h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < p.h; y++)
    for (let x = 0; x < p.w; x++)
      if (p.v[y * p.w + x]! >= level) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/** A byte of the picture as light: the inside of an 8 is nearly as bright as its strokes on the screen's curve. */
const LIGHT = Float32Array.from({ length: 257 }, (_, i) => 255 * Math.pow(i / 255, 2.4));

/** The patch in light, as the characters are compared. */
export function inLight(p: Patch): Patch {
  const v = new Float32Array(p.v.length);
  for (let k = 0; k < v.length; k++) {
    const i = p.v[k]! | 0;
    v[k] = LIGHT[i]! + (LIGHT[i + 1]! - LIGHT[i]!) * (p.v[k]! - i);
  }
  return { w: p.w, h: p.h, v };
}

/**
 * One character's square out of a patch: its left edge at `x`, `wide` across, the figures' first row at `y0` and `high`
 * rows of them. `rim`: how many of its outer columns are left out.
 */
export function cellAt(p: Patch, x: number, y0: number, high: number, wide = high * ADVANCE, rim = 0, into?: Float32Array): Float32Array {
  const across = CELL_W - 2 * rim;
  const o = into ?? new Float32Array(across * CELL_H);
  const k = high / FIGURE_H;
  const { w, h, v } = p;
  for (let j = 0; j < CELL_H; j++) {
    const y = y0 + (j - 1 + 0.5) * k - 0.5;
    const yi = Math.floor(y);
    const fy = y - yi;
    const above = yi >= 0 && yi < h ? yi * w : -1;
    const below = yi + 1 >= 0 && yi + 1 < h ? (yi + 1) * w : -1;
    for (let i = 0; i < across; i++) {
      const u = x + ((i + rim + 0.5) * wide) / CELL_W - 0.5;
      const xi = Math.floor(u);
      const fx = u - xi;
      const l = xi >= 0 && xi < w;
      const r = xi + 1 >= 0 && xi + 1 < w;
      const a = above < 0 ? 0 : (l ? v[above + xi]! * (1 - fx) : 0) + (r ? v[above + xi + 1]! * fx : 0);
      const b = below < 0 ? 0 : (l ? v[below + xi]! * (1 - fx) : 0) + (r ? v[below + xi + 1]! * fx : 0);
      o[j * across + i] = a * (1 - fy) + b * fy;
    }
  }
  return o;
}

export interface LineRead {
  text: string;
  /** How well the worst of its characters fits the font, 0 to 1. */
  worst: number;
  /** How clearly the least clear of them is that one and no other. */
  clear: number;
  /** How well all of them fit together. */
  mean: number;
  grid: Grid;
}

/** Where a line's squares stand: the first one's left edge, each one's width, the figures' first row in the line's middle, their height, and how far each one stands below the one before. */
interface Grid {
  x: number;
  each: number;
  y: number;
  high: number;
  fall: number;
}

/** Below these a character is not known. */
const LEAST_MATCH = 0.72;
const LEAST_CLEAR = 2;

/** One step of the grid: along, its squares' width, down, its height, its fall. */
const MOVES = [0, 1, 2, 3, 4].flatMap((i) => [1, -1].map((d) => [0, 1, 2, 3, 4].map((k) => (k === i ? d : 0)) as [number, number, number, number, number]));

/**
 * The text of a patch that holds one line of the HUD's font, upright: its height tells the figures' size, and the
 * characters stand on a grid. Where the grid begins depends on the first character (a 1 or a dash starts later in its
 * square than an 8), so a few places are tried and the best kept. `allowed`: the characters it may hold.
 */
export function readLine(p: Patch, font: HudFont, level: number, allowed: string = HUD_CHARACTERS): LineRead | null {
  const box = inked(p, level);
  if (!box) return null;
  // How many characters: a row of pixels more or less in the height can make it one less or more.
  const many = (box.x1 - box.x0 + 1) / ((box.y1 - box.y0 + 1) * ADVANCE);
  const least = Math.max(1, Math.round(many - 0.3));
  const most = Math.max(1, Math.round(many + 0.3));
  if (most > 12) return null;
  const all = readCharacters(p, box, most, font, allowed);
  if (most === least || (all && all.worst >= 0.85)) return all;
  const fewer = readCharacters(p, box, least, font, allowed);
  return fewer && (!all || fewer.mean > all.mean) ? fewer : all;
}

function readCharacters(p: Patch, box: Ink, count: number, font: HudFont, allowed: string): LineRead | null {
  const high = box.y1 - box.y0 + 1;
  if (high < 6) return null;
  const glyphs = font.filter((g) => allowed.includes(g.ch));
  const lit = inLight(p);
  const v = new Float32Array(CORE);
  // The two looks that fit each square best, from the last time all were tried: closer in, only those are.
  const near: number[] = new Array<number>(count * 2).fill(0);
  const fit = (x: number, each: number, y: number, tall: number, fall: number, all: boolean, keep: boolean): { mean: number; worst: number } => {
    let worst = 1;
    let sum = 0;
    for (let c = 0; c < count; c++) {
      cellAt(lit, x + c * each, y + (c - (count - 1) / 2) * fall, tall, each, RIM, v);
      let one = -1;
      let two = -1;
      let first = 0;
      let second = 0;
      if (normalise(v))
        for (let k = 0; k < (all ? glyphs.length : 2); k++) {
          const which = all ? k : near[c * 2 + k]!;
          const u = glyphs[which]!.v;
          let d = 0;
          for (let i = 0; i < CORE; i++) d += v[i]! * u[i]!;
          if (d > one) {
            two = one;
            second = first;
            one = d;
            first = which;
          } else if (d > two) {
            two = d;
            second = which;
          }
        }
      if (keep) {
        near[c * 2] = first;
        near[c * 2 + 1] = second;
      }
      sum += one;
      worst = Math.min(worst, one);
    }
    return { mean: sum / count, worst };
  };
  const a = high * ADVANCE;
  let best = { x: 0, each: a, y: box.y0, high, fall: 0, mean: -1, worst: -1 };
  const tried = (x: number, each: number, y: number, tall: number, fall: number, all: boolean) => {
    const r = fit(x, each, y, tall, fall, all, false);
    if (r.mean > best.mean) best = { x, each, y, high: tall, fall, ...r };
  };
  // A long line may stand a degree more or less slanted than it was taken to.
  for (const fall of count > 4 ? [0, -0.018 * high, 0.018 * high] : [0]) {
    const tall = high - Math.abs(fall) * (count - 2);
    for (const size of count > 4 && !fall ? [1, 0.965, 1.035] : [1])
      for (let off = -0.3; off <= 0.11; off += 0.1) tried(box.x0 + off * a, a * size, box.y0 + (high - tall) / 2, tall, fall, true);
  }
  // Then closer and closer.
  if (best.mean >= 0.5)
    for (const step of [0.05, 0.025])
      for (let again = 0; again < 3; again++) {
        if (!again) fit(best.x, best.each, best.y, best.high, best.fall, true, true);
        const was = best.mean;
        for (const [dx, de, dy, dh, df] of MOVES) {
          const g = best;
          const e = g.each + (de * step * 1.5 * a) / Math.max(1, count - 1);
          tried(g.x + dx * step * a - ((e - g.each) * (count - 1)) / 2, e, g.y + dy * step * high, g.high + dh * step * high, g.fall + (df * step * high) / count, false);
        }
        if (best.mean === was) break;
      }
  let text = "";
  let clear = Infinity;
  for (let c = 0; c < count; c++) {
    cellAt(lit, best.x + c * best.each, best.y + (c - (count - 1) / 2) * best.fall, best.high, best.each, RIM, v);
    const t = normalise(v) ? tell(v, allowed) : { ch: "?", clear: 0 };
    text += t.ch;
    clear = Math.min(clear, t.clear);
  }
  return { text, worst: best.worst, clear, mean: best.mean, grid: { x: best.x, each: best.each, y: best.y, high: best.high, fall: best.fall } };
}

export const sure = (r: LineRead | null): r is LineRead => !!r && r.worst >= LEAST_MATCH && r.clear >= LEAST_CLEAR;
