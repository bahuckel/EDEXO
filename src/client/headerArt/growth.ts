/**
 * The plants of the header artwork as 3D shapes, each after the photographs of its species (data/species): the header
 * stands the species the app expects on the body on its ground. `form` is the species' own word ("bullarum"); a species
 * without a shape of its own gets its genus' most common one. Feet at 0,0,0, up is +y, 1 = the height of the eye.
 * Those that lie on the ground are in carpets.ts, their colours in looks.ts.
 */
import { CARPETS } from "./carpets";
import { cells, dim, foot, many, mix, rough, seg, span, wave, type Grow, type PlantColours, type Rnd } from "./growKit";
import { leafy, tuft, rosette, stalks, grass, ear, canes, bush, plate, cage } from "./growParts";
import { TAU, clamp, fbm, lerp, sstep, vnoise } from "./maths";
import { add, bend, dirOf, mul, type Mesh, type Paint, type V3 } from "./mesh";
import type { PlantKind } from "./plants";

/* ---- whole genera ---- */

/** Ribs from the foot to a flame of a crown: a dome or a bell. `dots` puts rows of lights between the ribs. */
const anemone =
  (dots: boolean): Grow =>
  (m, c, r, q) => {
    const ribs = dots ? 12 : 18;
    const bell = r() < 0.45;
    const H = bell ? span(r, 0.56, 0.7) : span(r, 0.42, 0.52);
    const R = bell ? 0.36 : 0.44;
    m.lathe(
      ribs * (q > 0.75 ? (dots ? 16 : 8) : q > 0.45 ? 6 : 4),
      seg(dots ? 60 : 38, q, 10),
      (v, u) => {
        const rib = wave(u * ribs);
        const out = bell ? 0.76 * Math.sqrt(1 - Math.pow(v, 2.4)) + 0.3 * Math.pow(1 - v, 3) : Math.pow(Math.cos(v * Math.PI * 0.5), 0.72);
        return [R * out * (1 + 0.06 * rib * (1 - v * 0.6)) + 0.012, bell ? H * v : Math.sin(v * Math.PI * 0.5) * H];
      },
      (v, u) => {
        const rib = dots ? sstep(0.62, 0.86, wave(u * ribs)) : sstep(0.5, 0.85, wave(u * ribs));
        const low = foot(v, 0.45);
        if (dots) {
          const g = (u * ribs) % 1;
          const left = g < 0.5;
          const dot = sstep(1, 0.6, Math.hypot((g - (left ? 0.36 : 0.64)) / 0.12, (((v * 11 + (left ? 0 : 0.5)) % 1) - 0.5) / 0.38));
          return { c: mix(mix(mix(c.dark, c.main, 0.3), c.bloom, dot), c.main, rib), glow: dot * (1 - rib) * 0.22, ao: (0.5 + 0.5 * Math.max(rib, dot)) * low, gloss: 0.35 };
        }
        const bar = sstep(0.03, 0.28, wave(v * 15));
        return { c: mix(mix(c.dark, c.pale, 0.15 + 0.85 * bar), c.main, rib), ao: (0.55 + 0.45 * Math.max(rib, bar)) * low, thin: 0.15, gloss: 0.2 };
      },
    );
    tuft(m, [0, H * 0.96, 0], 0.17, c, r, q, dots ? [130, 34, 18] : c.bloom);
  };

/** Two stems wound round each other, arms that fork, and a knotted head on every arm; one head far larger (Brain Trees). */
const brain: Grow = (m, c, r, q) => {
  const H = span(r, 0.5, 0.62);
  const bark = mix(c.dark, c.wood, 0.6);
  const skin = (t: number): Paint => ({ c: bark, ao: foot(t), gloss: 0.3 });
  for (const w of [0, Math.PI]) {
    const p: V3[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const k = 0.06 * Math.sin(Math.PI * clamp(t * 1.2, 0, 1)) + 0.014;
      p.push([Math.cos(w + t * 5) * k, t * H, Math.sin(w + t * 5) * k]);
    }
    m.tube(p, (t) => lerp(0.052, 0.032, t) * (t < 0.1 ? 1.5 - t * 5 : 1), seg(8, q, 5), skin);
  }
  const head = (at: V3, R: number): void => {
    const s = (r() * 900) | 0;
    const k = Math.round(9 + R * 60);
    const knots = (u: number, v: number) => sstep(0, 0.45, cells(u * k, v * k * 0.55, s, k)[0]);
    m.blob(at, [R, R * 0.94, R], seg(20 + R * 160, q, 8), (u, v) => {
      const n = knots(u, v);
      return { c: mix(mix(c.dark, c.main, 0.15 + 0.85 * n), c.pale, n * 0.3 * v), ao: (0.35 + 0.65 * n) * (0.55 + 0.45 * v) };
    }, (u, v) => 0.94 + 0.12 * knots(u, v));
  };
  const large = Math.floor(r() * 4);
  const turn = r() * TAU;
  for (let i = 0, n = many(8, q, 6); i < n; i++) {
    const a = turn + i * 2.4 + r() * 0.4;
    const low = i > n - 3;
    const p = bend([0, H * (low ? span(r, 0.35, 0.6) : span(r, 0.8, 1)), 0], dirOf(a, low ? 1.25 : span(r, 0.25, 1.05)), low ? span(r, 0.18, 0.26) : span(r, 0.32, 0.54), -0.35, 6);
    m.tube(p, (t) => lerp(0.028, 0.013, t), 5, () => skin(1));
    head(p[6]!, i === large ? span(r, 0.13, 0.17) : low ? span(r, 0.04, 0.055) : span(r, 0.06, 0.09));
    if (low || i === large) continue;
    const b = bend(p[3]!, dirOf(a + (r() < 0.5 ? 1 : -1) * span(r, 0.7, 1.4), span(r, 0.4, 1.1)), span(r, 0.16, 0.28), -0.4, 4);
    m.tube(b, (t) => lerp(0.017, 0.01, t), 4, () => skin(1));
    head(b[4]!, span(r, 0.045, 0.07));
  }
};

/** Rough ridged cones grown together: a high one, a lower one at its side, lumps at the foot (Bark Mounds). */
const barkMound: Grow = (m, c, r, q) => {
  const s = (r() * 900) | 0;
  const H = span(r, 0.7, 0.9);
  const cone = (at: V3, R: number, h: number, n: number, k: number) => {
    const bark = (u: number, v: number) => 0.6 * wave(u * n + 0.35 * Math.sin(u * TAU * 3 + s) + 0.4 * v * Math.sin(u * TAU * 5 + s)) + 0.4 * rough(u, v, 5, 9, s);
    m.lathe(
      seg(n * 6 * k, q, 16),
      seg(26 * k, q, 8),
      (v, u) => [(R * Math.pow(1 - v, 1.1) + 0.028) * (0.74 + 0.34 * bark(u, v)) * (0.72 + 0.56 * rough(u, v, 1.1, 1.6, s + 4)), v * h - 0.02],
      (v, u) => ({ c: mix(c.dark, c.main, sstep(0.25, 0.75, bark(u, v))), ao: (0.3 + 0.8 * bark(u, v)) * foot(v, 0.6) }),
      at,
    );
  };
  cone([0, 0, 0], 0.33, H, 21, 1);
  const a = r() * TAU;
  cone([Math.cos(a) * 0.16, 0, Math.sin(a) * 0.16], 0.26, H * span(r, 0.6, 0.78), 17, 0.8);
  for (let i = 0, n = many(7, q, 4); i < n; i++) {
    const b = a + (i / n) * TAU;
    const k = span(r, 0.09, 0.15);
    m.blob([Math.cos(b) * 0.3, 0.02, Math.sin(b) * 0.3], [k * 1.2, k * 0.8, k * 1.2], seg(18, q, 7), (u, v) => ({ c: mix(c.dark, c.main, 0.35 + 0.65 * rough(u, v, 2, 3, s + i)), ao: 0.45 + 0.55 * v, gloss: 0.2 }), (u, v) => 0.75 + 0.5 * rough(u, v, 1.3, 2, s + i));
  }
  tuft(m, [0, H - 0.03, 0], 0.11, c, r, q);
};

/** Two fat jars, one with a stalk, and a lumpy column with a flame on top (Amphora Plant). */
const amphora: Grow = (m, c, r, q) => {
  const s = (r() * 900) | 0;
  const skin = (u: number, v: number): Paint => {
    const vein = sstep(0.13, 0.03, cells(u * 7 + 0.4 * Math.sin(v * 9), v * 4, s, 7)[0]);
    return { c: mix(mix(c.dark, c.main, 0.15 + 0.85 * rough(u, v, 3, 5, s)), c.pale, vein * 0.75), glow: vein * 0.06, gloss: 0.3, ao: foot(v, 0.45) };
  };
  m.blob([0.17, 0.18, 0.02], [0.24, 0.21, 0.24], seg(76, q, 12), skin);
  m.blob([-0.17, 0.2, -0.04], [0.22, 0.23, 0.22], seg(76, q, 12), skin, (_u, v) => (v > 0.9 ? 0.92 : 1));
  m.tube(bend([-0.2, 0.4, -0.04], [-0.45, 1, 0], 0.17, 0, 4), (t) => lerp(0.036, 0.028, t) + (t > 0.9 ? 0.012 : 0), seg(8, q, 5), () => ({ c: c.dark }));
  m.lathe(seg(48, q, 9), seg(48, q, 10), (v, u) => [(v > 0.96 ? 0.5 : 1) * (0.112 - 0.022 * v) * (0.86 + 0.2 * wave(v * 2.6 + 0.4)) * (0.9 + 0.2 * rough(u, v, 1.6, 3, s + 5)), 0.3 + v * 0.62], (v, u) => skin(u, v * 1.4), [0.12, 0, 0.02]);
  tuft(m, [0.12, 0.9, 0.02], 0.2, c, r, q);
};

/** Thin ringed tubes that lean apart, cut flat at the end; some flare. The tallest wears a flame (Sinuous Tubers). */
const tubers: Grow = (m, c, r, q) => {
  for (let i = 0, n = many(11, q, 5); i < n; i++) {
    const a = (i / n) * TAU + r();
    const h = i ? span(r, 0.25, 0.85) : 1.05;
    const lean = i ? span(r, 0.1, 0.6) : 0.08;
    const twist = span(r, -0.5, 0.5);
    const p = bend([Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05], dirOf(a, lean), h, -0.2 * lean, seg(34, q, 10)).map((v, k, all): V3 => {
      const t = k / (all.length - 1);
      return [v[0] - Math.sin(a) * twist * 0.2 * Math.sin(t * 4), v[1], v[2] + Math.cos(a) * twist * 0.2 * Math.sin(t * 4)];
    });
    const w = span(r, 0.03, 0.046);
    const flare = r() < 0.4 ? 0.75 : 0.12;
    const ring = (t: number) => wave(t * h * 15);
    m.tube(p, (t) => (t > 0.999 ? w * 0.75 : w * (0.92 + 0.14 * ring(t) + flare * sstep(0.86, 1, t))), seg(10, q, 6), (t) => ({ c: t > 0.999 ? dim(c.dark, 0.6) : mix(c.dark, mix(c.main, c.pale, 0.2 * t), 0.35 + 0.65 * ring(t)), ao: foot(t), gloss: 0.4, thin: 0.1 }));
    if (i === 0) tuft(m, p[p.length - 1]!, 0.12, c, r, q);
  }
};

const shards: Grow = (m, c, r, q) => {
  const k0 = span(r, 0.85, 1.05);
  for (let i = 0, n = many(16, q, 6); i < n; i++) {
    const a = r() * TAU;
    const d = i ? 0.05 + r() * 0.24 : 0;
    const h = (i ? span(r, 0.15, 0.95) * (1.1 - d * 2.4) : 1.5) * k0;
    const at: V3 = [Math.cos(a) * d, -0.05, Math.sin(a) * d];
    const k = r();
    m.prism(at, add(at, mul(dirOf(a, i ? d * 1.1 : 0.04), h)), span(r, 0.035, 0.065), span(r, 0.02, 0.045), 4 + ((r() * 3) | 0), r() * TAU, 1.2, (t, f) => ({ c: mix(c.dark, c.main, 0.25 + 0.35 * t + 0.35 * ((f * 7 + i) % 3) * 0.5 + 0.1 * k), ao: foot(t), gloss: 0.9, thin: 0.3 }));
  }
};

/** Roots that arch out of one stump and come down again (Radicoida). `low`: no stump, all roots (Thargoid coral roots). */
const roots =
  (low: boolean): Grow =>
  (m, c, r, q) => {
    const top = low ? 0.3 : 0.62;
    m.lathe(seg(14, q, 8), 6, (v, u) => [(low ? 0.2 : 0.15) * (1 - v * 0.55) * (1 + 0.14 * Math.sin(u * TAU * 5)), v * top], (v) => ({ c: mix(c.dark, c.wood, v), ao: foot(v), glow: low ? 0.2 * sstep(0.85, 1, v) : 0 }));
    for (let i = 0, n = many(low ? 12 : 9, q, 6); i < n; i++) {
      const a = (i / n) * TAU + r() * 0.4;
      const reach = span(r, 0.45, low ? 1 : 0.8);
      const up = low ? span(r, 0.12, 0.34) : span(r, 0.35, 0.75);
      const p: V3[] = [];
      for (let k = 0; k <= 12; k++) {
        const t = k / 12;
        p.push([Math.cos(a) * reach * t, top * 0.5 * (1 - t) + up * Math.sin(Math.PI * t) - 0.03 * t, Math.sin(a) * reach * t]);
      }
      m.tube(p, (t) => lerp(0.06, 0.018, t), seg(7, q, 5), (t) => ({ c: mix(c.wood, c.main, 1 - Math.abs(2 * t - 1)), glow: low ? 0.25 * sstep(0.8, 1, wave(t * 6)) : 0, ao: 0.5 + 0.5 * Math.sin(Math.PI * t), gloss: 0.25 }));
    }
  };

const barnacle =
  (n0: number, size: number): Grow =>
  (m, c, r, q) => {
    for (let k = 0; k < n0; k++) {
      const b = (k / n0) * TAU + r();
      const K = k ? size * span(r, 0.35, 0.55) : size;
      const at: V3 = k ? [Math.cos(b) * 0.55, 0, Math.sin(b) * 0.55] : [0, 0, 0];
      m.lathe(seg(20, q, 10), 8, (v, u) => [(0.5 * Math.pow(1 - v, 1.7) + 0.09) * K * (1 + 0.09 * Math.sin(u * TAU * 8)), v * 0.62 * K], (v, u) => ({ c: mix(c.dark, c.main, 0.4 + 0.3 * Math.sin(u * TAU * 8)), glow: sstep(0.93, 1, v) * 0.8, ao: foot(v, 0.5), gloss: 0.35 }), at);
      for (let i = 0, n = many(k ? 5 : 9, q, 4); i < n; i++) {
        const a = (i / n) * TAU;
        m.tube(bend(add(at, [Math.cos(a) * 0.09 * K, 0.5 * K, Math.sin(a) * 0.09 * K]), dirOf(a, span(r, 0.35, 0.8)), span(r, 0.3, 0.5) * K, -0.5, 7), (t) => 0.045 * K * (1 - t) + 0.002, 5, (t) => ({ c: mix(c.main, c.dark, t), gloss: 0.5 }));
      }
      m.blob(add(at, [0, 0.62 * K, 0]), [0.075 * K, 0.075 * K, 0.075 * K], seg(10, q, 6), () => ({ c: c.glow, glow: 0.9 }));
    }
  };

const coral: Grow = (m, c, r, q) => {
  const branch = (at: V3, a: number, lean: number, len: number, w: number, d: number): void => {
    const p = bend(at, dirOf(a, lean), len, -0.2, 4);
    const end = p[p.length - 1]!;
    m.tube(p, (t) => lerp(w, w * 0.75, t), seg(8, q, 5), (t) => ({ c: mix(c.wood, c.main, t * (3 - d) * 0.33), ao: d === 3 ? foot(t) : 0.9, gloss: 0.25 }));
    if (d === 0) {
      m.blob(end, [w * 1.7, w * 1.7, w * 1.7], seg(9, q, 6), (_u, v) => ({ c: mix(c.main, c.glow, v), glow: 0.25 + 0.4 * v }));
      return;
    }
    for (let i = 0, n = d === 3 ? 4 : 2; i < n; i++) branch(end, a + (i / n) * TAU + r(), clamp(lean + span(r, 0.25, 0.6), 0, 1.25), len * 0.68, w * 0.72, d - 1);
  };
  branch([0, 0, 0], 0, 0.05, 0.4, 0.07, 3);
};

const spires =
  (high: number, n0: number, w: number): Grow =>
  (m, c, r, q) => {
    for (let i = 0, n = Math.max(1, Math.round(n0 * (0.5 + 0.5 * q))); i < n; i++) {
      const a = (i / n) * TAU + r();
      const h = i ? high * span(r, 0.25, 0.6) : high;
      const d = i ? span(r, 0.14, 0.3) : 0;
      const p = bend([Math.cos(a) * d, 0, Math.sin(a) * d], dirOf(a, i ? 0.24 : 0.03), h, -0.22, seg(14, q, 7));
      m.tube(p, (t, u) => (i ? 0.6 : 1) * w * Math.pow(1 - t, 0.8) * (1 + 0.2 * Math.cos(u * TAU * 4 + t * 7)) + 0.004, seg(16, q, 8), (t, u) => ({ c: mix(c.dark, c.main, 0.5 + 0.3 * Math.cos(u * TAU * 4 + t * 7)), glow: sstep(0.9, 1, Math.cos(u * TAU * 2 + t * 20)) * 0.4 * t, ao: foot(t), gloss: 0.6 }));
    }
  };

/** A rock with vents, and what lives on it (Fumerola). `life` puts one creature at a place on its skin, `a` round and `v` up. */
const fumarole =
  (R: number, H: number, n: number, blunt: number, life: (m: Mesh, at: V3, a: number, c: PlantColours, r: Rnd, q: number) => void): Grow =>
  (m, c, r, q) => {
    const s = (r() * 900) | 0;
    const layer = (v: number, k: number) => wave(v * 8 + k * 1.6);
    const shape = (v: number, u: number): [number, number] => {
      const k = rough(u, v, 1.5, 3, s);
      return [(R * Math.pow(1 - v, blunt) + 0.02) * (0.62 + 0.62 * k) * (1 + 0.07 * layer(v, k)), v * H * (0.86 + 0.28 * rough(u, 0.5, 1, 1, s + 7))];
    };
    m.lathe(seg(64, q, 16), seg(38, q, 9), shape, (v, u) => {
      const k = rough(u, v, 4, 12, s);
      const l = layer(v, rough(u, v, 1.5, 3, s));
      return { c: mix(dim(c.wood, 0.35), c.wood, 0.25 + 0.45 * k + 0.3 * l), ao: foot(v, 0.5) * (0.6 + 0.4 * l) };
    }, [0, -0.02, 0]);
    // Its creatures sit in groups, most of them low down.
    const groups = Array.from({ length: 4 }, (_, i): [number, number] => [(i / 4 + r() * 0.2) % 1, span(r, 0.12, 0.75)]);
    for (let i = 0, k = many(n, q, 7); i < k; i++) {
      const [gu, gv] = groups[i % 4]!;
      const u = (gu + span(r, -0.09, 0.09) + 1) % 1;
      const v = clamp(gv + span(r, -0.13, 0.13), 0.05, 0.9);
      const [o, y] = shape(v, u);
      life(m, [Math.cos(u * TAU) * o * 0.94, y - 0.02, Math.sin(u * TAU) * o * 0.94], u * TAU, c, r, q);
    }
  };

const FORMS: Partial<Record<string, Grow>> = {
  ...CARPETS,

  /* ---- Aleoida ---- */
  "aleoida/arcus": (m, c, r, q) => {
    grass(m, { n: 38, h: 0.52, spread: 1.05, w: 0.019, sag: 0.1, cup: 0.6 }, c, r, q);
    stalks(m, { n: 3, lean: [0.02, 0.16], len: [0.62, 0.92], w: 0.01 }, c.wood, r, q, (p) => {
      for (let k = 0, n = many(16, q, 7); k < n; k++) {
        const a = k * 2.4;
        const d = 0.075 * Math.sqrt(k / n);
        m.blob(add(p[7]!, [Math.cos(a) * d, 0.02 - d * 0.35, Math.sin(a) * d]), [0.02, 0.026, 0.02], 6, () => ({ c: mix(c.bloom, c.dark, (k % 3) * 0.2), ao: 0.8 }));
      }
    });
  },
  "aleoida/coronamus": (m, c, r, q) => {
    const s = (r() * 900) | 0;
    const leaf = (t: number, x: number, i: number): Paint => {
      const maze = sstep(0.5, 0.75, wave(vnoise(t * 12 + i * 7, x * 2.8 + 9, s) * 4.2)) * sstep(0.12, 0.35, t) * sstep(0.88, 0.7, Math.abs(x));
      return { c: mix(mix(mix(c.dark, c.main, 0.3 + 0.7 * t), c.pale, sstep(0.72, 0.95, Math.abs(x))), c.bloom, maze * 0.9), ao: foot(t, 0.4), thin: 0.15, gloss: 0.25 };
    };
    rosette(m, [0, 0, 0], { n: 9, lean: 1.2, len: 0.5, wide: 0.12, sag: -0.2, cup: 0.8, across: 12 }, leaf, r, q);
    rosette(m, [0, 0.03, 0], { n: 7, lean: 0.75, len: 0.55, wide: 0.15, sag: -0.2, cup: 0.8, across: 12 }, leaf, r, q);
    rosette(m, [0, 0.06, 0], { n: 5, lean: 0.32, len: 0.66, wide: 0.15, sag: -0.08, cup: 0.9, across: 12 }, leaf, r, q);
    stalks(m, { n: 4, lean: [0.1, 0.75], len: [0.6, 0.85], w: 0.006 }, c.dark, r, q, (p) => m.lathe(seg(8, q, 5), 4, (v) => [0.026 * (0.35 + v) * (v > 0.99 ? 0.4 : 1), v * 0.07], () => ({ c: mix(c.dark, c.main, 0.6) }), p[7]!));
  },
  "aleoida/gravis": (m, c, r, q) => {
    const leaf = (t: number, x: number): Paint => ({ c: mix(mix(c.dark, c.main, 0.25 + 0.75 * t), c.pale, sstep(0.1, 0, Math.abs(x)) * 0.3 + sstep(0.9, 1, Math.abs(x)) * 0.25), ao: foot(t, 0.3), thin: 0.1, gloss: 0.45 });
    rosette(m, [0, 0.02, 0], { n: 6, lean: 1.32, len: 0.6, wide: 0.2, sag: 0.12, cup: 0.35, belly: 0.55 }, leaf, r, q);
    rosette(m, [0, 0.05, 0], { n: 6, lean: 1.08, len: 0.42, wide: 0.17, sag: 0, cup: 0.4, belly: 0.55 }, leaf, r, q);
    rosette(m, [0, 0.08, 0], { n: 5, lean: 0.95, len: 0.26, wide: 0.12, sag: -0.06, cup: 0.5, belly: 0.55 }, leaf, r, q);
    const bumps = (u: number, v: number) => Math.sin(u * TAU * 9) * Math.sin(v * 24);
    m.blob([0, 0.3, 0], [0.11, 0.11, 0.11], seg(26, q, 8), (u, v) => ({ c: mix(dim(c.bloom, 0.45), c.bloom, 0.5 + 0.5 * bumps(u, v)), gloss: 0.2 }), (u, v) => 1 + 0.07 * bumps(u, v));
  },
  "aleoida/spica": (m, c, r, q) => {
    const leaf = (t: number, x: number): Paint => ({ c: mix(c.dark, c.main, 0.15 + 0.5 * t + 0.35 * Math.abs(x)), ao: foot(t, 0.4), thin: 0.08, gloss: 0.3 });
    // The cone shows between the leaves on the near side.
    m.tube(bend([0, 0.3, -0.07], [0, 1, -0.18], 0.36, 0, seg(16, q, 8)), (t, u) => 0.05 * Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.88 * t, 0, 1)), 0.7) * (1 + 0.12 * Math.sin(u * TAU * 5 + t * 34)), seg(16, q, 6), (t, u) => ({ c: mix(dim(c.bloom, 0.6), c.bloom, 0.5 + 0.5 * Math.sin(u * TAU * 5 + t * 34)), glow: 0.05 }));
    for (let i = 0, n = many(13, q, 7); i < n; i++) {
      // Round the back and the sides; the few in front are short.
      const a = Math.PI / 2 + ((i + 0.5) / n - 0.5) * 5.4 + span(r, -0.15, 0.15);
      const near = i === 0 || i === n - 1;
      const p = bend([Math.cos(a) * 0.045, -0.01, Math.sin(a) * 0.045], dirOf(a, span(r, 0.1, 0.24)), near ? span(r, 0.4, 0.55) : span(r, 0.62, 1.1), -0.02, seg(9, q, 5));
      m.blade(p, (t) => 0.05 * leafy(t, 0.36), leaf, 1, [-Math.sin(a), 0, Math.cos(a)], 4);
    }
    rosette(m, [0, 0, 0], { n: 6, lean: 0.8, len: 0.2, wide: 0.036, sag: -0.1, cup: 0.8 }, leaf, r, q);
  },
  "aleoida/": (m, c, r, q) => {
    // Laminiae: pale windows between the veins, a slit pod with a crown.
    const leaf = (t: number, x: number): Paint => {
      const a = Math.abs(x);
      const row = (t * 5.2 - a * 0.55 + 9) % 1;
      const window = sstep(0.14, 0.26, a) * sstep(0.9, 0.76, a) * sstep(0.08, 0.2, row) * sstep(0.96, 0.84, row) * sstep(0.1, 0.18, t);
      return { c: mix(mix(c.dark, c.main, 0.35 + 0.4 * t), c.pale, window), ao: foot(t, 0.35), thin: 0.15, gloss: 0.4 };
    };
    rosette(m, [0, 0.01, 0], { n: 8, lean: 1.3, len: 0.6, wide: 0.13, sag: 0.08, cup: 0.4, belly: 0.55, across: 14 }, leaf, r, q);
    rosette(m, [0, 0.05, 0], { n: 6, lean: 0.98, len: 0.42, wide: 0.11, sag: 0, cup: 0.5, belly: 0.55, across: 14 }, leaf, r, q);
    m.lathe(seg(28, q, 8), seg(14, q, 7), (v, u) => [0.15 * Math.pow(Math.sin(Math.PI * clamp(0.14 + 0.82 * v, 0, 1)), 0.8) * (1 + 0.07 * Math.cos(u * TAU * 7)), 0.05 + v * 0.44], (v, u) => ({ c: mix(c.bloom, c.wood, sstep(0.72, 0.95, wave(u * 7 + 0.5)) * sstep(0.95, 0.55, v)), ao: foot(v, 0.5), gloss: 0.35 }));
    rosette(m, [0, 0.47, 0], { n: 9, lean: 0.7, len: 0.1, wide: 0.022, sag: -0.2 }, () => ({ c: c.dark }), r, q);
  },

  /* ---- Cactoida ---- */
  "cactoida/": (m, c, r, q) => {
    // Cortexum: fat pads with a net of pale veins, a red star on the outer ones.
    const s = (r() * 900) | 0;
    let id = 0;
    const pad = (at: V3, dir: V3, len: number, w: number): V3 => {
      const p = bend(at, dir, len, 0, seg(12, q, 6));
      const k = id++;
      m.tube(p, (t) => w * Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.82 * t, 0, 1)), 0.45), seg(16, q, 6), (t, u) => {
        const [e] = cells(u * 6, t * 4 + k * 7, s, 6);
        return { c: mix(mix(c.dark, c.main, 0.45 + 0.55 * t), c.pale, sstep(0.16, 0.04, e) * 0.85), ao: 0.7 + 0.3 * t, gloss: 0.25 };
      });
      return p[p.length - 1]!;
    };
    const star = (at: V3) => rosette(m, at, { n: 6, lean: 1.1, len: 0.05, wide: 0.012, sag: -0.2, least: 5 }, () => ({ c: c.bloom, glow: 0.06 }), r, q);
    let at: V3 = [0, -0.03, 0];
    for (let i = 0; i < 3; i++) at = pad(at, dirOf(r() * TAU, 0.16), 0.24, 0.105 - i * 0.01);
    star(at);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + r();
      let b: V3 = [0, span(r, 0.2, 0.5), 0];
      b = pad(b, dirOf(a, 1.05), 0.2, 0.066);
      b = pad(b, dirOf(a, 0.35), 0.21, 0.075);
      if (r() < 0.55) b = pad(b, dirOf(a, 0.12), 0.16, 0.06);
      star(b);
    }
  },
  "cactoida/lapis": (m, c, r, q) => {
    const s = (r() * 900) | 0;
    for (let i = 0, n = 3; i < n; i++) {
      const a = (i / n) * TAU + r();
      const d = i ? span(r, 0.36, 0.48) : 0;
      const R = i ? span(r, 0.1, 0.16) : 0.26;
      const at: V3 = [Math.cos(a) * d, 0, Math.sin(a) * d];
      const look = (u: number, v: number) => cells(u * 10, v * 5 + i * 7, s, 10);
      m.blob(add(at, [0, R * 0.42, 0]), [R, R * 0.62, R], seg(i ? 48 : 84, q, 14), (u, v) => {
        const [e, id] = look(u, v);
        return { c: mix(c.pale, mix(mix(c.dark, c.main, 0.35 + 0.65 * id), c.wood, 0.2), sstep(0.03, 0.14, e)), ao: (0.4 + 0.6 * sstep(0, 0.3, e)) * (0.6 + 0.4 * v), gloss: 0.4 };
      }, (u, v) => 0.9 + 0.14 * sstep(0, 0.35, look(u, v)[0]));
      for (let k = 0, b = many(i ? 9 : 20, q, 6); k < b; k++) {
        const an = k * 2.4;
        const o = Math.sqrt(k / b) * R * 0.72;
        const K = R * span(r, 0.16, 0.25);
        m.blob(add(at, [Math.cos(an) * o, R * (1.06 - 0.35 * (o / R) ** 2), Math.sin(an) * o]), [K, K, K], seg(8, q, 5), (_u, v) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.3), 0.3 + 0.7 * v), ao: 0.4 + 0.6 * v, gloss: 0.3 }));
      }
    }
  },
  "cactoida/pullulanta": (m, c, r, q) => {
    for (let i = 0, n = r() < 0.5 ? 1 : 2; i < n; i++) {
      const at: V3 = i ? [span(r, 0.16, 0.24), 0, 0.05] : [0, 0, 0];
      const h = i ? span(r, 0.45, 0.75) : span(r, 0.95, 1.15);
      const p = bend(add(at, [0, 0.12, 0]), dirOf(r() * TAU, 0.06), h, 0, 12);
      m.tube(p, (t) => 0.05 * (t > 0.99 ? 0.55 : 1) * (1 + 0.08 * wave(t * 9)), seg(14, q, 7), (t, u) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.35 * wave(u * 7)), 0.45 + 0.55 * wave(u * 7)), ao: foot(t), gloss: 0.2 }));
      m.blob(add(at, [0, 0.09, 0]), [0.13, 0.12, 0.13], seg(18, q, 8), (u, v) => ({ c: mix(dim(c.wood, 0.6), c.wood, wave(u * 9) * 0.6 + 0.4 * v), ao: 0.5 + 0.5 * v }), (u) => 1 + 0.05 * wave(u * 9));
      for (let k = 0, b = many(10, q, 5); k < b; k++) {
        const a = k * 2.4;
        const o = p[4 + ((k * 5) % 9)]!;
        m.blob(add(o, [Math.cos(a) * 0.055, 0, Math.sin(a) * 0.055]), [0.026, 0.036, 0.026], seg(7, q, 5), () => ({ c: c.bloom, gloss: 0.2 }));
      }
    }
  },
  "cactoida/peperatis": (m, c, r, q) => {
    for (let i = 0; i < 2; i++) {
      const a = r() * TAU;
      const h = i ? span(r, 0.16, 0.26) : span(r, 0.56, 0.7);
      const w = i ? 0.075 : 0.155;
      const p = bend(i ? [Math.cos(a) * 0.27, -0.02, Math.sin(a) * 0.27] : [0, -0.02, 0], dirOf(a, i ? 0.35 : 0.14), h, 0, 14);
      const fold = (t: number, u: number) => wave(u * 5 + t * 0.9 + 0.3 * Math.sin(t * 7));
      m.tube(p, (t, u) => (t > 0.99 ? 0.75 : 1) * w * (0.66 + 0.4 * t) * (0.9 + 0.2 * fold(t, u)), seg(34, q, 12), (t, u) => ({ c: mix(mix(c.dark, c.main, 0.3 + 0.7 * fold(t, u)), c.pale, sstep(0.8, 1, fold(t, u)) * 0.7), ao: foot(t) * (0.55 + 0.45 * fold(t, u)), gloss: 0.3 }));
      m.blob(add(p[14]!, [0, -w * 0.1, 0]), [w * 0.86, w * 0.78, w * 0.86], seg(20, q, 8), (u) => ({ c: mix(dim(c.bloom, 0.5), c.bloom, sstep(0.1, 0.5, wave(u * 9))), gloss: 0.3 }), (u) => 0.95 + 0.07 * wave(u * 9));
    }
  },
  "cactoida/vermis": (m, c, r, q) => {
    // A bundle of pale ropes that narrows to one stem, knobs in the gaps, a crown of them on top.
    const H = span(r, 1.0, 1.2);
    const knobs = (at: V3, R: number, n: number) => {
      for (let i = 0, k = many(n, q, 4); i < k; i++) {
        const y = 1 - (1.4 * (i + 0.5)) / k;
        const o = Math.sqrt(1 - y * y) * R;
        m.blob(add(at, [Math.cos(i * 2.4) * o, y * R, Math.sin(i * 2.4) * o]), [R * 0.32, R * 0.36, R * 0.32], seg(8, q, 5), (_u, v) => ({ c: mix(dim(c.bloom, 0.5), mix(c.bloom, c.pale, 0.35 * v), v), ao: 0.4 + 0.6 * v }));
      }
    };
    m.tube(bend([0, 0, 0], [0, 1, 0], H, 0, 8), (t) => 0.05 + 0.1 * (1 - t) ** 2, 8, () => ({ c: dim(c.dark, 0.6), ao: 0.35 }));
    for (let i = 0, n = many(15, q, 8); i < n; i++) {
      const a = (i / n) * TAU + r() * 0.25;
      const h = H * (i % 4 === 0 ? 0.97 : span(r, 0.28, 0.8));
      const twist = span(r, 0.1, 0.9);
      const p: V3[] = [];
      for (let k = 0; k <= 16; k++) {
        const y = (k / 16) * h;
        const d = 0.045 + 0.19 * Math.pow(1 - y / H, 1.5);
        p.push([Math.cos(a + (y / H) * twist) * d, y - 0.02, Math.sin(a + (y / H) * twist) * d]);
      }
      const s = r() * 9;
      m.tube(p, (t) => (t > 0.99 ? 0.6 : 1) * 0.034 * (1.15 - 0.3 * t) * (1 + 0.1 * Math.sin(t * 40 * h + s)), seg(9, q, 5), (t, u) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.8 * t), 0.35 + 0.65 * wave(u * 3 + s)), ao: 0.45 + 0.55 * t, gloss: 0.1 }));
    }
    for (let i = 0; i < 2; i++) {
      const a = r() * TAU;
      knobs([Math.cos(a) * 0.12, H * span(r, 0.35, 0.65), Math.sin(a) * 0.12], 0.055, 14);
    }
    knobs([0, H + 0.02, 0], 0.075, 24);
  },

  /* ---- Clypeus ---- */
  "clypeus/": (m, c, r, q) => {
    // Lacrimam: a shell like a drop, open to the front, its rim fringed and its tip curled; a flower inside, a dark leaf
    // at the foot.
    const side = r() < 0.5 ? 1 : -1;
    const line = (v: number): V3 => [side * (0.05 * Math.sin(v * Math.PI) - 0.2 * Math.max(0, v - 0.72) * 3 * (v - 0.55)), 0.2 + 0.84 * v - 0.1 * v ** 6, 0.03 - 0.1 * v ** 3];
    const wide = (v: number) => 0.27 * Math.pow(Math.sin(Math.PI * Math.pow(clamp(0.06 + 0.94 * v, 0, 1), 0.72)), 0.8) + 0.006;
    for (const lining of [false, true])
      m.grid(
        seg(30, q, 9),
        seg(26, q, 9),
        (u, v) => {
          const a = Math.PI / 2 + (u - 0.5) * 3.7;
          const w = wide(v) * (lining ? 0.92 : 1);
          const o = line(v);
          return [o[0] + Math.cos(a) * w, o[1], o[2] + Math.sin(a) * w * 0.8];
        },
        (u, v) => {
          const edge = Math.abs(u - 0.5) * 2;
          if (!lining) return { c: mix(c.dark, c.wood, 0.4 * wave(v * 9) * wave(u * 14)), gloss: 0.35, ao: foot(v, 0.5) };
          return { c: mix(mix(c.pale, c.main, sstep(0.25, 0.9, edge) * 0.8 + 0.25 * wave(u * 7)), c.bloom, 0.3 * sstep(0.45, 0, v)), glow: 0.05, gloss: 0.5, ao: 0.75 + 0.25 * edge };
        },
      );
    for (const k of [-1, 1]) {
      const rim = Array.from({ length: seg(26, q, 10) + 1 }, (_, i): V3 => {
        const v = i / seg(26, q, 10);
        const a = Math.PI / 2 + k * 1.85;
        const o = line(v);
        return [o[0] + Math.cos(a) * wide(v), o[1], o[2] + Math.sin(a) * wide(v) * 0.8];
      });
      m.tube(rim, (t, u) => 0.02 * (1.1 - 0.5 * t) * (0.75 + 0.5 * wave(t * 22 + u)), 6, (t) => ({ c: mix(c.dark, c.main, 0.35 * wave(t * 22)), gloss: 0.3 }));
    }
    const tip = line(1);
    m.tube(Array.from({ length: 9 }, (_, i): V3 => [tip[0] - side * 0.05 * Math.sin(i * 0.6), tip[1] + 0.05 * (1 - Math.cos(i * 0.6)), tip[2]]), (t) => 0.02 * (1.1 - t), 6, () => ({ c: c.dark, gloss: 0.3 }));
    m.tube(bend([0, -0.02, 0.05], [0, 1, 0], 0.3, 0, 5), (t) => lerp(0.11, 0.06, t), seg(9, q, 6), (t) => ({ c: mix(c.dark, c.main, 0.2), ao: foot(t) }));
    m.tube(bend([0, 0.24, 0], [0, 1, -0.35], 0.22, 0, 8), (t) => 0.035 + 0.07 * t ** 5, seg(14, q, 7), (t) => ({ c: mix(c.pale, c.bloom, sstep(0.2, 0.9, t)), glow: 0.1, thin: 0.3 }));
    m.blade(bend([-0.24 * side, 0.02, 0.02], [side, 0.05, -0.35], 0.52, 0.03, 7), (t) => 0.1 * leafy(t, 0.45), (t) => ({ c: mix(c.dark, [96, 26, 30], 0.7), ao: foot(t, 0.6), gloss: 0.4 }), 0.6);
  },
  "clypeus/margaritus": (m, c, r, q) => {
    // A half open ball like a mussel, metal outside, small bodies inside.
    const turn = r() * 1.6 - 0.8;
    for (const k of [1, 0.93])
      m.grid(
        seg(36, q, 12),
        seg(18, q, 8),
        (u, v) => {
          const a = turn + Math.PI + (u - 0.5) * 4.7;
          const la = (v * 0.98 - 0.42) * Math.PI * 0.94;
          const R = 0.36 * k * (1 + 0.012 * wave(u * 22) + (v > 0.9 ? 0.12 * (v - 0.9) * 10 : 0));
          return [Math.sin(a) * Math.cos(la) * R, 0.28 + Math.sin(la) * R, -Math.cos(a) * Math.cos(la) * R];
        },
        (u, v) => (k === 1 ? { c: mix(c.dark, mix(c.main, c.pale, 0.6 * wave(u * 3 + v)), 0.45 + 0.35 * wave(u * 22) + 0.2 * v), ao: foot(v, 0.45), gloss: 1 } : { c: mix(c.dark, c.pale, 0.25 + 0.3 * v), ao: 0.6, gloss: 0.7 }),
      );
    for (let i = 0; i < 3; i++) m.lathe(seg(10, q, 6), 6, (v) => [0.06 * Math.pow(Math.sin(Math.PI * clamp(0.2 + 0.75 * v, 0, 1)), 0.6) * (1 - i * 0.15), v * (0.32 - i * 0.07)], (v) => ({ c: mix(c.wood, c.pale, v), ao: 0.5 + 0.4 * v }), [Math.cos(i * 2.1) * 0.08, 0, Math.sin(i * 2.1) * 0.08]);
  },
  "clypeus/speculumi": (m, c, r, q) => {
    // A curved shield like oiled steel with a knobbed rim, and a dark spiky rosette beside it.
    const side = r() < 0.5 ? 1 : -1;
    const turn = (r() - 0.5) * 0.5;
    const s = (r() * 900) | 0;
    m.grid(
      seg(24, q, 8),
      seg(26, q, 8),
      (u, v) => {
        const x = (u - 0.5) * 2;
        const w = 0.23 * Math.pow(Math.sin(Math.PI * clamp(0.14 + 0.855 * v, 0, 1)), 0.42) * (1.1 - 0.35 * v) * (1 + 0.05 * Math.sin(v * 17 + s) * Math.abs(x));
        const bulge = -0.16 * (1 - x * x) + 0.3 * (v - 0.35) ** 2;
        const px = side * 0.14 + x * w - side * 0.16 * v * v;
        return [px * Math.cos(turn) + bulge * Math.sin(turn), v * 0.9 - 0.02, px * Math.sin(turn) + bulge * Math.cos(turn)];
      },
      (u, v) => ({ c: mix(mix(c.main, c.pale, sstep(0.4, 0.62, fbm(u * 3 + 4, v * 5, s, 3))), c.dark, 0.85 * sstep(0.36, 0.47, Math.abs(u - 0.5)) + 0.4 * sstep(0.25, 0, v)), ao: foot(v, 0.55), gloss: 1 }),
    );
    for (let i = 0, n = many(34, q, 12); i < n; i++) m.blade(bend([-side * 0.2, 0, -0.04], dirOf(r() * TAU, Math.pow(r(), 0.7) * 1.3), span(r, 0.24, 0.46), -0.08, 4), (t) => 0.034 * leafy(t, 0.3), (t) => ({ c: mix(c.dark, c.wood, 0.2 + 0.7 * t), ao: 0.35 + 0.65 * t }), 0.7);
  },

  /* ---- Concha ---- */
  "concha/": (m, c, r, q) => {
    // Labiata: a cream ball full of holes, split at the front, with folded growth out of the split.
    const R = 0.28;
    const s = (r() * 900) | 0;
    const holes = (u: number, v: number) => sstep(0.4, 0.58, cells(u * 15, v * 7.5, s, 15)[0]) * sstep(0.02, 0.12, v) * sstep(0.98, 0.9, v);
    const split = (u: number, v: number) => sstep(0.055, 0.02, Math.abs(u - 0.75 + 0.02 * Math.sin(v * 9))) * sstep(0.1, 0.25, v);
    m.blob([0, R * 0.86, 0], [R, R * 0.95, R], seg(100, q, 16), (u, v) => ({ c: mix(mix(c.wood, c.pale, 0.6), dim(c.dark, 0.7), Math.max(0.9 * holes(u, v), split(u, v))), ao: foot(v, 0.45), gloss: 0.1 }), (u, v) => 1 - 0.05 * holes(u, v) - 0.14 * split(u, v));
    const tall = span(r, 0.16, 0.4);
    for (let i = 0, n = many(8, q, 5); i < n; i++) {
      const y = R * lerp(0.7, 1.55, i / n);
      const p = bend([span(r, -0.02, 0.02), y, -R * lerp(0.92, 0.35, i / n)], [span(r, -0.12, 0.12), 1, -0.25 + 0.3 * (i / n)], span(r, 0.6, 1) * tall + 0.12, 0, 9).map((v, k): V3 => [v[0] + 0.02 * Math.sin(k * 1.1 + i * 2), v[1], v[2]]);
      m.blade(p, (t) => 0.045 * leafy(t, 0.5), (t, x) => ({ c: mix(mix(c.dark, c.main, 0.2 + 0.4 * wave(x * 2)), c.pale, sstep(0.6, 1, t) * 0.85), gloss: 0.3 }), 0.9, [1, 0, 0.3], 4);
    }
  },
  "concha/renibus": (m, c, r, q) => {
    for (const k of [-1, 1])
      m.blob([k * 0.15, 0.14, 0], [0.175, 0.14, 0.15], seg(28, q, 9), (u, v) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.25 * rough(u, v, 2, 3, 5)), 0.15 + 0.85 * v), ao: foot(v, 0.4), gloss: 0.6 }), (u, v) => 1 + 0.3 * Math.max(0, k * Math.cos(u * TAU)) * v * Math.sin(v * Math.PI));
    const top: V3 = [0, 0.47, 0];
    m.tube(bend([0, 0.18, 0], [0, 1, 0], 0.29, 0, 5), (t) => 0.02 * (1 + 0.8 * sstep(0.6, 1, t)), seg(8, q, 5), (t) => ({ c: mix(c.dark, c.glow, sstep(0.4, 1, t)) }));
    for (let i = 0, n = many(30, q, 12); i < n; i++) {
      const p = bend(top, dirOf(i * 2.4, Math.acos(1 - 1.55 * ((i + 0.5) / n))), span(r, 0.17, 0.27), -0.04, 4);
      m.tube(p, (t) => 0.0075 + (t > 0.7 ? 0.006 : 0), 5, (t) => ({ c: mix(dim(c.glow, 0.8), c.glow, t), glow: 0.12 + 0.3 * t }));
    }
  },
  "concha/biconcavis": (m, c, r, q) => {
    const split = (u: number, v: number) => sstep(0.07, 0.02, Math.abs((u % 0.5) - 0.25)) * sstep(0.4, 0.75, v);
    m.blob([0, 0.24, 0], [0.22, 0.26, 0.22], seg(84, q, 14), (u, v) => {
      const net = Math.max(sstep(0.72, 1, wave(u * 14)), sstep(0.72, 1, wave(v * 9 + 0.12 * Math.sin(u * TAU * 7))));
      return { c: mix(mix(c.dark, c.main, 0.4 + 0.6 * v), c.pale, Math.max(net * 0.4, split(u, v) * 0.5)), ao: foot(v, 0.45) * (1 - 0.6 * split(u, v)), gloss: 0.35 };
    }, (u, v) => 1 - 0.3 * split(u, v));
    const p = bend([0, 0.4, 0], dirOf(r() * TAU, 0.12), 0.72, 0.05, 10);
    m.tube(p, (t) => 0.014 * (1.3 - t * 0.6), 5, () => ({ c: c.dark }));
    for (let i = 0, n = many(20, q, 8); i < n; i++) {
      const at = p[2 + (i % 9)]!;
      const a = i * 2.4;
      const R = span(r, 0.02, 0.03);
      const mid = add(at, [Math.cos(a) * (R + 0.015), 0, Math.sin(a) * (R + 0.015)]);
      m.tube(Array.from({ length: 11 }, (_, k): V3 => [mid[0] + Math.cos(a) * Math.cos((k / 10) * TAU) * R, mid[1] + Math.sin((k / 10) * TAU) * R, mid[2] + Math.sin(a) * Math.cos((k / 10) * TAU) * R]), () => 0.01, 5, () => ({ c: c.bloom, gloss: 0.3 }));
    }
  },
  "concha/aureolas": (m, c, r, q) => {
    const split = (u: number, v: number) => sstep(0.05, 0.015, Math.abs((u % 0.5) - 0.25)) * sstep(0.12, 0.35, v);
    const rib = (u: number, v: number) => wave(u * 14 + 0.3 * Math.sin(v * 9));
    m.blob([0, 0.2, 0], [0.24, 0.21, 0.21], seg(56, q, 12), (u, v) => ({ c: mix(mix(c.dark, c.main, 0.3 + 0.7 * rib(u, v)), dim(c.dark, 0.5), split(u, v)), ao: foot(v, 0.45) * (0.6 + 0.4 * rib(u, v)), gloss: 0.3 }), (u, v) => 1 + 0.04 * rib(u, v) - 0.22 * split(u, v));
    stalks(m, { n: 3, lean: [0.03, 0.3], len: [0.42, 0.78], w: 0.008, from: 0.33 }, c.pale, r, q, (p) => {
      for (const [k, R] of [[4, 0.05], [5, 0.075], [7, 0.1]] as const) {
        const at = p[k]!;
        m.tube(Array.from({ length: 15 }, (_, i): V3 => [at[0] + Math.cos((i / 14) * TAU) * R + R * 0.6, at[1] + 0.02 * Math.sin((i / 7) * TAU), at[2] + Math.sin((i / 14) * TAU) * R * 0.8]), () => 0.0065 / (0.5 + 0.5 * q), 4, () => ({ c: c.pale, glow: 0.05 }));
      }
    });
  },

  /* ---- Electricae ---- */
  "electricae/": (m, c, r, q) => {
    // Radialem: a netted trunk on a rocky foot, long feathers in a few whorls, their tips alight.
    const H = span(r, 0.72, 0.92);
    const s = (r() * 900) | 0;
    m.blob([0, 0.02, 0], [0.26, 0.13, 0.24], seg(16, q, 8), (_u, v) => ({ c: mix(dim(c.soil, 0.6), c.soil, v) }), (u, v) => 0.7 + 0.65 * fbm(Math.cos(u * TAU) * 2 + 5, Math.sin(u * TAU) * 2 + 5 + v * 2, s, 3));
    m.tube(bend([0, 0.04, 0], [0, 1, 0], H, 0, seg(30, q, 12)), (t) => lerp(0.075, 0.05, t) * (1 + 0.16 * wave(t * 3.5)), seg(28, q, 8), (t, u) => {
      const net = sstep(0.72, 0.95, Math.max(wave(u * 4 + t * 5), wave(u * 4 - t * 5)));
      return { c: mix(mix(c.dark, c.wood, 0.4), c.main, net), glow: 0.25 * net, ao: foot(t), gloss: 0.7 };
    });
    for (let k = 0; k < 3; k++) {
      const n = many(k === 1 ? 4 : 5, q, 4);
      for (let i = 0; i < n; i++) {
        const a = ((i + k * 0.5 + r() * 0.35) / n) * TAU;
        const lean = [1.5, 1.35, 0.85][k]! * span(r, 0.9, 1.08);
        m.blade(bend([0, H * [0.36, 0.66, 1.02][k]!, 0], dirOf(a, lean), [0.42, 0.34, 0.52][k]! * span(r, 0.8, 1.1), -0.06, 8), (t) => 0.042 * Math.pow(Math.sin(Math.PI * clamp(0.12 + 0.82 * t, 0, 1)), 0.5), (t, x) => ({ c: mix(mix(c.dark, c.pale, 0.45 * (1 - Math.abs(x))), c.main, sstep(0.25, 0.7, Math.max(t, Math.abs(x)))), glow: 0.04 + 0.5 * sstep(0.45, 1, t) * (0.4 + 0.6 * Math.abs(x)), thin: 0.3, gloss: 0.7 }), 0.6, [-Math.sin(a), 0, Math.cos(a)], 4);
      }
    }
  },
  "electricae/pluma": (m, c, r, q) => {
    // Thick arms that bow out of a dark trunk and meet again at the top, a fringe of light along each.
    const s = (r() * 900) | 0;
    m.blob([0, 0, 0], [0.27, 0.13, 0.25], seg(18, q, 8), (_u, v) => ({ c: mix(dim(c.soil, 0.6), c.soil, v) }), (u, v) => 0.7 + 0.6 * rough(u, v, 1.4, 2, s));
    m.lathe(seg(30, q, 9), seg(16, q, 7), (v, u) => [(0.17 - 0.05 * Math.sin(v * Math.PI * 0.9)) * (1 + 0.07 * wave(u * 9)), v * 0.5], (v, u) => ({ c: mix(c.dark, c.main, 0.12 + 0.35 * wave(u * 9) * wave(v * 4)), glow: 0.02, ao: foot(v), gloss: 0.6 }));
    const turn = r() * TAU;
    const H = span(r, 0.62, 0.78);
    for (let i = 0; i < 5; i++) {
      const a = turn + (i / 5) * TAU;
      const p = Array.from({ length: seg(22, q, 10) + 1 }, (_, k): V3 => {
        const t = k / seg(22, q, 10);
        const d = 0.05 + 0.17 * Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.88 * t, 0, 1)), 0.7);
        return [Math.cos(a) * d, 0.44 + H * t, Math.sin(a) * d];
      });
      m.tube(p, (t) => 0.036 * (1.1 - 0.3 * t), seg(9, q, 5), (t) => ({ c: mix(c.dark, c.main, 0.25 + 0.3 * wave(t * 9)), glow: 0.04, gloss: 0.7 }));
      for (let k = 0, n = many(24, q, 9); k < n; k++) {
        const at = p[Math.min(p.length - 1, Math.round((0.05 + (0.95 * k) / n) * (p.length - 1)))]!;
        const w = a + (k % 2 ? 0.75 : -0.75);
        m.blade(bend(add(at, [Math.cos(w) * 0.025, 0, Math.sin(w) * 0.025]), [Math.cos(w), 0.35, Math.sin(w)], span(r, 0.05, 0.08), 0, 2), (t) => 0.007 * (1.3 - t), () => ({ c: c.glow, glow: 0.75 }), 0, [0, 1, 0], 1);
      }
    }
  },

  /* ---- Fonticulua ---- */
  "fonticulua/campestris": (m, c, r, q) => {
    // A thick pale trunk with veins, large glossy leaves on short arms.
    const H = span(r, 0.4, 0.52);
    const lean = dirOf(r() * TAU, 0.2);
    const trunk = bend([0, -0.02, 0], lean, H, -0.1, 12);
    m.tube(trunk, (t) => lerp(0.13, 0.06, Math.pow(t, 0.7)), seg(16, q, 7), (t, u) => ({ c: mix(c.wood, c.dark, 0.7 * sstep(0.72, 0.95, wave(u * 5 + t * 1.6))), ao: foot(t), gloss: 0.3 }));
    for (let i = 0, n = many(8, q, 5); i < n; i++) {
      const a = i * 2.4 + r() * 0.5;
      const from = trunk[Math.min(12, 5 + i)]!;
      const p = bend(from, dirOf(a, i > 5 ? 0.35 : 0.95), span(r, 0.12, 0.26), -0.45, 5);
      m.tube(p, (t) => lerp(0.032, 0.022, t), 6, () => ({ c: mix(c.wood, c.main, 0.4), gloss: 0.4 }));
      const R = span(r, 0.12, 0.21);
      const w = r() * TAU;
      m.lathe(seg(24, q, 10), 6, (v, u) => [R * Math.sqrt(v) * (1 + 0.3 * Math.cos(u * TAU - a)), 0.05 * v * v + 0.05 * v * Math.cos(u * TAU * 2 + w)], (v, u) => ({ c: mix(mix(c.dark, c.main, 0.5 + 0.5 * v), c.pale, 0.3 * wave(u * 9) * (1 - v)), thin: 0.2, gloss: 0.9 }), p[5]!);
    }
  },
  "fonticulua/fluctus": (m, c, r, q) => {
    // A thick rough trunk that forks, fat pods all over its arms, spikes at the tips.
    const s = (r() * 900) | 0;
    const bark = (t: number, u: number): Paint => ({ c: mix(dim(c.wood, 0.55), c.wood, fbm(u * 8, t * 9, s, 3)), ao: foot(t) });
    m.tube(bend([0, -0.02, 0], [0.05, 1, 0], 0.62, 0, 10), (t, u) => lerp(0.15, 0.09, Math.pow(t, 0.5)) * (0.85 + 0.3 * fbm(u * 6, t * 5, s, 2)), seg(16, q, 7), bark);
    for (let i = 0, n = 5; i < n; i++) {
      const a = (i / n) * TAU + r() * 0.5;
      const p = bend([0.03, span(r, 0.42, 0.6), 0], dirOf(a, i ? 0.62 : 0.05), i ? span(r, 0.26, 0.38) : 0.45, -0.4, 7);
      m.tube(p, (t) => lerp(0.066, 0.04, t), seg(8, q, 6), bark);
      for (let k = 0, b = many(14, q, 7); k < b; k++) {
        const at = p[1 + (k % 6)]!;
        const w = k * 2.4;
        m.blob(add(at, [Math.cos(w) * 0.065, 0.01, Math.sin(w) * 0.065]), [0.03, 0.046, 0.03], seg(8, q, 5), (_u, v) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.35 * v), 0.4 + 0.6 * v), gloss: 0.6, thin: 0.2 }));
      }
      rosette(m, p[7]!, { n: 9, lean: 0.8, len: 0.13, wide: 0.009, sag: -0.1 }, (t) => ({ c: mix(c.main, c.pale, t), thin: 0.3 }), r, q);
    }
  },
  "fonticulua/segmentatus": (m, c, r, q) => {
    // A dense cone of ruffles with pale edges.
    m.lathe(seg(18, q, 8), 6, (v) => [0.3 * (1 - v * 0.85), v * 0.6], () => ({ c: c.dark, ao: 0.35 }));
    const rows = 11;
    for (let k = 0; k < rows; k++) {
      const f = k / (rows - 1);
      const R = lerp(0.37, 0.1, Math.pow(f, 0.85));
      const w = r() * 9;
      const waves = Math.round(lerp(15, 6, f));
      m.lathe(seg(waves * 8, q, waves * 3), 4, (v, u) => {
        const ruffle = Math.sin(u * TAU * waves + w + Math.sin(u * TAU * 3 + w));
        return [R * (0.45 + 0.55 * v) * (1 + 0.16 * v * ruffle), 0.02 + f * 0.6 + 0.1 * v + 0.035 * v * Math.sin(u * TAU * waves * 1.5 + w)];
      }, (v) => ({ c: mix(mix(c.dark, c.main, 0.3 + 0.7 * v), c.pale, sstep(0.8, 1, v) * 0.9), ao: 0.35 + 0.65 * v, thin: 0.25 }));
    }
  },
  "fonticulua/upupam": (m, c, r, q) => {
    // Bowls and discs of all sizes on thin dark stems, close together.
    for (let i = 0, n = many(8, q, 4); i < n; i++) {
      const a = i * 2.4 + r();
      const d = 0.34 * Math.sqrt(i / n);
      const h = (i ? span(r, 0.2, 0.62) : span(r, 0.7, 0.86)) * 1.05;
      const p = bend([Math.cos(a) * d, 0, Math.sin(a) * d], dirOf(a, 0.16), h, -0.05, 12);
      m.tube(p, (t) => 0.026 * (1.4 - 0.6 * t), 6, (t) => ({ c: c.dark, ao: foot(t) }));
      const discs = Math.max(2, Math.round(h / 0.11));
      for (let k = 1; k <= discs; k++) {
        const at = p[Math.min(12, Math.round((k / discs) * 12))]!;
        const R = span(r, 0.05, 0.12) * (k === discs ? 1.5 : 1);
        const bowl = span(r, 0.1, 0.45);
        m.lathe(seg(22, q, 8), 6, (v) => (v < 0.5 ? [R * Math.sin(v * Math.PI), R * bowl * (v * 2) ** 2] : [R * Math.sin(v * Math.PI), R * bowl * (2 - v * 2) ** 2 + 0.016]), (v) => ({ c: mix(mix(c.dark, c.main, sstep(0, 0.25, v)), c.pale, 0.4 * sstep(0.1, 0.4, v) + 0.6 * sstep(0.5, 0.7, v)), ao: 0.7 + 0.3 * sstep(0, 0.4, v), gloss: 0.5 }), add(at, [0.03 * Math.cos(k * 2.3), 0, 0.03 * Math.sin(k * 2.3)]));
      }
    }
  },
  "fonticulua/digitos": (m, c, r, q) => {
    // A few thick arms set with scales, out of a rock.
    const s = (r() * 900) | 0;
    m.blob([0, 0, 0], [0.27, 0.2, 0.25], seg(18, q, 8), (_u, v) => ({ c: mix(dim(c.soil, 0.6), c.soil, v) }), (u, v) => 0.65 + 0.7 * fbm(Math.cos(u * TAU) * 2 + 5, Math.sin(u * TAU) * 2 + 5 + v * 2, s, 3));
    for (let i = 0, n = many(5, q, 4); i < n; i++) {
      const a = (i / n) * TAU + r() * 0.7;
      const p = bend([Math.cos(a) * 0.06, 0.1, Math.sin(a) * 0.06], dirOf(a, span(r, 0.18, 0.68)), span(r, 0.4, 0.62), -0.45, seg(20, q, 8));
      const w = span(r, 0.05, 0.065);
      m.tube(p, (t) => w * (t > 0.99 ? 0.3 : 1.05 - 0.45 * t * t), seg(10, q, 6), (t, u) => ({ c: mix(c.dark, c.main, 0.3 + 0.5 * wave(u * 4 + t * 7)), ao: foot(t), gloss: 0.3 }));
      for (let k = 0, b = many(44, q, 14); k < b; k++) {
        const t = 0.08 + 0.92 * (k / b);
        const at = p[Math.min(p.length - 1, Math.round(t * (p.length - 1)))]!;
        const w2 = k * 2.4;
        const o = w * (1.02 - 0.45 * t * t);
        m.blade(bend(add(at, [Math.cos(w2) * o * 0.8, 0, Math.sin(w2) * o * 0.8]), [Math.cos(w2), 0.75, Math.sin(w2)], 0.075, -0.3, 2), (v) => 0.026 * (1.05 - v), (v) => ({ c: mix(c.main, c.pale, v * 0.5), gloss: 0.4 }), 0.5, undefined, 1);
      }
    }
  },
  "fonticulua/": (m, c, r, q) => {
    // Lapida: a twisted foot and a few sails like flames, one much the largest.
    m.tube(bend([0, -0.02, 0], [0.1, 1, 0], 0.32, 0, 12), (t, u) => lerp(0.12, 0.05, Math.pow(t, 0.6)) * (1 + 0.22 * wave(u * 3 + t * 1.5)), seg(16, q, 7), (t, u) => ({ c: mix(dim(c.wood, 0.7), c.wood, wave(u * 3 + t * 1.5)), ao: foot(t), gloss: 0.3 }));
    const turn = r() * TAU;
    for (let i = 0, n = 5; i < n; i++) {
      const a = turn + (i / n) * TAU + r() * 0.5;
      const big = i === 0 ? 1 : span(r, 0.45, 0.75);
      const p: V3[] = [];
      for (let k = 0; k <= 14; k++) {
        const t = k / 14;
        const w = a + t * 0.9;
        const d = 0.03 + 0.2 * big * Math.sin(Math.PI * Math.min(1, t * 1.15)) + (i ? 0.34 : 0.12) * t ** 2.4;
        p.push([0.03 + Math.cos(w) * d, 0.24 + t * 0.84 * big, Math.sin(w) * d]);
      }
      m.blade(p, (t) => 0.12 * big * leafy(t, 0.34), (t, x) => ({ c: mix(mix(c.dark, c.main, 0.45 + 0.55 * t), c.pale, 0.55 * sstep(0.5, 1, Math.abs(x)) + 0.2 * wave(x * 3)), thin: 0.35, gloss: 0.5 }), 0.9, [-Math.sin(a + 0.8), 0, Math.cos(a + 0.8)], 6);
    }
  },

  /* ---- Frutexa ---- */
  "frutexa/flammasis": (m, c, r, q) => {
    // Two arms along the ground, a comb of upright blades on each.
    m.tube(bend([0, -0.01, 0], [0, 1, 0], 0.16, 0, 3), () => 0.018, 5, (t) => ({ c: c.wood, ao: foot(t) }));
    const turn = (r() - 0.5) * 0.7;
    for (let i = 0; i < 3; i++) {
      const a = turn + (i === 2 ? 1.4 : i * Math.PI) + (r() - 0.5) * 0.3;
      const len = i === 2 ? 0.34 : span(r, 0.55, 0.82);
      const n = many(17, q, 9);
      const p = bend([0, 0.13, 0], dirOf(a, 1.25), len, 0.18, n);
      m.tube(p, (t) => 0.014 * (1.2 - t), 4, () => ({ c: c.wood }));
      for (let k = 2; k <= n; k++) {
        const h = (i === 2 ? 0.24 : 0.46) * Math.pow(Math.sin(Math.PI * clamp(0.12 + (k / n) * 0.78, 0, 1)), 0.7) * span(r, 0.9, 1.06);
        m.blade(bend(p[k]!, [Math.cos(a) * 0.12, 1, Math.sin(a) * 0.12], h, 0, 3), (t) => (0.0115 / (0.6 + 0.4 * q)) * leafy(t, 0.55, 0.5), (t) => ({ c: mix(c.wood, mix(c.dark, c.main, t), sstep(0, 0.25, t)), thin: 0.35 }), 0.2, [Math.cos(a), 0, Math.sin(a)], 1);
      }
    }
  },
  "frutexa/flabellum": (m, c, r, q) => {
    // Fans of narrow blades, thin stalks with an open flower above them.
    for (let f = 0; f < 4; f++) {
      const a = (f / 4) * TAU + r();
      const lean0 = span(r, 0.1, 0.5);
      for (let i = 0, n = many(42, q, 12); i < n; i++) {
        const k = i / (n - 1) - 0.5;
        const dir = dirOf(a, lean0);
        const len = span(r, 0.34, 0.52) * (1 - 0.3 * Math.abs(k));
        const col = mix(c.dark, c.main, r());
        m.blade(bend([Math.cos(a) * 0.05, 0.02, Math.sin(a) * 0.05], [dir[0] - Math.sin(a) * k * 2.8 + (r() - 0.5) * 0.5, dir[1], dir[2] + Math.cos(a) * k * 2.8 + (r() - 0.5) * 0.5], len, 0.42 * Math.abs(k) + 0.08, 6), (t) => (0.0095 / (0.4 + 0.6 * q)) * (0.55 + 0.6 * t) * Math.sqrt(1 - t ** 8), (t) => ({ c: mix(dim(col, 0.5), mix(col, c.pale, 0.25), t), ao: foot(t, 0.3), thin: 0.3 }), 0.4, undefined, 1);
      }
    }
    stalks(m, { n: 4, lean: [0.03, 0.4], len: [0.55, 0.78], w: 0.005 }, c.wood, r, q, (p) => rosette(m, p[7]!, { n: 7, lean: 1.0, len: 0.055, wide: 0.009, sag: -0.2 }, () => ({ c: mix(c.wood, c.bloom, 0.35) }), r, q));
  },
  "frutexa/metallicum": (m, c, r, q) => {
    bush(m, { twigs: 15, h: 0.8, lean: [0.03, 0.42], leaves: 24, leaf: 0.06, wide: 0.024, off: 0.85, forks: 1 }, c, r, q);
    bush(m, { twigs: 15, h: 0.46, lean: [0.6, 1.3], leaves: 16, leaf: 0.062, wide: 0.026, off: 0.85, sag: 0.05, forks: 1 }, c, r, q);
  },
  "frutexa/fera": (m, c, r, q) => bush(m, { twigs: 34, h: 0.58, lean: [0.35, 1.4], leaves: 26, leaf: 0.07, wide: 0.0095, off: 0.5, sag: 0.02, forks: 2 }, c, r, q),
  "frutexa/collum": (m, c, r, q) => {
    bush(m, { twigs: 26, h: 0.5, lean: [0.35, 1.3], leaves: 24, leaf: 0.07, wide: 0.0095, off: 0.5, forks: 1 }, c, r, q);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + r();
      const p = bend([Math.cos(a) * 0.07, 0, Math.sin(a) * 0.07], dirOf(a, 0.12), span(r, 0.42, 0.68), 0, 12);
      m.tube(p, (t) => 0.034 * (1 - 0.2 * t), 6, (t) => ({ c: dim(c.wood, 0.6), ao: foot(t) }));
      // Knobs all the way up, like a pine cone.
      for (let k = 0, n = many(44, q, 12); k < n; k++) {
        const at = p[Math.min(12, 1 + Math.floor((k / n) * 12))]!;
        m.blob(add(at, [Math.cos(k * 2.4) * 0.034, 0, Math.sin(k * 2.4) * 0.034]), [0.019, 0.022, 0.019], seg(7, q, 5), (_u, v) => ({ c: mix(dim(c.wood, 0.5), mix(c.wood, c.main, 0.4), v), ao: 0.4 + 0.6 * v }));
      }
    }
  },
  "frutexa/sponsae": (m, c, r, q) => {
    bush(m, { twigs: 30, h: 0.62, lean: [0.04, 0.8], leaves: 15, leaf: 0.12, wide: 0.0155, off: 0.38, twig: 0.01, forks: 1 }, c, r, q, (p, i) => {
      if (i % 9 === 0) rosette(m, p[6]!, { n: 10, lean: 0.9, len: 0.075, wide: 0.016, sag: -0.1 }, (t) => ({ c: mix(c.bloom, [250, 246, 228], t), thin: 0.4 }), r, q);
    });
  },
  "frutexa/": (m, c, r, q) => bush(m, { twigs: 30, h: 0.72, lean: [0.03, 0.85], leaves: 32, leaf: 0.065, wide: 0.0085, off: 0.45, sag: -0.2, forks: 2 }, c, r, q),

  /* ---- Fumerola ---- */
  "fumerola/aquatis": fumarole(0.2, 0.92, 26, 0.28, (m, at, a, c, r, q) => {
    // A cup of folds, bright at its rim.
    const R = span(r, 0.045, 0.085);
    const w = r() * 9;
    m.lathe(seg(26, q, 9), 4, (v, u) => [R * (0.3 + 0.7 * v) * (1 + 0.34 * v * Math.sin(u * TAU * 3 + w)), R * 1.1 * v + 0.012 * v * Math.sin(u * TAU * 5 + w)], (v) => ({ c: mix(mix(c.dark, c.main, 0.3 + 0.7 * v), c.pale, sstep(0.75, 1, v)), glow: 0.04 + 0.1 * sstep(0.8, 1, v), thin: 0.25, ao: 0.4 + 0.6 * v }), add(at, [Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03]));
  }),
  "fumerola/extremus": fumarole(0.38, 0.68, 13, 0.55, (m, at, a, c, r) => {
    for (let k = 0; k < 2; k++) {
      const p = bend(at, dirOf(a + (k - 0.5) * 0.7, span(r, 0.2, 0.7)), span(r, 0.13, 0.21), -0.2, 5);
      m.tube(p, (t) => 0.007 * (1.3 - t), 4, () => ({ c: c.main, glow: 0.3 }));
      for (let j = 2; j <= 5; j++) for (const s of [-1, 1]) m.blade(bend(p[j]!, dirOf(a + s * 1.2, 0.8), 0.04, -0.2, 2), (t) => 0.008 * (1.2 - t), () => ({ c: mix(c.main, c.pale, 0.4), glow: 0.4 }), 0, undefined, 1);
    }
  }),
  "fumerola/nitris": fumarole(0.3, 0.8, 15, 0.42, (m, at, a, c, r, q) => {
    const p = bend(at, dirOf(a, span(r, 0.25, 0.9)), span(r, 0.14, 0.24), -0.3, seg(20, q, 7));
    m.tube(p, (t) => (t > 0.99 ? 0.25 : 1) * (0.011 + 0.023 * sstep(0.25, 0.7, t)), seg(15, q, 6), (t, u) => ({ c: mix(mix(c.dark, c.main, 0.4 + 0.6 * t), c.bloom, sstep(0.3, 0.45, t) * sstep(0.45, 0.7, wave(u * 3 + Math.round(t * 5) * 0.5) * wave(t * 5))), glow: 0.03, gloss: 0.3 }));
  }),
  "fumerola/": fumarole(0.38, 0.78, 12, 0.45, (m, at, a, c, r, q) => {
    // Carbosis: tubes that end in a pale flared mouth.
    const p = bend(at, dirOf(a, span(r, 0.35, 0.85)), span(r, 0.13, 0.26), -0.5, 9);
    m.tube(p, (t) => 0.013 + 0.026 * Math.pow(t, 9) + 0.003 * Math.sin(t * 9), seg(12, q, 6), (t) => ({ c: mix(mix(c.dark, c.main, 0.4 + 0.6 * t), c.pale, sstep(0.82, 0.97, t)), glow: 0.05, thin: 0.2 }));
  }),

  /* ---- Fungoida ---- */
  "fungoida/bullarum": (m, c, r, q) => {
    // Balls in bunches on a forked trunk.
    const ball = (at: V3, R: number) => {
      const s = (r() * 900) | 0;
      m.blob(at, [R, R, R], seg(18, q, 7), (u, v) => {
        const [e] = cells(u * 6, v * 3.4, s, 6);
        return { c: mix(mix(c.main, c.pale, 0.35 * v), dim(c.main, 0.45), sstep(0.16, 0.03, e) * 0.7), glow: 0.06, ao: 0.6 + 0.4 * v, thin: 0.3, gloss: 0.35 };
      });
    };
    m.tube(bend([0, -0.01, 0], [0.05, 1, 0], 0.56, 0, 8), (t) => lerp(0.06, 0.035, t) * (t < 0.12 ? 1.5 - t * 4 : 1), seg(9, q, 5), (t, u) => ({ c: mix(dim(c.wood, 0.6), c.wood, wave(u * 4)), ao: foot(t) }));
    for (let i = 0, n = many(10, q, 6); i < n; i++) {
      const p = bend([0.02, span(r, 0.3, 0.55), 0], dirOf((i / n) * TAU + r(), i ? span(r, 0.4, 1.1) : 0.05), span(r, 0.18, 0.4), -0.3, 4);
      m.tube(p, () => 0.012, 4, () => ({ c: c.wood }));
      ball(p[4]!, span(r, 0.055, 0.085));
      for (let k = 0, b = many(2, q, 1); k < b; k++) {
        const at = add(p[2 + k]!, mul(dirOf(r() * TAU, span(r, 0.9, 2)), 0.09));
        m.tube([p[2 + k]!, at], () => 0.007, 4, () => ({ c: c.wood }));
        ball(at, span(r, 0.035, 0.055));
      }
    }
  },
  "fungoida/gelata": (m, c, r, q) => {
    // Ringed pots, curled arms out of each mouth.
    for (let i = 0, n = 4; i < n; i++) {
      const a = (i / n) * TAU + r();
      const k = i ? span(r, 0.45, 0.8) : 1;
      const at: V3 = i ? [Math.cos(a) * span(r, 0.24, 0.36), 0, Math.sin(a) * 0.3] : [0, 0, 0];
      m.lathe(seg(18, q, 8), seg(16, q, 8), (v, u) => [k * 0.115 * (0.78 + 0.3 * Math.sin(v * 2.6) + 0.03 * wave(v * 9) + 0.08 * rough(u, v, 2, 4, i)), v * 0.42 * k - 0.01], (v, u) => ({ c: mix(dim(c.wood, 0.4), c.wood, 0.45 * wave(v * 9) + 0.55 * rough(u, v, 3, 7, i)), ao: foot(v) }), at);
      for (let j = 0, b = many(13, q, 6); j < b; j++) {
        const w = (j / b) * TAU + r() * 0.4;
        const lean = span(r, 0.1, 0.62);
        const p = bend([at[0] + Math.cos(w) * 0.07 * k, 0.4 * k, at[2] + Math.sin(w) * 0.07 * k], dirOf(w, lean), span(r, 0.24, 0.42) * k, -0.1, 8).map((v, z): V3 => [v[0] - Math.cos(w) * 0.13 * k * (z / 8) ** 3, v[1], v[2] - Math.sin(w) * 0.13 * k * (z / 8) ** 3]);
        m.tube(p, (t) => 0.031 * k * (1.1 - 0.75 * t), seg(7, q, 5), (t) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.3 * t), 0.4 + 0.6 * t), ao: 0.5 + 0.5 * t, gloss: 0.45, thin: 0.15 }));
      }
    }
  },
  "fungoida/setisis": (m, c, r, q) => {
    // A crowd of thick stalks that taper, balls on a few thin ones.
    for (let i = 0, n = many(110, q, 26); i < n; i++) {
      const x = (r() - 0.5) * 0.95;
      const z = (r() - 0.5) * 0.34 + 0.08 * Math.sin(x * 7);
      const thin = i % 5 === 0;
      const h = thin ? span(r, 0.42, 0.58) : span(r, 0.22, 0.46) * (1.15 - Math.abs(x));
      const p = bend([x, -0.01, z], dirOf(r() * TAU, span(r, 0.03, 0.3)), h, -0.25, 5);
      m.tube(p, (t) => (thin ? 0.007 : 0.024 * Math.pow(1 - t, 0.5) + 0.003) / (0.7 + 0.3 * q), thin ? 4 : 6, (t) => ({ c: mix(mix(c.dark, c.main, 0.25 + 0.75 * t), c.bloom, thin ? 0.5 * t : 0), ao: foot(t, 0.25), thin: 0.12, gloss: 0.2 }));
      if (thin) m.blob(p[5]!, [0.024, 0.021, 0.024], seg(9, q, 5), () => ({ c: c.bloom, glow: 0.1, gloss: 0.3 }));
    }
  },
  "fungoida/": (m, c, r, q) => {
    // Stabitis: bundles of stalks, each a column of its own, much alike in height.
    for (let k = 0, columns = 4; k < columns; k++) {
      const a = (k / columns) * TAU + r();
      const d = k ? span(r, 0.24, 0.36) : 0;
      const at: V3 = [Math.cos(a) * d, 0, Math.sin(a) * d * 0.8];
      const H = k ? span(r, 0.5, 1.05) : span(r, 1.05, 1.25);
      const lean = dirOf(a, 0.05);
      for (let i = 0, n = many(15, q, 6); i < n; i++) {
        const o = Math.sqrt(i / n) * 0.105;
        const w = i * 2.4;
        const h = H * span(r, 0.8, 1.04) * (1 - o * 1.2);
        const p = bend(add(at, [Math.cos(w) * o, -0.03, Math.sin(w) * o]), lean, h, 0, seg(9, q, 4));
        const s = r() * 9;
        m.tube(p, (t) => (t > 0.99 ? 0.55 : 1) * 0.03 * (1 + 0.1 * Math.sin(t * 40 + s)), 6, (t, u) => ({ c: mix(mix(c.dark, c.main, 0.4 + 0.6 * wave(u * 2 + s)), c.pale, 0.4 * t), glow: 0.1, ao: foot(t) * 0.95, gloss: 0.2, thin: 0.2 }));
      }
    }
  },

  /* ---- Osseus ---- */
  "osseus/fractus": (m, c, r, q) => {
    // A broad low bowl of ruffled leaves on a short foot with a collar.
    const w = r() * 9;
    const bowl = (y: number, R: number, H: number, lobes: number) =>
      m.lathe(seg(72, q, 26), seg(9, q, 5), (v, u) => {
        const ruffle = Math.sin(u * TAU * lobes + w) + 0.5 * Math.sin(u * TAU * lobes * 2.3 + w);
        return [R * (0.12 + 0.88 * Math.pow(v, 0.8)) * (1 + 0.1 * v * ruffle), y + H * v * v * (1 + 0.25 * ruffle * v)];
      }, (v, u) => ({ c: mix(mix(c.dark, c.main, 0.3 + 0.7 * wave(u * 40) * 0.5 + 0.35 * v), c.pale, sstep(0.86, 1, v) * 0.8), ao: 0.45 + 0.55 * v, thin: 0.12 }));
    m.tube(bend([0, -0.02, 0], [0, 1, 0], 0.26, 0, 6), (t) => lerp(0.13, 0.08, wave(t * 0.8)), seg(12, q, 6), (t, u) => ({ c: mix(dim(c.wood, 0.7), c.wood, wave(u * 7)), ao: foot(t) }));
    bowl(0.13, 0.21, 0.04, 6);
    bowl(0.22, 0.5, 0.17, 7);
  },
  "osseus/pumice": (m, c, r, q) => {
    // An upright round disc full of holes on a stem.
    const s = (r() * 900) | 0;
    m.tube(bend([0, -0.02, 0], [0.03, 1, 0], 0.34, 0, 6), (t) => lerp(0.05, 0.065, t), seg(9, q, 6), (t) => ({ c: c.pale, ao: foot(t) }));
    const turn = (r() - 0.5) * 0.4;
    const R0 = 0.42;
    for (const side of [1, -1])
      m.grid(seg(72, q, 20), seg(24, q, 8), (u, v) => {
        const R = R0 * v * (1 + 0.03 * Math.sin(u * TAU * 9));
        const x = Math.cos(u * TAU) * R;
        const hole = sstep(0.22, 0.5, cells(x * 11 + 40, Math.sin(u * TAU) * R * 11 + 40, s)[0]) * sstep(1, 0.8, v);
        const o = side * (0.055 * (1 - v ** 4) - 0.05 * hole);
        return [x * Math.cos(turn) - o * Math.sin(turn), 0.7 + Math.sin(u * TAU) * R, x * Math.sin(turn) + o * Math.cos(turn)];
      }, (u, v) => {
        const R = R0 * v * (1 + 0.03 * Math.sin(u * TAU * 9));
        const hole = sstep(0.28, 0.5, cells(Math.cos(u * TAU) * R * 11 + 40, Math.sin(u * TAU) * R * 11 + 40, s)[0]);
        const rim = sstep(0.62, 0.86, v);
        return { c: mix(mix(c.pale, c.main, rim), mix(c.dark, c.bloom, 0.5 * (1 - rim)), hole * 0.85), ao: 1 - 0.3 * hole };
      }, true);
  },
  "osseus/discus": (m, c, r, q) => {
    // Half discs that stand on edge, ringed, their rims pierced and coloured.
    for (let i = 0; i < 3; i++) {
      const at: V3 = i ? [span(r, 0.34, 0.5) * (i === 1 ? 1 : -1), 0, span(r, 0.05, 0.3)] : [0, 0, 0];
      const R = i ? span(r, 0.13, 0.22) : 0.42;
      const turn = (r() - 0.5) * 0.5;
      const w = r() * 9;
      const bend0 = (r() - 0.5) * 0.2;
      for (const side of [1, -1])
        m.grid(seg(54, q, 16), seg(18, q, 7), (u, v) => {
          const a = -0.25 + u * (Math.PI + 0.5);
          const k = R * v * (1 + 0.045 * v * Math.sin(a * 6 + w));
          const x = Math.cos(a) * k;
          const o = side * 0.02 * (1 - v * v) + bend0 * (x / R) ** 2 * R + 0.012 * wave(v * 5) * side;
          return [at[0] + x * Math.cos(turn) - o * Math.sin(turn), at[1] + R * 0.16 + Math.sin(a) * k, at[2] + x * Math.sin(turn) + o * Math.cos(turn)];
        }, (u, v) => {
          const pore = sstep(0.86, 0.9, v) * sstep(0.985, 0.95, v) * sstep(0.45, 0.7, wave(u * 30));
          return { c: mix(mix(mix(c.pale, c.dark, 0.35 * wave(v * 5)), c.main, sstep(0.8, 0.9, v)), dim(c.dark, 0.6), pore), glow: 0.07 + 0.08 * v, thin: 0.35, ao: 0.6 + 0.4 * v };
        });
    }
  },
  "osseus/pellebantus": (m, c, r, q) => {
    // A ragged flat top on a leaning stem, small shelves down one side.
    const way = r() * TAU;
    const p = bend([0, -0.02, 0], dirOf(way, 0.22), 0.62, 0.05, 8);
    m.tube(p, (t) => lerp(0.085, 0.045, t), seg(10, q, 6), (t, u) => ({ c: mix(dim(c.wood, 0.6), c.wood, wave(u * 5)), ao: foot(t) }));
    const shelf = (at: V3, R: number, n: number, rag: number, cut: number) => {
      const w = r() * 9;
      const rim = (a: number) => 1 + rag * Math.sin(a * TAU * n + w) + rag * 0.6 * Math.sin(a * TAU * (n * 2 + 1) + w * 2);
      plate(m, { at, R, rim, thick: 0.016, tilt: span(r, 0.02, 0.14), way: r() * TAU, lift: (_a, x) => 0.03 * x * x, paint: (x, _a, top) => mix(top ? mix(c.pale, c.wood, 0.25) : mix(c.dark, c.wood, 0.5), c.main, sstep(top ? 0.82 : 0.7, 0.94, x)) }, q, cut);
    };
    shelf(p[8]!, 0.4, 6, 0.13, 64);
    shelf(add(p[7]!, [Math.cos(way) * 0.05, -0.02, Math.sin(way) * 0.05]), 0.25, 5, 0.1, 40);
    for (let i = 0; i < 4; i++) shelf(add(p[1 + i]!, [Math.cos(way + Math.PI) * 0.06, 0.02, Math.sin(way + Math.PI) * 0.06]), span(r, 0.11, 0.17), 3, 0.07, 26);
  },
  "osseus/spiralis": (m, c, r, q) => {
    // One thin ribbon that winds up like a wide flat stair, its edge waved, fine lines across it.
    const turns = 2.7;
    const w = r() * 9;
    const base = r() * TAU;
    const hand = r() < 0.5 ? 1 : -1;
    m.tube(bend([0, -0.02, 0], [0, 1, 0], 0.46, 0, 5), (t) => lerp(0.13, 0.045, t), seg(14, q, 6), (t, u) => ({ c: mix(c.dark, c.main, 0.6 * wave(u * 9)), ao: foot(t) * 0.7 }));
    for (const top of [true, false]) {
      // Which way the sheet's cells run decides which side is its outside.
      const far = top === hand > 0 ? (v: number) => 1 - v : (v: number) => v;
      m.grid(seg(190, q, 50), 7, (u, k) => {
        const v = far(k);
        const a = base + hand * u * turns * TAU;
        const R = lerp(0.56, 0.16, Math.pow(u, 1.1)) * (1 + 0.05 * v * Math.sin(a * 5 + w) + 0.03 * v * Math.sin(a * 11)) * sstep(0, 0.02, u);
        const d = lerp(0.02, R, v);
        return [Math.cos(a) * d, 0.16 + 0.36 * u + 0.028 * v * v * Math.sin(a * 4 + w) - 0.05 * v * v + (top ? 0.018 * (1 - v ** 6) : 0), Math.sin(a) * d];
      }, (u, k) => {
        const v = far(k);
        return { c: mix(mix(c.dark, c.main, (top ? 0.55 : 0.2) + 0.25 * wave(v * 6) + 0.2 * wave(u * 90)), c.pale, sstep(0.86, 1, v) * 0.85), ao: top ? 0.6 + 0.4 * v : 0.4 };
      });
    }
  },
  "osseus/": (m, c, r, q) => {
    // Cornibus: a pile of tilted discs, each off the middle.
    const s = r() * 9;
    const n = 10;
    m.lathe(seg(10, q, 6), 4, (v) => [0.16 * (1 - v * 0.6), v * 0.62], () => ({ c: dim(c.wood, 0.7), ao: 0.4 }));
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const R = lerp(0.36, 0.12, Math.pow(t, 0.8)) * span(r, 0.82, 1.14);
      const a = i * 2.1 + s;
      plate(m, { at: [Math.cos(a) * R * 0.28, 0.05 + 0.62 * t, Math.sin(a) * R * 0.28], R, rim: (u) => 1 + 0.05 * Math.sin(u * TAU * 5 + s + i), thick: 0.036, tilt: span(r, 0.04, 0.2), way: r() * TAU, paint: (x, u) => mix(mix(c.pale, c.main, 0.12 + 0.55 * Math.max(sstep(0.7, 1, wave(u * 12)), sstep(0.7, 1, wave(x * 3.5)))), c.main, 0.7 * sstep(0.9, 1, x)) }, q, 30);
    }
  },

  /* ---- Recepta ---- */
  "recepta/conditivus": (m, c, r, q) => {
    // Dark ribs round panes of amber, a green heart behind them; it stands on its lowest ribs.
    const s = (r() * 900) | 0;
    const twist = r() * 9;
    cage(m, 84, (v) => [0.255 * Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.85 * v, 0, 1)), 0.62), 0.05 + v * 0.56], (u, v) => sstep(0.2, 0.05, cells(u * 7 + 0.3 * Math.sin(v * 5 + twist), v * 3.2, s, 7)[0]), (u, v) => ({ c: mix(c.dark, c.main, rough(u, v, 3, 6, s)), gloss: 0.3 }), (u, v) => ({ c: mix(c.bloom, c.glow, sstep(0.3, 0.62, rough(u, v, 1.1, 2, s + 9)) * Math.sin(v * Math.PI)), glow: 0.08, ao: 0.7, gloss: 0.8 }), 0.1, q);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + r() * 0.3;
      m.tube(bend([Math.cos(a) * 0.17, 0.13, Math.sin(a) * 0.17], [Math.cos(a) * 0.5, -1, Math.sin(a) * 0.5], 0.17, 0, 3), () => 0.016, 5, () => ({ c: c.dark, ao: 0.6 }));
    }
  },
  "recepta/deltahedronix": (m, c, r, q) => {
    // A fat drop with a knob on top, two rows of windows with three corners, something bright inside.
    const s = (r() * 900) | 0;
    const window = (u: number, v: number, at: number, half: number, up: boolean, o: number) => {
      const x = Math.abs(((u * 5 + o + 5) % 1) - 0.5) * 2;
      const y = (v - at) / half;
      const w = (up ? 0.5 - 0.5 * y : 0.5 + 0.5 * y) * 0.98;
      return Math.abs(y) < 1 ? sstep(0, 0.26, w - x) * sstep(1, 0.65, Math.abs(y)) : 0;
    };
    cage(
      m,
      140,
      (v) => [0.335 * Math.pow(Math.sin(Math.PI * Math.pow(clamp(0.13 + 0.87 * v, 0, 1), 0.8)), 0.72) * (1 - 0.55 * sstep(0.7, 1, v)) + 0.03 * sstep(0.85, 0.95, v), v * 0.8 - 0.02],
      (u, v) => 1 - Math.max(window(u, v, 0.56, 0.2, true, 0), window(u, v, 0.24, 0.14, false, 0.5)),
      (u, v) => ({ c: mix(c.main, c.pale, sstep(0.46, 0.56, rough(u, v, 1.4, 4, s))), gloss: 0.1 }),
      (u, v) => ({ c: mix(dim(c.dark, 0.35), c.bloom, 0.9 * sstep(0.6, 0.15, Math.abs(((u * 5 + 5) % 1) - 0.5) * 2) * sstep(0.17, 0.06, Math.abs(v - 0.51))), glow: 0.04, ao: 0.6 }),
      0.09,
      q,
    );
  },
  "recepta/": (m, c, r, q) => {
    // Umbrux: an egg of crooked bands, silver balls inside, on a pale foot.
    const s = (r() * 900) | 0;
    const twist = r() * 9;
    cage(m, 104, (v) => [0.27 * Math.pow(Math.sin(Math.PI * clamp(0.16 + 0.82 * v, 0, 1)), 0.6), 0.03 + v * 0.64], (u, v) => Math.max(sstep(0.36, 0.16, cells(u * 6 + v * 2.2 + 0.4 * Math.sin(v * 7 + twist), v * 5.2, s, 6)[0]), sstep(0.93, 0.99, v), sstep(0.06, 0.02, v)), (u, v) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.35 * rough(u, v, 5, 9, s)), 0.35 + 0.65 * rough(u, v, 3, 5, s + 3)), gloss: 0.6 }), (u, v) => {
      const [e, id] = cells(u * 7, v * 5, s + 5, 7);
      return { c: mix(dim(c.dark, 0.6), c.bloom, sstep(0.12, 0.4, e) * sstep(0.2, 0.4, id)), ao: 0.7, gloss: 0.6 };
    }, 0.12, q);
    m.lathe(seg(22, q, 8), 3, (v, u) => [0.2 * (1.1 - 0.2 * v) * (0.9 + 0.2 * rough(u, v, 2, 2, s)), v * 0.09 - 0.02], (v) => ({ c: mix(c.soil, [216, 204, 160], 0.5), ao: foot(v, 0.5) }));
  },

  /* ---- Tubus ---- */
  "tubus/cavas": (m, c, r, q) => {
    const buds = (path: V3[]) => {
      for (let k = 0, n = many(6, q, 2); k < n; k++) {
        const at = path[Math.floor(span(r, 0.3, 0.95) * (path.length - 1))]!;
        const a = r() * TAU;
        m.blade(bend(add(at, [Math.cos(a) * 0.028, 0, Math.sin(a) * 0.028]), dirOf(a, 0.5), 0.085, -0.4, 3), (t) => 0.016 * leafy(t, 0.4), () => ({ c: c.bloom, thin: 0.4 }), 0.5);
      }
    };
    canes(m, { n: 7, h: [0.45, 1.5], w: 0.034, joint: 0.2, lean: 0.05, cup: 0.12, apart: 1.15, paint: (j, u) => ({ c: mix(mix(c.dark, c.main, 0.5 + 0.3 * j + 0.2 * wave(u * 5)), c.pale, 0.75 * sstep(0.78, 0.85, j)) }), top: (_at, _a, _i, path) => buds(path) }, r, q);
  },
  "tubus/compagibus": (m, c, r, q) => {
    const s = (r() * 900) | 0;
    canes(m, { n: 4, h: [0.3, 1.4], w: 0.04, joint: 0.1, lean: 0.07, cup: 0.22, apart: 1.5, paint: (j, u, t, i) => ({ c: mix(mix(c.dark, c.main, 0.35 + 0.65 * j), c.pale, 0.6 * sstep(0.4, 0.7, fbm(u * 6, t * 22 + i * 9, s, 3))) }), top: (at) => rosette(m, at, { n: 9, lean: 0.95, len: 0.24, wide: 0.036, sag: 0.35 }, (t) => ({ c: mix(c.dark, c.bloom, 0.4 + 0.6 * t), thin: 0.2 }), r, q) }, r, q);
  },
  "tubus/sororibus": (m, c, r, q) => {
    canes(m, { n: 13, h: [0.45, 1.0], w: 0.03, joint: 0.16, lean: 0.62, cup: 0.1, apart: 0.8, paint: (j, _u, t) => ({ c: mix(mix(c.dark, c.main, 0.4 + 0.6 * t), c.pale, 0.3 * sstep(0.78, 0.85, j)), gloss: 0.45 }), top: (at, _a, i) => i % 2 === 0 && tuft(m, at, 0.09, c, r, q * 0.6) }, r, q);
  },
  "tubus/conifer": (m, c, r, q) => {
    // Collars with a ragged edge at the joints, a larger one on top.
    const collar = (at: V3, R: number, h: number) => {
      const n = 11;
      m.lathe(seg(n * 4, q, n * 2), 3, (v, u) => [0.04 + (R - 0.04) * v, h * v * (0.75 + 0.5 * wave(u * n)) - 0.4 * h * v ** 3], (v) => ({ c: mix(c.main, c.pale, sstep(0.1, 0.5, v)), ao: 0.55 + 0.45 * v, thin: 0.2 }), at);
    };
    canes(m, { n: 7, h: [0.35, 1.4], w: 0.042, joint: 0.17, lean: 0.04, cup: 0.1, apart: 1.3, paint: (j, u) => ({ c: mix(c.dark, c.main, 0.35 + 0.65 * wave(u * 6) * (0.6 + 0.4 * j)) }), top: (at, _a, _i, path) => {
      const step = Math.max(1, Math.round((path.length - 1) * (0.17 / Math.max(0.17, path[path.length - 1]![1]))));
      for (let k = step; k < path.length - 1; k += step) collar(path[k]!, 0.068, 0.05);
      collar(add(at, [0, -0.03, 0]), 0.1, 0.085);
      collar(at, 0.085, 0.1);
    } }, r, q);
  },
  "tubus/": (m, c, r, q) => {
    // Rosarium: thick segments in two bands with ragged edges, a fringe at the joints, beads.
    const s = (r() * 900) | 0;
    canes(m, { n: 6, h: [0.2, 1.4], w: 0.072, joint: 0.24, lean: 0.03, cup: 0.12, apart: 0.8, round: 20, paint: (j, u, t, i) => {
      const rag = 0.12 * (vnoise(u * 16, Math.floor(t * 9) + i * 5, s) - 0.5);
      return { c: mix(mix(c.dark, c.main, 0.75 + 0.25 * wave(u * 4)), c.pale, sstep(0.44, 0.5, j + rag) * sstep(0.88, 0.82, j + rag)) };
    }, top: (_at, _a, _i, path) => {
      for (let k = 0, n = many(9, q, 3); k < n; k++) {
        const at = path[Math.floor(span(r, 0.25, 0.97) * (path.length - 1))]!;
        const a = r() * TAU;
        m.blob(add(at, [Math.cos(a) * 0.072, 0, Math.sin(a) * 0.072]), [0.015, 0.015, 0.015], 6, () => ({ c: c.bloom, gloss: 0.5 }));
      }
    } }, r, q);
  },

  /* ---- Tussock ---- */
  "tussock/albata": (m, c, r, q) => {
    grass(m, { n: 52, h: 0.76, spread: 1.15, w: 0.021, sag: 0.34, cup: 0.5 }, c, r, q);
    stalks(m, { n: 6, lean: [0.1, 0.55], len: [0.7, 0.92], w: 0.006, sag: 0.15 }, c.main, r, q, (p) => ear(m, p, 0.62, 28, [0.0095, 0.02, 0.0095], (t) => mix(c.bloom, c.pale, t), r, q, 1.4));
  },
  "tussock/capillum": (m, c, r, q) => {
    grass(m, { n: 420, h: 1, spread: 1.2, w: 0.0085, sag: 0.4, even: 0.36, tips: 0.12 }, c, r, q);
    stalks(m, { n: 4, lean: [0.03, 0.22], len: [0.62, 0.82], w: 0.006 }, c.main, r, q, (p) => ear(m, p, 0.8, 12, [0.02, 0.026, 0.02], () => c.bloom, r, q, 0.5));
  },
  "tussock/caputus": (m, c, r, q) => {
    canes(m, { n: 7, h: [0.25, 0.62], w: 0.046, joint: 0.085, lean: 0.4, cup: 0.45, apart: 0.9, paint: (j) => ({ c: mix(c.dark, c.main, 0.35 + 0.65 * j) }), top: (at, a) => {
      for (let k = 0; k < 3; k++) m.blade(bend(at, dirOf(a + (k - 1) * 0.9, span(r, 0.1, 0.55)), span(r, 0.35, 0.6), 0.25, 6), (t) => (0.009 / (0.5 + 0.5 * q)) * (1.1 - t), (t) => ({ c: mix(c.main, c.pale, 0.4 + 0.6 * t), thin: 0.4 }), 0, undefined, 1);
    } }, r, q);
  },
  "tussock/catena": (m, c, r, q) => {
    grass(m, { n: 40, h: 0.42, spread: 0.6, w: 0.007 }, c, r, q);
    stalks(m, { n: 16, lean: [0.03, 0.42], len: [0.6, 0.98], w: 0.005, sag: 0.05 }, c.main, r, q, (p) => {
      for (let k = 3; k <= 7; k++) m.blob(p[k]!, [0.014, 0.026, 0.014], seg(7, q, 5), () => ({ c: c.bloom, thin: 0.3 }));
    });
  },
  "tussock/cultro": (m, c, r, q) => grass(m, { n: 24, h: 0.98, spread: 0.34, w: 0.0115, sag: -0.25, tips: 0.15 }, c, r, q),
  "tussock/divisa": (m, c, r, q) => {
    grass(m, { n: 92, h: 0.72, spread: 0.95, w: 0.015, sag: 0.08, cup: 0.4, tips: 0.25 }, c, r, q);
    stalks(m, { n: 7, lean: [0.03, 0.35], len: [0.85, 1.05], w: 0.006 }, c.main, r, q, (p) => ear(m, p, 0.74, 24, [0.01, 0.021, 0.01], (t) => mix(c.bloom, c.main, 0.4 * (1 - t)), r, q));
  },
  "tussock/ignis": (m, c, r, q) => {
    // Fat leaves that writhe like flames, dark at the foot.
    for (let i = 0, n = many(46, q, 16); i < n; i++) {
      const a = i * 2.4 + r() * 0.5;
      const k = Math.sqrt((i + 0.5) / n);
      const len = lerp(0.82, 0.42, k) * span(r, 0.8, 1.12);
      const w = r() * TAU;
      const p = bend([Math.cos(a) * 0.1 * k, 0, Math.sin(a) * 0.1 * k], dirOf(a, 0.08 + 0.85 * k), len, -0.35 * k, seg(10, q, 5)).map((v, j, all): V3 => {
        const t = j / (all.length - 1);
        return [v[0] + 0.045 * t * Math.sin(t * 7 + w), v[1], v[2] + 0.045 * t * Math.cos(t * 7 + w)];
      });
      m.blade(p, (t) => 0.03 * leafy(t, 0.3), (t, x) => ({ c: mix(mix(c.dark, c.main, sstep(0, 0.45, t)), c.pale, 0.85 * sstep(0.4, 0.95, t) + 0.15 * Math.abs(x)), ao: foot(t, 0.3), thin: 0.2, gloss: 0.3 }), 0.8, [-Math.sin(a), 0, Math.cos(a)]);
    }
  },
  "tussock/pennata": (m, c, r, q) => {
    grass(m, { n: 210, h: 0.5, spread: 1.2, w: 0.0095, sag: 0.26, even: 0.5, tips: 0.3 }, c, r, q);
    stalks(m, { n: 4, lean: [0.03, 0.4], len: [0.62, 0.8], w: 0.007 }, c.main, r, q, (p) => m.tube(p.slice(4), (t) => 0.033 * Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.85 * t, 0, 1)), 0.6) + 0.002, seg(9, q, 5), (t, u) => ({ c: mix(c.bloom, c.pale, wave(u * 5 + t * 3)), thin: 0.4 })));
  },
  "tussock/pennatis": (m, c, r, q) => {
    grass(m, { n: 60, h: 0.42, spread: 1.0, w: 0.009, sag: 0.15 }, c, r, q);
    const leaf = (t: number, x: number): Paint => ({ c: mix(mix(c.bloom, c.main, sstep(0.15, 0.55, Math.abs(x))), c.pale, 0.35 * sstep(0.85, 1, Math.abs(x))), ao: foot(t, 0.35), thin: 0.3, gloss: 0.3 });
    rosette(m, [0, 0, 0], { n: 9, lean: 0.36, len: 0.86, wide: 0.034, sag: 0.08, cup: 0.8, belly: 0.6 }, leaf, r, q);
    stalks(m, { n: 1, lean: [0.02, 0.08], len: [0.8, 0.95], w: 0.01 }, c.wood, r, q, (p) => rosette(m, p[7]!, { n: 7, lean: 0.6, len: 0.1, wide: 0.02, sag: -0.2 }, () => ({ c: c.pale }), r, q));
  },
  "tussock/propagito": (m, c, r, q) => {
    grass(m, { n: 74, h: 0.66, spread: 1.2, w: 0.017, sag: 0.3, cup: 0.5, even: 0.5 }, c, r, q);
    stalks(m, { n: 17, lean: [0.2, 1.15], len: [0.62, 0.84], w: 0.005, sag: 0.28 }, c.main, r, q, (p) => ear(m, p, 0.62, 26, [0.0105, 0.013, 0.0105], (t) => mix(c.bloom, c.pale, 0.3 * t), r, q, 2.4));
  },
  "tussock/serrati": (m, c, r, q) => {
    grass(m, { n: 230, h: 0.6, spread: 1.1, w: 0.008, sag: 0.25 }, c, r, q);
    stalks(m, { n: 12, lean: [0.05, 0.8], len: [0.55, 0.74], w: 0.005 }, c.dark, r, q, (p) => ear(m, p, 0.72, 8, [0.01, 0.014, 0.01], () => mix(c.main, c.bloom, 0.6), r, q, 1.3));
  },
  "tussock/stigmasis": (m, c, r, q) => {
    // A round cushion of needles, white and black discs hung on a tall stalk or two.
    grass(m, { n: 420, h: 0.6, spread: 1.5, w: 0.01, sag: 0.02, even: 0.48, tips: 0.25 }, c, r, q);
    stalks(m, { n: 2, lean: [0.02, 0.2], len: [0.75, 0.92], w: 0.006 }, c.wood, r, q, (p) => {
      for (let j = 0, n = many(12, q, 5); j < n; j++) {
        const at = p[3 + (j % 5)]!;
        const a = j * 2.4;
        m.blob(add(at, [Math.cos(a) * 0.034, -0.012, Math.sin(a) * 0.034]), [0.019, 0.023, 0.019], seg(8, q, 5), (_u, v) => ({ c: v < 0.35 ? c.dark : c.bloom, thin: 0.2 }));
      }
    });
  },
  "tussock/triticum": (m, c, r, q) => {
    grass(m, { n: 170, h: 0.82, spread: 1.2, w: 0.0105, sag: 0.3, even: 0.5, tips: 0.2 }, c, r, q);
    stalks(m, { n: 4, lean: [0.03, 0.25], len: [0.85, 1.05], w: 0.007 }, c.main, r, q, (p) => {
      for (let j = 0, n = many(18, q, 8); j < n; j++) {
        const t = j / n;
        const at = p[Math.min(7, 5 + Math.round(t * 2))]!;
        const a = j * 2.4;
        m.blade(bend(add(at, [0, 0.13 * ((t * 2) % 1), 0]), dirOf(a, 0.42), 0.075, -0.2, 2), (v) => 0.011 * leafy(v, 0.35, 0.6), () => ({ c: c.bloom, thin: 0.4 }), 0.4);
      }
    });
  },
  "tussock/ventusa": (m, c, r, q) => {
    grass(m, { n: 170, h: 0.86, spread: 0.46, w: 0.0085, sag: 0.12, tips: 0.25 }, c, r, q);
    stalks(m, { n: 12, lean: [0.03, 0.45], len: [0.68, 0.98], w: 0.005 }, c.main, r, q, (p) => m.lathe(seg(9, q, 6), 2, (v) => [0.034 * Math.sqrt(v), 0.008 * v], () => ({ c: c.bloom, thin: 0.4 }), p[7]!));
  },
  "tussock/virgam": (m, c, r, q) => {
    grass(m, { n: 190, h: 0.66, spread: 0.95, w: 0.0095, sag: 0.2, tips: 0.5 }, c, r, q);
    stalks(m, { n: 2, lean: [0.02, 0.2], len: [0.8, 0.98], w: 0.008 }, c.main, r, q, (p) => m.tube(p.slice(5), (t) => 0.028 * Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.85 * t, 0, 1)), 0.35) + 0.002, seg(9, q, 5), (t, u) => ({ c: mix(c.bloom, dim(c.bloom, 0.6), 0.7 * wave(u * 4 + t * 3)) })));
  },
  "tussock/": (m, c, r, q) => {
    grass(m, { n: 100, h: 0.78, spread: 1.1 }, c, r, q);
    stalks(m, { n: 4, lean: [0.02, 0.2], len: [0.85, 1.05], w: 0.007 }, c.main, r, q, (p) => ear(m, p, 0.75, 10, [0.012, 0.024, 0.012], () => c.pale, r, q));
  },

  /* ---- what is one of its kind ---- */
  "anemone/": anemone(false),
  "anemone/blatteum": anemone(true),
  "anemone/rubeum": anemone(true),
  "anemone/prasinum": anemone(true),
  "anemone/roseumbio": anemone(true),
  "barnacle/matrix": barnacle(4, 0.72),
  "coral/root": roots(true),
  "spire/primary": spires(1.75, 4, 0.15),
  "spire/major": spires(1.45, 6, 0.12),
  "spire/minor": spires(0.8, 7, 0.085),
};

const GROW: Record<PlantKind, Grow> = {
  tussock: FORMS["tussock/"]!,
  tubus: FORMS["tubus/"]!,
  cactoida: FORMS["cactoida/"]!,
  fungoida: FORMS["fungoida/"]!,
  brain,
  frutexa: FORMS["frutexa/"]!,
  aleoida: FORMS["aleoida/"]!,
  osseus: FORMS["osseus/"]!,
  clypeus: FORMS["clypeus/"]!,
  shards,
  stratum: FORMS["stratum/"]!,
  concha: FORMS["concha/"]!,
  bacterium: FORMS["bacterium/"]!,
  amphora,
  anemone: FORMS["anemone/"]!,
  bark: barkMound,
  electricae: FORMS["electricae/"]!,
  fonticulua: FORMS["fonticulua/"]!,
  fumerola: FORMS["fumerola/"]!,
  radicoida: roots(false),
  recepta: FORMS["recepta/"]!,
  tubers,
  barnacle: barnacle(1, 1),
  coral,
  spire: spires(1.6, 5, 0.12),
};

/** The kinds that lie on the ground and follow it. */
export const FLAT: ReadonlySet<PlantKind> = new Set<PlantKind>(["bacterium", "stratum"]);

/** The kinds that have a front: a shell's mouth, a disc's face, a comb's side. It is turned towards the viewer (-z). */
export const FACES: ReadonlySet<PlantKind> = new Set<PlantKind>(["clypeus", "concha", "osseus", "frutexa", "aleoida"]);

/** How wide a plant's foot is: what it darkens round itself, and how much room it is given. */
export const FOOT: Partial<Record<PlantKind, number>> = {
  bacterium: 0.9,
  stratum: 0.85,
  bark: 0.45,
  anemone: 0.45,
  fumerola: 0.5,
  barnacle: 0.6,
  radicoida: 0.75,
  aleoida: 0.45,
  tussock: 0.4,
  frutexa: 0.42,
  osseus: 0.42,
};

/** Pushes one plant into the mesh, where the mesh stands now. */
export function grow(m: Mesh, kind: PlantKind, form: string, c: PlantColours, r: () => number, q: number): void {
  (FORMS[`${kind}/${form}`] ?? GROW[kind])(m, c, r, q);
}

/** The forms that have a shape of their own, "genus/species" (for the tests). */
export const FORM_KEYS = Object.keys(FORMS);
