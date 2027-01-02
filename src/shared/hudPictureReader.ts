/**
 * What the game's HUD shows, read from the HUD alone (hudPicture.ts): the pitch in the two boxes beside its centre, to a
 * tenth of a degree from the ladder they stand on; the roll; the heading from the box over the compass tape, to a tenth
 * from its ticks; over a planet the altitude at the scale, the latitude and longitude under it and the gravity. Only
 * what is on the screen; each on its own, null when it is not there or not read without doubt.
 */
import { findPieces, HUD_BOLD, HUD_THIN, inked, readLine, sure, uprightPatch, type HudFont, type HudPicture, type Piece, type Pieces } from "./hudPicture.js";

export interface HudReading {
  /**
   * Degrees, nose up positive, and right side down positive: as shared/hudPitchReader.ts gives them, but for a ship
   * that flies upside down, which is past 90 here.
   */
  pitch: { pitchDeg: number; rollDeg: number; boxDeg: number; pxPerDeg: number | null; centre: { fx: number; fy: number } } | null;
  heading: { headingDeg: number; boxDeg: number } | null;
  latitude: number | null;
  longitude: number | null;
  altitudeM: number | null;
  gravityG: number | null;
}

const RAD = Math.PI / 180;
/** Shares of the screen's height: how high a figure stands, how long a frame round a number is. */
const FIGURE = { least: 0.0065, most: 0.022 };
const FRAME = { least: 0.022, most: 0.09 };

const turn = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
const tenth = (v: number) => Math.round(v * 10) / 10;

export interface Frame {
  piece: Piece;
  /** Along its longer side, degrees. */
  slant: number;
  /** Which of its ends is pointed: 1 towards `slant`, -1 away from it, 0 none (the heading's box). */
  point: -1 | 0 | 1;
  /** Its middle, by its outline's ends. */
  cx: number;
  cy: number;
  /** The space inside. */
  long: number;
  short: number;
}

/**
 * The outlines with a number in them: a box (the heading's) or a box with one end pointed (the pitch's). Told by what
 * lies at the two ends of its longer side: a whole short side, or only the two strokes that meet there.
 */
export function frames(pic: HudPicture, pieces: Pieces): Frame[] {
  const out: Frame[] = [];
  const { w } = pic;
  for (const p of pieces.list) {
    if (p.long < pic.screenH * FRAME.least || p.long > pic.screenH * FRAME.most * 1.3 || p.short < p.long * 0.25) continue;
    if (p.n > p.long * p.short * 0.6) continue;
    const xs: number[] = [];
    for (let y = p.y0; y <= p.y1; y++) for (let x = p.x0; x <= p.x1; x++) if (pieces.of[y * w + x] === p.id) xs.push(x - p.cx, y - p.cy);
    // Its direction: the one in which the most of it lies in the same rows, as its two long sides then do.
    let slant = p.slant;
    let most = -1;
    const rows = new Uint16Array(256);
    for (let d = -8; d <= 8; d++) {
      const s = Math.sin((p.slant + d * 0.75) * RAD);
      const c = Math.cos((p.slant + d * 0.75) * RAD);
      rows.fill(0);
      for (let i = 0; i < xs.length; i += 2) rows[(128.5 - xs[i]! * s + xs[i + 1]! * c) & 255]!++;
      let sum = 0;
      for (let i = 0; i < 256; i++) sum += rows[i]! * rows[i]!;
      if (sum > most) {
        most = sum;
        slant = p.slant + d * 0.75;
      }
    }
    const cos = Math.cos(slant * RAD);
    const sin = Math.sin(slant * RAD);
    let a0 = Infinity;
    let a1 = -Infinity;
    let b0 = Infinity;
    let b1 = -Infinity;
    for (let i = 0; i < xs.length; i += 2) {
      const a = xs[i]! * cos + xs[i + 1]! * sin;
      const b = -xs[i]! * sin + xs[i + 1]! * cos;
      a0 = Math.min(a0, a);
      a1 = Math.max(a1, a);
      b0 = Math.min(b0, b);
      b1 = Math.max(b1, b);
    }
    const long = a1 - a0 + 1;
    const short = b1 - b0 + 1;
    if (long < short * 1.5 || long > short * 3.4 || long < pic.screenH * FRAME.least || long > pic.screenH * FRAME.most) continue;
    // An outline: few pixels for the room it takes.
    if (p.n > long * short * 0.42) continue;
    // How far across it reaches near either end: all the way at a side, a part of it where two strokes meet.
    const end = long * 0.09;
    const reach = [Infinity, -Infinity, Infinity, -Infinity];
    let middle = 0;
    for (let i = 0; i < xs.length; i += 2) {
      const a = xs[i]! * cos + xs[i + 1]! * sin;
      const b = -xs[i]! * sin + xs[i + 1]! * cos;
      const e = a < a0 + end ? 0 : a > a1 - end ? 2 : -1;
      if (e >= 0) {
        reach[e] = Math.min(reach[e]!, b);
        reach[e + 1] = Math.max(reach[e + 1]!, b);
      }
      if (Math.abs(b - (b0 + b1) / 2) < short * 0.2 && a > a0 + long * 0.25 && a < a1 - long * 0.25) middle++;
    }
    // Nothing of the outline itself in the middle: an arrow or a ship's shape is no frame.
    if (middle > p.n * 0.02) continue;
    const first = (reach[1]! - reach[0]! + 1) / short;
    const last = (reach[3]! - reach[2]! + 1) / short;
    const point = first < 0.75 && last > 0.8 ? -1 : last < 0.75 && first > 0.8 ? 1 : 0;
    if (!point && (first < 0.8 || last < 0.8)) continue;
    const am = (a0 + a1) / 2;
    const bm = (b0 + b1) / 2;
    out.push({ piece: p, slant, point, cx: p.cx + am * cos - bm * sin, cy: p.cy + am * sin + bm * cos, long, short });
  }
  return out;
}

interface Shown {
  value: number;
  text: string;
  score: number;
  sure: boolean;
}

/** The whole number in a frame, its minus with it, upright along `slant`. */
function numberIn(pic: HudPicture, pieces: Pieces, f: Frame, slant: number, level: number): Shown | null {
  const p = uprightPatch(pic, { cx: f.cx, cy: f.cy, w: f.long * 0.96, h: f.short * 0.96, slant }, { of: pieces.of, not: f.piece.id });
  const box = inked(p, level);
  // As high as the frame: its outline is broken and did not go with the rest of it.
  if (!box || box.y1 - box.y0 + 1 > p.h * 0.9) return null;
  const r = readLine(p, HUD_BOLD, level, "0123456789-");
  if (!r || !/^-?\d{1,3}$/.test(r.text)) return null;
  return { value: Number(r.text), text: r.text, score: r.mean, sure: sure(r) };
}

/** Half the way between the pitch's two boxes, in lengths of one, and a degree of the ladder in those halves. */
export const HALF = 3.72;
export const DEGREE = 0.0984;
/** A degree of the compass tape in heights of the heading's box. */
export const TAPE_DEGREE = 0.757;

/** How bright it is on average along `a0` to `a1` of each row `b` (half a pixel apart from `-reach`), along `slant`. */
export function profile(pic: HudPicture, at: { cx: number; cy: number; slant: number }, across: readonly (readonly [number, number])[], reach: number, upright: boolean): Float32Array {
  const cos = Math.cos(at.slant * RAD);
  const sin = Math.sin(at.slant * RAD);
  const out = new Float32Array(Math.ceil(reach * 4) + 1);
  const { w, h, ink } = pic;
  for (let i = 0; i < out.length; i++) {
    const step = i / 2 - reach;
    let sum = 0;
    let n = 0;
    for (const [from, to] of across)
      for (let c = from; c <= to; c++) {
        const a = upright ? c : step;
        const b = upright ? step : c;
        const x = at.cx + a * cos - b * sin;
        const y = at.cy + a * sin + b * cos;
        const xi = Math.floor(x);
        const yi = Math.floor(y);
        n++;
        if (xi < 0 || yi < 0 || xi + 1 >= w || yi + 1 >= h) continue;
        const k = yi * w + xi;
        const fx = x - xi;
        const fy = y - yi;
        sum += (ink[k]! * (1 - fx) + ink[k + 1]! * fx) * (1 - fy) + (ink[k + w]! * (1 - fx) + ink[k + w + 1]! * fx) * fy;
      }
    out[i] = n ? sum / n : 0;
  }
  return out;
}

/** The marks that stand `px` apart in a profile, give or take: how far apart, and where the one nearest its middle is. */
export function comb(v: Float32Array, px: number, give: number): { px: number; first: number; strength: number } | null {
  const mid = (v.length - 1) / 4;
  let sum = 0;
  for (const x of v) sum += x;
  const mean = sum / v.length;
  if (mean < 1) return null;
  const value = (at: number) => {
    const u = (at + mid) * 2;
    const i = Math.floor(u);
    return i < 0 || i + 1 >= v.length ? 0 : v[i]! * (1 - u + i) + v[i + 1]! * (u - i);
  };
  let best = { px, first: 0, score: -1 };
  const tried = (p: number, from: number) => {
    const n = Math.floor((mid - Math.abs(from)) / p);
    let s = 0;
    for (let k = -n; k <= n; k++) s += value(from + k * p);
    s /= 2 * n + 1;
    if (s > best.score) best = { px: p, first: from, score: s };
  };
  const steps = Math.max(4, Math.round(give * 80));
  for (let g = -steps; g <= steps; g++) for (let from = -px / 2; from < px / 2; from += 0.75) tried(px * (1 + (g / steps) * give), from);
  const rough = best;
  for (let g = -2; g <= 2; g++) for (let d = -3; d <= 3; d++) tried(rough.px * (1 + (g / 3 / steps) * give), rough.first + d * 0.25);
  return { px: best.px, first: best.first, strength: best.score / mean };
}

/** Of every `every` marks of a comb, the one that is longer: its place, and how much it stands out from the rest. */
export function longMark(v: Float32Array, c: { px: number; first: number }, every: number): { at: number; clear: number } {
  const mid = (v.length - 1) / 4;
  const sums = new Float64Array(every);
  const many = new Float64Array(every);
  for (let k = -Math.floor((mid + c.first) / c.px); k <= Math.floor((mid - c.first) / c.px); k++) {
    const i = Math.round((c.first + k * c.px + mid) * 2);
    let top = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(v.length - 1, i + 2); j++) top = Math.max(top, v[j]!);
    const o = ((k % every) + every) % every;
    sums[o]! += top;
    many[o]!++;
  }
  let one = 0;
  for (let o = 1; o < every; o++) if (sums[o]! / many[o]! > sums[one]! / many[one]!) one = o;
  let two = 0;
  for (let o = 0; o < every; o++) if (o !== one) two = Math.max(two, sums[o]! / many[o]!);
  return { at: c.first + one * c.px, clear: sums[one]! / many[one]! / Math.max(1, two) };
}

/** Strong enough to be marks, and the long ones clear of the short ones. */
const COMB = { strength: 1.7, clear: 1.35 };

/** The pitch from the two pointed boxes, which point at each other across the HUD's centre, or from one of them. */
function readPitch(pic: HudPicture, pieces: Pieces, all: Frame[], level: number): HudReading["pitch"] {
  const pointed = all.filter((f) => f.point);
  // Where each one's point looks.
  const looks = (f: Frame) => turn(f.slant + (f.point > 0 ? 0 : 180));
  interface Pair {
    roll: number;
    cx: number;
    cy: number;
    half: number;
    boxes: { f: Frame; left: boolean }[];
  }
  const pairs: Pair[] = [];
  for (let i = 0; i < pointed.length; i++)
    for (let j = i + 1; j < pointed.length; j++) {
      const a = pointed[i]!;
      const b = pointed[j]!;
      const half = Math.hypot(b.cx - a.cx, b.cy - a.cy) / 2;
      const ratio = half / ((a.long + b.long) / 2) / HALF;
      if (ratio < 0.85 || ratio > 1.15 || Math.max(a.long, b.long) > Math.min(a.long, b.long) * 1.25) continue;
      const line = Math.atan2(b.cy - a.cy, b.cx - a.cx) / RAD;
      // Both lie along the line between them, each with its point to the other.
      if (Math.abs(turn(looks(a) - line)) > 9 || Math.abs(turn(looks(b) - line - 180)) > 9) continue;
      pairs.push({ roll: line, cx: (a.cx + b.cx) / 2, cy: (a.cy + b.cy) / 2, half, boxes: [{ f: a, left: true }, { f: b, left: false }] });
    }
  if (!pairs.length)
    for (const f of pointed) {
      const half = f.long * HALF;
      const to = looks(f);
      pairs.push({ roll: to, cx: f.cx + Math.cos(to * RAD) * half, cy: f.cy + Math.sin(to * RAD) * half, half, boxes: [{ f, left: true }] });
    }
  for (const p of pairs) {
    const ways: { roll: number; n: Shown; score: number; fine: Ladder | null; pitchDeg: number; late: number; up: 1 | -1 }[] = [];
    for (const roll of [p.roll, turn(p.roll + 180)]) {
      const read = p.boxes.map((b) => numberIn(pic, pieces, b.f, roll, level)).filter((n): n is Shown => !!n && Math.abs(n.value) <= 90);
      const n = read.find((r) => r.sure) ?? read[0];
      if (!n) continue;
      const agree = read.length === 2 && read[0]!.text === read[1]!.text;
      // Two that say different things, each without doubt; or none without doubt and nothing to bear it out.
      if (!agree && (!n.sure || (read.length === 2 && read[0]!.sure && read[1]!.sure))) continue;
      const score = read.reduce((s, r) => s + r.score, 0);
      const fine = ladder(pic, { cx: p.cx, cy: p.cy, slant: roll }, p.half);
      const middle = (n.text.startsWith("-") ? -1 : 1) * (Math.abs(n.value) + 0.5);
      if (!fine) {
        if (agree) ways.push({ roll, n, score, fine, pitchDeg: middle, late: 0, up: 1 });
        continue;
      }
      // The long rungs are the multiples of 5; the box drops the fraction (-9 for -9.7), and is up to 2.5 late while the
      // ship turns. Which 5 it is then, the numbers beside the rungs tell. And so they do which way the ladder counts:
      // the game keeps its figures the right way up, so with the ship upside down the higher numbers stand below.
      for (const up of [1, -1] as const) {
        const near = Math.round((middle - up * fine.past) / 5) * 5 + up * fine.past;
        for (const pitchDeg of [near, near + (near < middle ? 5 : -5)]) {
          const late = Math.abs(pitchDeg - middle);
          if (late < 3.5 && (n.sure || late < 0.9)) ways.push({ roll, n, score, fine, pitchDeg, late, up });
        }
      }
    }
    // An 8 reads as well upside down, and a 68 as an 89: the numbers on the ladder tell that too.
    if (ways.length > 1 || (ways[0]?.late ?? 0) > 1.6) {
      const read = new Map<string, string>();
      const said = ways.map((w) => (w.fine ? rungsSaid(pic, { cx: p.cx, cy: p.cy, slant: w.roll }, p.half, w.fine.px * w.up, w.pitchDeg, level, read) : 0));
      const most = Math.max(...said);
      for (let i = ways.length - 1; i >= 0; i--) if (said[i]! < Math.max(1, most)) ways.splice(i, 1);
    }
    if (ways.length !== 1) continue;
    const w = ways[0]!;
    return {
      pitchDeg: tenth(w.pitchDeg),
      rollDeg: tenth(w.up > 0 ? w.roll : turn(w.roll + 180)),
      boxDeg: w.n.value,
      pxPerDeg: w.fine?.px ?? null,
      centre: { fx: (p.cx + 0.5 + pic.x) / pic.screenW, fy: (p.cy + 0.5 + pic.y) / pic.screenH },
    };
  }
  return null;
}

/**
 * How many of the numbers beside the ladder's long rungs next to the boxes read as they would at that pitch; `px` below 0:
 * counting down. `read`: what was read before, by its place.
 */
function rungsSaid(pic: HudPicture, at: { cx: number; cy: number; slant: number }, half: number, px: number, pitchDeg: number, level: number, read: Map<string, string>): number {
  const cos = Math.cos(at.slant * RAD);
  const sin = Math.sin(at.slant * RAD);
  const figure = half * 0.05;
  let said = 0;
  for (let v = Math.ceil((pitchDeg - 10) / 5) * 5; v <= pitchDeg + 10; v += 5) {
    const b = (pitchDeg - v) * px;
    // Under the boxes, or past the end of it.
    if (Math.abs(b) < half * 0.12 || Math.abs(b) > half * 0.75 || Math.abs(v) > 90) continue;
    const text = String(v);
    for (const side of [-1, 1]) {
      const place = `${at.slant} ${side} ${Math.round(b)} ${text.length}`;
      let is = read.get(place);
      if (is === undefined) {
        const a = side * (half * 0.873 + (text.length * figure) / 2);
        const patch = uprightPatch(pic, { cx: at.cx + a * cos - b * sin, cy: at.cy + a * sin + b * cos, w: text.length * figure + half * 0.066, h: half * 0.104, slant: at.slant });
        is = readLine(patch, HUD_THIN, level, "0123456789-")?.text ?? "";
        read.set(place, is);
      }
      if (is === text) said++;
    }
  }
  return said;
}

interface Ladder {
  /** How many degrees the boxes stand above a long rung, and a degree in pixels. */
  past: number;
  px: number;
}

/** The ladder between the boxes: a rung every degree, every fifth of them longer. */
function ladder(pic: HudPicture, at: { cx: number; cy: number; slant: number }, half: number): Ladder | null {
  const all = profile(pic, at, [[-half * 0.795, -half * 0.75], [half * 0.75, half * 0.795]], half * 0.85, true);
  const c = comb(all, half * DEGREE, 0.03);
  if (!c || c.strength < COMB.strength) return null;
  const l = longMark(profile(pic, at, [[-half * 0.835, -half * 0.8], [half * 0.8, half * 0.835]], half * 0.85, true), c, 5);
  return l.clear < COMB.clear ? null : { past: l.at / c.px, px: c.px };
}

/**
 * The heading: the box over the tape, and where it stands between the tape's ticks: one every 2 degrees, each fifth of
 * them longer and with its number over it, in one row with the box. Those numbers say it a second time.
 */
function readHeading(pic: HudPicture, pieces: Pieces, all: Frame[], level: number): HudReading["heading"] {
  const boxes = all.filter((f) => !f.point && Math.abs(f.slant) < 30).sort((a, b) => a.cy - b.cy);
  for (const f of boxes) {
    const n = numberIn(pic, pieces, f, f.slant, level);
    if (!n || n.value < 0 || n.value >= 360) continue;
    const at = { cx: f.cx, cy: f.cy, slant: f.slant };
    const apart = f.short * TAPE_DEGREE * 2;
    const found = comb(profile(pic, at, [[f.short * 0.85, f.short * 1.15]], f.short * 7, false), apart, 0.12);
    // At the end of what is given they stand further apart still, or closer.
    const c = found && Math.abs(found.px / apart - 1) < 0.118 ? found : null;
    const l = c && c.strength >= COMB.strength ? longMark(profile(pic, at, [[f.short * 1.24, f.short * 1.5]], f.short * 7, false), c, 5) : null;
    if (!c || !l || l.clear < COMB.clear) {
      if (!n.sure) continue;
      return { headingDeg: n.value, boxDeg: n.value };
    }
    const px = c.px / 2;
    const said: number[] = [];
    for (let k = -2; k <= 2 && said.length < 2; k++) {
      const a = l.at + k * 10 * px;
      if (Math.abs(a) < f.long * 0.95 || Math.abs(a) > f.short * 9) continue;
      const cx = f.cx + a * Math.cos(f.slant * RAD);
      const cy = f.cy + a * Math.sin(f.slant * RAD);
      const r = readLine(uprightPatch(pic, { cx, cy, w: f.long * 0.9, h: f.short, slant: f.slant }, { of: pieces.of, not: f.piece.id }), HUD_THIN, level, "0123456789");
      if (sure(r) && /^\d{1,2}0$|^0$/.test(r.text) && Number(r.text) < 360) said.push(Number(r.text) - a / px);
    }
    const past = -l.at / px;
    const deg = Math.round((n.value - past) / 10) * 10 + past;
    // The box rounds, and is a little late while the ship turns.
    const fits = Math.abs(deg - n.value) <= 1.6;
    const agree = said.filter((s) => Math.abs(turn(s - deg)) < 1).length;
    // The box and a number on the tape say the same; or the box alone, without doubt, and none says otherwise.
    if (!fits || said.length > agree || (!agree && !n.sure)) continue;
    return { headingDeg: tenth(((deg % 360) + 360) % 360) % 360, boxDeg: n.value };
  }
  return null;
}

interface Line {
  text: string;
  /** Where it begins and ends along its own direction, and its row, in the turned picture. */
  a0: number;
  a1: number;
  b: number;
  high: number;
}

/** The lines of text along `slant` whose middle `wanted` takes, each read: runs of pieces as high as figures, side by side. */
function readLines(pic: HudPicture, pieces: Pieces, slant: number, font: HudFont, level: number, leftOut: Set<number>, wanted: (a: number, b: number) => boolean): Line[] {
  const cos = Math.cos(slant * RAD);
  const sin = Math.sin(slant * RAD);
  const tan = Math.abs(Math.tan(slant * RAD));
  const least = pic.screenH * FIGURE.least;
  const most = pic.screenH * FIGURE.most;
  const turned = pieces.list
    .filter((p) => !leftOut.has(p.id) && p.y1 - p.y0 < most * 2.5 && p.x1 - p.x0 < most * 12)
    .map((p) => {
      const wide = p.x1 - p.x0 + 1;
      // Its height across the line: as the box round it, less what the slant adds.
      return { p, a: p.cx * cos + p.cy * sin, b: -p.cx * sin + p.cy * cos, high: Math.max(1, p.y1 - p.y0 + 1 - wide * tan), wide };
    })
    .filter((t) => wanted(t.a, t.b));
  const seeds = turned.filter((t) => t.high >= least && t.high <= most).sort((a, b) => b.p.n - a.p.n);
  const used = new Set<number>();
  const out: Line[] = [];
  for (const s of seeds) {
    if (used.has(s.p.id)) continue;
    let a0 = s.a - s.wide / 2;
    let a1 = s.a + s.wide / 2;
    const high = s.high;
    const run = [s];
    used.add(s.p.id);
    for (let more = true; more; ) {
      more = false;
      for (const t of turned) {
        if (used.has(t.p.id) || t.high > high * 1.3 || Math.abs(t.b - s.b) > high * 0.62) continue;
        const from = t.a - t.wide / 2;
        const to = t.a + t.wide / 2;
        if (from > a1 + high * 0.95 || to < a0 - high * 0.95) continue;
        used.add(t.p.id);
        run.push(t);
        a0 = Math.min(a0, from);
        a1 = Math.max(a1, to);
        more = true;
      }
    }
    if (a1 - a0 < high * 1.3 || a1 - a0 > high * 12) continue;
    // A line is a little steeper or flatter than the HUD about it: as its own tall pieces stand, if there are two.
    const tall = run.filter((t) => t.high > high * 0.8);
    const am = (a0 + a1) / 2;
    const first = tall.reduce((x, t) => (t.a < x.a ? t : x), s);
    const last = tall.reduce((x, t) => (t.a > x.a ? t : x), s);
    const own = last.a - first.a > high * 1.5 ? Math.atan2(last.b - first.b, last.a - first.a) / RAD : 0;
    // Without its neighbours above and below, which stand close.
    const these = new Set(run.map((t) => t.p.id));
    // Figures that touch are one piece, and with the degree sign in it its middle is too high: then as the HUD about it.
    for (const more of own ? [own, 0] : [0]) {
      const bm = (first.b + last.b) / 2 + (am - (first.a + last.a) / 2) * Math.tan(more * RAD);
      const at = { cx: am * cos - bm * sin, cy: am * sin + bm * cos, w: a1 - a0 + 5, h: high * 1.7, slant: slant + more };
      const r = readLine(uprightPatch(pic, at, { of: pieces.of, these }), font, level);
      if (!sure(r)) continue;
      out.push({ text: r.text, a0, a1, b: bm, high });
      break;
    }
  }
  return out;
}

/** Always four decimals, so one whose little ring was not seen is whole as well. */
const DEGREES = /^(-?\d{1,3}\.\d{4})°?$/;
const HEIGHT = /^(\d{1,4}(?:\.\d{1,2})?)(m|km)$/;
const GRAVITY = /^(\d{1,2}\.\d{2})G$/;

/** The altitude scale: a long upright line, its ticks on it. Its lean is the HUD's. */
function scaleOf(pic: HudPicture, pieces: Pieces): Piece | null {
  let best: Piece | null = null;
  for (const p of pieces.list) {
    if (p.long < pic.screenH * 0.1 || p.long > pic.screenH * 0.5 || p.short > p.long * 0.12) continue;
    if (Math.abs(p.slant) < 50) continue;
    if (!best || p.n > best.n) best = p;
  }
  return best;
}

export function readHudPicture(pic: HudPicture): HudReading {
  const out: HudReading = { pitch: null, heading: null, latitude: null, longitude: null, altitudeM: null, gravityG: null };
  // How bright the HUD is set in the game: its brightest light, but for a few stray pixels.
  const many = new Uint32Array(256);
  for (let i = 0; i < pic.ink.length; i++) many[pic.ink[i]!]!++;
  let top = 255;
  for (let n = 0; top > 40; top--) if ((n += many[top]!) >= 40) break;
  if (top <= 40) return out;
  const level = Math.max(24, top * 0.45);
  const pieces = findPieces(pic, level);
  // Too much light for a HUD: something else is in the picture (a map, a menu).
  if (pieces.list.length > 4000) return out;
  const all = frames(pic, pieces);
  out.pitch = readPitch(pic, pieces, all, level);
  out.heading = readHeading(pic, pieces, all, level);
  const scale = scaleOf(pic, pieces);
  if (!scale) return out;
  const lean = scale.slant > 0 ? scale.slant - 90 : scale.slant + 90;
  const cos = Math.cos(lean * RAD);
  const sin = Math.sin(lean * RAD);
  const line = scale.cx * cos + scale.cy * sin;
  const mid = -scale.cx * sin + scale.cy * cos;
  const half = scale.long / 2;
  const leftOut = new Set(all.map((f) => f.piece.id)).add(scale.id);
  // The height stands right of the scale, its ends' names left of it, and the place on the planet under its lower end.
  const lines = readLines(pic, pieces, lean, HUD_THIN, level, leftOut, (a, b) => {
    const right = a - line;
    const down = b - mid;
    return right > -half * 0.25 && right < half * 1.1 && down > -half * 1.05 && down < half * 1.75 && (down > half || right > half * 0.1);
  });
  const degrees = lines.filter((l) => DEGREES.test(l.text)).sort((a, b) => a.b - b.b);
  for (let i = 1; i < degrees.length; i++) {
    const [a, b] = [degrees[i - 1]!, degrees[i]!];
    if (b.b - a.b > a.high * 2.2 || b.b - a.b < a.high * 0.8 || Math.abs(a.a1 - b.a1) > a.high * 3) continue;
    const lat = Number(DEGREES.exec(a.text)![1]);
    const lon = Number(DEGREES.exec(b.text)![1]);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    out.latitude = lat;
    out.longitude = lon;
    break;
  }
  const g = lines.find((l) => GRAVITY.test(l.text));
  if (g) out.gravityG = Number(GRAVITY.exec(g.text)![1]);
  const heights = lines.filter((l) => HEIGHT.test(l.text) && l.a0 > line && l.a0 - line < l.high * 7);
  if (heights.length === 1) {
    const m = HEIGHT.exec(heights[0]!.text)!;
    out.altitudeM = Math.round(Number(m[1]) * (m[2] === "km" ? 1000 : 1) * 100) / 100;
  }
  return out;
}
