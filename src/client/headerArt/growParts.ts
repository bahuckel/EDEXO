/** The parts that several species of the header artwork are made of (growth.ts): leaves, grass, canes, twigs, shelves, cages. */
import { dim, foot, many, mix, seg, span, wave, type PlantColours, type Rnd } from "./growKit";
import { TAU, clamp, lerp, sstep, type Rgb } from "./maths";
import { add, bend, dirOf, mul, type Mesh, type Paint, type V3 } from "./mesh";

/** A leaf's outline: narrow at its foot, widest at `belly`, pointed. */
export const leafy = (t: number, belly = 0.45, blunt = 0.8) => Math.pow(Math.sin(Math.PI * Math.pow(clamp(0.05 + 0.95 * t, 0, 1), Math.log(0.5) / Math.log(clamp(belly, 0.1, 0.9)))), blunt);

/** A flame of curved leaves on top of a shape (anemones, bark mounds, amphora plants): dark at the foot, bright at the tips. */
export function tuft(m: Mesh, at: V3, size: number, c: PlantColours, r: Rnd, q: number, low: Rgb = c.bloom): void {
  for (let i = 0, n = many(14, q, 6); i < n; i++) {
    const a = (i / n) * TAU + r() * 0.6;
    const out = size * span(r, 0.12, 0.55);
    const h = size * span(r, 0.7, 1.25);
    const p = Array.from({ length: 7 }, (_, k): V3 => {
      const d = size * 0.08 + out * Math.sin(Math.PI * 0.82 * (k / 6));
      return [at[0] + Math.cos(a) * d, at[1] + (h * k) / 6, at[2] + Math.sin(a) * d];
    });
    m.blade(p, (t) => size * 0.1 * leafy(t, 0.35), (t) => ({ c: mix(low, c.glow, sstep(0.3, 1, t)), glow: 0.08 + 0.25 * t, thin: 0.5 }), 0.4, [-Math.sin(a), 0, Math.cos(a)]);
  }
}

interface Leaves {
  n: number;
  /** Away from upright, radians. */
  lean: number;
  len: number;
  wide: number;
  sag?: number;
  cup?: number;
  belly?: number;
  /** Cells across: a pattern on the leaf needs some. */
  across?: number;
  least?: number;
}
/** A rosette: leaves round the middle, leaning out. `paint` hears where on the leaf (0 foot..1 tip, -1..1 across) and which leaf. */
export function rosette(m: Mesh, at: V3, o: Leaves, paint: (t: number, x: number, i: number) => Paint, r: Rnd, q: number): void {
  const turn = r() * TAU;
  const n = many(o.n, q, o.least ?? Math.ceil(o.n * 0.6));
  for (let i = 0; i < n; i++) {
    const a = turn + ((i + (r() - 0.5) * 0.35) / n) * TAU;
    const p = bend(add(at, mul(dirOf(a, 1.5), o.wide * 0.35)), dirOf(a, o.lean * span(r, 0.85, 1.12)), o.len * span(r, 0.82, 1.1), o.sag ?? 0, seg(o.across && o.across > 4 ? o.across * 2 : 8, q, 4));
    m.blade(p, (t) => o.wide * leafy(t, o.belly), (t, x) => paint(t, x, i), o.cup ?? 0.5, [-Math.sin(a), 0, Math.cos(a)], q > 0.4 ? (o.across ?? 4) : 2);
  }
}

/** Stalks that rise out of a plant's middle: `head` is drawn on top of each. */
export function stalks(m: Mesh, o: { n: number; lean: [number, number]; len: [number, number]; w: number; sag?: number; from?: number }, c: Rgb, r: Rnd, q: number, head: (path: V3[], a: number, i: number) => void): void {
  for (let i = 0, n = many(o.n, q, 1); i < n; i++) {
    const a = (i / n) * TAU + r() * 1.5;
    const p = bend([0, o.from ?? 0, 0], dirOf(a, span(r, ...o.lean)), span(r, ...o.len), o.sag ?? 0.03, 7);
    m.tube(p, (t) => (o.w * (1.15 - 0.45 * t)) / (0.55 + 0.45 * q), 4, (t) => ({ c, ao: foot(t) }));
    head(p, a, i);
  }
}

/* ---- grasses (Tussock) ---- */

interface Grass {
  n: number;
  h: number;
  /** How far the outermost blades lean, radians. */
  spread: number;
  w?: number;
  sag?: number;
  /** How the leans are shared out: below 1 more of them outside. */
  even?: number;
  cup?: number;
  /** Their tips take the pale colour. */
  tips?: number;
}
export const grass = (m: Mesh, o: Grass, c: PlantColours, r: Rnd, q: number): void => {
  for (let i = 0, k = many(o.n, q, 14); i < k; i++) {
    const a = r() * TAU;
    const lean = Math.pow(r(), o.even ?? 0.7) * o.spread;
    const root: V3 = [Math.cos(a) * 0.06 * r(), 0, Math.sin(a) * 0.06 * r()];
    const col = mix(c.main, r() < 0.45 ? c.pale : c.dark, r() * 0.5);
    const len = o.h * span(r, 0.6, 1.05) * (1 - 0.15 * lean);
    const w = ((o.w ?? 0.01) * span(r, 0.7, 1.2)) / (0.45 + 0.55 * q);
    m.blade(
      bend(root, dirOf(a, lean), len, (o.sag ?? 0.22) * lean, 5),
      (t) => w * (1 - t * t * 0.95),
      (t) => ({ c: mix(mix(dim(col, 0.5), col, sstep(0, 0.5, t)), c.pale, (o.tips ?? 0) * sstep(0.6, 1, t)), ao: foot(t, 0.25), thin: 0.55 }),
      o.cup ?? 0,
      undefined,
      o.w && o.w > 0.018 ? 2 : 1,
    );
  }
};

/** An ear along the upper part of a stalk, from `from` to its tip: `n` grains of `size`, hung from it. */
export const ear = (m: Mesh, p: V3[], from: number, n: number, size: V3, c: (t: number) => Rgb, r: Rnd, q: number, off = 1): void => {
  for (let j = 0, e = many(n, q, 3); j < e; j++) {
    const t = from + ((1 - from) * (j + 0.5)) / e;
    const k = Math.min(p.length - 2, Math.floor(t * (p.length - 1)));
    const f = t * (p.length - 1) - k;
    const a = j * 2.4 + r();
    const at: V3 = [lerp(p[k]![0], p[k + 1]![0], f) + Math.cos(a) * size[0] * off, lerp(p[k]![1], p[k + 1]![1], f), lerp(p[k]![2], p[k + 1]![2], f) + Math.sin(a) * size[0] * off];
    m.blob(at, size, seg(6, q, 5), () => ({ c: c(t), ao: 0.85, thin: 0.3 }));
  }
};

/* ---- canes (Tubus) ---- */

interface Canes {
  n: number;
  h: [number, number];
  w: number;
  joint: number;
  lean: number;
  cup: number;
  /** How far apart they stand, in their own widths. */
  apart?: number;
  round?: number;
  paint: (j: number, u: number, t: number, i: number) => Paint;
  top?: (at: V3, a: number, i: number, path: V3[]) => void;
}
/** Upright tubes in a clump, each in joints like bamboo. `paint` hears where in its joint a place is (0..1). */
export const canes = (m: Mesh, o: Canes, r: Rnd, q: number): void => {
  for (let i = 0, n = many(o.n, q, 3); i < n; i++) {
    const a = (i / n) * TAU + r() * 0.8;
    const d = i ? o.w * (o.apart ?? 1) * span(r, 1.9, 3.6) : 0;
    const h = lerp(o.h[1], o.h[0], i ? Math.pow(r(), 0.7) : 0);
    const joints = Math.max(2, Math.round(h / o.joint));
    const p = bend([Math.cos(a) * d, 0, Math.sin(a) * d], dirOf(a, o.lean * span(r, 0.3, 1)), h, -o.lean * 0.12, joints * (q > 0.5 ? 7 : 3));
    const w = o.w * span(r, 0.85, 1.12);
    m.tube(
      p,
      (t) => (t > 0.999 ? w * 0.6 : w * (1 - o.cup * 0.6 + o.cup * wave((t * joints) % 1 - 0.92) + (t < 0.03 ? 0.15 : 0))),
      seg(o.round ?? 12, q, 6),
      (t, u) => (t > 0.999 ? { c: [24, 18, 16], ao: 0.3 } : { gloss: 0.2, ...o.paint((t * joints) % 1, u, t, i), ao: foot(t) }),
    );
    o.top?.(p[p.length - 1]!, a, i, p);
  }
};

/* ---- bushes (Frutexa) ---- */

interface Bush {
  twigs: number;
  h: number;
  /** How far they lean, from and to, radians. */
  lean: [number, number];
  /** Needles or leaves on each twig, their length and width. */
  leaves: number;
  leaf: number;
  wide: number;
  /** Leaves point along the twig (0) or away from it (1). */
  off?: number;
  sag?: number;
  twig?: number;
  /** Side twigs on each. */
  forks?: number;
}
export const bush = (m: Mesh, o: Bush, c: PlantColours, r: Rnd, q: number, tip?: (p: V3[], i: number) => void): void => {
  const twig = (p: V3[], w: number): void => {
    m.tube(p, (t) => (w * (1.2 - t * 0.8)) / (0.6 + 0.4 * q), 4, (t) => ({ c: mix(c.wood, c.dark, t), ao: foot(t) }));
    const col = mix(c.main, r() < 0.6 ? c.dark : c.pale, r() * 0.5);
    const dir = along(p);
    for (let j = 0, k = many(o.leaves, q, 5); j < k; j++) {
      const t = 0.15 + 0.85 * ((j + r()) / k);
      const f = Math.min(5.999, t * 6);
      const b = p[Math.floor(f)]!;
      const e = p[Math.floor(f) + 1]!;
      const g = f % 1;
      const side = dirOf(r() * TAU, span(r, 0.5, 1.7));
      const k2 = o.off ?? 0.7;
      const s = (o.leaf * span(r, 0.7, 1.2)) / (0.6 + 0.4 * q);
      m.blade(bend([lerp(b[0], e[0], g), lerp(b[1], e[1], g), lerp(b[2], e[2], g)], [lerp(dir[0], side[0], k2), lerp(dir[1], side[1], k2), lerp(dir[2], side[2], k2)], s, 0.05, 2), (v) => (o.wide / (0.5 + 0.5 * q)) * leafy(v, 0.55, 0.6), (v) => ({ c: mix(dim(col, 0.65), col, v), ao: 0.4 + 0.6 * t, thin: 0.3 }), 0.3, undefined, 1);
    }
  };
  for (let i = 0, n = many(o.twigs, q, 7); i < n; i++) {
    const a = r() * TAU;
    const lean = span(r, ...o.lean);
    const len = o.h * span(r, 0.65, 1.08);
    const p = bend([Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03], dirOf(a, lean), len, o.sag ?? -0.12 * lean, 6);
    twig(p, o.twig ?? 0.007);
    for (let k = 0; k < (o.forks ?? 0); k++) twig(bend(p[1 + k]!, dirOf(a + span(r, -1.6, 1.6), clamp(lean + span(r, -0.3, 0.6), 0.05, 1.5)), len * span(r, 0.35, 0.6), -0.25, 6), (o.twig ?? 0.007) * 0.7);
    tip?.(p, i);
  }
};
/** The way a line of points runs, from end to end. */
const along = (p: V3[]): V3 => {
  const a = p[0]!;
  const b = p[p.length - 1]!;
  const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l];
};

/* ---- shelves (Osseus) ---- */

interface Plate {
  at: V3;
  R: number;
  /** The rim: how far out it stands at `a` (1 = a circle), and how far up. */
  rim: (a: number) => number;
  lift?: (a: number, x: number) => number;
  thick?: number;
  /** Tilt, radians, towards `way`. */
  tilt?: number;
  way?: number;
  paint: (x: number, a: number, top: boolean) => Rgb;
}
/** One flat plate: out along the underside, round the rim, back over the top. `paint` hears how far out (0..1). */
export const plate = (m: Mesh, o: Plate, q: number, cut = 34): void => {
  const tw = Math.tan(o.tilt ?? 0);
  const way = o.way ?? 0;
  const thick = o.thick ?? 0.014;
  m.lathe(
    seg(cut, q, 12),
    q > 0.4 ? 10 : 6,
    (v, a) => {
      const x = v < 0.5 ? v * 2 : (1 - v) * 2;
      const R = o.R * o.rim(a) * x;
      return [R, (v < 0.5 ? -thick : thick) * (1 - x ** 4) + (o.lift?.(a, x) ?? 0) + Math.cos(a * TAU - way) * R * tw];
    },
    (v, a) => {
      const x = v < 0.5 ? v * 2 : (1 - v) * 2;
      return { c: o.paint(x, a, v >= 0.5), ao: v < 0.5 ? 0.4 : 0.75 + 0.25 * x, thin: 0.12 };
    },
    o.at,
  );
};

/* ---- cages (Recepta) ---- */

/**
 * A hollow body seen through the windows of its frame: `frame(u, v)` is 1 on a beam and 0 in a window, where the skin
 * lies back in the dark and `inner` shows.
 */
export const cage = (m: Mesh, cut: number, shape: (v: number) => [number, number], frame: (u: number, v: number) => number, beam: (u: number, v: number) => Paint, inner: (u: number, v: number) => Paint, deep: number, q: number): void => {
  m.lathe(
    seg(cut, q, 24),
    seg(cut * 0.55, q, 14),
    (v, u) => {
      const [R, y] = shape(v);
      return [R * (1 - deep * (1 - sstep(0.15, 0.7, frame(u, v)))), y];
    },
    (v, u) => {
      const f = sstep(0.35, 0.6, frame(u, v));
      const a = beam(u, v);
      const b = inner(u, v);
      return { c: mix(b.c, a.c, f), glow: lerp(b.glow ?? 0, a.glow ?? 0, f), ao: lerp(b.ao ?? 0.5, (a.ao ?? 1) * foot(v, 0.55), f), gloss: lerp(b.gloss ?? 0, a.gloss ?? 0, f) };
    },
  );
};
