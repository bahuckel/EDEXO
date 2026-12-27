/**
 * The header artwork's ground as shapes in space: the land from the viewer's feet to the mountains, stones, and the
 * plants the app expects on the body. Built once per header size, system, body and colours; the light on it is
 * groundGl.ts' work. Eye height is 1, x to the right, y up, z away from the viewer.
 *
 * The view is a window on a panorama: the sky picture turns once round the viewer (sky.ts), so its width is a full
 * circle and the land uses the same scale. A star in the sky picture therefore stands where its light comes from.
 */
import { FACES, FLAT, FOOT, grow } from "./growth";
import type { ArtLook, GrownPlant } from "./looks";
import type { LandStyle } from "./land";
import type { Rect } from "./layout";
import { TAU, clamp, fbm, groundRise, lerp, rng, sstep, vnoise, type Rgb } from "./maths";
import { Mesh } from "./mesh";
import { skyPeriod } from "./sky";

export interface GroundView {
  w: number;
  h: number;
  /** The horizon's height on the screen, and how much ground lies below it, px. */
  horizon: number;
  ground: number;
  /** Where straight ahead is, px from the left. */
  cx: number;
  /** Pixels for one unit at one unit's distance. */
  f: number;
  /** The distance at which the ground meets the lower edge. */
  near: number;
}

export function groundView(w: number, h: number): GroundView {
  const ground = groundRise(h);
  const f = skyPeriod(w) / TAU;
  return { w, h, horizon: h - ground, ground, cx: w * 0.8, f, near: f / ground };
}

export interface GroundScene {
  w: number;
  h: number;
  /** The header's free part along the lower edge, px, or null when cards cover all of it. */
  free: [number, number] | null;
  /** Where the mountains begin, px; without it, with the free part. */
  hills?: number;
  /** The lowest edge of what is drawn above the free part: plants stay below it. */
  roof: number;
  /** The runs of bare text no plant may stand behind, where there is no free part (left, top, right, bottom). */
  text: Rect[];
  seed: number;
  plantSeed: number;
  style: LandStyle;
  look: ArtLook;
}

/** Where a plant stands: how far away (1 = at the lower edge), its place across the screen, and its size. */
export interface Stand {
  x: number;
  d: number;
  size: number;
  plant: GrownPlant;
}

export interface GroundMesh {
  view: GroundView;
  f: Float32Array;
  b: Uint8Array;
  i: Uint32Array;
  /** The land is the first `landCount` indices; what casts a shadow comes after it. */
  landCount: number;
  stands: Stand[];
  /** Four numbers for each plant, in the order of `stands`: its foot (x, y, z), and its reach along the ground when it lies flat (else 0). */
  feet: Float32Array;
  /** The part of the land the plants' shadows fall on: x and z, from and to. */
  shade: [number, number, number, number];
  /** Left of this (px) the header's cards and text stand: the ground is quieter there. */
  quiet: number;
}

type Height = (x: number, z: number) => number;

/** The land's height at a place: dunes and hollows near by, ranges of mountains far off. */
export function landHeight(v: GroundView, s: GroundScene): Height {
  const r = rng(s.seed * 131 + 7);
  const a = s.seed % 997;
  const { near, f, cx } = v;
  // Craters on rocky ground, a few shallow hollows elsewhere.
  const bowls: [number, number, number, number][] = [];
  for (let i = 0, n = s.style === "rocky" ? 22 : 7; i < n; i++) {
    const d = 1.1 + 5 * r() * r();
    const px = r() * v.w;
    bowls.push([((px - cx) / f) * d * near, d * near, lerp(0.35, 1.5, r() * r()) * Math.sqrt(d), s.style === "rocky" ? 1 : 0.45]);
  }
  const from = s.hills ?? (s.free ? s.free[0] : v.w * 0.5);
  const sharp = s.style === "icy" ? 1.5 : 1;
  const ridge = (x: number, y: number, seed: number): number => {
    let sum = 0;
    let amp = 0.56;
    let last = 1;
    for (let i = 0; i < 5; i++) {
      let n = 1 - Math.abs(2 * vnoise(x, y, seed + i * 19) - 1);
      n = Math.pow(n, 1.7 * sharp);
      sum += n * amp * last;
      last = clamp(n * 1.5, 0, 1);
      amp *= 0.52;
      x *= 2.07;
      y *= 2.07;
    }
    return sum;
  };
  return (x, z) => {
    const d = z / near;
    let y = (fbm(x * 0.3 + a, z * 0.14 + 7, s.seed, 4) - 0.5) * 0.36 * Math.min(1.6, 0.55 + d * 0.22);
    if (d < 7)
      for (const [bx, bz, R, k] of bowls) {
        const q = Math.hypot(x - bx, (z - bz) * 0.8) / R;
        if (q < 1.8) y += k * R * (q < 1 ? -0.1 * (1 - q * q) : 0) + k * R * 0.05 * Math.exp(-(((q - 1) / 0.22) ** 2));
      }
    if (d > 5) {
      const far = Math.log(d / 5);
      const px = (x / z) * f;
      const rise = lerp(0.2, 0.94, sstep(from + (v.w - from) * 0.12, from + (v.w - from) * 0.8, cx + px));
      let n = ridge(px / 118 + a * 0.37, far * 1.5 + a, s.seed + 5);
      if (s.style === "metal") {
        const t = n * 5;
        n = lerp(n, (Math.floor(t) + sstep(0.55, 0.95, t - Math.floor(t))) / 5, 0.75);
      }
      y += ((n * rise * v.ground * z) / f) * sstep(0, 0.9, far) * lerp(0.42, 1, clamp(far / 1.9, 0, 1)) * 1.12;
    }
    return y;
  };
}

/**
 * Where the plants stand: a few large ones in front, the likeliest in the middle, more and smaller ones behind. A header
 * whose cards cover the whole lower edge gets only the small ones near the horizon, seen between the cards.
 */
export function plantStands(v: GroundView, s: GroundScene): Stand[] {
  const kinds = s.look.plants;
  if (!kinds.length) return [];
  const [x0, x1] = s.free ?? [v.w * 0.3, v.w];
  const r = rng(s.plantSeed * 7919 + 13);
  const W = x1 - x0;
  const out: Stand[] = [];
  const width = (k: GrownPlant, size: number, d: number) => ((FOOT[k.kind] ?? 0.36) * size * v.ground) / d;
  const fits = (x: number, d: number, half: number, tight: number) =>
    out.every((o) => Math.abs(o.d - d) > 0.5 * d || Math.abs(o.x - x) > (half + width(o.plant, o.size, o.d)) * tight);
  /** The tallest a plant may be there without reaching what is drawn above. */
  const size = (d: number, want: number, k: GrownPlant) => {
    const foot = v.horizon + v.ground / d;
    const tall = k.kind === "tubus" || k.kind === "shards" || k.kind === "spire" || (k.kind === "fungoida" && k.form === "stabitis") ? 1.5 : 1.05;
    return Math.min(want, ((foot - s.roof - 6) * d) / (v.ground * tall));
  };
  const put = (x: number, d: number, want: number, plant: GrownPlant, tight: number): boolean => {
    const k = size(d, want, plant);
    const half = width(plant, k, d);
    if (k < 0.2 || !fits(x, d, half, tight)) return false;
    const foot = v.horizon + v.ground / d;
    const top = foot - (k * 1.1 * v.ground) / d;
    if (s.text.some(([l, t, e, b]) => x + half > l && x - half < e && foot > t && top < b)) return false;
    out.push({ x, d, size: k, plant });
    return true;
  };
  let next = s.free && put(x0 + W * lerp(0.46, 0.56, r()), 1.2, 1.12, kinds[0]!, 0) ? 1 : 0;
  const row = (n: number, d0: number, d1: number, s0: number, s1: number, tight: number, spill: number) => {
    for (let i = 0; i < n; i++)
      for (let t = 0; t < 14; t++) {
        const d = lerp(d0, d1, r());
        const x = lerp(x0 + 14 - spill, x1 - 12, r());
        // Every kind has its turn; the likeliest comes round more often further back.
        const plant = r() < 0.72 ? kinds[next % kinds.length]! : kinds[0]!;
        if (put(x, d, lerp(s0, s1, r()), plant, tight)) {
          next++;
          break;
        }
      }
  };
  const unit = W / v.ground;
  if (!s.free) {
    row(Math.round(unit * 6), 2.6, 7, 0.75, 1.2, 0.7, 0);
    return out.sort((a, b) => b.d - a.d);
  }
  row(Math.round(unit * 1.15), 1.08, 1.7, 0.68, 1.08, 0.8, 0);
  row(Math.round(unit * 2.6), 1.8, 3.1, 0.65, 1.1, 0.8, 24);
  row(Math.round(unit * 8), 3.3, 7.5, 0.7, 1.2, 0.6, 60);
  return out.sort((a, b) => b.d - a.d);
}

/** How long one plant takes to grow, and by when the last one has, in seconds. */
export const GROW_S = 0.9;
export const GROWN_S = 1.6;

/**
 * When each plant starts to grow, in seconds: from the middle of them outwards, no two together. One that stood there
 * `before`, the same plant in the same place, is grown already.
 */
export function plantStarts(stands: readonly Stand[], before: readonly Stand[] = []): Float32Array {
  const name = (p: Stand) => `${p.plant.kind}/${p.plant.form} ${p.x} ${p.d} ${p.size}`;
  const stood = new Set(before.map(name));
  const xs = stands.map((p) => p.x);
  const from = Math.min(...xs);
  const half = Math.max(1, (Math.max(...xs) - from) / 2);
  const r = rng(stands.length * 31 + 5);
  return Float32Array.from(stands, (p) => {
    const late = 0.72 * clamp(Math.abs(p.x - from - half) / half, 0, 1) + 0.28 * r();
    return stood.has(name(p)) ? -GROW_S : late * (GROWN_S - GROW_S);
  });
}

export function buildGround(s: GroundScene): GroundMesh {
  const v = groundView(s.w, s.h);
  const { near, f, cx, ground } = v;
  const H = landHeight(v, s);
  const stands = plantStands(v, s);
  const at = (px: number, d: number): [number, number] => [((px - cx) / f) * d * near, d * near];
  const feet = stands
    .filter((p) => p.d < 4.5)
    .map((p) => {
      const [x, z] = at(p.x, p.d);
      return { x, z, R: (FOOT[p.plant.kind] ?? 0.24) * p.size * 1.25, flat: FLAT.has(p.plant.kind) };
    });

  const m = new Mesh();
  // The land: rows even on the screen near by, even in distance's logarithm further off.
  const NEAR_ROWS = Math.round(clamp(ground / 1.9, 26, 62));
  const FAR_ROWS = 62;
  const rows = NEAR_ROWS + FAR_ROWS;
  const D0 = 0.68;
  const D1 = 5;
  const D2 = 60;
  const distance = (t: number): number => {
    const j = t * rows;
    if (j <= NEAR_ROWS) return 1 / lerp(1 / D0, 1 / D1, j / NEAR_ROWS);
    return D1 * Math.pow(D2 / D1, (j - NEAR_ROWS) / FAR_ROWS);
  };
  const cols = Math.round(clamp(s.w / 3.2, 90, 560));
  const { rock, rock2 } = s.look;
  const px = (u: number) => -s.w * 0.02 + u * s.w * 1.04;
  m.grid(
    cols,
    rows,
    (u, t) => {
      const [x, z] = at(px(u), distance(t));
      return [x, H(x, z), z];
    },
    (u, t) => {
      const d = distance(t);
      const [x, z] = at(px(u), d);
      const n = fbm(x * 0.55 + 31, z * 0.21 + 3, s.seed + 9, 3);
      const k = sstep(0.3, 0.68, n);
      const c: Rgb = [lerp(rock2[0], rock[0], k), lerp(rock2[1], rock[1], k), lerp(rock2[2], rock[2], k)];
      let ao = 1;
      for (const p of feet) {
        const q = Math.hypot(x - p.x, (z - p.z) * 0.7) / p.R;
        if (q < 1.6) ao *= 1 - (p.flat ? 0.35 : 0.62) * sstep(1.6, 0.25, q);
      }
      return { c, ao };
    },
    false,
    255,
  );
  const landCount = m.count;

  // Stones: many small ones, a few large, thinner under the header's text on the left.
  const r = rng(s.seed * 97 + 41);
  const { stone } = s.look;
  const from = s.free ? s.free[0] : s.w * 2;
  for (let i = 0, n = Math.round(s.w * 0.24); i < n; i++) {
    const d = 1 / lerp(1 / 0.92, 1 / 4.5, Math.pow(r(), 0.8));
    const sx = r() * s.w;
    // One in forty is a boulder.
    const boulder = r() < 0.025;
    const R = (boulder ? lerp(0.09, 0.19, r()) : lerp(0.012, 0.07, Math.pow(r(), 5)) * Math.sqrt(d)) * (sx < from ? 0.8 : 1);
    if (R * (ground / d) < 0.7) continue;
    const [x, z] = at(sx, d);
    const big = R * (ground / d) > 3;
    const seed = i * 13 + 5;
    const k = 0.72 + 0.5 * r();
    const c: Rgb = [clamp(stone[0] * k, 0, 255), clamp(stone[1] * k, 0, 255), clamp(stone[2] * k, 0, 255)];
    const flat = lerp(0.5, 0.85, r());
    m.place(x, H(x, z), z, r() * TAU).blob(
      [0, R * flat * 0.45, 0],
      [R * lerp(0.8, 1.3, r()), R * flat, R],
      boulder ? 20 : big ? 12 : 6,
      (_u, t) => ({ c, ao: 0.35 + 0.65 * sstep(0.2, 0.7, t) }),
      (u, t) => 0.62 + 0.8 * fbm(Math.cos(u * TAU) * 1.6 + 4, Math.sin(u * TAU) * 1.6 + 4 + t * 2.2, seed, boulder ? 4 : 2),
    );
  }

  const shade: GroundMesh["shade"] = [Infinity, -Infinity, near * 0.95, near * 3.4];
  const roots = new Float32Array(stands.length * 4);
  for (const [i, p] of stands.entries()) {
    const [x, z] = at(p.x, p.d);
    const pr = rng(s.plantSeed + Math.round(p.x) * 31 + Math.round(p.d * 100));
    const flat = FLAT.has(p.plant.kind);
    const t = pr();
    // What lies on the ground lies along the view, longer than it is wide: seen this low it would be a thin line. What
    // has a front shows it, more or less.
    const turn = flat ? 0 : FACES.has(p.plant.kind) ? (t - 0.5) * 1.2 : t * TAU;
    m.place(x, H(x, z) - (flat ? 0 : 0.012), z, turn, p.size, i);
    roots.set([x, H(x, z) - 0.012, z, flat ? (FOOT[p.plant.kind] ?? 0.6) * p.size * 1.3 : 0], i * 4);
    if (flat) m.drape(H);
    grow(m, p.plant.kind, p.plant.form, p.plant.c, pr, clamp((1.7 / p.d) * Math.min(1, ground / 80), 0.12, 1));
    if (p.d < 3.4) {
      shade[0] = Math.min(shade[0], x - 1.4);
      shade[1] = Math.max(shade[1], x + 1.4);
    }
  }
  if (shade[0] > shade[1]) {
    const mid = at(s.w * 0.85, 1.4)[0];
    shade[0] = mid - 2;
    shade[1] = mid + 2;
  }
  return { view: v, ...m.done(), landCount, stands, feet: roots, shade, quiet: from };
}
