/**
 * Shapes for the header artwork's 3D ground (ground3d.ts): one growing mesh that the plants, the stones and the land
 * are pushed into, and the few solids they are made of. No canvas and no WebGL in here, so it runs in the worker and
 * in the tests.
 *
 * A vertex is a place and a normal (6 floats) and three sets of four bytes: its colour with how much it glows by
 * itself; how open to the sky it is, how much light passes through it, its shine, and whether it is ground (255); and
 * the number of the plant it belongs to (two bytes, `NO_PLANT` for the land and the stones), which grows as a whole.
 */
import { TAU } from "./maths";

export type V3 = [number, number, number];

/** What a place on a shape looks like. Colours are 0..255, the rest 0..1. */
export interface Paint {
  c: readonly [number, number, number];
  /** Shines by itself. */
  glow?: number;
  /** Open to the sky: 1 in the open, less in a fold or at a foot. */
  ao?: number;
  /** Light passes through (a leaf). */
  thin?: number;
  gloss?: number;
}

export const FLOATS = 6;
export const BYTES = 12;
export const NO_PLANT = 0xffff;

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** The direction `lean` radians away from straight up, towards `a`. */
export const dirOf = (a: number, lean: number): V3 => [Math.cos(a) * Math.sin(lean), Math.cos(lean), Math.sin(a) * Math.sin(lean)];

const byte = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0);

export class Mesh {
  f = new Float32Array(FLOATS * 4096);
  b = new Uint8Array(BYTES * 4096);
  i = new Uint32Array(3 * 8192);
  verts = 0;
  count = 0;
  // Where the next shape stands: moved, turned about the upright and scaled.
  private ox = 0;
  private oy = 0;
  private oz = 0;
  private co = 1;
  private si = 0;
  private k = 1;
  private plant = NO_PLANT;
  private ground: ((x: number, z: number) => number) | null = null;
  // The sheet being pushed: its places and its normals.
  private fi = new Float32Array(3 * 256);
  private fn = new Float32Array(3 * 256);

  /** Everything pushed after this stands at `x, y, z`, turned by `turn`, `k` times as large; `plant` is its number. */
  place(x: number, y: number, z: number, turn = 0, k = 1, plant = NO_PLANT): this {
    this.ox = x;
    this.oy = y;
    this.oz = z;
    this.co = Math.cos(turn);
    this.si = Math.sin(turn);
    this.k = k;
    this.plant = plant;
    this.ground = null;
    return this;
  }

  /** What is pushed next lies on the land: `height` is the land's height at a place. */
  drape(height: (x: number, z: number) => number): this {
    this.ground = height;
    return this;
  }

  private room(verts: number, idx: number): void {
    const v = this.verts + verts;
    if (v * FLOATS > this.f.length) {
      const n = Math.max(v, this.verts * 2);
      const f = new Float32Array(n * FLOATS);
      f.set(this.f);
      this.f = f;
      const b = new Uint8Array(n * BYTES);
      b.set(this.b);
      this.b = b;
    }
    if (this.count + idx > this.i.length) {
      const i = new Uint32Array(Math.max(this.count + idx, this.i.length * 2));
      i.set(this.i);
      this.i = i;
    }
  }

  private put(px: number, py: number, pz: number, nx: number, ny: number, nz: number, p: Paint, isGround = 0): void {
    const o = this.verts * FLOATS;
    const f = this.f;
    const { co, si, k } = this;
    const x = this.ox + (px * co - pz * si) * k;
    const z = this.oz + (px * si + pz * co) * k;
    f[o] = x;
    f[o + 1] = py * k + (this.ground ? this.ground(x, z) : this.oy);
    f[o + 2] = z;
    f[o + 3] = nx * co - nz * si;
    f[o + 4] = ny;
    f[o + 5] = nx * si + nz * co;
    const q = this.verts * BYTES;
    const b = this.b;
    b[q] = p.c[0];
    b[q + 1] = p.c[1];
    b[q + 2] = p.c[2];
    b[q + 3] = byte(p.glow ?? 0);
    b[q + 4] = byte(p.ao ?? 1);
    b[q + 5] = byte(p.thin ?? 0);
    b[q + 6] = byte(p.gloss ?? 0);
    b[q + 7] = isGround;
    b[q + 8] = this.plant & 255;
    b[q + 9] = this.plant >> 8;
    this.verts++;
  }

  /** The normal at a point the sheet closes to: a round body's points along its axis, a leaf's tip lies as the leaf does. */
  private closed(i: number, j: number, cols: number, rows: number, ring: boolean): V3 {
    const e = this.fn;
    for (let step = 1; step < rows; step++)
      for (const row of [j - step, j + step]) {
        if (row < 0 || row >= rows) continue;
        const sum: V3 = [0, 0, 0];
        for (let c = ring ? 0 : i; c <= (ring ? cols - 2 : i); c++) for (let a = 0; a < 3; a++) sum[a]! += e[(row * cols + c) * 3 + a]!;
        if (Math.hypot(...sum) > 1e-4) return norm(sum);
      }
    return [0, 1, 0];
  }

  /**
   * A sheet of `nu` × `nv` cells: `at` gives the place for u and v in 0..1, `paint` its look. `ring` closes it in u.
   * Its normals come from its own shape; they point outwards when u turns from x towards z and v runs up.
   */
  grid(nu: number, nv: number, at: (u: number, v: number) => V3, paint: (u: number, v: number) => Paint, ring = false, isGround = 0): this {
    const cols = nu + 1;
    const rows = nv + 1;
    const n = cols * rows;
    this.room(n, nu * nv * 6);
    if (this.fi.length < n * 3) {
      this.fi = new Float32Array(n * 3);
      this.fn = new Float32Array(n * 3);
    }
    const g = this.fi;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const p = at(ring && i === nu ? 0 : i / nu, j / nv);
        const o = (j * cols + i) * 3;
        g[o] = p[0];
        g[o + 1] = p[1];
        g[o + 2] = p[2];
      }
    const e = this.fn;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const l = (j * cols + (i > 0 ? i - 1 : ring ? nu - 1 : 0)) * 3;
        const r = (j * cols + (i < nu ? i + 1 : ring ? 1 : nu)) * 3;
        const d = ((j > 0 ? j - 1 : 0) * cols + i) * 3;
        const t = ((j < nv ? j + 1 : nv) * cols + i) * 3;
        const ux = g[r]! - g[l]!;
        const uy = g[r + 1]! - g[l + 1]!;
        const uz = g[r + 2]! - g[l + 2]!;
        const vx = g[t]! - g[d]!;
        const vy = g[t + 1]! - g[d + 1]!;
        const vz = g[t + 2]! - g[d + 2]!;
        const nx = vy * uz - vz * uy;
        const ny = vz * ux - vx * uz;
        const nz = vx * uy - vy * ux;
        const len = Math.hypot(nx, ny, nz);
        const o = (j * cols + i) * 3;
        // Where the sheet closes to a point there is no slope along u: 0 here, filled in below.
        const k = len > 1e-10 ? 1 / len : 0;
        e[o] = nx * k;
        e[o + 1] = ny * k;
        e[o + 2] = nz * k;
      }
    const base = this.verts;
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const o = (j * cols + i) * 3;
        const n = e[o] || e[o + 1] || e[o + 2] ? ([e[o]!, e[o + 1]!, e[o + 2]!] as V3) : this.closed(i, j, cols, rows, ring);
        this.put(g[o]!, g[o + 1]!, g[o + 2]!, n[0], n[1], n[2], paint(i / nu, j / nv), isGround);
      }
    const x = this.i;
    let c = this.count;
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = base + j * cols + i;
        x[c++] = a;
        x[c++] = a + cols;
        x[c++] = a + 1;
        x[c++] = a + 1;
        x[c++] = a + cols;
        x[c++] = a + cols + 1;
      }
    this.count = c;
    return this;
  }

  /** A round body about a line of points (a stem, an arm, a tube); `rad` is its radius along it, 0..1. */
  tube(path: readonly V3[], rad: (t: number, a: number) => number, seg: number, paint: (t: number, a: number) => Paint): this {
    const n = path.length - 1;
    const frames = path.map((p, i) => {
      const a = path[Math.max(0, i - 1)]!;
      const b = path[Math.min(n, i + 1)]!;
      const T = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const N = norm(cross(T, Math.abs(T[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]));
      return { p, N, B: cross(N, T) };
    });
    return this.grid(
      seg,
      n,
      (u, v) => {
        const { p, N, B } = frames[Math.round(v * n)]!;
        const r = rad(v, u);
        const c = Math.cos(u * TAU) * r;
        const s = Math.sin(u * TAU) * r;
        return [p[0] + N[0] * c + B[0] * s, p[1] + N[1] * c + B[1] * s, p[2] + N[2] * c + B[2] * s];
      },
      (u, v) => paint(v, u),
      true,
    );
  }

  /** A body turned about the upright: `shape(v, a)` gives its radius and height at v (foot 0, top 1) and a (once round, 0..1). */
  lathe(seg: number, rows: number, shape: (v: number, a: number) => [number, number], paint: (v: number, a: number) => Paint, at: V3 = [0, 0, 0]): this {
    return this.grid(
      seg,
      rows,
      (u, v) => {
        const [r, y] = shape(v, u);
        return [at[0] + Math.cos(u * TAU) * r, at[1] + y, at[2] + Math.sin(u * TAU) * r];
      },
      (u, v) => paint(v, u),
      true,
    );
  }

  /** A ball, stretched and dented: `bump(u, v)` is how far out its skin stands there (1 = the plain ball). */
  blob(at: V3, r: V3, seg: number, paint: (u: number, v: number) => Paint, bump?: (u: number, v: number) => number): this {
    return this.lathe(
      seg,
      Math.max(3, seg >> 1),
      (v, u) => {
        const a = (v - 0.5) * Math.PI;
        const k = bump ? bump(u, v) : 1;
        return [Math.cos(a) * r[0] * k, Math.sin(a) * r[1] * k];
      },
      (v, u) => paint(u, v),
      at,
    );
  }

  /**
   * A blade along a line of points: a thin sheet as wide as `width(t)`, folded along its middle by `cup` (0 flat).
   * `side` is the way it is wide; without one it lies across the line and level.
   */
  blade(path: readonly V3[], width: (t: number) => number, paint: (t: number, across: number) => Paint, cup = 0, side?: V3, cells = 2): this {
    const n = path.length - 1;
    const frames = path.map((p, i) => {
      const a = path[Math.max(0, i - 1)]!;
      const b = path[Math.min(n, i + 1)]!;
      const T = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      let S = side ?? cross(T, [0, 1, 0]);
      if (Math.hypot(S[0], S[1], S[2]) < 1e-3) S = [1, 0, 0];
      S = norm(S);
      return { p, S, U: cross(S, T) };
    });
    return this.grid(
      cells,
      n,
      (u, v) => {
        const { p, S, U } = frames[Math.round(v * n)]!;
        const w = width(v);
        const x = (u - 0.5) * 2;
        const lift = cup * w * (Math.abs(x) - 0.5);
        return [p[0] + S[0] * w * x + U[0] * lift, p[1] + S[1] * w * x + U[1] * lift, p[2] + S[2] * w * x + U[2] * lift];
      },
      (u, v) => paint(v, (u - 0.5) * 2),
    );
  }

  /** A flat-sided block from `a` to `b` (a crystal, a column): `sides` faces, its top cut at a slant. */
  prism(a: V3, b: V3, r0: number, r1: number, sides: number, turn: number, slant: number, paint: (t: number, face: number) => Paint): this {
    const T = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    const N = norm(cross(T, Math.abs(T[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]));
    const B = cross(N, T);
    const ring = (at: V3, r: number, k: number): V3 => {
      const an = turn + (k / sides) * TAU;
      const c = Math.cos(an) * r;
      const s = Math.sin(an) * r;
      const cut = at === b ? c * slant : 0;
      return [at[0] + N[0] * c + B[0] * s + T[0] * cut, at[1] + N[1] * c + B[1] * s + T[1] * cut, at[2] + N[2] * c + B[2] * s + T[2] * cut];
    };
    this.room(sides * 7, sides * 9);
    const tri = (p: V3, q: V3, s: V3, n: V3, x: Paint, y: Paint, z: Paint) => {
      const v = this.verts;
      this.put(p[0], p[1], p[2], n[0], n[1], n[2], x);
      this.put(q[0], q[1], q[2], n[0], n[1], n[2], y);
      this.put(s[0], s[1], s[2], n[0], n[1], n[2], z);
      this.i[this.count++] = v;
      this.i[this.count++] = v + 1;
      this.i[this.count++] = v + 2;
    };
    for (let k = 0; k < sides; k++) {
      const p0 = ring(a, r0, k);
      const p1 = ring(a, r0, k + 1);
      const q0 = ring(b, r1, k);
      const q1 = ring(b, r1, k + 1);
      const an = turn + ((k + 0.5) / sides) * TAU;
      const c = Math.cos(an);
      const s = Math.sin(an);
      const n: V3 = [N[0] * c + B[0] * s, N[1] * c + B[1] * s, N[2] * c + B[2] * s];
      const lo = paint(0, k);
      const hi = paint(1, k);
      this.room(9, 9);
      tri(p0, q0, p1, n, lo, hi, lo);
      tri(p1, q0, q1, n, lo, hi, hi);
      const top = norm([T[0] - N[0] * slant, T[1] - N[1] * slant, T[2] - N[2] * slant]);
      tri(b, q0, q1, top, hi, hi, hi);
    }
    return this;
  }

  /** The finished arrays, cut to size. */
  done(): { f: Float32Array; b: Uint8Array; i: Uint32Array } {
    return { f: this.f.subarray(0, this.verts * FLOATS), b: this.b.subarray(0, this.verts * BYTES), i: this.i.subarray(0, this.count) };
  }
}

/** A bent line of `n` steps from `from`: it sets out along `dir` and sinks (or with `sag` below 0, rises) as it goes. */
export function bend(from: V3, dir: V3, len: number, sag: number, n: number): V3[] {
  const out: V3[] = [];
  const d = norm(dir);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([from[0] + d[0] * len * t, from[1] + d[1] * len * t - sag * len * t * t, from[2] + d[2] * len * t]);
  }
  return out;
}
