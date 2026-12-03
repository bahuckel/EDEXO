/**
 * The pitch reader's pieces: the reading, the ladder's refinement, the text looks, scratch masks, connected
 * components, glyph vectors and matching (split out of hudPitchReader.ts, 1.4.4 §4: moves only).
 */
import { type TextLook } from "./hudTextLook.js";
import type { PitchBox } from "./hudPitchBoxes.js";

export interface PitchReading {
  /** Degrees, the fraction from the ladder when its rungs were found (else the box's whole degrees). */
  pitchDeg: number;
  /** Degrees, positive with the right box lower (rolled right). */
  rollDeg: number;
  /** How many of the two boxes were read (always both, agreeing). */
  boxes: 2;
  /** The box's whole number as shown (the game drops the fraction: -9.7 shows as -9). */
  boxDeg: number;
  /** Screen pixels per degree of pitch at the centre, from the ladder's rungs; null when fewer than two were found. */
  pxPerDeg: number | null;
  /** The HUD's look it was read in (gear up yellow, gear down orange; "learned": a recoloured HUD's own colours). */
  style: HudStyleName | "learned";
  /** The HUD's centre (the two boxes' midpoint), in the frame's pixels: where the nose points on the screen. */
  centre: { x: number; y: number };
}

// The ladder's rungs: orange; dimmer and thinner in the landing (gear down) look, so the test is a little loose.
export const isLadderPx = (r: number, g: number, b: number) => r > 160 && g > 60 && g < 210 && b < 100 && r - b > 100;

/**
 * The pitch to a fraction of a degree, from the ladder (owner, 2026-11-04: the dot jumped above and below the plant
 * with the box's whole degrees; the box shows -9 for -9.7). The ladder's 5-degree rungs (long orange dashes just right
 * of the left box) slide with the nose; the box sits at the nose's pitch on that ladder. A rung `V` degrees at height
 * `y` puts the nose at V - (boxY - y) / pxPerDeg, pxPerDeg from the rungs' spacing (5 degrees apart). Each rung's V is
 * the multiple of 5 that lands within 1.5 deg of the box's number. Null when fewer than two rungs agree.
 */
export function refineFromLadder(
  rgba: Rgba,
  w: number,
  h: number,
  box: PitchBox,
  boxDeg: number,
  rollDeg: number,
  expectPxPerDeg: number,
  isLadder: (r: number, g: number, b: number) => boolean = isLadderPx,
): { pitchDeg: number; pxPerDeg: number } | null {
  const right = Math.max(...box.digits.map((c) => c.x1));
  const x0 = Math.round(right + box.dh * 0.6);
  const x1 = Math.min(w, Math.round(right + box.dh * 4));
  const y0 = Math.max(0, Math.round(box.y - box.dh * 12));
  const y1 = Math.min(h, Math.round(box.y + box.dh * 12));
  const minRun = box.dh * 0.9;
  // Rows holding a long orange dash: a rung (the labels' digits and the small ticks are shorter).
  const rows: { y: number; x: number }[] = [];
  for (let y = y0; y < y1; y++) {
    let run = 0;
    let best = 0;
    let bestEnd = 0;
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      if (isLadder(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)) {
        run++;
        if (run > best) {
          best = run;
          bestEnd = x;
        }
      } else run = 0;
    }
    if (best >= minRun) rows.push({ y, x: bestEnd - best / 2 });
  }
  // Consecutive rows are one rung; its middle row is the rung's height.
  const rungs: { y: number; x: number }[] = [];
  let group: { y: number; x: number }[] = [];
  const flush = () => {
    if (group.length) rungs.push({ y: group.reduce((t, g) => t + g.y, 0) / group.length, x: group.reduce((t, g) => t + g.x, 0) / group.length });
    group = [];
  };
  for (const r of rows) {
    if (group.length && r.y - group[group.length - 1]!.y > 1) flush();
    group.push(r);
  }
  flush();
  if (!rungs.length) return null;
  // Spacing: each gap between found rungs is a whole number of 5-degree steps. The rung level with the box hides
  // behind it, so near a multiple of 5 the nearest found rungs are 10 degrees apart (owner's F10 shots at -10 and -39
  // read as twice the spacing and fell back to the middle of the degree); the expected spacing counts the steps.
  const steps = rungs
    .slice(1)
    .map((r, i) => r.y - rungs[i]!.y)
    .map((g) => g / Math.max(1, Math.round(g / (5 * expectPxPerDeg))))
    .sort((a, b) => a - b);
  // One rung (the other lost against bright ground; his -10, -50 and 3): the screen's own spacing.
  const step = steps.length ? steps[Math.floor(steps.length / 2)]! : 5 * expectPxPerDeg;
  if (!(step > box.dh * 2)) return null;
  const pxPerDeg = step / 5;
  // Roll tilts the rungs: a rung's height is taken at the box's column.
  const tilt = Math.tan((rollDeg * Math.PI) / 180);
  const fits = rungs.map((r) => {
    const yAtBox = r.y - (r.x - box.x) * tilt;
    const off = (box.y - yAtBox) / pxPerDeg;
    // The rung's value: the multiple of 5 that puts the nose nearest the box's number.
    const v = Math.round((boxDeg + off) / 5) * 5;
    return v - off;
  });
  const near = fits.filter((f) => Math.abs(f - boxDeg) <= 1.5);
  if (near.length < Math.min(2, rungs.length)) return null;
  const mean = near.reduce((t, f) => t + f, 0) / near.length;
  if (near.some((f) => Math.abs(f - mean) > 0.4)) return null;
  return { pitchDeg: Math.round(mean * 10) / 10, pxPerDeg };
}

export type Rgba = Uint8Array | Uint8ClampedArray;
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Glyph image size the digits are compared at (columns x rows). */
export const GLYPH_W = 10;
export const GLYPH_H = 15;
/** Correlation a digit must reach, and how far ahead of the next best. */
export const MIN_MATCH = 0.75;
export const MIN_MARGIN = 0.04;

/** How yellow a pixel is: the HUD's digits near 1, its orange box low, the ground 0. */
export const yellowness = (r: number, g: number, b: number) => Math.max(0, Math.min(1, (Math.min(r, g) - b - 60) / 170));
// The digit cores only (about 250, 230, 5): at full size the box border is nearly as yellow (215-248, 178-207, 25-32).
const isDigitPx = (r: number, g: number, b: number) => r >= 225 && g >= 212 && b <= 20;

/**
 * A star's white: counted with the digits so a star on a digit does not cut it in two (his +49 read as -9: a star on the
 * 4's crossbar split the 4, and the piece left over looked like a minus). A lone star is far too small to pass as one.
 */
export const isStarPx = (r: number, g: number, b: number) => r > 200 && g > 200 && b > 200;

/**
 * The HUD's two looks (owner, 2026-11-04): gear up, the pitch and heading boxes' digits are bold yellow; landing gear
 * down, the HUD turns to its landing look and they are a thinner orange (about 230, 180, 40), the ladder's labels in the
 * same orange beside them. Each look has its own digit colour, its own ink measure and its own glyphs.
 */
export type HudStyleName = "yellow" | "orange";
export const STYLES: Record<HudStyleName, TextLook> = {
  yellow: { isText: isDigitPx, ink: yellowness },
  orange: {
    isText: (r, g, b) => r >= 200 && g >= 135 && g <= 205 && b <= 75 && r - b >= 150,
    ink: (r, g, b) => Math.max(0, Math.min(1, (r - b - 80) / 120)),
  },
};
/** A look's ink measure (the glyph builder cuts samples with it). */
export const styleInk = (s: HudStyleName): ((r: number, g: number, b: number) => number) => STYLES[s].ink;
/** Each look's glyphs: a digit to its samples (glyphVector each); a reading matches the nearest sample. */
export type HudGlyphs = Partial<Record<HudStyleName, PitchGlyphs>>;
/** One look's glyphs (or the any-colour table's, hudPitchGlyphsAny.ts). */
export type PitchGlyphs = Readonly<Record<string, readonly (readonly number[])[]>>;
export const lookOf = (s: HudStyleName | TextLook): TextLook => (typeof s === "string" ? STYLES[s] : s);

/*
  Masks kept from frame to frame (review §4.3.4): a new frame-sized array per look and per pass was megabytes of garbage
  a frame, four frames a second. Each slot belongs to one caller, used within one call that never reaches another
  caller of the same slot. The caller clears the region it reads with fill (a memset): writing every cell 0 or 1 in
  the mask loop was 5 % slower than a fresh array.
*/
type ScratchSlot = "look" | "heading" | "text" | "seen" | "inner" | "roll" | "turned";
const scratch: Record<ScratchSlot, Uint8Array> = {
  look: new Uint8Array(0),
  heading: new Uint8Array(0),
  text: new Uint8Array(0),
  seen: new Uint8Array(0),
  inner: new Uint8Array(0),
  roll: new Uint8Array(0),
  turned: new Uint8Array(0),
};
/** A slot's mask, at least `n` cells; its old contents left in it. */
export function scratchMask(slot: ScratchSlot, n: number): Uint8Array {
  if (scratch[slot].length < n) scratch[slot] = new Uint8Array(n);
  return scratch[slot];
}

/** Connected pieces of a mask (4-neighbour), in a region. */
export function components(mask: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number): Rect[] {
  const seen = scratchMask("seen", mask.length);
  for (let y = y0; y < y1; y++) seen.fill(0, y * w + x0, y * w + x1);
  const out: Rect[] = [];
  const stack: number[] = [];
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = y * w + x;
      if (!mask[i] || seen[i]) continue;
      const c: Rect = { x0: x, y0: y, x1: x, y1: y };
      seen[i] = 1;
      stack.push(i);
      while (stack.length) {
        const j = stack.pop()!;
        const jx = j % w;
        const jy = (j - jx) / w;
        if (jx < c.x0) c.x0 = jx;
        if (jx > c.x1) c.x1 = jx;
        if (jy < c.y0) c.y0 = jy;
        if (jy > c.y1) c.y1 = jy;
        // The four neighbours inline (an array literal for them was a 4-element allocation per pixel visited).
        if (jx > x0 && mask[j - 1] && !seen[j - 1]) {
          seen[j - 1] = 1;
          stack.push(j - 1);
        }
        if (jx + 1 < x1 && mask[j + 1] && !seen[j + 1]) {
          seen[j + 1] = 1;
          stack.push(j + 1);
        }
        if (jy > y0 && mask[j - w] && !seen[j - w]) {
          seen[j - w] = 1;
          stack.push(j - w);
        }
        if (jy + 1 < y1 && mask[j + w] && !seen[j + w]) {
          seen[j + w] = 1;
          stack.push(j + w);
        }
      }
      out.push(c);
    }
  return out;
}

/** A piece as a small grey image, zero mean and unit length, for correlation. */
export function glyphVector(rgba: Rgba, w: number, c: Rect, gw = GLYPH_W, gh = GLYPH_H, ink = yellowness): number[] {
  const cw = c.x1 - c.x0 + 1;
  const ch = c.y1 - c.y0 + 1;
  const v: number[] = [];
  for (let gy = 0; gy < gh; gy++)
    for (let gx = 0; gx < gw; gx++) {
      const ax = Math.floor(c.x0 + (gx * cw) / gw);
      const bx = Math.max(ax + 1, Math.ceil(c.x0 + ((gx + 1) * cw) / gw));
      const ay = Math.floor(c.y0 + (gy * ch) / gh);
      const by = Math.max(ay + 1, Math.ceil(c.y0 + ((gy + 1) * ch) / gh));
      let sum = 0;
      let n = 0;
      for (let y = ay; y < by; y++)
        for (let x = ax; x < bx; x++) {
          const i = (y * w + x) * 4;
          sum += ink(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
          n++;
        }
      v.push(n ? sum / n : 0);
    }
  const mean = v.reduce((t, x) => t + x, 0) / v.length;
  const c0 = v.map((x) => x - mean);
  const norm = Math.sqrt(c0.reduce((t, x) => t + x * x, 0)) || 1;
  return c0.map((x) => x / norm);
}

/** The digit a piece looks most like, or null when nothing is close enough (or two are about as close). */
export function matchDigit(v: readonly number[], glyphs: Readonly<Record<string, readonly (readonly number[])[]>>): number | null {
  const g = matchGlyph(v, glyphs);
  return g == null ? null : Number(g);
}

/** The glyph (a table's key: a digit, a letter) a piece looks most like, or null when not sure. */
export function matchGlyph(
  v: readonly number[],
  glyphs: Readonly<Record<string, readonly (readonly number[])[]>>,
  minMatch = MIN_MATCH,
  minMargin = MIN_MARGIN,
): string | null {
  const [best, bestScore, , second] = nearestGlyphs(v, glyphs);
  if (best == null || bestScore < minMatch || bestScore - second < minMargin) return null;
  return best;
}

/** The two glyphs a piece looks most like, with their scores: [best, its score, runner-up, its score]. */
export function nearestGlyphs(v: readonly number[], glyphs: Readonly<Record<string, readonly (readonly number[])[]>>): [string | null, number, string | null, number] {
  // The nearest sample of each digit (the samples differ with the background; an average blurs 0, 6 and 8 together:
  // 116 of 132 held-out digits right against 109, 2026-11-04).
  let best: string | null = null;
  let runnerUp: string | null = null;
  let bestScore = -1;
  let second = -1;
  for (const [d, samples] of Object.entries(glyphs)) {
    let dot = -1;
    for (const g of samples) {
      let s = 0;
      for (let i = 0; i < v.length; i++) s += v[i]! * (g[i] ?? 0);
      if (s > dot) dot = s;
    }
    if (dot > bestScore) {
      second = bestScore;
      runnerUp = best;
      bestScore = dot;
      best = d;
    } else if (dot > second) {
      second = dot;
      runnerUp = d;
    }
  }
  return [best, bestScore, runnerUp, second];
}
