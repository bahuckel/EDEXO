/**
 * A gas giant's palette as the game makes it, for tests: a cubic Hermite curve through seven cloud colours, rounded to
 * whole steps. Written apart from src/server/giantPicture.ts, which reads it back.
 */
const AT = [256.03, 215.81, 175.28, 128.0, 87.45, 41.86, 0.0];

export type Rgb = [number, number, number];

export function giantPalette(colours: readonly Rgb[]): Uint8Array {
  const out = new Uint8Array(256 * 3);
  for (let e = 0; e < 256; e++) {
    let k = 5;
    for (let i = 0; i < 6; i++) if (e > AT[i + 1]! && e <= AT[i]!) k = i;
    const t = (AT[k]! - e) / (AT[k]! - AT[k + 1]!);
    for (let ch = 0; ch < 3; ch++) {
      const y = (i: number) => colours[i]![ch]!;
      const slope = (i: number) => y(Math.min(6, i + 1)) - y(Math.max(0, i - 1));
      const v =
        (1 + 2 * t) * (1 - t) ** 2 * y(k) + t * (1 - t) ** 2 * slope(k) + t * t * (3 - 2 * t) * y(k + 1) + t * t * (t - 1) * slope(k + 1);
      out[e * 3 + ch] = Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return out;
}

export const BROWN: Rgb[] = [
  [96, 71.5, 50],
  [120.4, 90, 66],
  [133, 104, 80.2],
  [150, 121, 97],
  [141, 110, 85],
  [160, 133, 110],
  [171, 149, 128.6],
];

/** The same giant with its fourth layer left in the default green. */
export const GREEN: Rgb[] = BROWN.map((c, i) => (i === 3 ? [0, 210, 20] : c));
