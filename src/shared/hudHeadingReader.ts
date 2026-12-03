/**
 * Reading the heading off the HUD's compass (split out of hudPitchReader.ts, 1.4.4 §4: moves only).
 */
import type { FrameScreen } from "./hudPitchBoxes.js";
import {
  GLYPH_H,
  GLYPH_W,
  type HudGlyphs,
  type HudStyleName,
  type Rect,
  type Rgba,
  STYLES,
  components,
  glyphVector,
  matchDigit,
  scratchMask,
} from "./hudPitchPieces.js";

/** The heading, read off the HUD's tape (hudPitchReader's sibling; owner 2026-11-04: on-screen data, live). */
export interface HeadingReading {
  /** Degrees 0-360, the fraction from the tape's 10-degree ticks when found (else the box's whole degrees + 0.5). */
  headingDeg: number;
  /** The box's whole number as shown (the game drops the fraction, as for the pitch). */
  boxDeg: number;
  /** Screen pixels per degree along the tape; null when fewer than two long ticks were found. */
  pxPerDeg: number | null;
}

const isTickPx = (r: number, g: number, b: number) => r > 170 && g > 60 && g < 210 && b < 100 && r - b > 110;

/**
 * The heading from the tape at the top of the HUD: a box with the heading's whole degrees over a row of ticks, a long
 * one every 10 degrees and a short one every 2 (on the owner's screen 22.5 px per degree). The whole HUD turns with the
 * ship's roll, the box with it, so the index is the box's own centre (his 47-degree shot banked 5 degrees: the point
 * straight above the screen's centre read 48.4, the box's centre 47.2). Each long tick's value is the multiple of 10
 * that puts the index within 1.5 degrees of the box's number. Good to about a degree (his shots disagree by that
 * between the box and the tape), but live.
 *
 * `frame` is a crop (`ox`, `oy` its place on a `screen`). Null when the box cannot be read.
 */
export function readHudHeading(rgba: Rgba, w: number, h: number, glyphs: HudGlyphs, at: { ox: number; oy: number; screen: FrameScreen }): HeadingReading | null {
  for (const styleName of ["yellow", "orange"] as const) {
    const g = glyphs[styleName];
    const r = g ? readHeadingIn(rgba, w, h, g, at, styleName) : null;
    if (r) return r;
  }
  return null;
}

/**
 * A white blob within a character of the box's figures, on either side: a star over a figure (the HUD is drawn
 * additively, yellow over white is white), whose loss leaves a valid number: 180 read 80 (review 2026-11-10 E6). The
 * yellow and orange text this reads is never near white. 15 % of a character's square: a star of the test's
 * size covers 18 %, the sky's own stars a few pixels.
 */
function whiteBeside(rgba: Rgba, w: number, run: readonly Rect[], top: number, bottom: number, cell: number): boolean {
  const x0 = Math.min(...run.map((c) => c.x0));
  const x1 = Math.max(...run.map((c) => c.x1));
  const h = rgba.length / 4 / w;
  const count = (from: number, to: number) => {
    let n = 0;
    for (let y = Math.max(0, top); y <= Math.min(h - 1, bottom); y++)
      for (let x = Math.max(0, from); x <= Math.min(w - 1, to); x++) {
        const i = (y * w + x) * 4;
        if (Math.min(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!) >= 200) n++;
      }
    return n;
  };
  const enough = cell * (bottom - top + 1) * 0.15;
  return count(x0 - cell, x0 - 1) >= enough || count(x1 + 1, x1 + cell) >= enough;
}

function readHeadingIn(
  rgba: Rgba,
  w: number,
  h: number,
  glyphs: Readonly<Record<string, readonly (readonly number[])[]>>,
  at: { ox: number; oy: number; screen: FrameScreen },
  styleName: HudStyleName,
): HeadingReading | null {
  const style = STYLES[styleName];
  const { ox, oy, screen } = at;
  const sh = screen.h;
  // The box's digits: the brightest yellow, in the band the tape's box stands in (a quarter of the way down).
  const mask = scratchMask("heading", w * h);
  const by0 = Math.max(0, Math.round(sh * 0.22) - oy);
  const by1 = Math.min(h, Math.round(sh * 0.32) - oy);
  const bx0 = Math.max(0, Math.round(screen.w * 0.44) - ox);
  const bx1 = Math.min(w, Math.round(screen.w * 0.56) - ox);
  for (let y = by0; y < by1; y++) mask.fill(0, y * w + bx0, y * w + bx1);
  for (let y = by0; y < by1; y++)
    for (let x = bx0; x < bx1; x++) {
      const i = y * w + x;
      if (style.isText(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!)) mask[i] = 1;
    }
  const minH = Math.max(5, sh * 0.007);
  const pieces = components(mask, w, bx0, by0, bx1, by1).filter((c) => {
    const ch = c.y1 - c.y0 + 1;
    return ch >= minH && ch <= sh * 0.03 && c.x1 - c.x0 + 1 >= ch * 0.2;
  });
  if (!pieces.length) return null;
  // The string nearest the screen's centre line, its pieces on one row.
  const cx = screen.w / 2 - ox;
  pieces.sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - cx) - Math.abs((b.x0 + b.x1) / 2 - cx));
  const seed = pieces[0]!;
  const sy = (seed.y0 + seed.y1) / 2;
  const sh0 = seed.y1 - seed.y0 + 1;
  const row = pieces.filter((c) => Math.abs((c.y0 + c.y1) / 2 - sy) < sh0 * 0.4).sort((a, b) => a.x0 - b.x0);
  // Only the run of pieces around the seed, close together.
  const run: Rect[] = [seed];
  for (const c of row.filter((c) => c.x0 > seed.x0)) if (c.x0 - run[run.length - 1]!.x1 < sh0 * 0.9) run.push(c);
  for (const c of row.filter((c) => c.x1 < seed.x0).reverse()) if (run[0]!.x0 - c.x1 < sh0 * 0.9) run.unshift(c);
  if (run.length > 3) return null;
  const top = Math.min(...run.map((c) => c.y0));
  const bottom = Math.max(...run.map((c) => c.y1));
  let text = "";
  for (const c of run) {
    const d = matchDigit(glyphVector(rgba, w, { ...c, y0: top, y1: bottom }, GLYPH_W, GLYPH_H, style.ink), glyphs);
    if (d == null) return null;
    text += String(d);
  }
  const boxDeg = Number(text);
  if (!(boxDeg >= 0 && boxDeg < 360)) return null;
  const dh = bottom - top + 1;
  if (whiteBeside(rgba, w, run, top, bottom, dh)) return null;

  // The ticks: orange columns just under the box.
  const ty0 = Math.min(h, bottom + Math.round(dh * 0.3));
  const ty1 = Math.min(h, bottom + Math.round(dh * 6));
  const cols: { x: number; n: number; y: number }[] = [];
  for (let x = Math.max(0, Math.round(cx - sh * 0.17)); x < Math.min(w, Math.round(cx + sh * 0.17)); x++) {
    let n = 0;
    let ys = 0;
    for (let y = ty0; y < ty1; y++) {
      const i = (y * w + x) * 4;
      if (isTickPx(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!)) {
        n++;
        ys += y;
      }
    }
    if (n >= Math.max(4, dh * 0.3)) cols.push({ x, n, y: ys / n });
  }
  const ticks: { x: number; n: number; y: number }[] = [];
  let g: typeof cols = [];
  const flush = () => {
    if (g.length) ticks.push({ x: g.reduce((t, c) => t + c.x, 0) / g.length, n: Math.max(...g.map((c) => c.n)), y: g.reduce((t, c) => t + c.y, 0) / g.length });
    g = [];
  };
  for (const c of cols) {
    if (g.length && c.x - g[g.length - 1]!.x > 1) flush();
    g.push(c);
  }
  flush();
  const mid = (boxDeg + 0.5) % 360;
  if (ticks.length < 3) return { headingDeg: mid, boxDeg, pxPerDeg: null };
  const minor = [...ticks].sort((a, b) => a.n - b.n)[Math.floor(ticks.length / 3)]!.n;
  const longs = ticks.filter((t) => t.n >= minor * 1.7);
  if (longs.length < 2) return { headingDeg: mid, boxDeg, pxPerDeg: null };
  const pxPerDeg = (longs[1]!.x - longs[0]!.x) / 10;
  if (!(pxPerDeg > dh * 0.5)) return { headingDeg: mid, boxDeg, pxPerDeg: null };
  // The index: the box's own centre (the box turns with the HUD, so the roll needs no sum of its own).
  const indexX = (Math.min(...run.map((c) => c.x0)) + Math.max(...run.map((c) => c.x1))) / 2;
  const fits = longs.map((t) => {
    const off = (indexX - t.x) / pxPerDeg;
    let hdg = Math.round((boxDeg - off) / 10) * 10 + off;
    if (hdg < boxDeg - 180) hdg += 360;
    if (hdg > boxDeg + 180) hdg -= 360;
    return hdg;
  });
  const near = fits.filter((f) => Math.abs(f - boxDeg - 0.5) <= 1.5);
  if (!near.length) return { headingDeg: mid, boxDeg, pxPerDeg };
  const mean = near.reduce((t, f) => t + f, 0) / near.length;
  return { headingDeg: Math.round(((mean % 360) + 360) % 360 * 10) / 10, boxDeg, pxPerDeg };
}
