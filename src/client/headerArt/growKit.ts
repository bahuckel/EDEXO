/** What the shapes of the header artwork's plants share (growth.ts, carpets.ts). */
import { TAU, clamp, fbm, lerp, sstep, type Rgb } from "./maths";
import type { Mesh } from "./mesh";

export interface PlantColours {
  /** The body of the plant: the colour variant's own colour. */
  main: Rgb;
  pale: Rgb;
  dark: Rgb;
  /** Trunk, stalk, shell. */
  wood: Rgb;
  /** Flower, bud, fruit. */
  bloom: Rgb;
  /** What shines by itself on it. */
  glow: Rgb;
  /** The ground it stands on: some plants wear it. */
  soil: Rgb;
}

export type Rnd = () => number;
/** `q` is how finely it is cut: 1 in the front row, less further away. */
export type Grow = (m: Mesh, c: PlantColours, r: Rnd, q: number) => void;

export const mix = (a: Readonly<Rgb>, b: Readonly<Rgb>, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const dim = (a: Readonly<Rgb>, k: number): Rgb => [clamp(a[0] * k, 0, 255), clamp(a[1] * k, 0, 255), clamp(a[2] * k, 0, 255)];
export const seg = (n: number, q: number, least = 4) => Math.max(least, Math.round(n * q));
export const many = (n: number, q: number, least = 1) => Math.max(least, Math.round(n * (0.35 + 0.65 * q)));
export const span = (r: Rnd, a: number, b: number) => a + (b - a) * r();
/** Darker at the foot, where little sky reaches it. */
export const foot = (t: number, k = 0.35) => k + (1 - k) * sstep(0, 0.4, t);
/** 0..1 and back, once for every whole step of `t`. */
export const wave = (t: number) => 0.5 + 0.5 * Math.cos(t * Math.PI * 2);

const hash = (x: number, y: number, s: number): number => {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Noise on the skin of a round body, without a seam: `u` once round it, `v` up it, `k` and `up` how fine. */
export const rough = (u: number, v: number, k: number, up: number, s: number): number =>
  clamp(0.5 + ((fbm(Math.cos(u * TAU) * k + 9, v * up, s, 3) + fbm(Math.sin(u * TAU) * k + 9, v * up + 30, s + 3, 3)) / 2 - 0.5) * 1.5, 0, 1);

/**
 * A plane broken into cells, like dried mud: how far a place is from the nearest crack (0 on it), and its cell's own
 * number (0..1). With `round` the pattern repeats after so many cells of x: it closes round a body.
 */
export function cells(x: number, y: number, s: number, round = 0): [number, number] {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let near = 9;
  let next = 9;
  let id = 0;
  for (let j = yi - 1; j <= yi + 1; j++)
    for (let i = xi - 1; i <= xi + 1; i++) {
      const k = round ? ((i % round) + round) % round : i;
      const h = hash(k, j, s);
      const d = Math.hypot(i + 0.12 + 0.76 * h - x, j + 0.12 + 0.76 * hash(k, j, s + 1) - y);
      if (d < near) {
        next = near;
        near = d;
        id = h;
      } else if (d < next) next = d;
    }
  return [next - near, id];
}
