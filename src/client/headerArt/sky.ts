/**
 * The header artwork's sky: one long picture that wraps round with no seam and slides behind the land once in
 * {@link ROTATION_S}, along a rising line as a sky does over an eastern horizon: everything comes up from the lower
 * edge and climbs to the right. It is a full circle round the viewer: on one side the star with the ringed giant
 * beside it, on the other two moons, and between them the thick of the star river.
 *
 * Two halves: where things are (`skyGeometry`, `skyPlace`, `subjectOnScreen`: plain numbers, tested), and the
 * painting (`paintSky`), which needs no page and so runs in a worker (skyWorker.ts). The sky depends on the
 * header's size, the colours and the seed only, never on the header's blocks: a card that moves rebuilds the land,
 * not the sky.
 */
import { ctx2d, layerCanvas, newCanvas, type AnyCanvas, type Ctx } from "./canvas";
import type { ArtLook } from "./looks";
import { TAU, clamp, fbm, fbmTile, groundRise, lerp, rng, sstep, type Rgb } from "./maths";

/** One turn of the sky, in seconds. */
export const ROTATION_S = 1800;
/** Spare sky round the repeating picture, px: a copy placed at a fraction of a pixel reads into it, not past its edge. */
const SKY_MARGIN = 8;

type Vec3 = [number, number, number];

export interface SkySubject {
  /** Where it is in the picture. */
  x: number;
  y: number;
  /** The point of the header it passes through. */
  aim: [number, number];
}

export interface SkyGeometry {
  w: number;
  h: number;
  /** The picture repeats after P across and Hp down, in header pixels. */
  P: number;
  Hp: number;
  /** How much the sky climbs for each pixel it moves right: one picture height in one picture width. */
  slope: number;
  margin: number;
  /** Device pixels per header pixel the picture is painted at (never more than 7 M pixels in all). */
  scale: number;
  sun: SkySubject & { r: number; glow: number; flare: number };
  giant: SkySubject & { R: number };
  moons: SkySubject & { R: number };
  /** The turn at which the giant is at its aim: where the clock starts. */
  start: number;
}

/** How wide the picture of the whole sky is, px. */
export const skyPeriod = (w: number): number => Math.round(Math.max(w * 3.2, 2200));

export function skyGeometry(w: number, h: number, dpr: number): SkyGeometry {
  const P = skyPeriod(w);
  const Hp = Math.round(h * 1.25) + 24;
  const slope = Hp / P;
  const rise = groundRise(h);
  let scale = dpr;
  while (P * Hp * scale * scale > 7e6 && scale > 1) scale -= 0.25;
  const wrapY = (y: number) => ((y % Hp) + Hp) % Hp;
  // A subject at picture x that must cross the header at (X, Y): the picture's y that puts it there.
  const at = (px: number, aim: [number, number]): SkySubject => ({ x: px, y: wrapY(aim[1] + (aim[0] - px) * slope), aim });
  const gR = clamp(Math.min(h * 0.2, w * 0.07), 11, 58);
  const mR = clamp(h * 0.075, 5, 18);
  const giant = { ...at(P * 0.42, [w * 0.815, clamp(h * 0.34, gR * 1.2, h - rise * 1.1)]), R: gR };
  return {
    w,
    h,
    P,
    Hp,
    slope,
    margin: SKY_MARGIN,
    scale,
    // The star stands just over the horizon, left of the giant: both are in the picture when the clock starts.
    sun: { ...at(P * 0.384, [w * 0.7, h - rise * 1.34]), r: clamp(rise * 0.09, 3, 10), glow: clamp(rise * 2.1, 60, 210), flare: clamp(w * 0.05, 40, 120) },
    giant,
    moons: { ...at(P * 0.88, [w * 0.76, clamp(h * 0.3, mR * 2, h - rise * 1.2)]), R: mR },
    start: ((((giant.aim[0] - giant.x) / P) % 1) + 1) % 1,
  };
}

/**
 * Where the star stands round the viewer at `turn`: radians from straight ahead (`ahead` px from the left; to the
 * right is positive) and above the horizon. It goes round once with the sky, highest when it is behind the viewer.
 */
export function sunAt(g: SkyGeometry, turn: number, ahead: number): { turn: number; up: number } {
  const x = g.sun.x + skyPlace(g, turn).s - ahead;
  const round = (((x / g.P + 0.5) % 1) + 1) % 1;
  const a = (round - 0.5) * TAU;
  return { turn: a, up: 0.06 + 0.06 * Math.sin(a) + 0.22 * (1 - Math.cos(a)) };
}

/** Where the picture sits at `turn` (0..1): its copy with its left edge at `s`, its top at `y0` (and one more above-left of it). */
export function skyPlace(g: SkyGeometry, turn: number): { s: number; y0: number } {
  const s = ((((turn + g.start) % 1) + 1) % 1) * g.P;
  return { s, y0: -((s * g.slope) % g.Hp) };
}

/** Every place a point of the picture shows at `turn`: one for each of the four copies that can meet in the header. */
export function subjectOnScreen(g: SkyGeometry, p: { x: number; y: number }, turn: number): { x: number; y: number }[] {
  const { s, y0 } = skyPlace(g, turn);
  const out: { x: number; y: number }[] = [];
  for (const ox of [s - g.P, s]) for (const oy of [y0, y0 + g.Hp]) out.push({ x: p.x + ox, y: p.y + oy });
  return out;
}

/* ------------------------------------------------ painting ------------------------------------------------ */

const css = (c: Rgb, a = 1): string => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Paints a square picture of 2 × `R` pixels a side, four samples to a pixel: `at` gives the colour and cover at x, y in -1..1. */
function raster(R: number, at: (x: number, y: number, out: Float64Array) => void): AnyCanvas {
  const S = Math.ceil(R) * 2;
  const cv = newCanvas(S, S);
  const cx = ctx2d(cv);
  const img = cx.createImageData(S, S);
  const d = img.data;
  const o = new Float64Array(4);
  for (let py = 0; py < S; py++)
    for (let px = 0; px < S; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0; k < 4; k++) {
        o[3] = 0;
        at((px + 0.25 + (k & 1) * 0.5) / R - S / (2 * R), (py + 0.25 + (k >> 1) * 0.5) / R - S / (2 * R), o);
        r += o[0]! * o[3]!;
        g += o[1]! * o[3]!;
        b += o[2]! * o[3]!;
        a += o[3]!;
      }
      if (a <= 0) continue;
      const i = (py * S + px) * 4;
      d[i] = r / a;
      d[i + 1] = g / a;
      d[i + 2] = b / a;
      d[i + 3] = (a / 4) * 255;
    }
  cx.putImageData(img, 0, 0);
  return cv;
}

const REACH = 2.34;

/** The giant with its rings, `R` pixels its radius. `L` points to the star (x right, y down, z to the viewer). */
function ringedGiant(R: number, look: ArtLook, L: Vec3, seed: number): AnyCanvas {
  const roll = -0.34;
  const incl = 0.27;
  const n: Vec3 = [-Math.sin(roll) * Math.cos(incl), -Math.cos(roll) * Math.cos(incl), Math.sin(incl)];
  const e1: Vec3 = [Math.cos(roll), -Math.sin(roll), 0];
  const e2: Vec3 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  const nL = dot(n, L);
  const [dark, mid, light] = look.giant;
  // The rings' thickness from their inner edge to their outer one: many fine ones, two gaps.
  const RINGS = 420;
  const ring = new Float32Array(RINGS + 1);
  for (let i = 0; i <= RINGS; i++) {
    const f = i / RINGS;
    const fine = fbm(f * 26, 0.5, seed + 31, 4);
    const gap = Math.max(sstep(0.03, 0.012, Math.abs(f - 0.62)), 0.75 * sstep(0.014, 0.004, Math.abs(f - 0.84)));
    ring[i] = clamp((fine - 0.2) * 1.7, 0, 1) * (1 - gap) * sstep(0, 0.05, f) * sstep(1, 0.96, f) * lerp(0.55, 1, sstep(0, 0.3, f));
  }
  const IN = 1.3;
  const OUT = 2.26;
  const thick = (rr: number): number => (rr <= IN || rr >= OUT ? 0 : ring[(((rr - IN) / (OUT - IN)) * RINGS) | 0]!);
  const spot: [number, number] = [-0.28, 0.4];
  return raster(R * REACH, (X, Y, out) => {
    const x = X * REACH;
    const y = Y * REACH;
    const q = x * x + y * y;
    const zr = -(n[0] * x + n[1] * y) / n[2];
    const ra = thick(Math.sqrt(q + zr * zr));
    const onBall = q < 1;
    const zb = onBall ? Math.sqrt(1 - q) : 0;
    const inFront = !onBall || zr > zb;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    if (onBall) {
      const p: Vec3 = [x, y, zb];
      const v = dot(p, n);
      const u = Math.atan2(dot(p, e2), dot(p, e1)) / TAU;
      const warp = (fbm(u * 9 + 3, v * 7 + 9, seed, 4) - 0.5) * (0.6 + 0.8 * Math.abs(v));
      const band = fbm(5 + warp * 0.25, v * 5.2 + warp * 0.5, seed + 5, 3);
      const fine = fbm(u * 5 + warp * 2.5, v * 26 + warp * 3, seed + 9, 3);
      const k = clamp((band - 0.5) * 2.4 + 0.5 + (fine - 0.5) * 0.5, 0, 1);
      let c: Rgb = k < 0.5 ? mix(dark, mid, k * 2) : mix(mid, light, k * 2 - 1);
      const sd = Math.hypot((u - spot[0]) * 4.6, (v - spot[1]) * 6.4);
      c = mix(c, mix(dark, light, 0.25 + 0.5 * sstep(0.2, 0.9, sd)), sstep(1, 0.7, sd) * 0.7);
      const lam = dot(p, L);
      // The rings' shadow on the clouds.
      const t = -v / nL;
      const veil = t > 0 ? thick(Math.hypot(p[0] + L[0] * t, p[1] + L[1] * t, p[2] + L[2] * t)) : 0;
      const lit = sstep(-0.1, 0.6, lam) * (0.45 + 0.75 * Math.max(0, lam)) * (1 - 0.72 * veil);
      const edge = 0.5 + 0.5 * Math.pow(zb, 0.4);
      const rim = Math.pow(1 - zb, 3) * sstep(-0.2, 0.5, lam) * 0.5;
      const s = (0.035 + lit) * edge;
      r = c[0] * s + light[0] * rim;
      g = c[1] * s + light[1] * rim;
      b = c[2] * s + light[2] * rim;
      a = 1;
    }
    if (ra > 0 && inFront) {
      const along = x * L[0] + y * L[1] + zr * L[2];
      const off = Math.hypot(x - along * L[0], y - along * L[1], zr - along * L[2]);
      const lit = along < 0 ? lerp(0.05, 1, sstep(0.95, 1.05, off)) : 1;
      const f = (Math.sqrt(q + zr * zr) - IN) / (OUT - IN);
      const s = lit * (0.72 + 0.4 * f);
      const cover = ra * 0.86;
      r = lerp(r, look.ring[0] * s, cover);
      g = lerp(g, look.ring[1] * s, cover);
      b = lerp(b, look.ring[2] * s, cover);
      a = a + (1 - a) * cover;
      if (!onBall) {
        r = look.ring[0] * s;
        g = look.ring[1] * s;
        b = look.ring[2] * s;
      }
    }
    out[0] = clamp(r, 0, 255);
    out[1] = clamp(g, 0, 255);
    out[2] = clamp(b, 0, 255);
    out[3] = a;
  });
}

/** An airless moon: plains, highlands and craters. */
function moonBall(R: number, c: Rgb, L: Vec3, seed: number): AnyCanvas {
  const r = rng(seed * 7 + 1);
  const pits: [number, number, number][] = [];
  for (let i = 0; i < 26; i++) pits.push([(r() - 0.5) * 1.9, (r() - 0.5) * 1.9, 0.05 + 0.2 * r() * r()]);
  const high = (x: number, y: number): number => {
    let h = fbm(x * 3 + 7, y * 3 + 7, seed, 5) * 0.22;
    for (const [a, b, k] of pits) {
      const q = Math.hypot(x - a, y - b) / k;
      if (q < 1.5) h += k * (q < 1 ? -0.3 * (1 - q * q) : 0) + k * 0.12 * Math.exp(-(((q - 1) / 0.25) ** 2));
    }
    return h;
  };
  return raster(R * 1.04, (X, Y, out) => {
    const x = X * 1.04;
    const y = Y * 1.04;
    const q = x * x + y * y;
    if (q >= 1) return;
    const z = Math.sqrt(1 - q);
    const e = 0.03;
    const h = high(x, y);
    const nx = x - (high(x + e, y) - h) / e;
    const ny = y - (high(x, y + e) - h) / e;
    const l = Math.hypot(nx, ny, z);
    const lam = (nx * L[0] + ny * L[1] + z * L[2]) / l;
    const s = (0.03 + 1.15 * sstep(-0.02, 0.9, lam)) * (0.62 + 0.55 * fbm(x * 1.6 + 3, y * 1.6 + 3, seed + 4, 3));
    out[0] = clamp(c[0] * s, 0, 255);
    out[1] = clamp(c[1] * s, 0, 255);
    out[2] = clamp(c[2] * s, 0, 255);
    out[3] = 1;
  });
}

/** `cv` is in device pixels: drawn at `sd` of them to a header pixel, its middle at x, y. */
function put(c: Ctx, cv: AnyCanvas, x: number, y: number, sd: number): void {
  c.drawImage(cv, x - cv.width / sd / 2, y - cv.height / sd / 2, cv.width / sd, cv.height / sd);
}

function glowAt(c: Ctx, col: Rgb, x: number, y: number, r: number, a: number): void {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, css(col, a));
  g.addColorStop(0.3, css(col, a * 0.32));
  g.addColorStop(1, css(col, 0));
  c.fillStyle = g;
  c.fillRect(x - r, y - r, r * 2, r * 2);
}

/** A bright star with the four fine rays of a lens. */
function crossStar(c: Ctx, col: Rgb, x: number, y: number, len: number): void {
  c.save();
  c.globalCompositeOperation = "lighter";
  glowAt(c, col, x, y, len * 0.8, 0.5);
  for (const [dx, dy] of [
    [1, 0],
    [0, 1],
  ] as const) {
    const g = c.createLinearGradient(x - dx * len, y - dy * len, x + dx * len, y + dy * len);
    g.addColorStop(0, css(col, 0));
    g.addColorStop(0.5, css(col, 0.7));
    g.addColorStop(1, css(col, 0));
    c.strokeStyle = g;
    c.lineWidth = 0.7;
    c.beginPath();
    c.moveTo(x - dx * len, y - dy * len);
    c.lineTo(x + dx * len, y + dy * len);
    c.stroke();
  }
  c.fillStyle = css(mix(col, [255, 255, 255], 0.7));
  c.beginPath();
  c.arc(x, y, 1.15, 0, TAU);
  c.fill();
  c.restore();
}

/** The star: its wide glow, its disc, and the long flat flare of a lens. */
function sunGlow(c: Ctx, look: ArtLook, x: number, y: number, r: number, big: number, fl: number): void {
  const col = look.star;
  const white = mix(col, [255, 255, 255], 0.72);
  c.save();
  c.globalCompositeOperation = "lighter";
  glowAt(c, col, x, y, big, 0.5);
  glowAt(c, mix(col, white, 0.4), x, y, r * 5.5, 0.75);
  const f = c.createLinearGradient(x - fl, 0, x + fl, 0);
  f.addColorStop(0, css(col, 0));
  f.addColorStop(0.5, css(white, 0.45));
  f.addColorStop(1, css(col, 0));
  c.fillStyle = f;
  c.fillRect(x - fl, y - 0.6, fl * 2, 1.2);
  c.restore();
  const g = c.createRadialGradient(x, y, 0, x, y, r * 1.25);
  g.addColorStop(0, css([255, 255, 255]));
  g.addColorStop(0.72, css(white));
  g.addColorStop(1, css(col, 0));
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r * 1.25, 0, TAU);
  c.fill();
}

/**
 * Paints the long sky picture: the nebula, the stars and the subjects, with a margin of the same sky on every
 * side (the far edge's picture again). `calm` is the stars alone, thinner (Options › Look › Header picture).
 * Needs no page: this is what the worker runs.
 */
export function paintSky(g: SkyGeometry, look: ArtLook, seed: number, calm: boolean): AnyCanvas {
  const { h, P, Hp, margin: M, scale: sd } = g;
  const rnd = rng(seed * 104729 + 5);
  const [cv, c] = layerCanvas(P + 2 * M, Hp + 2 * M, sd);
  c.translate(M, M);
  const wrapY = (y: number) => ((y % Hp) + Hp) % Hp;
  // The star river: a band that wanders up and down the picture, thickest at one place along it.
  const bandOf = (X: number, Y: number) => {
    let dy = Math.abs(wrapY(Y) - Hp * (0.5 + 0.2 * Math.sin((X / P) * TAU + 1.1)));
    dy = Math.min(dy, Hp - dy);
    const bd = dy / (h * 0.5);
    return Math.exp(-bd * bd * 1.5) * (0.42 + 0.58 * (0.5 + 0.5 * Math.cos((X / P - 0.62) * TAU)));
  };

  // The nebula, at a third of the size: clouds of three colours, bright threads in them, dark lanes of dust over them.
  if (!calm) {
    const q = 3;
    // One cell more than the margin on every side, so the smoothing at the picture's edge has real sky to read.
    const pad = Math.ceil(M / q) + 1;
    const nw = Math.ceil(P / q) + 2 * pad;
    const nh = Math.ceil(Hp / q) + 2 * pad;
    const nc = newCanvas(nw, nh);
    const x2 = ctx2d(nc);
    const img = x2.createImageData(nw, nh);
    const d = img.data;
    const cx = Math.max(4, Math.round(P / (h * 1.1)));
    const cy = Math.max(2, Math.round(Hp / (h * 0.7)));
    const [c1, c2, c3] = look.nebula;
    const pushX = fbmTile(seed + 40, cx, cy, 3);
    const pushY = fbmTile(seed + 41, cx, cy, 3);
    const cloud = fbmTile(seed + 42, cx, cy, 5);
    const lanes = fbmTile(seed + 43, cx * 2, cy * 2, 5);
    const threads = fbmTile(seed + 45, cx * 2, cy * 2, 4);
    const which = fbmTile(seed + 44, Math.max(2, cx >> 1), 1, 2);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        const X = (x - pad) * q;
        const Y = (y - pad) * q;
        const u = X / P;
        const v = Y / Hp;
        const wx = ((pushX(u, v) - 0.5) * 1.7) / cx;
        const wy = ((pushY(u + 0.37, v + 0.21) - 0.5) * 1.7) / cy;
        const n = cloud(u + wx, v + wy);
        const dust = lanes(u + wx * 1.4, v + wy * 1.4);
        const thread = Math.pow(1 - Math.abs(2 * threads(u + wx * 1.8, v + wy * 1.8) - 1), 7);
        const body = sstep(0.3, 0.74, n * (0.66 + 0.7 * bandOf(X, Y)));
        const a = body * (1 - 0.82 * sstep(0.46, 0.68, dust)) * 0.66 + thread * body * 0.18;
        const m = sstep(0.38, 0.62, which(u, v));
        const m2 = clamp(sstep(0.55, 0.8, n) * 0.4 + thread * 0.4, 0, 1);
        const i = (y * nw + x) * 4;
        d[i] = lerp(lerp(c1[0], c2[0], m), c3[0], m2);
        d[i + 1] = lerp(lerp(c1[1], c2[1], m), c3[1], m2);
        d[i + 2] = lerp(lerp(c1[2], c2[2], m), c3[2], m2);
        d[i + 3] = clamp(a, 0, 1) * 255;
      }
    x2.putImageData(img, 0, 0);
    c.imageSmoothingQuality = "high";
    c.drawImage(nc, -pad * q, -pad * q, nw * q, nh * q);
  }

  // Anything near an edge is drawn again on the other side, so the picture wraps without a cut.
  const wrapped = (x: number, y: number, pad: number, draw: (x: number, y: number) => void) => {
    const xs = [0, ...(x < pad + M ? [P] : []), ...(x > P - pad - M ? [-P] : [])];
    const ys = [0, ...(y < pad + M ? [Hp] : []), ...(y > Hp - pad - M ? [-Hp] : [])];
    for (const dx of xs) for (const dy of ys) draw(x + dx, y + dy);
  };
  // Stars: most of them barely there, a few bright; in drifts, thick in the river and thin elsewhere.
  const drifts = fbmTile(seed + 50, 22, 3, 3);
  for (let i = 0, want = Math.round((P * Hp) / (calm ? 460 : 105)); i < want; i++) {
    const x = rnd() * P;
    const y = rnd() * Hp;
    const bright = Math.pow(rnd(), 9);
    const tint = rnd();
    const drift = sstep(0.3, 0.7, drifts(x / P, y / Hp));
    if (rnd() > 0.1 + 0.36 * drift + 0.75 * bandOf(x, y) * (0.4 + 0.6 * drift)) continue;
    const col = tint < 0.5 ? mix(look.cold, look.warm, 0.5) : tint < 0.78 ? look.cold : look.warm;
    const a = 0.12 + 0.42 * Math.pow(rnd(), 3) + bright * 0.55;
    const r = 0.38 + 0.22 * tint + bright * 0.75;
    wrapped(x, y, 10, (X, Y) => {
      c.fillStyle = css(col, a);
      c.beginPath();
      c.arc(X, Y, r, 0, TAU);
      c.fill();
      if (bright > 0.3) glowAt(c, col, X, Y, r * 6, 0.3 * bright);
    });
  }
  if (calm) return cv;
  for (let n = 0; n < Math.max(4, Math.round(P / 620)); n++) {
    const len = 4 + rnd() * 6;
    const col = rnd() < 0.6 ? look.cold : look.warm;
    wrapped(rnd() * P, rnd() * Hp, 14, (X, Y) => crossStar(c, col, X, Y, len));
  }
  // The subjects. The giant is lit by the star beside it; the moons, across the sky from it, stand nearly full.
  const unit = (x: number, y: number, z: number): Vec3 => {
    const l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  };
  const giant = ringedGiant(g.giant.R * sd, look, unit(-0.86, 0.26, 0.5), seed);
  wrapped(g.giant.x, g.giant.y, g.giant.R * 2.6, (X, Y) => put(c, giant, X, Y, sd));
  const R = g.moons.R;
  const near = moonBall(R * sd, look.moon, unit(0.5, 0.2, 0.75), seed + 3);
  const far = moonBall(R * 0.42 * sd, mix(look.moon, look.warm, 0.3), unit(0.5, 0.2, 0.75), seed + 4);
  wrapped(g.moons.x, g.moons.y, R * 4.6, (X, Y) => {
    put(c, near, X, Y, sd);
    put(c, far, X - R * 3.3, Y + R * 1.1, sd);
  });
  wrapped(g.sun.x, g.sun.y, g.sun.glow, (X, Y) => sunGlow(c, look, X, Y, g.sun.r, g.sun.glow, g.sun.flare));
  return cv;
}
