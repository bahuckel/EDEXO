/**
 * A gas giant's disc for the System map and the Scan route: in the seven cloud colours the scanner read from the game
 * (giantColours.ts) where it has, else as predicted. The belts are the predicted look's either way (gasGiantLook.ts,
 * generated per body). Fitted on 1,282 of the game's finished pictures (which layers a disc shows) and on 288 System
 * map photos (the map's light).
 */
import {
  gasGiantField,
  gasGiantStripes,
  MAP_BAND_SLANT,
  MAP_VIEW_LAT,
  renderGasGiantDisc,
  type GasGiantField,
  type GasGiantLook,
  type GasGiantStripe,
  type Rgb,
} from "./gasGiantLook";
import type { CloudColour } from "./giantColours";

/**
 * Which cloud layers a disc shows, per class: the layer (1-7) in its middle, and how many layers on from there one
 * step of the field's normal score reaches. Medians over the game's own pictures.
 */
const LAYERS_SHOWN: Record<GasGiantLook["cls"], readonly [middle: number, reach: number]> = {
  I: [4.22, 0.46],
  II: [4.3, 0.48],
  III: [4.0, 0.44],
  IV: [4.53, 0.96],
  V: [4.84, 1.04],
  ammonia: [4.22, 0.49],
  water: [4.25, 0.45],
  waterGiant: [4.28, 0.51],
  heliumRich: [4.32, 0.69],
  helium: [4.32, 0.69],
};

/**
 * The System map's light on a cloud colour, in linear light and before the star's tint: g·c / (1 + g·c), so dark colours
 * come out about twice as bright and light ones hardly brighter, all a little warmer. Median ΔE 3.5 on photos it was not
 * fitted on; the bare colours are 12.4 away, and the predicted look, fitted on these photos, 3.4.
 */
const MAP_LIGHT = [2.71, 1.9, 1.52] as const;

const toLinear = (v: number): number => {
  const c = Math.min(255, Math.max(0, v)) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (l: number): number => {
  const c = Math.min(1, Math.max(0, l));
  return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
};

/** The game's palette between two layers: cubic Hermite pieces, tangent = next layer minus previous (0-255, unclamped). */
export function cloudColourAt(colours: readonly CloudColour[], layer: number): Rgb {
  const x = Math.min(6, Math.max(0, layer - 1));
  const k = Math.min(5, Math.floor(x));
  const t = x - k;
  const slope = (n: number, i: number) => colours[Math.min(6, n + 1)]![i]! - colours[Math.max(0, n - 1)]![i]!;
  return [0, 1, 2].map(
    (i) =>
      (2 * t ** 3 - 3 * t ** 2 + 1) * colours[k]![i]! +
      (3 * t ** 2 - 2 * t ** 3) * colours[k + 1]![i]! +
      (t ** 3 - 2 * t ** 2 + t) * slope(k, i) +
      (t ** 3 - t ** 2) * slope(k + 1, i),
  ) as Rgb;
}

/** A cloud colour as the System map shows it, under the main star's tint. */
export function onTheMap(colour: CloudColour, tint: Rgb | null): Rgb {
  return [0, 1, 2].map((i) => {
    const c = MAP_LIGHT[i]! * toLinear(colour[i]!);
    return toSrgb((c / (1 + c)) * (tint?.[i] ?? 1));
  }) as Rgb;
}

/** The colour at field value `z` (a normal score), looked up: a disc asks for thousands. */
function colourTable(look: GasGiantLook, colours: readonly CloudColour[]): (z: number) => Rgb {
  const [middle, reach] = LAYERS_SHOWN[look.cls];
  const table = Array.from({ length: 301 }, (_, i) =>
    onTheMap(cloudColourAt(colours, middle - reach * (i / 50 - 3)), look.tintGain),
  );
  return (z) => table[Math.min(300, Math.max(0, Math.round((z + 3) * 50)))]!;
}

/** The predicted look's belts in the real colours. */
function realField(look: GasGiantLook, colours: readonly CloudColour[]): GasGiantField {
  return { at: gasGiantField(look).at, colour: colourTable(look, colours) };
}

/** The seven read colours, or null / undefined where the scanner has none for this giant. */
export type ReadColours = readonly CloudColour[] | null | undefined;

/** `size` × `size` RGBA pixels; the real colours seen and shaded as gasGiantLook.ts draws the predicted ones. */
export function giantDisc(look: GasGiantLook, colours: ReadColours, size: number): Uint8ClampedArray {
  if (!colours) return renderGasGiantDisc(look, size);
  const field = realField(look, colours);
  const px = new Uint8ClampedArray(size * size * 4);
  const [c, s] = [Math.cos(MAP_BAND_SLANT), Math.sin(MAP_BAND_SLANT)];
  const [vc, vs] = [Math.cos(MAP_VIEW_LAT), Math.sin(MAP_VIEW_LAT)];
  const R = size / 2;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const sx = (i + 0.5 - R) / R;
      const sy = (R - (j + 0.5)) / R;
      const rr = sx * sx + sy * sy;
      if (rr > 1) continue;
      const ux = sx * c + sy * s;
      const uy = -sx * s + sy * c;
      const depth = Math.sqrt(1 - rr);
      const col = field.colour(field.at(depth * vc - uy * vs, ux, uy * vc + depth * vs));
      const limb = 1 - 0.38 * Math.pow(1 - depth, 1.6);
      const o = (j * size + i) * 4;
      px[o] = col[0] * limb;
      px[o + 1] = col[1] * limb;
      px[o + 2] = col[2] * limb;
      px[o + 3] = Math.round(255 * Math.min(1, (1 - Math.sqrt(rr)) * R * 1.5));
    }
  }
  return px;
}

/** The same disc as horizontal stripes, where no pixels can be drawn. */
export function giantStripes(look: GasGiantLook, colours: ReadColours, count: number): GasGiantStripe[] {
  if (!colours) return gasGiantStripes(look, count);
  const field = realField(look, colours);
  return Array.from({ length: count }, (_, k) => {
    const z = 1 - (2 * (k + 0.5)) / count;
    return { y0: k / count, y1: (k + 1) / count, rgb: field.colour(field.at(Math.sqrt(1 - z * z), 0, z)) };
  });
}
