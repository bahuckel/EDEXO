/**
 * The plants of the header artwork that lie on the ground (Bacterium, Stratum), each after the photographs of its
 * species: one sheet draped over the land, its pattern and its bumps from a function of the place. Where the plant is
 * not, the sheet runs below the ground, so its edge is as ragged as the plant's and the land shows between its threads.
 */
import { bend, type Mesh } from "./mesh";
import { cells, many, mix, seg, span, wave, type Grow, type PlantColours, type Rnd } from "./growKit";
import { TAU, clamp, fbm, sstep, type Rgb } from "./maths";

/** What the plant is at a place: how high it stands there (below 0: only ground), and its look. */
interface Spot {
  up: number;
  c: Rgb;
  ao?: number;
  glow?: number;
  gloss?: number;
}
/** `x` to the right and `z` away from the viewer, the plant about as far as 1; `rad` is the distance from its middle. */
type Skin = (x: number, z: number, rad: number) => Spot;

const BELOW = -0.09;

/** A sheet `wide` to each side and `deep` to the front and back, cut into `n` cells across. */
function sheet(m: Mesh, wide: number, deep: number, n: number, q: number, skin: Skin): void {
  const nu = seg(n, q, 22);
  const nv = seg(n * 0.62, q, 14);
  const spots: Spot[] = [];
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const x = (i / nu - 0.5) * 2;
      const z = (j / nv - 0.5) * 2;
      const s = skin(x, z, Math.hypot(x, z));
      if (i === 0 || j === 0 || i === nu || j === nv) s.up = BELOW;
      spots.push(s);
    }
  const at = (u: number, v: number) => spots[Math.round(v * nv) * (nu + 1) + Math.round(u * nu)]!;
  m.grid(
    nu,
    nv,
    (u, v) => [(u - 0.5) * 2 * wide, at(u, v).up, (v - 0.5) * 2 * deep],
    (u, v) => {
      const { c, ao, glow, gloss } = at(u, v);
      return { c, ao, glow, gloss };
    },
  );
}

/** How far inside its ragged edge a place is: 0 at the edge, about 0.8 in the middle. */
const inside = (x: number, z: number, rad: number, s: number, rag: number) => {
  const a = Math.atan2(z, x);
  return 0.84 + rag * (fbm(Math.cos(a) * 2.2 + 7, Math.sin(a) * 2.2 + 7, s, 3) - 0.5) - rad;
};

/**
 * One Bacterium: its pattern inside a ragged edge. `main` is its raised part, `dark` its lines or grooves; the colour
 * its variant is named after is the faint light they give.
 */
const bacterium =
  (rag: number, pattern: (c: PlantColours, s: number, r: Rnd) => Skin): Grow =>
  (m, c, r, q) => {
    const s = (r() * 900) | 0;
    const skin = pattern(c, s, r);
    sheet(m, 0.98, 1.9, 132, q, (x, z, rad) => {
      const e = inside(x, z, rad, s, rag);
      const p = skin(x, z, rad);
      const rim = sstep(0, 0.1, e);
      return { ao: 0.8 + 0.2 * rim, gloss: 0.15, ...p, up: e <= 0 ? BELOW : p.up < 0 ? p.up : p.up * 0.6 * rim + 0.003 };
    });
  };

const BACTERIA: Record<string, Grow> = {
  // Lines that loop like a map's contours, on the bare ground's own colour.
  "bacterium/acies": bacterium(0.5, (c, s) => (x, z) => {
    const t = fbm(x * 1.7 + 4, z * 1.7 + 4, s, 3) * 15;
    const line = sstep(0.55, 0.9, wave(t)) * sstep(0.32, 0.46, fbm(x * 2.1 + 30, z * 2.1, s + 4, 2));
    return { up: 0.018 - 0.016 * line, c: mix(mix(c.soil, c.main, 0.35), c.dark, line), ao: 1 - 0.5 * line };
  }),
  // A maze of stripes, finer in the middle, its outer tongues edged pale.
  "bacterium/alcyoneum": bacterium(0.75, (c, s) => (x, z, rad) => {
    const k = 5.6 - 1.9 * Math.min(1, rad);
    const t = fbm(x * k + 9, z * k + 9, s, 2) * 5.2;
    const groove = sstep(0.42, 0.72, wave(t));
    return { up: 0.026 * (1 - groove), c: mix(mix(c.soil, c.pale, 0.12 + 0.5 * sstep(0.62, 0.86, rad)), c.dark, groove), ao: 1 - 0.6 * groove };
  }),
  // Pale rings one in another, their edges wavy.
  "bacterium/aurasus": bacterium(0.3, (c, s) => (x, z, rad) => {
    const t = rad * 6.4 + (fbm(x * 2.6 + 5, z * 2.6 + 5, s, 3) - 0.5) * 3 + (fbm(x * 9, z * 9, s + 3, 2) - 0.5) * 0.8;
    const ridge = sstep(0.2, 0.75, wave(t));
    return { up: 0.012 + 0.05 * ridge, c: mix(c.dark, mix(c.main, c.pale, 0.3 * ridge), 0.12 + 0.88 * ridge), ao: 0.4 + 0.6 * ridge };
  }),
  // Round pale cells between darker channels, small ones in patches.
  "bacterium/bullaris": bacterium(0.35, (c, s) => (x, z) => {
    const k = fbm(x * 1.3 + 3, z * 1.3, s, 2) > 0.52 ? 9 : 5.2;
    const [e, id] = cells(x * k + 20, z * k + 20, s);
    const cell = sstep(0.05, 0.22, e);
    return { up: 0.03 * cell, c: mix(c.dark, mix(c.main, c.pale, 0.15 + 0.4 * id), cell), ao: 0.55 + 0.45 * cell };
  }),
  // Lumps grown together, with gaps where the ground shows.
  "bacterium/cerbrus": bacterium(0.4, (c, s) => (x, z, rad) => {
    const [e, id] = cells(x * 6 + 20, z * 6 + 20, s);
    if (id < 0.12 || rad + id * 0.3 > 1.02) return { up: BELOW, c: c.dark };
    const dome = Math.sqrt(sstep(0, 0.42, e));
    const grain = fbm(x * 16, z * 16, s + 2, 2);
    return { up: e < 0.03 ? -0.01 : 0.05 * dome, c: mix(c.dark, mix(c.main, c.pale, grain * 0.5), 0.2 + 0.8 * dome * (0.55 + 0.7 * grain)), ao: 0.45 + 0.55 * dome };
  }),
  // Tufts strewn over the ground, thick in places.
  "bacterium/informem": (m, c, r, q) => {
    bacterium(0.9, (k, s) => (x, z) => {
      const n = fbm(x * 4.6 + 9, z * 4.6 + 9, s, 4) + 0.35 * (fbm(x * 1.2, z * 1.2, s + 5, 2) - 0.5);
      const t = sstep(0.54, 0.7, n);
      return { up: t > 0.02 ? 0.014 * t : BELOW, c: mix(k.dark, k.main, t), ao: 0.6 + 0.4 * t };
    })(m, c, r, q);
    for (let i = 0, n = many(210, q, 24); i < n; i++) {
      const a = r() * TAU;
      const d = Math.sqrt(r()) * 0.8;
      const x = Math.cos(a) * d * 0.98;
      const z = Math.sin(a) * d * 1.9;
      const col = mix(c.main, r() < 0.5 ? c.dark : c.pale, r() * 0.5);
      for (let k = 0; k < 4; k++) m.blade(bend([x, 0, z], [Math.cos(k * 1.9 + i), 0.9, Math.sin(k * 1.9 + i)], span(r, 0.06, 0.11), 0.15, 2), (t) => 0.012 * (1.1 - t), () => ({ c: col, thin: 0.3 }), 0, undefined, 1);
    }
  },
  // A round disc with lines from its middle to its rim.
  "bacterium/nebulus": bacterium(0.05, (c, s) => (x, z, rad) => {
    const a = Math.atan2(z, x) / TAU;
    const w = (fbm(x * 3.2 + 8, z * 3.2 + 8, s, 3) - 0.5) * 1.6;
    const line = Math.max(sstep(0.84, 0.99, wave(a * 23 + w)), sstep(0.35, 0.6, rad) * sstep(0.84, 0.99, wave(a * 46 + 0.5 + w)), sstep(0.11, 0.01, rad));
    const rim = sstep(0.7, 0.78, rad);
    return { up: 0.016 + 0.012 * rim - 0.012 * line, c: mix(mix(c.main, c.pale, 0.35 + 0.4 * rim), c.dark, line * (1 - rim * 0.7)), ao: 1 - 0.4 * line };
  }),
  // Large flat pads with broad channels between them.
  "bacterium/omentum": bacterium(0.35, (c, s) => (x, z) => {
    const [e, id] = cells(x * 2.7 + 9 + 0.4 * z, z * 3.3 + 9, s);
    const pad = sstep(0.1, 0.24, e);
    const crack = sstep(0.05, 0.015, cells(x * 6 + 40, z * 6, s + 7)[0]) * pad;
    return { up: 0.012 + 0.034 * pad, c: mix(mix(c.dark, c.main, 0.25), mix(c.main, c.pale, 0.3 + 0.5 * id), pad - crack * 0.45), ao: 0.6 + 0.4 * pad };
  }),
  // Fine ridges that flow round eddies.
  "bacterium/scopulum": bacterium(0.35, (c, s) => (x, z) => {
    const t = z * 5.5 + x * 1.4 + fbm(x * 1.1 + 6, z * 1.1 + 6, s, 2) * 9;
    const ridge = wave(t);
    return { up: 0.012 + 0.028 * ridge, c: mix(c.dark, mix(c.main, c.pale, ridge * 0.4), 0.15 + 0.85 * ridge), ao: 0.5 + 0.5 * ridge };
  }),
  // A thin web: the ground between its threads is bare.
  "bacterium/tela": bacterium(0.7, (c, s) => (x, z) => {
    const w = (fbm(x * 6, z * 6, s, 2) - 0.5) * 0.7;
    const thread = Math.max(sstep(0.16, 0.05, cells(x * 3.4 + 9 + w, z * 3.4 + 9 - w, s)[0]), 0.85 * sstep(0.17, 0.05, cells(x * 6.6 + 30 - w, z * 6.6 + 30 + w, s + 5)[0]));
    return { up: thread > 0.04 ? 0.02 * thread - 0.004 : BELOW * 0.3, c: mix(c.main, c.pale, 0.25 * thread), glow: 0.05 };
  }),
  // A thick net with finer threads across its meshes.
  "bacterium/verrata": bacterium(0.5, (c, s) => (x, z) => {
    const big = sstep(0.2, 0.09, cells(x * 2.5 + 9, z * 2.5 + 9, s)[0]);
    const fine = sstep(0.13, 0.04, cells(x * 6.5 + 30, z * 6.5 + 30, s + 5)[0]);
    const thread = Math.max(big, 0.6 * fine);
    return { up: thread > 0.04 ? 0.045 * thread - 0.004 : BELOW * 0.3, c: mix(c.dark, c.main, big > 0.4 ? 0.35 + 0.65 * big : 0.35), glow: 0.03, gloss: 0.3 };
  }),
  // Cobbles, long ones, close together.
  "bacterium/vesicula": bacterium(0.3, (c, s) => (x, z) => {
    const [e, id] = cells(x * 5.2 + 20, z * 7 + 20 + x, s);
    const dome = Math.sqrt(sstep(0, 0.3, e));
    return { up: 0.008 + 0.036 * dome, c: mix(c.dark, mix(c.main, c.pale, 0.5 * id), sstep(0.05, 0.2, e)), ao: 0.4 + 0.6 * dome };
  }),
  // Stripes that swirl.
  "bacterium/volu": bacterium(0.4, (c, s) => (x, z) => {
    const w = fbm(x * 1.4 + 5, z * 1.4 + 5, s, 2) * 2.4;
    const t = fbm(x * 1.5 + w, z * 1.5 - w, s + 6, 2) * 17;
    const ridge = sstep(0.15, 0.8, wave(t));
    return { up: 0.01 + 0.03 * ridge, c: mix(c.dark, mix(c.main, c.pale, 0.35 * ridge), 0.2 + 0.8 * ridge), ao: 0.5 + 0.5 * ridge };
  }),
};

/** A lobe of a cushion: its middle, its two half widths, the way the long one points, and its height. */
interface Lobe {
  x: number;
  z: number;
  a: number;
  b: number;
  turn: number;
  h: number;
}
/** Lobes grown into one body: its height at a place, below the ground beside it. `steep` nears an upright rim. */
function body(lobes: readonly Lobe[], s: number, steep = 0.42): (x: number, z: number) => number {
  return (x, z) => {
    let sum = 0;
    let high = 0;
    const wx = x + (fbm(x * 2.4 + 9, z * 2.4 + 9, s, 2) - 0.5) * 0.3;
    const wz = z + (fbm(x * 2.4 + 40, z * 2.4 + 9, s, 2) - 0.5) * 0.3;
    for (const l of lobes) {
      const dx = wx - l.x;
      const dz = wz - l.z;
      const p = (dx * Math.cos(l.turn) + dz * Math.sin(l.turn)) / l.a;
      const t = (dz * Math.cos(l.turn) - dx * Math.sin(l.turn)) / l.b;
      const k = 1 - p * p - t * t;
      if (k > 0) {
        sum += k;
        high += k * l.h;
      }
    }
    return sum > 0 ? (high / sum) * 1.12 * Math.pow(1 - Math.exp(-1.7 * sum), steep + 0.12) : BELOW;
  };
}
const round = (r: Rnd, n: number, size: number, h: number): Lobe[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU + r() * 0.9;
    const d = i ? span(r, 0.3, 0.55) : 0;
    const k = size * (i ? span(r, 0.6, 0.95) : 1.15);
    return { x: Math.cos(a) * d, z: Math.sin(a) * d, a: k * span(r, 0.9, 1.35), b: k, turn: r() * TAU, h: h * (i ? span(r, 0.55, 0.95) : 1) };
  });

/**
 * A body that lies on the ground, cut from its middle outwards so that its rim is smooth: `up` is its height at a place
 * (0 and below: beside it), `skin` its look there.
 */
function heap(m: Mesh, wide: number, deep: number, q: number, up: (x: number, z: number) => number, skin: (x: number, z: number, y: number) => { c: Rgb; dent?: number; ao?: number; gloss?: number }): void {
  const nu = seg(216, q, 40);
  const nv = seg(52, q, 12);
  const rim = Array.from({ length: nu }, (_, i) => {
    const a = (i / nu) * TAU;
    let far = 1.35;
    while (far > 0.05 && up(Math.cos(a) * far, Math.sin(a) * far) <= 0) far -= 0.03;
    let step = 0.015;
    for (let k = 0; k < 5; k++, step /= 2) far += up(Math.cos(a) * (far + step), Math.sin(a) * (far + step)) > 0 ? step : 0;
    return far;
  });
  // Where one lobe hides another from the middle the rim would jump.
  const reach = rim.map((_, i) => [-3, -2, -1, 0, 1, 2, 3].reduce((n, k) => n + rim[(i + k + nu) % nu]!, 0) / 7);
  const at = (u: number, v: number) => {
    const i = Math.round(u * nu) % nu;
    // Closer together towards the rim, where the body falls to the ground.
    const d = reach[i]! * (1 - Math.pow(v, 1.7));
    const x = Math.cos((i / nu) * TAU) * d;
    const z = Math.sin((i / nu) * TAU) * d;
    return { x, z, y: v === 0 ? -0.02 : Math.max(-0.02, up(x, z)) };
  };
  m.grid(
    nu,
    nv,
    (u, v) => {
      const { x, z, y } = at(u, v);
      return [x * wide, y > 0 ? y - (skin(x, z, y).dent ?? 0) : y, z * deep];
    },
    (u, v) => {
      const { x, z, y } = at(u, v);
      const k = skin(x, z, Math.max(0, y));
      return { c: k.c, ao: (k.ao ?? 1) * (0.42 + 0.58 * sstep(0, 0.12, y)), gloss: k.gloss ?? 0.12 };
    },
    true,
  );
}

/** One Stratum: `lobes` give its body, `skin` its look at a place `y` high. */
const stratum =
  (lobes: (r: Rnd) => Lobe[], skin: (c: PlantColours, s: number) => (x: number, z: number, y: number) => { c: Rgb; dent?: number; ao?: number; gloss?: number }, steep?: number): Grow =>
  (m, c, r, q) => {
    const s = (r() * 900) | 0;
    heap(m, 0.98, 1.25, q, body(lobes(r), s, steep), skin(c, s));
  };

const STRATA: Record<string, Grow> = {
  // Lobes under a pale net of cracks.
  "stratum/tectonicas": stratum(
    (r) => round(r, 6, 0.42, 0.24),
    (c, s) => (x, z, y) => {
      const [e, id] = cells(x * 4.4 + 9, z * 4.4 + 9 + y * 3, s);
      const line = sstep(0.14, 0.04, e);
      const skin = mix(mix(c.dark, c.main, 0.45 + 0.55 * id), c.wood, 0.25 * fbm(x * 8, z * 8, s + 2, 3));
      return { c: mix(skin, c.pale, line * 0.9), dent: -0.004 * line, gloss: 0.2 };
    },
  ),
  // Smooth mounds with thin stripes, pale and brown.
  "stratum/laminamus": stratum(
    (r) => round(r, 5, 0.46, 0.3),
    (c, s) => (x, z, y) => {
      const k = wave(y * 24 + (fbm(x * 2 + 3, z * 2, s, 2) - 0.5) * 3);
      return { c: mix(mix(c.wood, c.main, 0.5), c.pale, 0.75 * sstep(0.35, 0.8, k)), dent: 0.006 * (1 - k) };
    },
    0.7,
  ),
  // Blotched lobes: green, brown and nearly black.
  "stratum/excutitus": stratum(
    (r) => round(r, 8, 0.36, 0.26),
    (c, s) => (x, z) => {
      const n = fbm(x * 3.4 + 9, z * 3.4 + 9, s, 4);
      return { c: mix(mix(c.dark, c.main, sstep(0.36, 0.56, n)), c.wood, 0.7 * sstep(0.54, 0.66, fbm(x * 4 + 50, z * 4, s + 3, 3))) };
    },
  ),
  // One long back, cracked aslant.
  "stratum/limaxus": stratum(
    (r) => {
      const turn = (r() - 0.5) * 0.5;
      return [
        { x: 0, z: 0, a: 0.92, b: 0.36, turn, h: 0.26 },
        { x: 0.3, z: 0.12, a: 0.45, b: 0.32, turn: turn + 0.5, h: 0.2 },
      ];
    },
    (c, s) => (x, z) => {
      const crack = sstep(0.09, 0.02, cells(x * 7 + z * 5, z * 2.6 - x * 2, s)[0]);
      return { c: mix(mix(c.main, c.pale, 0.25 + 0.3 * fbm(x * 6, z * 6, s, 2)), c.dark, crack * 0.6), dent: 0.006 * crack };
    },
  ),
  // Ridges side by side, scored by dark wavy grooves.
  "stratum/paleas": stratum(
    (r) => {
      const turn = (r() - 0.5) * 0.6;
      return [-0.42, 0, 0.4].map((z, i) => ({ x: (r() - 0.5) * 0.3, z, a: span(r, 0.62, 0.86), b: 0.3, turn, h: i === 1 ? 0.3 : span(r, 0.18, 0.25) }));
    },
    (c, s) => (x, z) => {
      const t = z * 4.4 + (fbm(x * 3 + 5, z * 3 + 5, s, 3) - 0.5) * 6;
      const groove = sstep(0.55, 0.85, wave(t)) * sstep(0.3, 0.45, fbm(x * 7, z * 4, s + 3, 2));
      return { c: mix(mix(c.main, c.pale, 0.2), c.dark, groove * 0.85), dent: 0.012 * groove, ao: 1 - 0.4 * groove };
    },
  ),
  // A thick ring in layers round a hole like a funnel.
  "stratum/frigus": (m, c, r, q) => {
    const s = (r() * 900) | 0;
    const edge = (x: number, z: number, rad: number) => rad - 0.2 * (fbm((x / (rad || 1)) * 2 + 7, (z / (rad || 1)) * 2 + 7, s, 3) - 0.5);
    heap(
      m,
      0.9,
      1.1,
      q,
      (x, z) => {
        const d = edge(x, z, Math.hypot(x, z));
        return d > 0.84 ? 0 : 0.3 * Math.pow(sstep(0.84, 0.5, d), 0.6) * (0.1 + 0.9 * sstep(0.04, 0.4, d));
      },
      (x, z, y) => {
        const d = edge(x, z, Math.hypot(x, z));
        const k = wave(y * 20 + fbm(x * 3, z * 3, s, 2) * 1.5);
        return { c: mix(mix(c.dark, c.main, 0.4 + 0.6 * k), c.pale, 0.6 * sstep(0.4, 0.55, d) * k), dent: 0.008 * (1 - k), ao: 1 - 0.75 * sstep(0.34, 0.1, d) };
      },
    );
  },
  // Long bodies like cucumbers lying about, striped along.
  "stratum/cucumisis": (m, c, r, q) => {
    for (let i = 0, n = many(8, q, 5); i < n; i++) {
      const a = (r() - 0.5) * 1.8 + (i % 2 ? Math.PI : 0);
      const len = span(r, 0.4, 0.75);
      const w = span(r, 0.075, 0.12);
      const mid = [(r() - 0.5) * 1.1, w * 0.55, (r() - 0.5) * 1.5] as const;
      const p = bend([mid[0] - (Math.cos(a) * len) / 2, mid[1], mid[2] - (Math.sin(a) * len) / 2], [Math.cos(a), 0.06, Math.sin(a)], len, 0.06, 9).map((v, k, all) => {
        const b = Math.sin((k / (all.length - 1)) * Math.PI) * 0.12;
        return [v[0] - Math.sin(a) * b, v[1], v[2] + Math.cos(a) * b] as [number, number, number];
      });
      m.tube(p, (t) => w * Math.pow(Math.sin(Math.PI * clamp(0.05 + 0.9 * t, 0, 1)), 0.4), seg(20, q, 8), (t, u) => ({ c: mix(mix(c.dark, c.main, 0.8), c.pale, 0.85 * sstep(0.6, 0.9, wave(u * 7 + t * 0.6))), ao: 0.7, gloss: 0.25 }));
    }
  },
  // A web with many pointed arms, and a heap of knobs in the middle.
  "stratum/araneamus": (m, c, r, q) => {
    const s = (r() * 900) | 0;
    const arms = 13;
    heap(
      m,
      0.95,
      1.2,
      q,
      (x, z) => {
        const rad = Math.hypot(x, z);
        const ray = wave((Math.atan2(z, x) / TAU) * arms + (fbm(x * 2 + 4, z * 2 + 4, s, 2) - 0.5) * 0.7);
        const reach = 0.44 + 0.5 * Math.pow(ray, 2.2);
        return rad < reach ? 0.004 + 0.1 * Math.pow(1 - rad / reach, 0.7) * (0.45 + 0.55 * ray) : 0;
      },
      (x, z, y) => {
        const web = sstep(0.14, 0.05, cells(x * 7 + 9, z * 7 + 9, s)[0]);
        return { c: mix(mix(c.wood, c.main, 0.45), c.pale, 0.25 + 0.45 * web), dent: -0.006 * web * sstep(0, 0.03, y) };
      },
    );
    for (let i = 0; i < arms; i++) {
      const a = (i / arms) * TAU + r() * 0.2;
      const d = span(r, 0.35, 0.8);
      m.tube(bend([Math.cos(a) * d, 0, Math.sin(a) * d], [Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4], span(r, 0.07, 0.14), 0, 3), (t) => 0.02 * (1 - t) + 0.001, 5, () => ({ c: mix(c.main, c.pale, 0.4) }));
    }
    for (let i = 0, k = many(22, q, 9); i < k; i++) {
      const a = i * 2.4;
      const d = Math.sqrt(i / k) * 0.27;
      const R = 0.062 * span(r, 0.8, 1.25);
      m.blob([Math.cos(a) * d, 0.17 * (1 - (d / 0.3) ** 2) + 0.03, Math.sin(a) * d], [R, R, R], seg(9, q, 6), (_u, v) => ({ c: mix(mix(c.wood, c.main, 0.5), c.pale, 0.7 * v), ao: 0.5 + 0.5 * v }));
    }
  },
};

export const CARPETS: Record<string, Grow> = {
  ...BACTERIA,
  "bacterium/": BACTERIA["bacterium/bullaris"]!,
  ...STRATA,
  "stratum/": STRATA["stratum/tectonicas"]!,
};
