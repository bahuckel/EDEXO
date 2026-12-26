/**
 * The plants of the header artwork as 3D shapes, each after the photographs of its species (data/species): the header
 * stands the species the app expects on the body on its ground. `form` is the species' own word ("bullarum"); a species
 * without a shape of its own gets its genus' most common one. Feet at 0,0,0, up is +y, 1 = the height of the eye.
 */
import { TAU, clamp, fbm, lerp, sstep, type Rgb } from "./maths";
import { add, bend, dirOf, mul, type Mesh, type Paint, type V3 } from "./mesh";
import type { PlantKind } from "./plants";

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
}

type Rnd = () => number;
/** `q` is how finely it is cut: 1 in the front row, less further away. */
type Grow = (m: Mesh, c: PlantColours, r: Rnd, q: number) => void;

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const dim = (a: Rgb, k: number): Rgb => [clamp(a[0] * k, 0, 255), clamp(a[1] * k, 0, 255), clamp(a[2] * k, 0, 255)];
const seg = (n: number, q: number, least = 4) => Math.max(least, Math.round(n * q));
const many = (n: number, q: number, least = 1) => Math.max(least, Math.round(n * (0.35 + 0.65 * q)));
const span = (r: Rnd, a: number, b: number) => a + (b - a) * r();
/** Darker at the foot, where little sky reaches it. */
const foot = (t: number, k = 0.35) => k + (1 - k) * sstep(0, 0.4, t);

/** A flame of small leaves on top of a shape (anemones, bark mounds, amphora plants). */
function tuft(m: Mesh, at: V3, size: number, c: PlantColours, r: Rnd, q: number): void {
  for (let i = 0, n = many(9, q, 4); i < n; i++) {
    const a = (i / n) * TAU + r();
    const p = bend(at, dirOf(a, span(r, 0.05, 0.4)), size * span(r, 0.7, 1.2), -0.15, 3);
    m.blade(p, (t) => size * 0.13 * (1 - t) * (0.6 + 1.6 * t), (t) => ({ c: mix(c.bloom, c.glow, t), glow: 0.25 + 0.35 * t, thin: 0.5 }), 0.4, [-Math.sin(a), 0, Math.cos(a)]);
  }
}

/** A rosette: `n` leaves round the middle, leaning out by `lean`. */
function rosette(m: Mesh, at: V3, n: number, lean: number, len: number, wide: number, sag: number, paint: (t: number, x: number) => Paint, r: Rnd, q: number, cup = 0.5): void {
  const turn = r() * TAU;
  for (let i = 0; i < n; i++) {
    const a = turn + ((i + (r() - 0.5) * 0.35) / n) * TAU;
    const l = len * span(r, 0.85, 1.1);
    const p = bend(add(at, mul(dirOf(a, 1.5), wide * 0.35)), dirOf(a, lean * span(r, 0.88, 1.1)), l, sag, seg(8, q, 4));
    m.blade(p, (t) => wide * Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.9 * t, 0, 1)), 0.75), paint, cup, [-Math.sin(a), 0, Math.cos(a)], q > 0.5 ? 4 : 2);
  }
}

const grass =
  (n: number, h: number, spread: number, ears: "white" | "wheat" | "none"): Grow =>
  (m, c, r, q) => {
    for (let i = 0, k = many(n, q, 14); i < k; i++) {
      const a = r() * TAU;
      const lean = Math.pow(r(), 0.7) * spread;
      const root: V3 = [Math.cos(a) * 0.05 * r(), 0, Math.sin(a) * 0.05 * r()];
      const col = mix(c.main, r() < 0.5 ? c.pale : c.dark, r() * 0.45);
      const len = h * span(r, 0.6, 1.05) * (1 - 0.2 * lean);
      const w = span(r, 0.007, 0.013) / (0.45 + 0.55 * q);
      m.blade(bend(root, dirOf(a, lean), len, 0.22 * lean, 4), (t) => w * (1 - t * 0.92), (t) => ({ c: mix(dim(col, 0.6), col, t), ao: foot(t, 0.25), thin: 0.6 }), 0, undefined, 1);
    }
    if (ears === "none") return;
    for (let i = 0, k = many(4, q, 2); i < k; i++) {
      const p = bend([0, 0, 0], dirOf(r() * TAU, span(r, 0.02, 0.16)), h * span(r, 1.1, 1.4), 0.03, 5);
      m.tube(p, (t) => 0.007 * (1.2 - t * 0.6), 4, (t) => ({ c: mix(c.main, c.pale, t), thin: 0.3 }));
      for (let j = 0, e = many(6, q, 3); j < e; j++) {
        const b = p[Math.min(p.length - 1, 3 + (j % 3))]!;
        const at: V3 = [b[0] + (r() - 0.5) * 0.05, b[1] - (j / e) * 0.06, b[2] + (r() - 0.5) * 0.05];
        m.blob(at, ears === "white" ? [0.014, 0.014, 0.014] : [0.011, 0.024, 0.011], 5, () => ({ c: ears === "white" ? c.bloom : c.pale, thin: 0.4 }));
      }
    }
  };

/** Upright tubes in a clump, each in joints like bamboo; `crown` puts a palm's leaves on top. */
const canes =
  (o: { n: number; h: [number, number]; w: number; joint: number; lean: number; band: number; crown?: boolean; cup?: number }): Grow =>
  (m, c, r, q) => {
    for (let i = 0, n = many(o.n, q, 3); i < n; i++) {
      const a = (i / n) * TAU + r() * 0.8;
      const d = i ? o.w * span(r, 1.9, 3.4) : 0;
      const h = lerp(o.h[1], o.h[0], i ? Math.pow(r(), 0.7) : 0);
      const joints = Math.max(2, Math.round(h / o.joint));
      const rows = joints * (q > 0.5 ? 6 : 3);
      const p = bend([Math.cos(a) * d, 0, Math.sin(a) * d], dirOf(a, o.lean * span(r, 0.3, 1)), h, -o.lean * 0.12, rows);
      const w = o.w * span(r, 0.85, 1.1);
      const cup = o.cup ?? 0.16;
      m.tube(
        p,
        (t) => {
          if (t > 0.999) return w * 0.55;
          const j = (t * joints) % 1;
          return w * (1 - cup * 0.6 + cup * (0.5 + 0.5 * Math.cos((j - 0.92) * TAU)) + (t < 0.03 ? 0.15 : 0));
        },
        seg(12, q, 6),
        (t) => {
          if (t > 0.999) return { c: dim(c.dark, 0.35), ao: 0.3 };
          const j = (t * joints) % 1;
          const ring = sstep(1 - o.band, 1 - o.band * 0.6, j);
          return { c: mix(mix(c.dark, c.main, 0.35 + 0.65 * j), c.pale, ring), ao: foot(t) * (0.75 + 0.25 * sstep(0, 0.2, j)), gloss: 0.25 };
        },
      );
      const top = p[p.length - 1]!;
      if (o.crown) rosette(m, top, many(8, q, 5), 1.05, 0.3, 0.035, 0.35, (t) => ({ c: mix(c.dark, c.main, t), thin: 0.4 }), r, q);
    }
  };

/** A bush: many thin twigs, each with small leaves. */
const bush =
  (o: { twigs: number; h: number; wide: number; leaf: number; heads?: boolean }): Grow =>
  (m, c, r, q) => {
    for (let i = 0, n = many(o.twigs, q, 9); i < n; i++) {
      const a = r() * TAU;
      const lean = Math.pow(r(), 0.6) * o.wide;
      const len = o.h * span(r, 0.7, 1.08) * (1 - lean * 0.12);
      const p = bend([Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03], dirOf(a, lean), len, -0.12 * lean, 6);
      m.tube(p, (t) => 0.011 * (1.1 - t * 0.8), 4, (t) => ({ c: mix(c.wood, c.main, t), ao: foot(t) }));
      const col = mix(c.main, r() < 0.6 ? c.dark : c.pale, r() * 0.5);
      for (let j = 0, k = many(13, q, 5); j < k; j++) {
        const t = 0.2 + 0.8 * ((j + r()) / k);
        const b = p[Math.min(p.length - 1, Math.round(t * 6))]!;
        const la = r() * TAU;
        const s = o.leaf * span(r, 0.7, 1.2) / (0.6 + 0.4 * q);
        m.blade(bend(b, dirOf(la, span(r, 0.4, 1.2)), s, 0.1, 2), (v) => s * 0.24 * Math.sin(Math.PI * clamp(0.15 + v * 0.85, 0, 1)), (v) => ({ c: mix(dim(col, 0.75), col, v), ao: 0.45 + 0.55 * t, thin: 0.45 }), 0.3, undefined, 1);
      }
      if (o.heads && i % 4 === 0) m.blob(p[6]!, [0.045, 0.03, 0.045], seg(9, q, 6), (_u, v) => ({ c: mix(c.pale, c.bloom, v), thin: 0.3 }));
    }
  };

/** A stack of flat plates round a stem, small at the top, their rims wavy (Osseus). */
const plates =
  (n: number, base: number, h: number, wave: number, twist: number): Grow =>
  (m, c, r, q) => {
    const s = r() * 9;
    m.lathe(seg(10, q, 6), 4, (v) => [base * 0.32 * (1 - v * 0.75), v * h], () => ({ c: c.wood, ao: 0.5 }));
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const R = base * lerp(1, 0.24, Math.pow(t, 0.8)) * span(r, 0.92, 1.08);
      const y = h * (0.1 + 0.85 * t);
      const off: V3 = [Math.cos(i * twist + s) * R * 0.16, y, Math.sin(i * twist + s) * R * 0.16];
      const rim = (a: number) => 1 + wave * Math.sin(a * TAU * 5 + s + i) + wave * 0.6 * Math.sin(a * TAU * 11 + i * 2);
      m.lathe(
        seg(30, q, 10),
        6,
        (v, a) => {
          const k = rim(a);
          // Out along the underside, round the rim, back over the top.
          const x = v < 0.5 ? v * 2 : (1 - v) * 2;
          const dish = 0.05 * R * x * x * Math.sin(a * TAU * 3 + i);
          return [R * k * Math.sqrt(x), dish + (v < 0.5 ? -0.05 * h * (1 - x) - 0.012 : 0.018 + 0.02 * h * (1 - x))];
        },
        (v, a) => {
          const x = v < 0.5 ? v * 2 : (1 - v) * 2;
          const rib = 0.5 + 0.5 * Math.sin(a * TAU * 22);
          return { c: mix(mix(c.dark, c.main, 0.45 + 0.35 * x + 0.2 * rib), c.pale, sstep(0.72, 1, x) * 0.85), ao: v < 0.5 ? 0.42 : 0.7 + 0.3 * x, thin: 0.15 };
        },
        off,
      );
    }
  };

/** Low rounded cushions side by side (Stratum); `skin` paints them, `steps` cuts them in terraces. */
const cushions =
  (o: { n: number; size: number; h: number; steps?: number; hole?: boolean; long?: boolean }): Grow =>
  (m, c, r, q) => {
    const s = (r() * 900) | 0;
    for (let i = 0; i < o.n; i++) {
      const a = (i / o.n) * TAU + r();
      const d = i ? o.size * span(r, 0.75, 1.15) : 0;
      const R = o.size * (i ? span(r, 0.45, 0.8) : 0.9);
      const H = o.h * (i ? span(r, 0.5, 0.9) : 1);
      const at: V3 = [Math.cos(a) * d, -0.02, Math.sin(a) * d];
      m.lathe(
        seg(26, q, 10),
        o.steps ? o.steps * 4 : seg(10, q, 5),
        (v, u) => {
          let x = Math.cos(v * Math.PI * 0.5);
          let y = Math.sin(v * Math.PI * 0.5);
          if (o.steps) {
            const k = v * o.steps;
            const f = k - Math.floor(k);
            y = (Math.floor(k) + sstep(0.1, 0.55, f)) / o.steps;
            x = 1 - (Math.floor(k) + sstep(0.5, 1, f)) / o.steps;
            x = Math.pow(Math.max(0, x), 0.8);
          }
          if (o.hole) y *= 1 - 0.75 * sstep(0.45, 0.05, x);
          const w = 0.72 + 0.5 * fbm(Math.cos(u * TAU) * 1.7 + 5 + i, Math.sin(u * TAU) * 1.7 + 5, s, 3);
          return [x * R * w * (o.long ? 1 + 0.6 * Math.abs(Math.cos(u * TAU)) : 1), y * H * (0.85 + 0.3 * w)];
        },
        (v, u) => {
          const x = Math.cos(u * TAU) * (1 - v) * R;
          const z = Math.sin(u * TAU) * (1 - v) * R;
          const net = Math.abs(fbm(x * 9 + 40 + i * 7, z * 9 + 40, s + 3, 2) - 0.5);
          const vein = o.steps ? sstep(0.35, 0.5, (v * o.steps) % 1) * sstep(0.85, 0.6, (v * o.steps) % 1) : sstep(0.045, 0.012, net);
          const skin = mix(mix(c.dark, c.main, 0.4 + 0.45 * v), c.wood, 0.22 + 0.3 * fbm(x * 5 + 9, z * 5 + 9, s + 6, 3));
          return { c: mix(skin, c.pale, vein * 0.7), ao: 0.35 + 0.65 * sstep(0, 0.5, v), gloss: 0.08 };
        },
        at,
      );
    }
  };

/** A lattice ball with something round inside (Recepta). */
const cage =
  (o: { rings: number; R: number; w: number; tip: number }): Grow =>
  (m, c, r, q) => {
    const R = o.R;
    m.blob([0, R, 0], [R * 0.42, R * 0.45, R * 0.42], seg(12, q, 8), (_u, v) => ({ c: mix(c.bloom, c.glow, v), glow: 0.22, gloss: 0.4 }));
    const s = r() * TAU;
    const steps = seg(26, q, 14);
    for (let k = 0; k < o.rings; k++) {
      const tilt = (k / o.rings) * Math.PI + s;
      for (const way of [1, -1]) {
        const p: V3[] = [];
        for (let i = 0; i <= steps; i++) {
          const v = i / steps;
          const la = (v - 0.5) * Math.PI;
          const an = tilt + way * v * 2.4 + 0.25 * Math.sin(v * 14 + k);
          const out = Math.cos(la) * R;
          p.push([Math.cos(an) * out, R + Math.sin(la) * R * (v > 0.5 ? 1 + o.tip : 1), Math.sin(an) * out]);
        }
        m.tube(p, () => o.w, 5, (t) => ({ c: mix(c.dark, c.main, 0.35 + 0.65 * t), ao: 0.55 + 0.45 * t, gloss: 0.3 }));
      }
    }
  };

const anemone: Grow = (m, c, r, q) => {
  const ribs = 22;
  const H = span(r, 0.5, 0.62);
  const R = 0.42;
  m.lathe(
    seg(66, q, 22),
    seg(14, q, 7),
    (v, u) => {
      const fold = 1 + 0.045 * Math.cos(u * TAU * ribs) * (1 - v * 0.6);
      return [R * Math.pow(Math.cos(v * Math.PI * 0.5), 0.72) * (1 + 0.16 * (1 - v) ** 4) * fold, Math.sin(v * Math.PI * 0.5) * H];
    },
    (v, u) => {
      const f = 0.5 + 0.5 * Math.cos(u * TAU * ribs);
      const dots = f > 0.8 ? sstep(0.5, 0.9, Math.sin(v * 46)) : 0;
      return { c: mix(mix(c.dark, c.main, 0.25 + 0.75 * f), dots ? c.bloom : c.pale, dots ? dots * 0.8 : v * 0.35), glow: dots * 0.35, ao: (0.45 + 0.55 * f) * foot(v, 0.5), thin: 0.2, gloss: 0.2 };
    },
  );
  tuft(m, [0, H * 0.97, 0], 0.2, c, r, q);
};

/** A trunk of two stems wound round each other, arms, and a knotted ball on every arm (Brain Trees). */
const brain: Grow = (m, c, r, q) => {
  const H = span(r, 0.62, 0.78);
  for (const w of [0, Math.PI]) {
    const p: V3[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const k = 0.075 * Math.sin(Math.PI * clamp(t * 1.2, 0, 1)) + 0.02;
      p.push([Math.cos(w + t * 5) * k, t * H, Math.sin(w + t * 5) * k]);
    }
    m.tube(p, (t) => lerp(0.07, 0.045, t) * (t < 0.1 ? 1.4 - t * 4 : 1), seg(8, q, 5), (t) => ({ c: mix(c.dark, c.wood, 0.5), ao: foot(t), gloss: 0.3 }));
  }
  for (let i = 0, n = many(9, q, 6); i < n; i++) {
    const a = (i / n) * TAU + r() * 0.5;
    const from: V3 = [0, H * span(r, 0.62, 1), 0];
    const p = bend(from, dirOf(a, span(r, 0.5, 1.15)), span(r, 0.25, 0.5), -0.45, 6);
    m.tube(p, (t) => lerp(0.036, 0.017, t), 5, () => ({ c: mix(c.dark, c.wood, 0.5), gloss: 0.3 }));
    const R = span(r, 0.075, 0.125);
    const s = r() * 9;
    const knots = (u: number, v: number) => Math.sin(u * TAU * 5 + s + Math.sin(v * 13) * 1.6) * Math.sin(v * 17 + Math.sin(u * TAU * 3) * 1.5);
    m.blob(
      p[p.length - 1]!,
      [R, R, R],
      seg(20, q, 8),
      (u, v) => {
        const k = 0.5 + 0.5 * knots(u, v);
        return { c: mix(mix(c.dark, c.main, 0.3 + 0.7 * k), c.pale, k * 0.3), ao: 0.45 + 0.55 * k, thin: 0.12 };
      },
      (u, v) => 1 + 0.09 * knots(u, v),
    );
  }
};

const barkMound: Grow = (m, c, r, q) => {
  const s = (r() * 900) | 0;
  const H = span(r, 0.62, 0.85);
  m.lathe(
    seg(48, q, 18),
    seg(16, q, 8),
    (v, u) => {
      const flute = fbm(u * 22, v * 1.6, s, 3) - 0.5;
      return [(0.4 * Math.pow(1 - v, 1.25) + 0.035) * (1 + 0.5 * flute * (1 - v * 0.5)) * (1 + 0.15 * Math.sin(u * TAU * 3 + s)), v * H];
    },
    (v, u) => {
      const f = fbm(u * 22, v * 1.6, s, 3);
      return { c: mix(c.dark, c.main, sstep(0.25, 0.75, f)), ao: (0.35 + 0.9 * f) * foot(v, 0.6) };
    },
  );
  tuft(m, [0, H, 0], 0.13, c, r, q);
};

const amphora: Grow = (m, c, r, q) => {
  const s = (r() * 900) | 0;
  const skin = (u: number, v: number): Paint => {
    const net = Math.abs(fbm(u * 9, v * 7, s, 3) - 0.5);
    return { c: mix(mix(c.dark, c.main, 0.35 + 0.65 * v), c.pale, sstep(0.05, 0.01, net) * 0.8), glow: sstep(0.03, 0.0, net) * 0.12, gloss: 0.45, ao: foot(v, 0.45) };
  };
  m.blob([0, 0.2, 0], [0.3, 0.24, 0.3], seg(22, q, 10), skin);
  m.blob([0.07, 0.52, 0.02], [0.13, 0.2, 0.13], seg(16, q, 8), skin);
  m.blob([0.09, 0.82, 0.02], [0.09, 0.17, 0.09], seg(14, q, 8), skin);
  m.tube(bend([-0.18, 0.32, 0], dirOf(Math.PI, 0.35), 0.2, 0, 4), (t) => lerp(0.06, 0.035, t), seg(8, q, 5), (t) => skin(t, t));
  tuft(m, [0.09, 0.96, 0.02], 0.22, c, r, q);
};

const tubers: Grow = (m, c, r, q) => {
  for (let i = 0, n = many(8, q, 4); i < n; i++) {
    const a = (i / n) * TAU + r();
    const h = span(r, 0.3, 0.95) * (i === 0 ? 1.15 : 1);
    const p = bend([Math.cos(a) * 0.07, 0, Math.sin(a) * 0.07], dirOf(a, span(r, 0.05, 0.42)), h, -0.12, seg(26, q, 10));
    const w = span(r, 0.045, 0.07);
    m.tube(
      p,
      (t) => (t > 0.999 ? w * 0.5 : w * (0.9 + 0.16 * Math.sin(t * h * 70) + 0.35 * sstep(0.85, 1, t))),
      seg(10, q, 6),
      (t) => ({ c: t > 0.999 ? dim(c.dark, 0.5) : mix(c.dark, c.main, 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * h * 70))), ao: foot(t), gloss: 0.25 }),
    );
    if (i === 0) tuft(m, p[p.length - 1]!, 0.09, c, r, q);
  }
};

const shards: Grow = (m, c, r, q) => {
  for (let i = 0, n = many(13, q, 6); i < n; i++) {
    const a = r() * TAU;
    const d = i ? 0.05 + r() * 0.2 : 0;
    const h = i ? span(r, 0.2, 0.95) * (1.1 - d * 2.4) : 1.5;
    const lean = i ? d * 0.5 : 0.04;
    const at: V3 = [Math.cos(a) * d, -0.05, Math.sin(a) * d];
    const k = r();
    m.prism(at, add(at, mul(dirOf(a, lean), h)), span(r, 0.035, 0.065), span(r, 0.02, 0.045), 4 + ((r() * 3) | 0), r() * TAU, 1.2, (t, f) => ({ c: mix(c.dark, c.main, 0.3 + 0.35 * t + 0.35 * ((f * 7 + i) % 3) * 0.5 + 0.1 * k), ao: foot(t), gloss: 0.9, thin: 0.35 }));
  }
};

/** Roots that arch out of one stump and come down again (Ingensradices, Thargoid coral roots). */
const roots: Grow = (m, c, r, q) => {
  m.lathe(seg(14, q, 8), 6, (v, u) => [0.15 * (1 - v * 0.55) * (1 + 0.14 * Math.sin(u * TAU * 5)), v * 0.62], (v) => ({ c: mix(c.dark, c.wood, v), ao: foot(v) }));
  for (let i = 0, n = many(9, q, 6); i < n; i++) {
    const a = (i / n) * TAU + r() * 0.4;
    const reach = span(r, 0.45, 0.8);
    const up = span(r, 0.35, 0.75);
    const p: V3[] = [];
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      p.push([Math.cos(a) * reach * t, 0.3 * (1 - t) + up * Math.sin(Math.PI * t) - 0.03 * t, Math.sin(a) * reach * t]);
    }
    m.tube(p, (t) => lerp(0.06, 0.018, t), seg(7, q, 5), (t) => ({ c: mix(c.wood, c.main, 1 - Math.abs(2 * t - 1)), ao: 0.5 + 0.5 * Math.sin(Math.PI * t), gloss: 0.2 }));
  }
};

const barnacle: Grow = (m, c, r, q) => {
  m.lathe(seg(20, q, 10), 8, (v, u) => [(0.5 * Math.pow(1 - v, 1.7) + 0.09) * (1 + 0.09 * Math.sin(u * TAU * 8)), v * 0.62], (v, u) => ({ c: mix(c.dark, c.main, 0.4 + 0.3 * Math.sin(u * TAU * 8)), glow: sstep(0.93, 1, v) * 0.8, ao: foot(v, 0.5), gloss: 0.35 }));
  for (let i = 0, n = many(9, q, 6); i < n; i++) {
    const a = (i / n) * TAU;
    m.tube(bend([Math.cos(a) * 0.09, 0.5, Math.sin(a) * 0.09], dirOf(a, span(r, 0.35, 0.8)), span(r, 0.3, 0.5), -0.5, 7), (t) => 0.045 * (1 - t) + 0.002, 5, (t) => ({ c: mix(c.main, c.dark, t), gloss: 0.5 }));
  }
  m.blob([0, 0.62, 0], [0.075, 0.075, 0.075], seg(10, q, 6), () => ({ c: c.glow, glow: 0.9 }));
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

const spires: Grow = (m, c, r, q) => {
  for (let i = 0, n = many(6, q, 4); i < n; i++) {
    const a = (i / n) * TAU + r();
    const h = i ? span(r, 0.4, 0.95) : 1.6;
    const d = i ? span(r, 0.14, 0.3) : 0;
    const p = bend([Math.cos(a) * d, 0, Math.sin(a) * d], dirOf(a, i ? 0.24 : 0.03), h, -0.22, seg(14, q, 7));
    m.tube(p, (t, u) => (i ? 0.075 : 0.12) * Math.pow(1 - t, 0.8) * (1 + 0.2 * Math.cos(u * TAU * 4 + t * 7)) + 0.004, seg(16, q, 8), (t, u) => ({ c: mix(c.dark, c.main, 0.5 + 0.3 * Math.cos(u * TAU * 4 + t * 7)), glow: sstep(0.9, 1, Math.cos(u * TAU * 2 + t * 20)) * 0.4 * t, ao: foot(t), gloss: 0.6 }));
  }
};

/** Lines that branch out over the ground from one middle (Bacterium): laid on the land. */
const mat: Grow = (m, c, r, q) => {
  const R = 0.62;
  m.lathe(seg(28, q, 14), 4, (v, u) => [R * (1 - v) * (0.72 + 0.35 * fbm(u * 7, 1, 5, 2)), 0.004 + 0.02 * v], (v) => ({ c: mix(c.dark, c.main, 0.25 + 0.25 * v), ao: 0.8 }));
  const line = (x: number, z: number, a: number, len: number, w: number, d: number): void => {
    const p: V3[] = [];
    let px = x;
    let pz = z;
    for (let i = 0; i <= 6; i++) {
      p.push([px, 0.012, pz]);
      a += (r() - 0.5) * 0.55;
      px += (Math.cos(a) * len) / 6;
      pz += (Math.sin(a) * len) / 6;
    }
    m.tube(p, (t) => w * (1.15 - 0.6 * t), 5, (t) => ({ c: mix(c.main, c.pale, t * 0.7), glow: 0.1, gloss: 0.35 }));
    if (d > 0 && len > 0.08) {
      line(px, pz, a - span(r, 0.3, 0.7), len * 0.7, w * 0.72, d - 1);
      line(px, pz, a + span(r, 0.3, 0.7), len * 0.7, w * 0.72, d - 1);
    }
  };
  for (let i = 0, n = many(13, q, 7); i < n; i++) line(0, 0, (i / n) * TAU + r() * 0.3, 0.27, 0.017, q > 0.5 ? 2 : 1);
};

const fumarole =
  (life: "cups" | "rods" | "fans"): Grow =>
  (m, c, r, q) => {
    const s = (r() * 900) | 0;
    const H = span(r, 0.55, 0.75);
    const shape = (v: number, u: number): [number, number] => {
      const n = fbm(Math.cos(u * TAU) * 2.4 + 8, Math.sin(u * TAU) * 2.4 + 8 + v * 3.5, s, 4);
      return [(0.42 * Math.pow(1 - v, 0.75) + 0.05) * (0.55 + 0.95 * n), v * H * (0.8 + 0.4 * n)];
    };
    m.lathe(seg(38, q, 16), seg(16, q, 8), shape, (v, u) => ({ c: mix(dim(c.wood, 0.4), c.wood, sstep(0.3, 0.7, fbm(Math.cos(u * TAU) * 2.4 + 8, Math.sin(u * TAU) * 2.4 + 8 + v * 3.5, s, 4))), ao: foot(v, 0.5) }));
    for (let i = 0, n = many(11, q, 6); i < n; i++) {
      const u = r();
      const v = span(r, 0.12, 0.62);
      const [R, y] = shape(v, u);
      const a = u * TAU;
      const at: V3 = [Math.cos(a) * R * 0.95, y, Math.sin(a) * R * 0.95];
      if (life === "rods") m.tube(bend(at, dirOf(a, 0.3), span(r, 0.1, 0.2), 0, 3), () => 0.014, 5, (t) => ({ c: mix(c.main, c.pale, t), glow: 0.25 * t }));
      else if (life === "cups") m.lathe(seg(10, q, 6), 3, (t) => [0.02 + 0.045 * t, t * 0.1], (t) => ({ c: mix(c.dark, c.main, t), glow: 0.2 * t, thin: 0.4 }), at);
      else for (let k = 0; k < 4; k++) m.blade(bend(at, dirOf(a + (k - 1.5) * 0.5, 0.45), 0.15, -0.2, 3), (t) => 0.012 * (1.4 - t), () => ({ c: c.main, glow: 0.45 }), 0, undefined, 1);
    }
  };

const FORMS: Partial<Record<string, Grow>> = {
  "aleoida/arcus": (m, c, r, q) => {
    for (let i = 0, n = many(34, q, 14); i < n; i++) {
      const a = r() * TAU;
      m.blade(bend([0, 0, 0], dirOf(a, Math.pow(r(), 0.6) * 1.25), span(r, 0.32, 0.5), 0.05, 4), (t) => 0.018 * (1 - t) + 0.001, (t) => ({ c: mix(c.dark, c.main, t), ao: foot(t), thin: 0.35, gloss: 0.3 }), 0.6, undefined, 2);
    }
    for (let i = 0; i < 3; i++) {
      const p = bend([0, 0, 0], dirOf(r() * TAU, span(r, 0.04, 0.2)), span(r, 0.65, 0.9), 0.03, 5);
      m.tube(p, () => 0.011, 4, () => ({ c: c.wood }));
      for (let k = 0; k < many(9, q, 5); k++) m.blob(add(p[5]!, mul(dirOf(r() * TAU, r() * 1.8), 0.05)), [0.022, 0.026, 0.022], 6, () => ({ c: mix(c.wood, c.bloom, 0.4) }));
    }
  },
  "aleoida/coronamus": (m, c, r, q) => {
    const leaf = (t: number, x: number): Paint => ({ c: mix(mix(c.dark, c.main, t), c.bloom, sstep(0.65, 1, Math.abs(x)) * 0.5), ao: foot(t, 0.4), thin: 0.25, gloss: 0.3 });
    rosette(m, [0, 0, 0], many(9, q, 6), 0.95, 0.42, 0.13, -0.3, leaf, r, q, 0.8);
    rosette(m, [0, 0.03, 0], many(8, q, 5), 0.6, 0.5, 0.14, -0.18, leaf, r, q, 0.8);
    rosette(m, [0, 0.06, 0], many(6, q, 4), 0.26, 0.55, 0.13, -0.08, leaf, r, q, 0.8);
  },
  "aleoida/gravis": (m, c, r, q) => {
    const leaf = (t: number, x: number): Paint => ({ c: mix(mix(c.dark, c.main, 0.35 + 0.65 * t), c.pale, sstep(0.12, 0, Math.abs(x)) * 0.5), ao: foot(t, 0.35), thin: 0.3, gloss: 0.35 });
    rosette(m, [0, 0.01, 0], many(9, q, 6), 1.25, 0.58, 0.16, 0.02, leaf, r, q, 0.35);
    rosette(m, [0, 0.05, 0], many(6, q, 4), 0.95, 0.36, 0.12, -0.05, leaf, r, q, 0.4);
    m.blob([0, 0.17, 0], [0.085, 0.085, 0.085], seg(16, q, 8), (u, v) => ({ c: mix(dim(c.bloom, 0.6), c.bloom, 0.5 + 0.5 * Math.sin(u * TAU * 9) * Math.sin(v * 22)) }), (u, v) => 1 + 0.07 * Math.sin(u * TAU * 9) * Math.sin(v * 22));
  },
  "aleoida/spica": (m, c, r, q) => {
    const leaf = (t: number): Paint => ({ c: mix(c.dark, c.main, 0.25 + 0.6 * t), ao: foot(t, 0.4), thin: 0.3, gloss: 0.25 });
    rosette(m, [0, 0, 0], many(14, q, 8), 0.3, 0.75, 0.042, -0.08, leaf, r, q, 1);
    rosette(m, [0, 0, 0], many(9, q, 6), 0.1, 0.95, 0.045, -0.03, leaf, r, q, 1);
    m.tube(bend([0, 0.35, 0], [0.05, 1, 0], 0.42, 0, 6), (t) => 0.045 * Math.sin(Math.PI * clamp(0.1 + t * 0.9, 0, 1)) + 0.003, seg(8, q, 5), () => ({ c: c.bloom, glow: 0.1 }));
  },
  "aleoida/": (m, c, r, q) => {
    const leaf = (t: number, x: number): Paint => {
      const vein = Math.max(sstep(0.14, 0.02, Math.abs(x)), sstep(0.75, 1, Math.sin(t * 24 - Math.abs(x) * 5)) * 0.8 * sstep(1, 0.6, Math.abs(x)));
      return { c: mix(mix(c.dark, c.main, 0.3 + 0.7 * t), c.pale, vein * 0.7), ao: foot(t, 0.35), thin: 0.25, gloss: 0.4 };
    };
    rosette(m, [0, 0.01, 0], many(9, q, 6), 1.28, 0.56, 0.1, 0.06, leaf, r, q, 0.4);
    rosette(m, [0, 0.05, 0], many(7, q, 5), 0.95, 0.42, 0.09, 0, leaf, r, q, 0.5);
    m.lathe(seg(20, q, 8), 8, (v, u) => [0.115 * Math.sin(Math.PI * clamp(0.12 + 0.86 * v, 0, 1)) * (1 + 0.1 * Math.cos(u * TAU * 7)), 0.03 + v * 0.36], (v, u) => ({ c: mix(c.wood, c.bloom, 0.5 + 0.5 * Math.cos(u * TAU * 7)), ao: foot(v, 0.5), gloss: 0.3 }));
    tuft(m, [0, 0.37, 0], 0.09, { ...c, bloom: c.dark, glow: c.main }, r, q * 0.7);
  },

  "cactoida/": (m, c, r, q) => {
    const pad = (at: V3, dir: V3, len: number, w: number): V3 => {
      const p = bend(at, dir, len, 0, seg(9, q, 6));
      m.tube(p, (t) => w * Math.pow(Math.sin(Math.PI * clamp(0.08 + 0.86 * t, 0, 1)), 0.6), seg(11, q, 6), (t, u) => ({ c: mix(mix(c.dark, c.main, 0.45 + 0.55 * t), c.pale, 0.25 * (0.5 + 0.5 * Math.sin(u * TAU * 8))), ao: 0.7 + 0.3 * t, gloss: 0.3 }));
      return p[p.length - 1]!;
    };
    let at: V3 = [0, -0.03, 0];
    for (let i = 0; i < 3; i++) at = pad(at, dirOf(r() * TAU, 0.18), 0.23, 0.085 - i * 0.008);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + r();
      let b: V3 = i < 3 ? [0, span(r, 0.25, 0.45), 0] : at;
      b = pad(b, dirOf(a, 0.95), 0.18, 0.05);
      b = pad(b, dirOf(a, 0.35), 0.2, 0.058);
      if (r() < 0.6) b = pad(b, dirOf(a, 0.1), 0.15, 0.045);
      m.blob(b, [0.025, 0.03, 0.025], seg(8, q, 5), () => ({ c: c.bloom, glow: 0.08 }));
    }
  },
  "cactoida/lapis": (m, c, r, q) => {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + r();
      const d = i ? 0.42 : 0;
      const R = i ? span(r, 0.14, 0.2) : 0.25;
      const knob = (u: number, v: number) => Math.abs(Math.sin(u * TAU * 4 + (Math.floor(v * 6) % 2) * 1.6) * Math.sin(v * Math.PI * 6));
      m.blob([Math.cos(a) * d, R * 0.62, Math.sin(a) * d], [R, R * 0.85, R], seg(32, q, 12), (u, v) => ({ c: mix(dim(c.pale, 0.8), mix(c.wood, c.main, 0.5), sstep(0.1, 0.5, knob(u, v))), ao: 0.4 + 0.6 * knob(u, v), gloss: 0.35 }), (u, v) => 0.88 + 0.16 * knob(u, v));
    }
  },
  "cactoida/pullulanta": (m, c, r, q) => {
    for (let i = 0, n = many(5, q, 3); i < n; i++) {
      const a = (i / n) * TAU + r();
      const d = i ? span(r, 0.1, 0.24) : 0;
      const h = i ? span(r, 0.35, 0.85) : 1.1;
      m.tube(bend([Math.cos(a) * d, 0, Math.sin(a) * d], dirOf(a, 0.07), h, 0, 8), (t) => 0.046 * (t > 0.99 ? 0.3 : 1 + 0.05 * Math.sin(t * 40)), seg(10, q, 6), (t, u) => ({ c: mix(c.main, c.pale, 0.4 * (0.5 + 0.5 * Math.sin(u * TAU * 6))), ao: foot(t), gloss: 0.25 }));
      m.blob([Math.cos(a) * d, 0.02, Math.sin(a) * d], [0.085, 0.06, 0.085], seg(10, q, 6), () => ({ c: c.wood, ao: 0.6 }));
      if (i % 2 === 0) m.blob([Math.cos(a) * d + 0.05, h * 0.86, Math.sin(a) * d], [0.026, 0.026, 0.026], 6, () => ({ c: c.bloom }));
    }
  },
  "cactoida/peperatis": (m, c, r, q) => {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + r();
      const d = i ? 0.24 : 0;
      const h = i ? span(r, 0.2, 0.38) : 0.72;
      const w = i ? 0.09 : 0.16;
      const p = bend([Math.cos(a) * d, -0.02, Math.sin(a) * d], dirOf(a, 0.18), h, 0, 10);
      m.tube(p, (t, u) => w * (0.72 + 0.35 * t) * (1 + 0.13 * Math.cos(u * TAU * 6)), seg(24, q, 12), (t, u) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.3), 0.5 + 0.5 * Math.cos(u * TAU * 6)), ao: foot(t) * (0.7 + 0.3 * Math.cos(u * TAU * 6)), gloss: 0.25 }));
      m.blob(p[10]!, [w * 0.95, w * 0.5, w * 0.95], seg(14, q, 8), (u, v) => ({ c: mix(dim(c.bloom, 0.65), c.bloom, 0.5 + 0.5 * Math.sin(u * TAU * 8) * Math.sin(v * 20)) }));
    }
  },
  "cactoida/vermis": (m, c, r, q) => {
    for (let i = 0, n = many(17, q, 9); i < n; i++) {
      const a = (i / n) * TAU + r() * 0.3;
      const ring = i % 3;
      const h = [0.42, 0.75, 1.15][ring]! * span(r, 0.85, 1.12);
      const d = [0.21, 0.15, 0.07][ring]!;
      const p = bend([Math.cos(a) * d, -0.02, Math.sin(a) * d], dirOf(a + Math.PI, 0.12), h, 0, 8);
      m.tube(p, (t) => 0.043 * (1.15 - 0.45 * t) * (1 + 0.05 * Math.sin(t * 34 + i)), seg(8, q, 5), (t) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.55), 0.35 + 0.65 * t), ao: 0.4 + 0.6 * t * (ring === 2 ? 1 : 0.9), gloss: 0.2 }));
      if (i % 5 === 0) m.blob(p[5]!, [0.05, 0.05, 0.05], seg(8, q, 5), () => ({ c: c.bloom }));
    }
  },

  "clypeus/": (m, c, r, q) => {
    const turn = -0.6 + r() * 0.4;
    // The hood: a dark shell open to the front, and its bright lining.
    for (const lining of [false, true])
      m.grid(
        seg(18, q, 9),
        seg(16, q, 8),
        (u, v) => {
          const a = turn + Math.PI + (u - 0.5) * 3.9;
          const w = (lining ? 0.255 : 0.28) * Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.88 * v, 0, 1)), 0.7);
          return [Math.sin(a) * w + 0.06 * Math.sin(v * 3), 0.26 + v * 0.72, Math.cos(a) * w * -1];
        },
        (u, v) => (lining ? { c: mix(c.main, c.pale, 0.2 + 0.7 * Math.sin(Math.PI * v)), glow: 0.07, thin: 0.3, gloss: 0.4 } : { c: mix(c.dark, c.wood, 0.35 + 0.25 * Math.sin(v * 26) + 0.2 * Math.abs(u - 0.5)), gloss: 0.4 }),
      );
    m.blob([Math.sin(turn) * -0.02, 0.55, -0.02], [0.1, 0.12, 0.1], seg(12, q, 7), (_u, v) => ({ c: mix(c.bloom, c.pale, v), glow: 0.18, gloss: 0.5 }));
    m.tube(bend([0.02, 0, 0], [0, 1, 0], 0.32, 0, 5), (t) => lerp(0.13, 0.07, t), seg(9, q, 6), (t) => ({ c: c.dark, ao: foot(t) }));
    m.blade(bend([0, 0.05, 0], [1, 0.02, -0.3], 0.5, 0.05, 5), (t) => 0.1 * (1 - t) + 0.005, () => ({ c: c.dark, ao: 0.6, gloss: 0.3 }), 0.4);
  },
  "clypeus/margaritus": (m, c, r, q) => {
    const turn = r();
    m.grid(
      seg(26, q, 12),
      seg(14, q, 8),
      (u, v) => {
        const a = turn + (u - 0.5) * 4.9;
        const la = (v - 0.32) * Math.PI * 0.72;
        const R = 0.36 * (1 + 0.02 * Math.cos(u * 60));
        return [Math.sin(a) * Math.cos(la) * R, 0.2 + Math.sin(la) * R, Math.cos(a) * Math.cos(la) * R];
      },
      (u, v) => ({ c: mix(c.dark, c.main, 0.35 + 0.35 * Math.cos(u * 60) + 0.3 * v), ao: foot(v, 0.5), gloss: 1 }),
    );
    m.blob([0, 0.2, 0], [0.14, 0.17, 0.14], seg(12, q, 7), () => ({ c: c.bloom, glow: 0.12 }));
  },
  "clypeus/speculumi": (m, c, r, q) => {
    m.tube(bend([-0.12, -0.02, 0], [-0.25, 1, 0], 0.85, 0, 9).map((p, i): V3 => [p[0] + 0.3 * (i / 9) ** 2, p[1], p[2]]), (t, u) => 0.15 * Math.pow(1 - t, 0.6) * (1 + 0.07 * Math.cos(u * TAU * 7)) + 0.004, seg(18, q, 8), (t, u) => ({ c: mix(c.wood, c.pale, 0.3 + 0.3 * Math.cos(u * TAU * 7)), ao: foot(t), gloss: 0.4 }));
    for (let i = 0, n = many(16, q, 9); i < n; i++) m.blade(bend([0.14, 0.08, 0], dirOf(r() * TAU, r() * 1.4), span(r, 0.2, 0.36), 0, 3), (t) => 0.035 * (1 - t), (t) => ({ c: mix(c.dark, c.main, t), ao: 0.5 + 0.5 * t }), 0.6);
  },

  "concha/": (m, c, r, q) => {
    const R = 0.27;
    m.blob([0, R * 0.86, 0], [R, R * 0.95, R], seg(30, q, 12), (u, v) => {
      const d = Math.sin(u * TAU * 11 + (Math.floor(v * 13) % 2) * 1.5) * Math.sin(v * Math.PI * 13);
      return { c: mix(mix(c.wood, c.pale, 0.6), dim(c.dark, 0.7), sstep(0.35, 0.7, d)), ao: foot(v, 0.45), gloss: 0.2 };
    });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * TAU + r() * 0.3;
      m.blade(bend([Math.cos(a) * 0.03, R * 1.65, Math.sin(a) * 0.03], dirOf(a, 0.3), 0.36, -0.35, 6).map((p, k): V3 => [p[0] * (1 - 0.5 * (k / 6) ** 3), p[1], p[2] * (1 - 0.5 * (k / 6) ** 3)]), (t) => 0.06 * Math.sin(Math.PI * clamp(0.12 + 0.86 * t, 0, 1)), (t) => ({ c: mix(c.dark, c.main, 0.4 + 0.6 * t), thin: 0.3, gloss: 0.3 }), 0.7, [-Math.sin(a), 0, Math.cos(a)], 3);
    }
  },
  "concha/renibus": (m, c, r, q) => {
    for (const x of [-0.11, 0.11]) m.blob([x, 0.17, 0], [0.17, 0.18, 0.16], seg(18, q, 9), (_u, v) => ({ c: mix(c.dark, c.main, v), ao: foot(v, 0.45), gloss: 0.8 }));
    for (let i = 0, n = many(13, q, 8); i < n; i++) {
      const p = bend([0, 0.3, 0], dirOf((i / n) * TAU + r() * 0.5, span(r, 0.1, 0.85)), span(r, 0.3, 0.48), -0.05, 4);
      m.tube(p, () => 0.008, 4, (t) => ({ c: mix(c.main, c.pale, t), glow: 0.25 }));
      m.blob(p[4]!, [0.021, 0.021, 0.021], 6, () => ({ c: c.glow, glow: 0.75 }));
    }
  },
  "concha/biconcavis": (m, c, r, q) => {
    m.blob([0, 0.21, 0], [0.24, 0.22, 0.24], seg(28, q, 12), (u, v) => ({ c: mix(c.dark, c.main, 0.4 + 0.4 * Math.sin(u * TAU * 12 + v * 9)), ao: foot(v, 0.45), gloss: 0.35 }), (_u, v) => (v > 0.9 ? 0.86 : 1));
    const p = bend([0, 0.38, 0], [0.12, 1, 0], 0.7, 0.05, 9);
    m.tube(p, (t) => 0.02 * (1.2 - t * 0.6), 5, () => ({ c: c.dark }));
    for (let i = 0, n = many(20, q, 10); i < n; i++) m.blob(add(p[2 + (i % 8)]!, mul(dirOf(i * 2.4, 1.4), 0.055)), [0.022, 0.022, 0.022], 6, () => ({ c: c.bloom, gloss: 0.3 }));
  },
  "concha/aureolas": (m, c, r, q) => {
    m.blob([0, 0.19, 0], [0.23, 0.2, 0.2], seg(30, q, 12), (u, v) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.5), 0.5 + 0.5 * Math.cos(u * TAU * 6)), ao: foot(v, 0.45) * (0.75 + 0.25 * Math.cos(u * TAU * 6)), gloss: 0.45 }), (u) => 1 + 0.1 * Math.cos(u * TAU * 6));
    const p = bend([0, 0.36, 0], [0.08, 1, 0], 0.62, 0, 8);
    m.tube(p, () => 0.01, 5, () => ({ c: c.pale, glow: 0.12 }));
    for (let k = 3; k <= 8; k += 2) {
      const at = p[k]!;
      const R = 0.12 - k * 0.006;
      const hoop: V3[] = [];
      for (let i = 0; i <= 16; i++) hoop.push([at[0] + Math.cos((i / 16) * TAU) * R, at[1] + 0.03 * Math.sin((i / 8) * TAU), at[2] + Math.sin((i / 16) * TAU) * R]);
      m.tube(hoop, () => 0.007, 4, () => ({ c: c.pale, glow: 0.18 }));
    }
  },

  "electricae/": (m, c, r, q) => {
    const H = span(r, 0.85, 1.05);
    m.tube(bend([0, -0.02, 0], [0, 1, 0], H, 0, 12), (t) => lerp(0.095, 0.045, t) * (1 + 0.14 * Math.sin(t * 26)), seg(10, q, 6), (t) => ({ c: mix(c.dark, c.main, 0.3 + 0.4 * t), glow: 0.02, ao: foot(t), gloss: 0.7 }));
    for (let k = 0; k < 4; k++) {
      const y = H * (0.26 + k * 0.235);
      const n = many(6, q, 4);
      for (let i = 0; i < n; i++) {
        const a = ((i + (k % 2) * 0.5) / n) * TAU + r() * 0.2;
        m.blade(bend([0, y, 0], dirOf(a, 1.05 - k * 0.14), 0.42 - k * 0.045, -0.12, 6), (t) => 0.05 * Math.sin(Math.PI * clamp(0.2 + 0.76 * t, 0, 1)), (t, x) => ({ c: mix(c.main, c.pale, Math.abs(x) * 0.6), glow: 0.03 + 0.4 * sstep(0.6, 1, Math.abs(x)) * t, thin: 0.4, gloss: 0.7 }), 0.5, [-Math.sin(a), 0, Math.cos(a)], 4);
      }
    }
  },
  "electricae/pluma": (m, c, r, q) => {
    m.lathe(seg(18, q, 9), 8, (v, u) => [0.17 * (1 - 0.5 * v) * (1 + 0.12 * Math.sin(u * TAU * 6)), v * 0.5], (v, u) => ({ c: mix(c.dark, c.main, 0.4 + 0.25 * Math.sin(u * TAU * 6)), glow: 0.06, ao: foot(v), gloss: 0.6 }));
    for (let i = 0, n = many(7, q, 5); i < n; i++) {
      const a = (i / n) * TAU + r() * 0.2;
      m.blade(bend([Math.cos(a) * 0.05, 0.42, Math.sin(a) * 0.05], dirOf(a, 0.28), span(r, 0.62, 0.85), 0.05, 9), (t) => 0.075 * Math.pow(Math.sin(Math.PI * clamp(0.14 + 0.82 * t, 0, 1)), 0.6), (t, x) => ({ c: mix(c.main, c.glow, sstep(0.55, 1, Math.abs(x))), glow: 0.02 + 0.6 * sstep(0.62, 1, Math.abs(x)) * (0.55 + 0.45 * Math.sin(t * 50)), ao: 0.6 + 0.4 * t, thin: 0.25, gloss: 0.6 }), 0.7, [-Math.sin(a), 0, Math.cos(a)], 6);
    }
  },

  "fonticulua/campestris": (m, c, r, q) => {
    for (let i = 0, n = many(5, q, 4); i < n; i++) {
      const a = (i / n) * TAU + r();
      const p = bend([0, 0, 0], dirOf(a, i ? 0.5 : 0.1), span(r, 0.3, 0.72), -0.3, 6);
      m.tube(p, (t) => lerp(0.04, 0.02, t), 6, (t) => ({ c: c.main, ao: foot(t), gloss: 0.4 }));
      const R = span(r, 0.13, 0.24);
      const w = r() * TAU;
      m.lathe(seg(20, q, 10), 5, (v, u) => [R * Math.sqrt(v) * (1 + 0.16 * Math.cos(u * TAU + w)), 0.07 * v * v + 0.06 * v * Math.cos(u * TAU * 2 + w)], (v) => ({ c: mix(c.main, c.pale, 0.25 + 0.5 * v), thin: 0.35, gloss: 0.8 }), p[6]!);
    }
  },
  "fonticulua/fluctus": (m, c, r, q) => {
    const berries = (at: V3, n: number, R: number) => {
      for (let k = 0; k < n; k++) m.blob(add(at, mul(dirOf(r() * TAU, r() * 2), R)), [0.032, 0.045, 0.032], seg(8, q, 5), (_u, v) => ({ c: mix(c.dark, c.main, 0.4 + 0.6 * v), gloss: 0.5, thin: 0.2 }));
    };
    m.tube(bend([0, 0, 0], [0.06, 1, 0], 0.85, 0, 8), (t) => lerp(0.13, 0.06, t), seg(12, q, 7), (t) => ({ c: mix(c.wood, c.pale, 0.35), ao: foot(t) }));
    for (let i = 0; i < 5; i++) {
      const p = bend([0.03, span(r, 0.45, 0.8), 0], dirOf((i / 5) * TAU + r() * 0.5, 0.75), span(r, 0.2, 0.34), -0.35, 5);
      m.tube(p, (t) => lerp(0.05, 0.035, t), 6, () => ({ c: mix(c.wood, c.pale, 0.35) }));
      berries(p[5]!, many(12, q, 7), 0.075);
    }
    berries([0.06, 0.88, 0], many(16, q, 8), 0.095);
  },
  "fonticulua/segmentatus": (m, c, r, q) => {
    for (let k = 0; k < 6; k++) {
      const R = lerp(0.32, 0.07, k / 5);
      const s = r() * 9;
      m.lathe(seg(48, q, 18), 4, (v, u) => [R * (0.35 + 0.65 * v) * (1 + 0.12 * v * Math.sin(u * TAU * 9 + s)), 0.05 + k * 0.1 + 0.09 * v * (0.6 + 0.6 * Math.sin(u * TAU * 9 + s + 1))], (v) => ({ c: mix(c.dark, mix(c.main, c.pale, v * 0.7), 0.3 + 0.7 * v), ao: 0.35 + 0.65 * v, thin: 0.35 }));
    }
  },
  "fonticulua/upupam": (m, c, r, q) => {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + r();
      const h = i ? span(r, 0.35, 0.6) : 0.95;
      const p = bend([Math.cos(a) * (i ? 0.2 : 0), 0, Math.sin(a) * (i ? 0.2 : 0)], dirOf(a, 0.15), h, 0, 8);
      m.tube(p, () => 0.028, 5, (t) => ({ c: c.dark, ao: foot(t) }));
      for (let k = 1; k <= 8; k++) m.lathe(seg(14, q, 8), 4, (v) => [Math.sin(v * Math.PI) * (0.075 + 0.05 * ((k * 5) % 3) * 0.5), 0.035 * v], (v) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.4), sstep(0.3, 0.8, v)), ao: 0.5 + 0.5 * v, gloss: 0.6 }), add(p[k]!, [0.045 * Math.cos(k * 2.3), 0, 0.045 * Math.sin(k * 2.3)]));
    }
  },
  "fonticulua/digitos": (m, c, r, q) => {
    m.blob([0, 0.02, 0], [0.24, 0.1, 0.24], seg(14, q, 8), () => ({ c: mix(c.wood, c.pale, 0.4), ao: 0.8 }));
    for (let i = 0, n = many(9, q, 5); i < n; i++) {
      const a = (i / n) * TAU + r();
      m.tube(bend([Math.cos(a) * 0.07, 0.05, Math.sin(a) * 0.07], dirOf(a, span(r, 0.1, 0.5)), span(r, 0.3, 0.62), -0.1, seg(16, q, 8)), (t, u) => 0.048 * (1.05 - 0.6 * t) * (1 + 0.16 * Math.sin(t * 46) * Math.cos(u * TAU * 5)), seg(12, q, 6), (t) => ({ c: mix(c.dark, c.main, 0.4 + 0.4 * Math.sin(t * 46) + 0.2 * t), ao: foot(t), gloss: 0.3 }));
    }
  },
  "fonticulua/": (m, c, r, q) => {
    // Lapida: a twisted foot and sails that curl round each other.
    m.tube(bend([0, -0.02, 0], [0.1, 1, 0], 0.34, 0, 8), (t, u) => lerp(0.1, 0.05, t) * (1 + 0.2 * Math.cos(u * TAU * 3 + t * 9)), seg(12, q, 7), (t) => ({ c: mix(c.wood, c.main, t), ao: foot(t), gloss: 0.3 }));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + r() * 0.4;
      const p: V3[] = [];
      const h = span(r, 0.55, 0.85);
      for (let k = 0; k <= 12; k++) {
        const t = k / 12;
        const w = a + t * 2.1;
        const d = 0.05 + 0.22 * Math.sin(Math.PI * t * 0.85);
        p.push([0.04 + Math.cos(w) * d, 0.3 + t * h, Math.sin(w) * d]);
      }
      m.blade(p, (t) => 0.13 * Math.pow(Math.sin(Math.PI * clamp(0.12 + 0.88 * t, 0, 1)), 0.8), (t, x) => ({ c: mix(mix(c.dark, c.main, 0.4 + 0.6 * t), c.pale, Math.abs(x) * 0.55), thin: 0.5, gloss: 0.6 }), 0.7, [-Math.sin(a + 1), 0, Math.cos(a + 1)], 4);
    }
  },

  "frutexa/flammasis": (m, c, r) => {
    m.tube(bend([0, 0, 0], [0, 1, 0], 0.28, 0, 3), () => 0.02, 5, (t) => ({ c: c.wood, ao: foot(t) }));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU + 0.35 + r() * 0.4;
      const p = bend([0, 0.24, 0], dirOf(a, 1.05), 0.62, 0.12, 12);
      m.tube(p, (t) => 0.013 * (1.2 - t), 4, () => ({ c: c.wood }));
      for (let k = 1; k <= 12; k++) {
        const h = 0.34 * Math.sin(Math.PI * clamp(0.18 + (k / 12) * 0.74, 0, 1));
        m.blade(bend(p[k]!, [0, 1, 0], h, 0, 2), (t) => 0.017 * (1.1 - t), (t) => ({ c: mix(c.dark, c.main, 0.3 + 0.7 * t), thin: 0.5 }), 0.2, [Math.cos(a), 0, Math.sin(a)], 1);
      }
    }
  },
  "frutexa/collum": bush({ twigs: 34, h: 0.55, wide: 1.1, leaf: 0.05, heads: true }),
  "frutexa/sponsae": bush({ twigs: 26, h: 0.85, wide: 0.55, leaf: 0.08, heads: true }),
  "frutexa/flabellum": bush({ twigs: 40, h: 0.55, wide: 1.2, leaf: 0.12 }),
  "frutexa/fera": bush({ twigs: 44, h: 0.52, wide: 1.35, leaf: 0.07 }),
  "frutexa/metallicum": bush({ twigs: 44, h: 0.95, wide: 0.6, leaf: 0.06 }),
  "frutexa/": bush({ twigs: 60, h: 0.7, wide: 0.95, leaf: 0.06 }),

  "fumerola/aquatis": fumarole("cups"),
  "fumerola/extremus": fumarole("fans"),
  "fumerola/": fumarole("rods"),

  "fungoida/bullarum": (m, c, r, q) => {
    const ball = (at: V3, R: number) => {
      const net = r() * 9;
      m.blob(at, [R, R, R], seg(14, q, 7), (u, v) => ({ c: mix(mix(c.main, c.pale, v * 0.5), c.dark, sstep(0.75, 1, Math.abs(Math.sin(u * TAU * 4 + net) * Math.sin(v * 12))) * 0.35), glow: 0.1, thin: 0.45, gloss: 0.35 }));
    };
    m.tube(bend([0, 0, 0], [0.05, 1, 0], 0.62, 0, 6), (t) => lerp(0.05, 0.03, t), seg(8, q, 5), (t) => ({ c: c.wood, ao: foot(t) }));
    for (let i = 0, n = many(9, q, 6); i < n; i++) {
      const p = bend([0.02, span(r, 0.35, 0.62), 0], dirOf((i / n) * TAU + r(), span(r, 0.25, 1.05)), span(r, 0.2, 0.42), -0.25, 4);
      m.tube(p, () => 0.013, 4, () => ({ c: c.wood }));
      ball(p[4]!, span(r, 0.055, 0.085));
      ball(add(p[3]!, [(r() - 0.5) * 0.12, 0.03, (r() - 0.5) * 0.12]), span(r, 0.04, 0.065));
      ball(add(p[4]!, [(r() - 0.5) * 0.15, -0.05, (r() - 0.5) * 0.15]), span(r, 0.035, 0.055));
    }
  },
  "fungoida/gelata": (m, c, r, q) => {
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + r();
      const k = i ? span(r, 0.55, 0.85) : 1;
      const at: V3 = [Math.cos(a) * 0.17, 0, Math.sin(a) * 0.17];
      m.lathe(seg(16, q, 8), 10, (v) => [k * 0.115 * (0.85 + 0.32 * Math.sin(v * Math.PI * 1.15 - 0.2)), v * 0.5 * k], (v) => ({ c: mix(dim(c.wood, 0.6), c.wood, 0.5 + 0.5 * Math.sin(v * 60)), ao: foot(v) }), at);
      rosette(m, [at[0], 0.47 * k, at[2]], many(9, q, 6), 0.42, 0.33 * k, 0.05 * k, 0.05, (t) => ({ c: mix(mix(c.dark, c.main, 0.5 + 0.5 * t), c.bloom, sstep(0.75, 1, t) * 0.4), thin: 0.45, ao: 0.5 + 0.5 * t }), r, q, 0.7);
    }
  },
  "fungoida/setisis": (m, c, r, q) => {
    for (let i = 0, n = many(80, q, 24); i < n; i++) {
      const x = (r() - 0.5) * 0.95;
      const z = (r() - 0.5) * 0.36 + 0.08 * Math.sin(x * 7);
      const h = span(r, 0.24, 0.42);
      const a = r() * TAU;
      m.tube(bend([x, 0, z], dirOf(a, 0.14), h, 0, 4), (t) => 0.0125 * (1 - 0.35 * t), 4, (t) => ({ c: mix(mix(c.dark, c.main, 0.3 + 0.7 * t), c.bloom, sstep(0.86, 0.92, t)), glow: sstep(0.9, 1, t) * 0.12, ao: foot(t, 0.2), thin: 0.2 }));
    }
  },
  "fungoida/": (m, c, r, q) => {
    // Stabitis: columns in bundles, like basalt.
    for (let k = 0; k < 2; k++) {
      const cx = k ? 0.34 : 0;
      const H = k ? 0.55 : 1.25;
      for (let i = 0, n = many(k ? 8 : 17, q, 6); i < n; i++) {
        const d = Math.sqrt(i / n) * (k ? 0.09 : 0.14);
        const a = i * 2.4;
        const h = H * (1.05 - d * 4.2) * span(r, 0.85, 1.08);
        const at: V3 = [cx + Math.cos(a) * d, -0.03, Math.sin(a) * d];
        m.prism(at, add(at, [h * 0.08, Math.max(0.12, h), 0]), 0.034, 0.028, 6, r(), 0.35, (t, f) => ({ c: mix(c.dark, mix(c.main, c.pale, 0.3 * t), 0.5 + 0.4 * t + 0.1 * (f % 2)), ao: foot(t), gloss: 0.4, thin: 0.15 }));
      }
    }
  },

  "osseus/fractus": (m, c, r, q) => {
    m.tube(bend([0, -0.02, 0], [0.05, 1, 0], 0.42, 0, 6), (t) => lerp(0.1, 0.06, Math.sin(t * 2)), seg(10, q, 6), (t) => ({ c: c.wood, ao: foot(t) }));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + r() * 0.3;
      m.blade(bend([0.02, 0.38, 0], dirOf(a, 0.95), 0.46, -0.22, 8), (t) => 0.13 * Math.pow(Math.sin(Math.PI * clamp(0.1 + 0.85 * t, 0, 1)), 0.6) * (1 + 0.18 * Math.sin(t * 40)), (t, x) => ({ c: mix(mix(c.dark, c.main, 0.3 + 0.6 * t), c.pale, sstep(0.7, 1, Math.abs(x)) * 0.8), ao: 0.5 + 0.5 * t, thin: 0.12 }), 0.45, [-Math.sin(a), 0, Math.cos(a)], 4);
    }
  },
  "osseus/pumice": (m, c, r, q) => {
    m.tube(bend([0, -0.02, 0], [0.03, 1, 0], 0.5, 0, 6), (t) => lerp(0.05, 0.075, t), seg(9, q, 6), (t) => ({ c: c.pale, ao: foot(t) }));
    const turn = (r() - 0.5) * 0.9;
    for (const side of [1, -1])
      m.grid(seg(40, q, 16), seg(14, q, 6), (u, v) => {
        const R = 0.4 * v * (1 + 0.05 * Math.sin(u * TAU * 9));
        const x = Math.cos(u * TAU) * R;
        return [x * Math.cos(turn), 0.72 + Math.sin(u * TAU) * R, x * Math.sin(turn) + side * 0.05 * (1 - v * v) * Math.cos(turn)];
      }, (u, v) => {
        const hole = Math.sin(u * TAU * Math.round(4 + v * 14)) * Math.sin(v * Math.PI * 6);
        return { c: mix(mix(c.pale, c.wood, 0.25), mix(c.dark, c.main, sstep(0.86, 0.95, v)), Math.max(sstep(0.2, 0.6, hole), sstep(0.86, 0.95, v))), ao: 1 - 0.6 * sstep(0.2, 0.7, hole) };
      }, true);
  },
  "osseus/discus": (m, c, r, q) => {
    for (let i = 0; i < 3; i++) {
      const at: V3 = i ? [span(r, 0.3, 0.5) * (i === 1 ? 1 : -1), 0, span(r, 0.05, 0.3)] : [0, 0, 0];
      const R = i ? span(r, 0.14, 0.2) : 0.36;
      const turn = (r() - 0.5) * 0.8;
      m.grid(seg(34, q, 14), 7, (u, v) => {
        const x = Math.cos(u * TAU) * R * v;
        return [at[0] + x * Math.cos(turn), at[1] + R * 0.72 + Math.sin(u * TAU) * R * v * (1 + 0.04 * Math.sin(u * TAU * 7)), at[2] + x * Math.sin(turn) - 0.05 * (1 - v * v)];
      }, (u, v) => ({ c: mix(c.pale, c.main, sstep(0.72, 0.9, v)), glow: 0.1 + 0.16 * (1 - v) + 0.25 * sstep(0.8, 1, Math.sin(u * TAU * 30)) * v, thin: 0.5 }), true);
    }
  },
  "osseus/pellebantus": (m, c, r, q) => {
    m.tube(bend([0, -0.02, 0], [0.02, 1, 0], 0.62, 0, 6), (t) => lerp(0.075, 0.05, t), seg(9, q, 6), (t) => ({ c: mix(c.wood, c.pale, 0.4), ao: foot(t) }));
    for (let i = 0; i < 6; i++) {
      const top = i < 2;
      const R = top ? 0.38 - i * 0.05 : span(r, 0.1, 0.17);
      const y = top ? 0.62 - i * 0.12 : 0.36 - (i - 2) * 0.085;
      const s = r() * 9;
      m.lathe(seg(28, q, 12), 6, (v, u) => {
        const x = v < 0.5 ? v * 2 : (1 - v) * 2;
        return [R * Math.sqrt(x) * (1 + 0.07 * Math.sin(u * TAU * 5 + s)), (v < 0.5 ? -0.018 : 0.012) * (1 - x) + 0.05 * x * x];
      }, (v) => {
        const x = v < 0.5 ? v * 2 : (1 - v) * 2;
        return { c: mix(mix(c.dark, c.main, 0.55), c.pale, 0.2 + 0.6 * x), ao: v < 0.5 ? 0.45 : 1, thin: 0.15 };
      }, top ? [0.02 + i * 0.08, y, 0] : [0.09, y, -0.05]);
    }
  },
  "osseus/spiralis": plates(5, 0.44, 0.42, 0.05, 1.3),
  "osseus/": plates(8, 0.36, 0.78, 0.035, 0.9),

  "recepta/conditivus": (m, c, r, q) => {
    const s = (r() * 900) | 0;
    m.blob([0, 0.27, 0], [0.27, 0.28, 0.27], seg(26, q, 12), (u, v) => {
      const eye = sstep(0.3, 0.2, Math.hypot((((u * 4) % 1) - 0.5) * 1.2, (((v * 2.4) % 1) - 0.5)));
      return { c: mix(mix(c.dark, c.wood, fbm(u * 16, v * 9, s, 3)), c.main, eye), glow: eye * 0.3, ao: foot(v, 0.45), gloss: 0.5 };
    }, (u, v) => 0.94 + 0.12 * fbm(u * 8, v * 6, s, 2));
  },
  "recepta/deltahedronix": cage({ rings: 3, R: 0.36, w: 0.042, tip: 0.5 }),
  "recepta/": cage({ rings: 7, R: 0.36, w: 0.021, tip: 0.15 }),

  "stratum/laminamus": cushions({ n: 4, size: 0.5, h: 0.34, steps: 7 }),
  "stratum/frigus": cushions({ n: 3, size: 0.45, h: 0.26, hole: true }),
  "stratum/limaxus": cushions({ n: 2, size: 0.46, h: 0.27, long: true }),
  "stratum/cucumisis": (m, c, r, q) => {
    for (let i = 0; i < 4; i++) {
      const a = r() * TAU;
      const at: V3 = [(r() - 0.5) * 0.7, 0.07, (r() - 0.5) * 0.6];
      const len = span(r, 0.5, 0.85);
      m.tube(bend(add(at, mul([Math.cos(a), 0, Math.sin(a)], -len / 2)), [Math.cos(a), 0.05, Math.sin(a)], len, 0.05, 8), (t) => 0.115 * Math.pow(Math.sin(Math.PI * clamp(0.06 + 0.9 * t, 0, 1)), 0.35), seg(12, q, 7), (t, u) => ({ c: mix(c.dark, c.main, 0.5 + 0.5 * Math.sin(u * TAU * 5 + t * 4)), ao: 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(u * TAU)), gloss: 0.15 }));
    }
  },
  "stratum/araneamus": (m, c, r, q) => {
    const s = r() * 9;
    const n = 9;
    m.lathe(seg(72, q, 27), 8, (v, u) => {
      const ray = Math.pow(0.5 + 0.5 * Math.cos(u * TAU * n + s), 1.4);
      return [(1 - v) * lerp(0.38, 0.78, ray * (1 - v)), 0.015 + 0.16 * sstep(0.35, 1, v) + 0.05 * ray * v * (1 - v) * 4];
    }, (v, u) => ({ c: mix(mix(c.dark, c.main, 0.5 + 0.5 * v), c.pale, 0.35 * Math.pow(0.5 + 0.5 * Math.cos(u * TAU * n + s), 3)), ao: 0.7 + 0.3 * v }));
    for (let i = 0, k = many(14, q, 7); i < k; i++) {
      const a = i * 2.4;
      const d = Math.sqrt(i / k) * 0.2;
      m.blob([Math.cos(a) * d, 0.18 - d * 0.35, Math.sin(a) * d], [0.075, 0.07, 0.075], seg(9, q, 6), (_u, v) => ({ c: mix(c.main, c.pale, v), ao: 0.5 + 0.5 * v }));
    }
  },
  "stratum/": cushions({ n: 6, size: 0.36, h: 0.17 }),

  "tubus/cavas": canes({ n: 7, h: [0.5, 1.5], w: 0.042, joint: 0.26, lean: 0.05, band: 0.1, cup: 0.22 }),
  "tubus/compagibus": canes({ n: 5, h: [0.7, 1.35], w: 0.045, joint: 0.12, lean: 0.06, band: 0.3, crown: true }),
  "tubus/sororibus": (m, c, r, q) => {
    canes({ n: 9, h: [0.4, 1], w: 0.045, joint: 0.12, lean: 0.55, band: 0.12, cup: 0.12 })(m, c, r, q);
    for (let i = 0; i < 3; i++) tuft(m, mul(dirOf((i / 3) * TAU, 0.3), span(r, 0.6, 0.9)), 0.1, c, r, q * 0.6);
  },
  "tubus/conifer": canes({ n: 8, h: [0.4, 1.35], w: 0.05, joint: 0.17, lean: 0.04, band: 0.16, cup: 0.3 }),
  "tubus/": canes({ n: 7, h: [0.25, 1.45], w: 0.062, joint: 0.19, lean: 0.03, band: 0.34, cup: 0.2 }),

  "tussock/albata": grass(46, 0.72, 1.35, "wheat"),
  "tussock/capillum": grass(110, 0.65, 0.8, "none"),
  "tussock/divisa": grass(80, 0.98, 0.8, "none"),
  "tussock/ignis": grass(90, 0.78, 1.0, "none"),
  "tussock/ventusa": grass(100, 1.04, 0.35, "none"),
  "tussock/triticum": grass(90, 0.85, 1.0, "wheat"),
  "tussock/pennata": grass(100, 0.65, 1.15, "wheat"),
  "tussock/pennatis": grass(100, 0.65, 1.15, "wheat"),
  "tussock/stigmasis": grass(130, 0.72, 1.25, "white"),
  "tussock/": grass(100, 0.78, 1.1, "wheat"),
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
  bacterium: mat,
  amphora,
  anemone,
  bark: barkMound,
  electricae: FORMS["electricae/"]!,
  fonticulua: FORMS["fonticulua/"]!,
  fumerola: FORMS["fumerola/"]!,
  radicoida: roots,
  recepta: FORMS["recepta/"]!,
  tubers,
  barnacle,
  coral,
  spire: spires,
};

/** The kinds that lie on the ground and follow it. */
export const FLAT: ReadonlySet<PlantKind> = new Set<PlantKind>(["bacterium", "stratum"]);

/** How wide a plant's foot is: what it darkens round itself, and how much room it is given. */
export const FOOT: Partial<Record<PlantKind, number>> = {
  bacterium: 0.62,
  stratum: 0.75,
  bark: 0.45,
  anemone: 0.45,
  fumerola: 0.5,
  barnacle: 0.6,
  radicoida: 0.75,
  aleoida: 0.45,
  tussock: 0.4,
  frutexa: 0.42,
};

/** Pushes one plant into the mesh, where the mesh stands now. */
export function grow(m: Mesh, kind: PlantKind, form: string, c: PlantColours, r: () => number, q: number): void {
  (FORMS[`${kind}/${form}`] ?? GROW[kind])(m, c, r, q);
}

/** The forms that have a shape of their own, "genus/species" (for the tests). */
export const FORM_KEYS = Object.keys(FORMS);
