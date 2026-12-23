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

/**
 * The number the game gives a body's picture: its 64-bit id (the system's address, with the BodyID in the top nine bits)
 * through Thomas Wang's 64-to-32-bit integer hash. Checked on 1,721 saved pictures of scanned giants. Two of the
 * galaxy's bodies can share one, but hardly two that one commander scanned: none did among 6,034 giants.
 */
export function pictureNumber(systemAddress: number, bodyId: number): number {
  let k = BigInt.asUintN(64, BigInt(systemAddress) + (BigInt(bodyId) << 55n));
  k = BigInt.asUintN(64, ~k + (k << 18n));
  k ^= k >> 31n;
  k = BigInt.asUintN(64, k * 21n);
  k ^= k >> 11n;
  k = BigInt.asUintN(64, k + (k << 6n));
  k ^= k >> 22n;
  return Number(BigInt.asUintN(32, k));
}
