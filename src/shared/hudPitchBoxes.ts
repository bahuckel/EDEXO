/**
 * Finding the pitch boxes on the HUD: stacked and wide pieces, the minus, the frame, digits inside an outline and
 * the left / right pair (split out of hudPitchReader.ts, 1.4.4 §4: moves only).
 */
import { MAX_TEXT_SHARE, strokeColour, type Rgb, type TextLook } from "./hudTextLook.js";
import {
  type HudStyleName,
  type Rect,
  type Rgba,
  components,
  isStarPx,
  lookOf,
  scratchMask,
  yellowness,
} from "./hudPitchPieces.js";

/** One pitch box as found: its digit pieces (left to right, the string's full height), its minus, where it is. */
export interface PitchBox {
  digits: Rect[];
  minus: boolean;
  x: number;
  y: number;
  /** Digit height, pixels. */
  dh: number;
  /** The colour of the box's outline, when it was looked for and found (framedBy). */
  frame: Rgb | null;
}

/**
 * Pieces one above the other with a small gap, made one: a star on a digit splits it top from bottom (his +49: the
 * star's soft edge left a gap through the 4). Digits side by side never stack, so they are not joined.
 */
function joinStacked(pieces: Rect[], sh: number): Rect[] {
  /*
    Only parts short of a digit (about 1.1 % of the screen's height) can join, and only those overlapping across: sorted
    by x, each is compared with the next ones until they start right of it. Comparing every pair and restarting after
    each join took 1.5 s on a star field's hundreds of specks (2026-11-07). Specks stay in: leaving out pieces under
    3 px kept some real parts of a digit apart (his 1198 read 90 for 66).
  */
  const rest: Rect[] = [];
  const out: Rect[] = [];
  for (const p of pieces) (p.y1 - p.y0 + 1 < sh * 0.0095 ? out : rest).push({ ...p });
  out.sort((a, b) => a.x0 - b.x0);
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++)
      for (let j = i + 1; j < out.length && !merged; j++) {
        const a = out[i]!;
        const b = out[j]!;
        if (b.x0 > a.x1) break;
        const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1;
        const narrow = Math.min(a.x1 - a.x0, b.x1 - b.x0) + 1;
        const gap = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1) - 1;
        const tall = Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0) + 1;
        // Two parts each short of a digit, together about one.
        const short = Math.max(a.y1 - a.y0, b.y1 - b.y0) + 1 < sh * 0.0095;
        if (overlap >= narrow * 0.5 && gap >= 0 && gap <= 3 && short && tall >= sh * 0.009 && tall <= sh * 0.013) {
          out[i] = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
          out.splice(j, 1);
          merged = true;
        }
      }
  }
  return [...rest, ...out];
}

/** Split a piece wider than a digit at its thinnest columns, into as many digits as its width holds. */
function splitWide(mask: Uint8Array, w: number, c: Rect, dh: number): Rect[] {
  const cw = c.x1 - c.x0 + 1;
  const n = Math.round(cw / (dh * 0.78));
  if (n < 2) return [c];
  const out: Rect[] = [];
  let from = c.x0;
  for (let k = 1; k < n; k++) {
    const aim = c.x0 + Math.round((k * cw) / n);
    let best = aim;
    let bestN = Infinity;
    for (let x = aim - Math.round(dh * 0.2); x <= aim + Math.round(dh * 0.2); x++) {
      let m = 0;
      for (let y = c.y0; y <= c.y1; y++) if (mask[y * w + x]) m++;
      if (m < bestN) {
        bestN = m;
        best = x;
      }
    }
    out.push({ ...c, x0: from, x1: best - 1 });
    from = best + 1;
  }
  out.push({ ...c, x0: from });
  return out.filter((p) => p.x1 - p.x0 + 1 >= dh * 0.3);
}

/** A minus left of the digits: yellow across the middle rows of the gap, far less in its top and bottom rows. */
export function hasMinus(rgba: Rgba, w: number, left: number, top: number, bottom: number, ink = yellowness, leftBox = false): boolean {
  const dh = bottom - top + 1;
  const mid = (top + bottom) / 2;
  const x0 = Math.round(left - dh * 0.85);
  const x1 = Math.round(left - dh * 0.1);
  let bar = 0;
  let cols = 0;
  for (let x = x0; x <= x1; x++) {
    cols++;
    let midY = 0;
    let peak = 0;
    for (let y = Math.round(mid - dh * 0.22); y <= Math.round(mid + dh * 0.22); y++) {
      const i = (y * w + x) * 4;
      const v = ink(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
      if (v > midY) {
        midY = v;
        peak = y;
      }
    }
    let edge = 0;
    for (const y of [top, top + 1, bottom - 1, bottom]) {
      const i = (y * w + x) * 4;
      edge = Math.max(edge, ink(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!));
    }
    // Against the bar's own ink, not a fixed edge: bright sand behind a gear-down box inks 0.33-0.44 everywhere
    // (2026-11-06, Screenshot_0325: -19 read as 19).
    // A right box's arrow points left: beside its tip the two slanted edges run both above and below the middle (his
    // 0775 "11" set upright: the tip read as a minus in the right box only). A minus is dark on at least one side: the
    // game's own stands a little low, its lower edge where the tip's would be (0007 "-14").
    const shoulders = [-1, 1].map((s) => {
      let m = 0;
      for (let y = Math.round(mid + s * dh * 0.28); y !== Math.round(mid + s * dh * 0.4) + s; y += s) {
        const i = (y * w + x) * 4;
        m = Math.max(m, ink(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!));
      }
      return m;
    });
    /*
      Or against the rows just off the bar, both darker: a box filled see-through over grey ground inks its digits' top
      and bottom rows nearly as much as a dim minus (his 1011 "-1", 0.44 against 0.67), with a dark rim round the bar.
      Only in a left box: a right box points left, and its tip, thinner there than the rows looked at, passed as a minus
      (0775 "11" set upright). A right box missing the dim minus its left box finds is not sure, never wrong.
    */
    const off = Math.max(2, Math.round(dh * 0.2));
    let rim = 0;
    for (const y of [peak - off, peak + off]) {
      const i = (y * w + x) * 4;
      rim = Math.max(rim, ink(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!));
    }
    if (midY > 0.45 && ((midY - edge > 0.3 && midY - Math.min(...shoulders) > 0.3) || (leftBox && midY - rim > 0.3))) bar++;
  }
  return cols > 0 && bar / cols >= 0.4;
}

/**
 * The box's outline: a line across the string just above it and one just below (owner's EDHM shots, 2026-11-07: the
 * ladder's labels are the boxes' grey too, but stand free). Each line is traced from above (below) the digits' middle,
 * column by column a row up or down at most, so it follows the box's tilt with the roll (a box's own tilt is not the
 * pair's: the HUD is drawn in perspective); a line pixel is brighter than the pixels 3 rows above and below it in a
 * colour channel, gaps of
 * up to 3 pixels bridged (a tilted line is drawn in dashes). Both lines must span the digits and be two digits' height
 * long. Their colour, or null.
 */
function framedBy(rgba: Rgba, w: number, h: number, box: PitchBox): Rgb | null {
  const dh = box.dh;
  const left = Math.min(...box.digits.map((c) => c.x0));
  const right = Math.max(...box.digits.map((c) => c.x1));
  const cx = Math.round((left + right) / 2);
  const top = Math.min(...box.digits.map((c) => c.y0));
  const bottom = Math.max(...box.digits.map((c) => c.y1));
  // Brighter in any one channel: a faint green line over grey ground stands out in its green only (his 0331: 52 on 28).
  const line = (x: number, y: number) => {
    if (x < 0 || x >= w || y < 3 || y >= h - 3) return 0;
    const i = (y * w + x) * 4;
    let up = i - 3 * w * 4;
    let dn = i + 3 * w * 4;
    // A star three rows off is not the ground the line stands out from: the other side is (his 0777, a star field under
    // a box's top line).
    const star = (j: number) => isStarPx(rgba[j]!, rgba[j + 1]!, rgba[j + 2]!);
    if (star(up)) up = dn;
    else if (star(dn)) dn = up;
    if (star(up)) return 0;
    let c = 0;
    for (let k = 0; k < 3; k++) c = Math.max(c, rgba[i + k]! - Math.max(rgba[up + k]!, rgba[dn + k]!));
    return c;
  };
  const MIN = 18;
  const starAt = (x: number, y: number) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return false;
    const i = (y * w + x) * 4;
    return isStarPx(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
  };
  type Pt = { x0: number; y0: number; x1: number; y1: number };
  /*
    Every row that could be the line at the digits' middle column, the strongest first, until one traces along the box: a
    star just above a box outshone its thin outline, the strongest row traced 5 px and the box counted as unframed
    (2026-11-13: his 0716 "59", and most of the 35 EDHM shots that found no framed pair were on star fields).
  */
  const trace = (ya: number, yb: number): Pt[] | null => {
    const rows: { y: number; c: number }[] = [];
    for (let y = ya; y <= yb; y++) {
      const c = line(cx, y);
      if (c >= MIN) rows.push({ y, c });
    }
    rows.sort((a, b) => b.c - a.c);
    for (const { y } of rows) {
      const pts = traceFrom(y);
      if (pts) return pts;
    }
    return null;
  };
  // A gap in the line: a star a few rows off it dims the line's contrast for its width (his 0775, 4 px).
  const maxGap = Math.max(3, Math.round(dh * 0.3));
  const traceFrom = (y0: number): Pt[] | null => {
    let x0 = cx;
    let x1 = cx;
    const pts: Pt[] = [{ x0: cx, y0, x1: cx, y1: y0 }];
    for (const dir of [-1, 1]) {
      let y = y0;
      let gap = 0;
      for (let x = cx + dir; x >= 0 && x < w && gap <= maxGap; x += dir) {
        /*
          The row it is on while that holds, a row up or down only when that is a quarter brighter, and never onto a star
          (unless the line is star-white itself): the brightest of the three let a brighter neighbour pull the trace off
          the line (his 0371, 1146, 1147 read now). Staying on the row whenever it held lost a box drawn in perspective,
          its line a row lower every few pixels (his 0955); a half brighter or twice swapped one shot for another.
        */
        const here = line(x, y);
        const held = here >= MIN;
        let by = y;
        let bc = held ? here : MIN - 1;
        for (const yy of [y - 1, y + 1]) {
          if (held && starAt(x, yy) && !starAt(x, y)) continue;
          const c = line(x, yy);
          if (held ? c > here * 1.25 && c > bc : c > bc) {
            bc = c;
            by = yy;
          }
        }
        if (bc < MIN) {
          gap++;
          continue;
        }
        gap = 0;
        y = by;
        pts.push({ x0: x, y0: y, x1: x, y1: y });
        if (dir < 0) x0 = x;
        else x1 = x;
      }
    }
    return x0 <= left && x1 >= right && x1 - x0 + 1 >= dh * 2 ? pts : null;
  };
  /*
    Clear of the digits' own soft edge: a tenth of a digit (was a fifth; his 0371 theme draws the box tight, its top line
    0.19 of a digit above the digits). Their glow does not pass for a line: it is not brighter than the digit 3 rows on.
  */
  const above = trace(Math.round(top - dh), Math.round(top - dh * 0.1));
  const below = above && trace(Math.round(bottom + dh * 0.1), Math.round(bottom + dh));
  return above && below ? strokeColour(rgba, w, [...above, ...below]) : null;
}

/**
 * Nothing of the number left unread in a left box (his EDHM shots, 2026-11-07, both boxes alike: "-31" read 1, "66" read
 * 6, "-74" read 74). Each column's most ink in the top, middle and bottom third of the digits' rows. Left of the digits
 * read, a run inked in the top and the bottom third is a digit lost; with no minus read, a run inked in one third only
 * is a minus lost (a rolled box tilts it out of the middle). Right of them, before the arrow, a run inked in all three
 * thirds is a digit lost (the arrow's strokes leave the middle empty). Runs of a third of a digit's height count. The
 * left box only: the right one's arrow points left, beside its digits.
 */
export function nothingLeftOut(rgba: Rgba, w: number, box: PitchBox, ink: (r: number, g: number, b: number) => number): boolean {
  const dh = box.dh;
  const left = Math.min(...box.digits.map((c) => c.x0));
  const right = Math.max(...box.digits.map((c) => c.x1));
  const top = Math.min(...box.digits.map((c) => c.y0));
  const bottom = Math.max(...box.digits.map((c) => c.y1));
  const third = (bottom - top + 1) / 3;
  // Each third's most ink over its least: the same as its most on a dark ground, but a grey theme's ink is high on grey
  // ground too (his 0973: the ground left of "82" read as a lost digit), where a digit still shows by its dark rim.
  const thirds = (x: number): [number, number, number] => {
    const most: [number, number, number] = [0, 0, 0];
    const least: [number, number, number] = [1, 1, 1];
    for (let y = top; y <= bottom; y++) {
      const i = (y * w + x) * 4;
      const k = y < top + third ? 0 : y > bottom - third ? 2 : 1;
      const v = ink(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
      most[k] = Math.max(most[k], v);
      least[k] = Math.min(least[k], v);
    }
    return [most[0] - least[0], most[1] - least[1], most[2] - least[2]];
  };
  const run = dh * 0.3;
  // A lost digit or minus stands next to the digits read; the box's own side is further out.
  let digitRun = 0;
  let barRun = 0;
  for (let x = Math.max(0, Math.round(left - dh * 0.8)); x < Math.round(left - dh * 0.1); x++) {
    const [hi, mid, lo] = thirds(x);
    digitRun = hi > 0.4 && lo > 0.4 ? digitRun + 1 : 0;
    barRun = [hi, mid, lo].filter((v) => v > 0.4).length === 1 && Math.min(hi, mid, lo) < 0.2 ? barRun + 1 : 0;
    if (digitRun >= run || (!box.minus && barRun >= run)) return false;
  }
  digitRun = 0;
  for (let x = Math.round(right + dh * 0.1); x < Math.min(w, Math.round(right + dh * 0.8)); x++) {
    const [hi, mid, lo] = thirds(x);
    digitRun = hi > 0.4 && mid > 0.4 && lo > 0.4 ? digitRun + 1 : 0;
    if (digitRun >= run) return false;
  }
  return true;
}

/**
 * The frame may be a crop round the screen's centre (the capture reads only the middle): `screen` is the whole
 * screen's size, which the HUD's proportions are measured in. The crop's centre is the screen's.
 */
export interface FrameScreen {
  w: number;
  h: number;
}

/**
 * The pitch boxes in an RGBA frame `w` x `h`: the mirrored pair of yellow number strings about the centre. `framed`:
 * only strings with the box's outline round them (a recoloured HUD, whose ladder labels are the digits' colour).
 */
export function findPitchBoxes(
  rgba: Rgba,
  w: number,
  h: number,
  screen: FrameScreen = { w, h },
  look: HudStyleName | TextLook = "yellow",
  framed = false,
): { left: PitchBox; right: PitchBox } | null {
  const found = lookBoxes(rgba, w, h, screen, look);
  return found && pitchPair(framed ? framedOnly(rgba, w, h, found) : found, w, h, screen);
}

/** The boxes with the box's outline round them, the outline found. */
export function framedOnly(rgba: Rgba, w: number, h: number, found: PitchBox[]): PitchBox[] {
  return found.filter((b) => b.digits.length).map((b) => ({ ...b, frame: framedBy(rgba, w, h, b) })).filter((b) => b.frame);
}

/**
 * Every number string in a look, as a box without its outline; null when the look marks too much of the frame. The
 * framed and the plain search share them: building them twice was half of an unread frame's time. `band`: only there,
 * and however much of it the look marks (a pair already found; see pitchPairsAnyColour).
 */
export function lookBoxes(rgba: Rgba, w: number, h: number, screen: FrameScreen, look: HudStyleName | TextLook, band?: Rect): PitchBox[] | null {
  const style = lookOf(look);
  const sw = screen.w;
  const sh = screen.h;
  const mask = scratchMask("look", w * h);
  // The middle 40 % of the screen, either way (or all of a crop that is no bigger).
  const rx0 = Math.max(0, Math.floor(w / 2 - sw * 0.2), band ? band.x0 : 0);
  const rx1 = Math.min(w, Math.ceil(w / 2 + sw * 0.2), band ? band.x1 : w);
  const ry0 = Math.max(0, Math.floor(h / 2 - sh * 0.2), band ? band.y0 : 0);
  const ry1 = Math.min(h, Math.ceil(h / 2 + sh * 0.2), band ? band.y1 : h);
  if (rx1 <= rx0 || ry1 <= ry0) return null;
  for (let y = ry0; y < ry1; y++) mask.fill(0, y * w + rx0, y * w + rx1);
  let marked = 0;
  for (let y = ry0; y < ry1; y++)
    for (let x = rx0; x < rx1; x++) {
      const i = y * w + x;
      if (style.isText(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!) || isStarPx(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!)) {
        mask[i] = 1;
        marked++;
      }
    }
  if (!band && marked > (rx1 - rx0) * (ry1 - ry0) * MAX_TEXT_SHARE) return null;
  const minH = Math.max(5, sh * 0.007);
  const maxH = sh * 0.03;
  // An outline's corner goes before any piece is split: split, its parts pass for a digit and a minus (his 0332).
  const pieces = components(mask, w, rx0, ry0, rx1, ry1).filter((c) => !outlineCorner(mask, w, c));
  const raw = splitJoined(pieces, mask, w, minH, maxH);
  const sized = joinStacked(raw, sh).filter((c) => {
    const ch = c.y1 - c.y0 + 1;
    // At full size the box's own straight edges are as bright as its digits: a digit is never that thin, nor that wide.
    const cw = c.x1 - c.x0 + 1;
    return ch >= minH && ch <= maxH && cw >= ch * 0.15 && cw <= ch * 2.2;
  });
  // A piece round others is a box's outline drawn in its digits' colour (his EDHM cyan theme, 2026-11-07), not a digit.
  const tall = sized.filter((c) => !sized.some((o) => o !== c && o.x0 > c.x0 && o.x1 < c.x1 && o.y0 > c.y0 && o.y1 < c.y1));
  tall.sort((a, b) => a.x0 - b.x0);
  // Strings: tall pieces on one row, close together.
  const strings: Rect[][] = [];
  for (const c of tall) {
    const cy = (c.y0 + c.y1) / 2;
    const ch = c.y1 - c.y0 + 1;
    const s = strings.find((g) => {
      const last = g[g.length - 1]!;
      return Math.abs((last.y0 + last.y1) / 2 - cy) < ch * 0.4 && c.x0 - last.x1 < ch * 0.9;
    });
    if (s) s.push(c);
    else strings.push([c]);
  }
  const found: PitchBox[] = strings.map((all) => {
    const tallOf = (c: Rect) => c.y1 - c.y0 + 1;
    /*
      The box's own side can join the string too, far taller than the digits and thin as a line (his 0981, a dim grey
      theme: the right box's side with a star on it, 5 x 27 beside a 14-high "26", set the height and the digits were
      dropped as arrow strokes). A lone piece over 1.5 times the next tallest and under 0.3 of its own height wide is
      left out (the narrowest labelled 1 is 0.47).
    */
    const byHeight = [...all].sort((a, b) => tallOf(b) - tallOf(a));
    const side =
      byHeight.length > 1 && tallOf(byHeight[0]!) > 1.5 * tallOf(byHeight[1]!) && byHeight[0]!.x1 - byHeight[0]!.x0 + 1 < 0.3 * tallOf(byHeight[0]!)
        ? byHeight[0]
        : null;
    // The box's arrow strokes sit on the digits' row but are shorter than them.
    const tallest = Math.max(...all.filter((c) => c !== side).map(tallOf));
    const g = all.filter((c) => c !== side && tallOf(c) >= tallest * 0.75);
    /*
      A star on one digit's end (his 0671: below the first 2 of "22", that piece 19 rows to the other's 15) does not set
      the digits' rows: a lone end two or more rows past every other digit's, each of those rows inked across under
      0.45 of its piece's width, is left out (cut off by the digits' rows below), when what is left is still a digit's
      height: else the short one lost rows (a dim theme's 6 of "66", his 0975, kept whole).
    */
    const narrow = (c: Rect, ya: number, yb: number) => {
      for (let y = ya; y <= yb; y++) {
        let n = 0;
        for (let x = c.x0; x <= c.x1; x++) if (mask[y * w + x]) n++;
        if (n > (c.x1 - c.x0 + 1) * 0.45) return false;
      }
      return true;
    };
    const lows = g.map((c) => c.y1).sort((a, b) => b - a);
    const highs = g.map((c) => c.y0).sort((a, b) => a - b);
    const lowOne = g.filter((c) => c.y1 === lows[0]);
    const highOne = g.filter((c) => c.y0 === highs[0]);
    const full = (y0: number, y1: number) => y1 - y0 + 1 >= sh * 0.0095;
    const cutLow = g.length > 1 && lowOne.length === 1 && lows[0]! - lows[1]! >= 2 && full(highs[0]!, lows[1]!) && narrow(lowOne[0]!, lows[1]! + 1, lows[0]!);
    const bottom = cutLow ? lows[1]! : lows[0]!;
    const cutHigh = g.length > 1 && highOne.length === 1 && highs[1]! - highs[0]! >= 2 && full(highs[1]!, bottom) && narrow(highOne[0]!, highs[0]!, highs[1]! - 1);
    const top = cutHigh ? highs[1]! : highs[0]!;
    const left = Math.min(...g.map((c) => c.x0));
    const right = Math.max(...g.map((c) => c.x1));
    const dh = bottom - top + 1;
    const digits = g.flatMap((p) => splitWide(mask, w, { ...p, y0: top, y1: bottom }, dh));
    return { digits, minus: hasMinus(rgba, w, left, top, bottom, style.ink, right < w / 2), x: (left + right) / 2, y: (top + bottom) / 2, dh, frame: null };
  });
  return found;
}

/**
 * A corner of a box's outline, not a digit: a run along its top or bottom row, a side down one end, the other edge row
 * short (his 0332, a faint green theme: the right box's top line and right side, 33 x 16, digit-sized, joined its
 * "-19" and the box read nothing). A closed outline (both edge rows long) is splitJoined's. Wider than tall, so a 7's
 * top bar is not one.
 */
function outlineCorner(mask: Uint8Array, w: number, c: Rect): boolean {
  const cw = c.x1 - c.x0 + 1;
  const ch = c.y1 - c.y0 + 1;
  if (cw <= ch || ch < 5) return false;
  const side = Math.max(2, Math.round(cw * 0.15));
  const inked = (y: number) => {
    let n = 0;
    for (let x = c.x0; x <= c.x1; x++) if (mask[y * w + x]) n++;
    return n;
  };
  const sideRows = (xa: number, xb: number) => {
    let n = 0;
    for (let y = c.y0; y <= c.y1; y++)
      for (let x = xa; x <= xb; x++)
        if (mask[y * w + x]) {
          n++;
          break;
        }
    return n;
  };
  for (const [edge, other] of [
    [c.y0, c.y1],
    [c.y1, c.y0],
  ] as const) {
    if (inked(edge) < cw * 0.8 || inked(other) >= cw * 0.5) continue;
    if (sideRows(c.x0, c.x0 + side - 1) < ch * 0.8 && sideRows(c.x1 - side + 1, c.x1) < ch * 0.8) continue;
    // Its own pixels only (the box's digits stand inside its rectangle): a line along one edge and down one side, not
    // two digits joined along their bottoms ("22") nor a tilted box with its digits joined on.
    let seed = -1;
    for (let x = c.x0; x <= c.x1 && seed < 0; x++) if (mask[edge * w + x]) seed = edge * w + x;
    const budget = (cw + ch) * 3.5;
    const seen = new Uint8Array(cw * ch);
    const stack = [seed];
    seen[(edge - c.y0) * cw + (seed - edge * w - c.x0)] = 1;
    let n = 0;
    while (stack.length && n <= budget) {
      const j = stack.pop()!;
      n++;
      const jx = j % w;
      const jy = (j - jx) / w;
      for (const [nx, ny] of [
        [jx - 1, jy],
        [jx + 1, jy],
        [jx, jy - 1],
        [jx, jy + 1],
      ] as const) {
        if (nx < c.x0 || nx > c.x1 || ny < c.y0 || ny > c.y1) continue;
        const k = (ny - c.y0) * cw + (nx - c.x0);
        if (seen[k] || !mask[ny * w + nx]) continue;
        seen[k] = 1;
        stack.push(ny * w + nx);
      }
    }
    if (n <= budget) return true;
  }
  return false;
}

/**
 * A piece wider than a digit pair may be an outline its digits are joined to (the cyan theme) or digits with the minus
 * joined on: its digits take its place. Not when it holds a digit-tall piece already (a plain outline; a minus inside
 * does not count, it stays apart where the digits met the outline). Size first: a star field is hundreds of specks.
 */
function splitJoined(pieces: Rect[], mask: Uint8Array, w: number, minH: number, maxH: number): Rect[] {
  const holdsDigit = (c: Rect) => pieces.some((o) => o !== c && o.x0 > c.x0 && o.x1 < c.x1 && o.y0 > c.y0 && o.y1 < c.y1 && o.y1 - o.y0 + 1 >= minH);
  return pieces.flatMap((c) => {
    const ch = c.y1 - c.y0 + 1;
    if (ch < minH || c.x1 - c.x0 + 1 <= ch * 1.3 || holdsDigit(c)) return [c];
    // The digits inside an outline can have their minus joined on too (his 0938 "-53").
    const inside = digitsInOutline(mask, w, c, minH, maxH);
    if (inside) return inside.flatMap((p) => peelMinus(mask, w, p, minH, maxH) ?? [p]);
    return peelMinus(mask, w, c, minH, maxH) ?? [c];
  });
}

/**
 * The digits inside a pitch box whose outline they are joined to (2026-11-13: his cyan theme, 0759: the 3 of "-73" met
 * the slanted edge of the box's point, digits and outline one 65 x 27 piece, dropped as too wide). The outline (its top
 * and bottom runs, and each row's first and last few pixels: its sides, square or slanted) is left out and the pieces
 * inside found again. Only for a piece with long runs along its top and bottom rows, and only when a digit-tall piece
 * is left inside: else null and the piece stays as it was.
 */
function digitsInOutline(mask: Uint8Array, w: number, c: Rect, minH: number, maxH: number): Rect[] | null {
  const cw = c.x1 - c.x0 + 1;
  const ch = c.y1 - c.y0 + 1;
  // Wider than a digit pair, or narrower when taller than any digit (a box round one or two narrow digits: his "11").
  if (ch < minH * 1.2 || ch > maxH * 1.5 || cw <= ch * (ch >= minH * 2.2 ? 1.5 : 2.2) || cw > ch * 6) return null;
  // An outline runs along its top and bottom rows (within a fifth of its height: a star can hang on below it, his
  // 0775); a string of digits (a minus joined on, his -84) does not.
  const longRun = (y: number) => {
    let run = 0;
    for (let x = c.x0; x <= c.x1; x++) if ((run = mask[y * w + x] ? run + 1 : 0) >= cw * 0.5) return true;
    return false;
  };
  const edge = Math.max(2, Math.round(ch / 5));
  let top = false;
  let bottom = false;
  for (let k = 0; k < edge && !(top && bottom); k++) {
    top ||= longRun(c.y0 + k);
    bottom ||= longRun(c.y1 - k);
  }
  if (!top || !bottom) return null;
  const inner = scratchMask("inner", mask.length);
  for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) inner[y * w + x] = mask[y * w + x]!;
  // The outline's lines: on each row its first and last few pixels (the box's sides, square or slanted to its point; a
  // digit that met them keeps the rest of the row), and the rows its top and bottom run along (a run over half its width).
  const side = Math.max(3, Math.round(ch / 6));
  for (let y = c.y0; y <= c.y1; y++) {
    const row = y * w;
    let a = c.x0;
    while (a <= c.x1 && !mask[row + a]) a++;
    if (a > c.x1) continue;
    let b = c.x1;
    while (!mask[row + b]) b--;
    for (let x = a; x <= c.x1; ) {
      if (!mask[row + x]) { x++; continue; }
      let e = x;
      while (e + 1 <= c.x1 && mask[row + e + 1]) e++;
      if (e - x + 1 >= cw * 0.5) inner.fill(0, row + x, row + e + 1);
      x = e + 1;
    }
    for (let x = a; x < a + side && x <= c.x1 && mask[row + x]; x++) inner[row + x] = 0;
    for (let x = b; x > b - side && x >= c.x0 && mask[row + x]; x--) inner[row + x] = 0;
  }
  // The same down each column from a top or bottom line, where its run starts at the outline (a star on a digit's top
  // joined it to the line: his 0775 "11", rolled and set upright).
  for (let x = c.x0; x <= c.x1; x++) {
    let a = c.y0;
    while (a <= c.y1 && !mask[a * w + x]) a++;
    if (a > c.y0 + edge) continue;
    for (let y = a; y < a + side && y <= c.y1 && mask[y * w + x]; y++) inner[y * w + x] = 0;
    let b = c.y1;
    while (b >= c.y0 && !mask[b * w + x]) b--;
    if (b < c.y1 - edge) continue;
    for (let y = b; y > b - side && y >= c.y0 && mask[y * w + x]; y--) inner[y * w + x] = 0;
  }
  // What is left of the outline (its pointed end is slanted, no long run) still reaches the piece's edge; a digit inside never does.
  // Whole numbers made so (`| 0`): a piece's edges come out of a division, and one call with them turned components()
  // over to fractions for every later call, 10 ms more each read (measured 2026-11-13, 42 -> 52 ms).
  const found = components(inner, w, c.x0 | 0, c.y0 | 0, (c.x1 + 1) | 0, (c.y1 + 1) | 0).filter((p) => p.x0 > c.x0 && p.x1 < c.x1 && p.y0 > c.y0 && p.y1 < c.y1);
  const digitTall = found.filter((p) => p.y1 - p.y0 + 1 >= Math.max(minH, ch * 0.45));
  return digitTall.length >= 1 ? found : null;
}

/**
 * A minus joined to the digits right of it (2026-11-13, his cyan theme, 0754: "-36" one piece through the glow, a pixel
 * too wide for a digit pair): from the left, columns inked only across the middle rows are the bar; the digits start at
 * the first column whose ink is not a bar's (his -84: one piece narrow enough to pass, the bar split off as a
 * fourth "digit"). Null unless there is such a bar, wider than any digit's slanted stroke, and digits after it.
 */
function peelMinus(mask: Uint8Array, w: number, c: Rect, minH: number, maxH: number): Rect[] | null {
  const cw = c.x1 - c.x0 + 1;
  const ch = c.y1 - c.y0 + 1;
  if (ch < minH || ch > maxH || cw <= ch * 1.3 || cw > ch * 3.6) return null;
  // A column of the bar: its ink at most half the piece's height, its middle between 0.3 and 0.75 of it (the game's
  // minus stands low, and a glowing one is thick: his 1103 "-36", 0938 "-53" 7 rows of 20); an empty one carries on.
  const notBar = (x: number) => {
    let top = -1;
    let bottom = -1;
    for (let y = c.y0; y <= c.y1; y++)
      if (mask[y * w + x]) {
        if (top < 0) top = y;
        bottom = y;
      }
    if (top < 0) return false;
    const mid = (top + bottom) / 2 - c.y0;
    return bottom - top + 1 > ch * 0.5 || mid < ch * 0.3 || mid > ch * 0.75;
  };
  let x = c.x0;
  while (x <= c.x1 && !notBar(x)) x++;
  if (x - c.x0 < ch * 0.4 || c.x1 - x + 1 < ch * 0.5) return null;
  // The bar as tall as its ink (a minus, too short for a digit), the digits as tall as the piece.
  let y0 = c.y1;
  let y1 = c.y0;
  for (let y = c.y0; y <= c.y1; y++)
    for (let k = c.x0; k < x; k++)
      if (mask[y * w + k]) {
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  return [{ x0: c.x0, y0, x1: x - 1, y1 }, { ...c, x0: x }];
}

/** The pair: mirrored about the centre (the boxes stand either side of the nose), the same size. */
export function pitchPair(boxes: PitchBox[], w: number, h: number, screen: FrameScreen): { left: PitchBox; right: PitchBox } | null {
  const sw = screen.w;
  const sh = screen.h;
  let best: { left: PitchBox; right: PitchBox } | null = null;
  let bestErr = Infinity;
  for (const l of boxes)
    for (const r of boxes) {
      if (l.x >= w / 2 || r.x <= w / 2) continue;
      if (l.x < w / 2 - sw * 0.14 || r.x > w / 2 + sw * 0.14) continue;
      const midX = (l.x + r.x) / 2 - w / 2;
      const midY = (l.y + r.y) / 2 - h / 2;
      if (Math.abs(midX) > sw * 0.02 || Math.abs(midY) > sh * 0.12 || Math.abs(l.dh - r.dh) > Math.max(3, l.dh * 0.6)) continue;
      const err = Math.abs(midX) + Math.abs(midY);
      if (err < bestErr) {
        bestErr = err;
        best = { left: l, right: r };
      }
    }
  return best;
}
