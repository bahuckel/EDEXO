/**
 * A default look per planet type for the System map (plan-1.4.8 item 20, owner 2026-12-18: "it just feels off having
 * the gas giants textured but other planets not, we wont go to the same extent here, so just draft some default looks
 * for each planet that rotates and moves around to give them a different feel so they are not repetitive ... one per
 * each planetary type").
 *
 * Not a prediction (the gas giants' look is one, shared/gasGiantLook.ts): one drawn recipe per type, varied per body by
 * a seed from its name (seeded procedural variation): its colours shift a little, its land, ice, cracks and clouds fall
 * elsewhere. The picture is a whole turn of the surface (equirectangular, 2:1, seamless left to right) for the map to
 * slide behind the disc, so the body turns.
 */

export type PlanetKind = "rocky" | "hmc" | "metal" | "icy" | "rockyIce" | "water" | "ammonia" | "earthlike" | "waterGiant";

/** The System map's short labels (server/systemMapParts.ts shortLabel) to a look; null: no look (stars, gas giants). */
export function planetKindOf(label: string): PlanetKind | null {
  switch (label.replace(/[*+]/g, "")) {
    case "R":
      return "rocky";
    case "HMC":
      return "hmc";
    case "MR":
      return "metal";
    case "I":
      return "icy";
    case "RI":
      return "rockyIce";
    case "WW":
      return "water";
    case "AW":
      return "ammonia";
    case "ELW":
      return "earthlike";
    case "WG":
      return "waterGiant";
    default:
      return null;
  }
}

/** A 32-bit seed from a body's name. */
export function planetSeed(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1440662683) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

const fade = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (e0: number, e1: number, v: number) => fade(clamp01((v - e0) / (e1 - e0)));

/** Value noise in 3D, 0..1. */
function noise(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const u = fade(x - xi);
  const v = fade(y - yi);
  const w = fade(z - zi);
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz, seed);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v),
    w,
  );
}

/** Fractal noise, 0..1. */
function fbm(x: number, y: number, z: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise(x * f, y * f, z * f, seed + o * 101);
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return sum / norm;
}

/** Thin ridges where the noise crosses its middle: cracks, crater rims. 0..1, 1 on the ridge. */
const ridge = (n: number) => 1 - Math.abs(2 * n - 1);

type Rgb = readonly [number, number, number];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

interface Ctx {
  p: readonly [number, number, number];
  /** -1 (south pole) .. 1 (north pole) */
  lat: number;
  seed: number;
  /** this body's own numbers, 0..1, drawn from its seed */
  v: readonly number[];
}

/** Each type's colours at one point of its surface. */
const RECIPES: Record<PlanetKind, (c: Ctx) => Rgb> = {
  rocky({ p, seed, v }) {
    const s = 1.8 + v[0]! * 1.2;
    const n = fbm(p[0] * s, p[1] * s, p[2] * s, seed, 5);
    let col = mix([58 + v[1]! * 20, 50 + v[1]! * 12, 44], [158, 140 + v[2]! * 12, 120], n);
    // darker lowlands, then a few soft ridges
    const low = fbm(p[0] * 1.1 + 5, p[1] * 1.1, p[2] * 1.1, seed + 3, 3);
    col = mix(col, [44, 39, 35], smooth(0.55, 0.72, low) * 0.45);
    const rim = ridge(fbm(p[0] * 3.2, p[1] * 3.2, p[2] * 3.2, seed + 7, 3));
    col = mix(col, [38, 33, 30], smooth(0.93, 0.99, rim) * 0.4);
    return col;
  },
  hmc({ p, seed, v }) {
    const s = 1.6 + v[0]! * 1.0;
    const n = fbm(p[0] * s, p[1] * s, p[2] * s, seed, 5);
    let col = mix([52, 48, 46], [136, 122, 104], n);
    const rust = fbm(p[0] * 1.3 + 9, p[1] * 1.3, p[2] * 1.3, seed + 3, 4);
    col = mix(col, [128 + v[1]! * 30, 70, 42], smooth(0.52 + v[2]! * 0.08, 0.68, rust) * 0.55);
    return col;
  },
  metal({ p, seed, v }) {
    const s = 2.2 + v[0]! * 1.0;
    const n = fbm(p[0] * s, p[1] * s, p[2] * s, seed, 5);
    let col = mix([32, 33, 38], [108 + v[1]! * 20, 110 + v[1]! * 20, 122], n);
    const glint = noise(p[0] * 22, p[1] * 22, p[2] * 22, seed + 11);
    col = mix(col, [205, 205, 214], smooth(0.9, 0.98, glint) * 0.7);
    return col;
  },
  icy({ p, seed, v }) {
    const s = 1.5 + v[0]! * 1.0;
    const n = fbm(p[0] * s, p[1] * s, p[2] * s, seed, 4);
    let col = mix([160, 188 + v[1]! * 10, 212], [236, 244, 250], n);
    const crack = ridge(fbm(p[0] * 2.6, p[1] * 2.6, p[2] * 2.6, seed + 5, 3));
    col = mix(col, [96 + v[2]! * 30, 140, 182], smooth(0.94, 0.99, crack) * 0.7);
    return col;
  },
  rockyIce({ p, lat, seed, v }) {
    const s = 1.7 + v[0]! * 1.0;
    const rock = fbm(p[0] * s, p[1] * s, p[2] * s, seed, 5);
    let col = mix([74, 68, 63], [140, 130, 120], rock);
    const ice = fbm(p[0] * 2.4 + 3, p[1] * 2.4, p[2] * 2.4, seed + 9, 4) + Math.abs(lat) * (0.25 + v[1]! * 0.2);
    col = mix(col, [214, 228, 238], smooth(0.55 + v[2]! * 0.1, 0.66 + v[2]! * 0.1, ice));
    return col;
  },
  water({ p, seed, v }) {
    const n = fbm(p[0] * 2, p[1] * 2, p[2] * 2, seed, 4);
    let col = mix([16, 48 + v[1]! * 14, 112], [38, 92, 168 + v[2]! * 20], n);
    const w = fbm(p[0] * 1.5, p[1] * 1.5, p[2] * 1.5, seed + 21, 3) * 2;
    const cloud = fbm(p[0] * 3 + w, p[1] * 3 + w, p[2] * 1.4, seed + 13, 5);
    col = mix(col, [238, 244, 250], smooth(0.5 + v[0]! * 0.08, 0.72, cloud) * 0.85);
    return col;
  },
  ammonia({ p, lat, seed, v }) {
    const warp = fbm(p[0] * 2, p[1] * 2, p[2] * 2, seed + 17, 4) * (1.2 + v[0]! * 0.8);
    const band = 0.5 + 0.5 * Math.sin(lat * (7 + v[1]! * 5) + warp * 3);
    let col = mix([128, 102, 52], [206, 176 + v[2]! * 14, 100], band * 0.6 + fbm(p[0] * 3, p[1] * 3, p[2] * 3, seed, 4) * 0.4);
    const cloud = fbm(p[0] * 3.5 + warp, p[1] * 3.5, p[2] * 1.6, seed + 29, 4);
    col = mix(col, [226, 210, 160], smooth(0.58, 0.76, cloud) * 0.7);
    return col;
  },
  earthlike({ p, lat, seed, v }) {
    const s = 1.6 + v[0]! * 0.6;
    const h = fbm(p[0] * s, p[1] * s, p[2] * s, seed, 6);
    const sea = 0.5 + v[1]! * 0.06;
    let col: Rgb =
      h < sea
        ? mix([12, 42, 104], [32, 92, 156], smooth(sea - 0.2, sea, h))
        : mix([46, 102, 50], [132, 118, 78], smooth(sea, sea + 0.18, h));
    const cap = 0.9 + v[2]! * 0.05;
    col = mix(col, [232, 240, 246], smooth(cap, cap + 0.04, Math.abs(lat) + (h - 0.5) * 0.3));
    const w = fbm(p[0] * 1.4, p[1] * 1.4, p[2] * 1.4, seed + 41, 3) * 2;
    const cloud = fbm(p[0] * 3 + w, p[1] * 3 + w, p[2] * 1.5, seed + 37, 5);
    col = mix(col, [242, 246, 250], smooth(0.56, 0.76, cloud) * 0.8);
    return col;
  },
  waterGiant({ p, lat, seed, v }) {
    const warp = fbm(p[0] * 1.6, p[1] * 1.6, p[2] * 1.6, seed + 51, 4) * (0.8 + v[0]! * 0.8);
    const band = 0.5 + 0.5 * Math.sin(lat * (9 + v[1]! * 6) + warp * 2.5);
    return mix([48, 96, 150], [128, 182 + v[2]! * 14, 220], band * 0.7 + fbm(p[0] * 4, p[1] * 4, p[2] * 4, seed, 3) * 0.3);
  },
};

export const PLANET_TEXTURE_W = 128;
export const PLANET_TEXTURE_H = 64;

/**
 * One turn of the surface as RGBA, `w` by `w / 2`, rows top (north) to bottom; seamless left to right. About 10 ms at
 * 128 x 64: the map draws it after paint.
 */
export function renderPlanetTexture(kind: PlanetKind, seed: number, w = PLANET_TEXTURE_W): Uint8ClampedArray {
  const h = Math.max(1, Math.round(w / 2));
  const out = new Uint8ClampedArray(w * h * 4);
  const r = rng(seed);
  const v = [r(), r(), r(), r()];
  const recipe = RECIPES[kind];
  for (let j = 0; j < h; j++) {
    const phi = (Math.PI * (j + 0.5)) / h - Math.PI / 2;
    const lat = -Math.sin(phi);
    const cp = Math.cos(phi);
    for (let i = 0; i < w; i++) {
      const th = (2 * Math.PI * i) / w;
      const col = recipe({ p: [cp * Math.cos(th), cp * Math.sin(th), lat], lat, seed, v });
      const o = (j * w + i) * 4;
      out[o] = col[0];
      out[o + 1] = col[1];
      out[o + 2] = col[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Seconds per turn, 50-110, from the seed: no two bodies of a system turn in step. */
export function planetTurnSeconds(seed: number): number {
  return 50 + (seed % 61);
}
