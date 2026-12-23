/**
 * What a gas giant's picture says (the gas giant scanner: edexo_hud.dll hands over the palette the game painted the
 * body with, giantScans.ts reads it): its seven cloud colours, whether the game left it green, and which scanned body
 * it is. Pure sums; measured on 1,835 kept palettes of all eight classes.
 */

/** Entries in a palette's row: 255 is the lowest cloud layer, 0 the highest. */
export const PALETTE_ENTRIES = 256;
/** Cloud layers, and so colours, a gas giant has. */
export const GIANT_LAYERS = 7;

/** Where the seven layers sit in the palette, lowest layer first. */
const LAYER_AT = [256.03, 215.81, 175.28, 128.0, 87.45, 41.86, 0.0];

/**
 * How much of each layer's colour every entry holds (256 x 7): a cubic Hermite curve through the seven colours, each
 * inner slope the difference of its two neighbours, each end slope that of its own piece.
 */
const WEIGHTS: Float64Array[] = Array.from({ length: PALETTE_ENTRIES }, (_, entry) => {
  const w = new Float64Array(GIANT_LAYERS);
  let k = 0;
  while (k < GIANT_LAYERS - 2 && entry <= LAYER_AT[k + 1]!) k++;
  const t = (LAYER_AT[k]! - entry) / (LAYER_AT[k]! - LAYER_AT[k + 1]!);
  const t2 = t * t;
  const t3 = t2 * t;
  w[k]! += 2 * t3 - 3 * t2 + 1;
  w[k + 1]! += 3 * t2 - 2 * t3;
  for (const [node, slope] of [
    [k, t3 - 2 * t2 + t],
    [k + 1, t3 - t2],
  ] as const) {
    const from = Math.max(0, node - 1);
    const to = Math.min(GIANT_LAYERS - 1, node + 1);
    w[to]! += slope;
    w[from]! -= slope;
  }
  return w;
});

/**
 * The most a gas giant's palette may differ from the curve (root mean square, 0-255 steps). A giant's own differs by
 * the rounding to whole steps, 0.25 to 0.30; no star's or other body's came under 2.8. So this is also what tells a gas
 * giant's picture from any other.
 */
const GIANT_LEFTOVER_MAX = 0.4;
/** Fewer entries than this between 0 and 255 in one colour: all of them count. */
const FEW_ENTRIES = 40;
/** Green over the larger of red and blue: the default green peaks near 200, any other cloud colour stays under 5. */
const GREEN_OVER = 100;

/** Least squares through the 7 x 7 normal equations (Gauss with row swaps); null when they do not settle it. */
function solve(entries: readonly number[], value: (entry: number) => number): number[] | null {
  const n = GIANT_LAYERS;
  const m = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (const e of entries) {
    const w = WEIGHTS[e]!;
    const v = value(e);
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) m[r]![c]! += w[r]! * w[c]!;
      m[r]![n]! += w[r]! * v;
    }
  }
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    if (Math.abs(m[p]![c]!) < 1e-9) return null;
    [m[c], m[p]] = [m[p]!, m[c]!];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / m[c]![c]!;
      for (let k = c; k <= n; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

export type GiantColour = [r: number, g: number, b: number];

export interface GiantPicture {
  /** The seven cloud colours, lowest layer first, one decimal. An outer one can pass 0 or 255 by a little. */
  colours: GiantColour[];
  /** The game left a layer in its default green: a green gas giant. */
  green: boolean;
}

/** A gas giant's palette (256 x red, green, blue) read; null when it is not a gas giant's. */
export function readGiantPalette(rgb: Uint8Array): GiantPicture | null {
  if (rgb.length !== PALETTE_ENTRIES * 3) return null;
  const all = Array.from({ length: PALETTE_ENTRIES }, (_, e) => e);
  const layers: number[][] = [];
  let sum = 0;
  let count = 0;
  for (let ch = 0; ch < 3; ch++) {
    const at = (e: number) => rgb[e * 3 + ch]!;
    // The curve passes 0 and 255 where the picture cannot: those entries say only "at least that far".
    const open = all.filter((e) => at(e) > 0 && at(e) < 255);
    const used = open.length < FEW_ENTRIES ? all : open;
    const fit = solve(used, at);
    if (!fit) return null;
    layers.push(fit);
    for (const e of used) sum += (at(e) - WEIGHTS[e]!.reduce((s, w, i) => s + w * fit[i]!, 0)) ** 2;
    count += used.length;
  }
  if (Math.sqrt(sum / count) > GIANT_LEFTOVER_MAX) return null;
  const round = (v: number) => Math.round(v * 10) / 10 + 0;
  return {
    colours: Array.from({ length: GIANT_LAYERS }, (_, i): GiantColour => [round(layers[0]![i]!), round(layers[1]![i]!), round(layers[2]![i]!)]),
    green: all.some((e) => rgb[e * 3 + 1]! - Math.max(rgb[e * 3]!, rgb[e * 3 + 2]!) > GREEN_OVER),
  };
}

/** What a body's shape is worked out from: its journal Scan. */
export interface SpinningBody {
  planetClass?: string | null;
  massEM?: number | null;
  /** Metres. */
  radius?: number | null;
  /** Seconds. */
  rotationPeriod?: number | null;
}

const G = 6.674e-11;
const EARTH_KG = 5.97219e24;
/** The game flattens no body more than this. */
const FLATTEST = 1 / 19;

/**
 * How much the game flattens a gas giant (0 = a ball), from its Scan. Near 0.42 x the spin's pull over gravity at the
 * equator, a little more for a light giant; fitted on 1,116 giants, 95 % within 0.05 %. Null without the numbers.
 */
export function flatteningOf(b: SpinningBody): number | null {
  if (!b.rotationPeriod || !b.radius || !b.massEM || !/giant/i.test(b.planetClass ?? "")) return null;
  const kg = b.massEM * EARTH_KG;
  const q = (((2 * Math.PI) / b.rotationPeriod) ** 2 * b.radius ** 3) / (G * kg);
  const density = kg / ((4 / 3) * Math.PI * b.radius ** 3) / 1000;
  return Math.min(FLATTEST, q * (0.410874 + 0.16378 * q + 0.088286 * q * q + (0.017268 + 0.019074 * q) / density));
}

/** How far a picture may be from its body: a share of the flattening, and the single-precision numbers' own steps. */
const OWN_SYSTEM_SHARE = 0.002;
const OTHER_SYSTEM_SHARE = 0.0005;
const FLOAT_STEPS = 6e-8;
/** Another giant within this many times the distance allowed could be the one as well. */
const LOOK_ALIKE = 3;
/** Pictures that must fit one system's giants before its map counts as the one on screen. */
const MAP_FITS = 3;
/** Under this a flattening says too little to name a system by. */
const MAP_FLATTENING_MIN = 1e-4;

export type GiantMatch<B> = { sure: B } | { either: B[] } | null;

/** The gas giant of one system a picture shows: a sure one, the ones that spin and flatten alike, or none. */
export function matchGiant<B extends SpinningBody>(flattening: number, bodies: Iterable<B>): GiantMatch<B> {
  const near: { b: B; d: number; allowed: number }[] = [];
  for (const b of bodies) {
    const x = flatteningOf(b);
    if (x == null) continue;
    const allowed = x * OWN_SYSTEM_SHARE + FLOAT_STEPS;
    const d = Math.abs(flattening - x);
    if (d <= allowed * LOOK_ALIKE) near.push({ b, d, allowed });
  }
  if (!near.some((n) => n.d <= n.allowed)) return null;
  near.sort((a, b) => a.d - b.d);
  return near.length === 1 ? { sure: near[0]!.b } : { either: near.map((n) => n.b) };
}

/** Every gas giant by its flattening, to find whose system map a group of pictures is. */
export interface GiantIndex {
  flattening: Float64Array;
  system: Float64Array;
  body: Float64Array;
}

export function indexGiants(bodies: Iterable<SpinningBody & { systemAddress: number; bodyId: number }>): GiantIndex {
  const rows: [x: number, system: number, body: number][] = [];
  for (const b of bodies) {
    const x = flatteningOf(b);
    if (x != null && x >= MAP_FLATTENING_MIN) rows.push([x, b.systemAddress, b.bodyId]);
  }
  rows.sort((a, b) => a[0] - b[0]);
  return {
    flattening: Float64Array.from(rows, (r) => r[0]),
    system: Float64Array.from(rows, (r) => r[1]),
    body: Float64Array.from(rows, (r) => r[2]),
  };
}

/**
 * The system whose map drew these pictures (one map draws its giants within seconds): three or more of them fit its
 * giants closely, and no other system's as many. Null when that is not so.
 */
export function systemOfPictures(flattenings: readonly number[], index: GiantIndex): number | null {
  const fits = new Map<number, Set<number>>();
  for (const f of new Set(flattenings)) {
    if (f < MAP_FLATTENING_MIN) continue;
    const allowed = f * OTHER_SYSTEM_SHARE + FLOAT_STEPS;
    let lo = 0;
    let hi = index.flattening.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (index.flattening[mid]! < f - allowed) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo; i < index.flattening.length && index.flattening[i]! <= f + allowed; i++) {
      const s = index.system[i]!;
      let bodies = fits.get(s);
      if (!bodies) fits.set(s, (bodies = new Set()));
      bodies.add(index.body[i]!);
    }
  }
  const ranked = [...fits].sort((a, b) => b[1].size - a[1].size);
  const best = ranked[0];
  if (!best || best[1].size < MAP_FITS || ranked[1]?.[1].size === best[1].size) return null;
  return best[0];
}
