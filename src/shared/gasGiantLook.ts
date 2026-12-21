/**
 * How a gas giant will look on the game's System map, predicted from its cloud ladder (owner 2026-12-07: "build
 * something that would help us put similar-looking gas giants on the system map and route planner ... uses the same
 * math for the cloud layers"; then "use the current understanding on how the cloud layers are generated ... to the
 * point that if I visit a GGG the code should match it without knowing it's a GGG").
 *
 * The model (plan-1.4.6 §44, §52; measured on the owner's own photos, checked on ED-GGG's System map shots of GGGs):
 *  - the ladder's seven rungs (gggLadder.ts) are seven colour stops;
 *  - a stop takes its colour from the layer its rung sits in, read along that layer's colour ramp by the rung's place
 *    inside the crack interval (gasGiantPalette.ts: a layer is a gradient, not one colour — class I runs cream at
 *    17-27 K, blue at 30-75 K inside the same layer);
 *  - a rung that lands exactly on a crack gets no layer colour and stays the game's default green (the same exact
 *    test as ladderGreen): nothing here knows which giants are green, the green comes out of the ladder;
 *  - a field over the planet (belts, eddies, storms) reads the stops: it sits mostly on stops 4-5. Two sources agree:
 *    the colour fit on his photos (centre 4.5) and how much of a GGG's disc is green against which rung is on the
 *    crack (rung 4 ≈ 93 % of the disc, rung 5 ≈ 71 %, rung 3 ≈ 35 %: centre ≈ 4.5);
 *  - band strength follows class, the layers under the field and density (TEXTURE shade × GAS_GIANT_LAYER_TEXTURE shade ×
 *    bandShade from BAND_SHAPE), texture (eddies, streaks, storms) the class (TEXTURE);
 *  - the System map draws every giant with its bands at the same slant (≈ 11.5°, rising to the right; measured on
 *    430 discs, independent of the axial tilt) and tints it by the system's main star (STAR_TINT_GAIN);
 *  - the tint keeps the star's brightness, so a star-light offset per class and main-star group lifts or darkens the
 *    stops (STAR_OFFSET: by a neutron star darker, by a B star lighter; plan-1.4.6 §81-§82).
 * Where each belt sits is not known (no seed found): the pattern is generated per body from a seed, the same body
 * always looks the same; its statistics (band count, contrast, eddies, storms) follow the class.
 *
 * Nudged giants: an always-nudged giant builds its ladder from a hidden temperature in its class's nudge range; the
 * look uses the middle of that range, or the hidden temperature itself where it is known: a catalogued green class II
 * (shared/classIIGreenLooks.ts) takes its measured one, 270 K (bottom layer green) or 258.333344 K (second layer green),
 * and, like every giant green on rung 1, 2, 4 or 5, is drawn by the game's palette spline (GAME_CURVE); on rungs 1-2
 * its overshoot above the green stop is the pink of those discs.
 */
import {
  gasGiantDensity,
  ladderClassOf,
  ladderRungs,
  nudgeOf,
  nudgeRange,
  cracksOf,
  type LadderClass,
} from "./gggLadder";
import { classIIGreenTempK } from "./classIIGreenLooks";
import {
  BAND_SHAPE,
  CLASS_III_SWITCH,
  CLASS_III_WISP,
  FIELD,
  FIELD_SHADE,
  FIELD_SHADE_LAYER,
  LAYER_RAMP,
  LAYER_RAMP_ANY,
  LAYER_RAMP_RUNG3_III,
  STAR_OFFSET,
  STAR_OFFSET_ANY_CLASS,
  STAR_SUB_SLOPE,
  STAR_TINT_GAIN,
  SURFACE_OFFSET,
} from "./gasGiantPalette";

export type Rgb = [number, number, number];
type Lab = [number, number, number];

export interface GasGiantLookInput {
  /** Journal PlanetClass ("Sudarsky class III gas giant", "Gas giant with water based life", …). */
  planetClass: string | null | undefined;
  /** Journal SurfaceTemperature, K. */
  surfaceTempK: number | null | undefined;
  massEM?: number | null;
  /** Journal Radius, metres. */
  radiusM?: number | null;
  /** The system's main (most luminous) star; null: no tint (the K1-K4 look). */
  mainStar?: { starType?: string | null; subclass?: number | null } | null;
  /** Anything that tells this body apart (its key or name): the generated pattern is seeded from it. */
  seed?: string | number;
  /** False when the temperature is EDSM's rounded one: no default green from it (a rung "on" a crack by rounding). */
  tempPrecise?: boolean;
  /** The body's name: a catalogued green class II takes its measured hidden temperature (shared/classIIGreenLooks.ts). */
  bodyName?: string | null;
  /** An always-nudged giant's hidden temperature when known (overrides the catalogue); outside the nudge range: ignored. */
  hiddenTempK?: number | null;
}

export interface GasGiantLook {
  cls: LadderClass;
  /** The temperature the ladder was built from (own, or the middle of the nudge range). */
  ladderTempK: number;
  nudge: "none" | "maybe" | "always";
  /** For a nudged giant: the range its hidden temperature lies in. */
  nudgeRangeK: readonly [number, number] | null;
  /** The known hidden temperature the ladder was built from (a catalogued green class II); null: none known. */
  hiddenTempK: number | null;
  /**
   * How the field reads the stops: "kernel" (the Gaussian mix fitted on his photos), or "spline" (the game's palette rule,
   * GAME_CURVE) for a giant green on rung 1, 2, 4 or 5; on rungs 1-2 its overshoot above the green stop is the pink.
   */
  blend: "kernel" | "spline";
  /** For blend "spline": the field's reach along the stops (s = FIELD.centre - splineSpread * z); else null. */
  splineSpread: number | null;
  rungs: number[];
  /** Crack interval of each rung (0 = below the first crack). */
  layers: number[];
  /** The stop (0-6) whose rung sits exactly on a crack: no layer colour, the default green. null: none. */
  greenStop: number | null;
  /** The seven colour stops, sRGB 0-255, with the main star's tint. */
  stops: Rgb[];
  /** The same stops in CIELAB without the tint, the class's lightness swing per unit of z, and the tint gain. */
  stopsLab: [number, number, number][];
  shadeLab: [number, number, number];
  /** Class III in a wisp band: the extra colour per unit of z on the light half of the disc (z > 0); null: none. */
  tailLab: [number, number, number] | null;
  tintGain: Rgb | null;
  /** Whole disc, light bands, dark bands (sRGB, tinted). */
  disc: Rgb;
  light: Rgb;
  dark: Rgb;
  /**
   * How much stronger or weaker this body's bands are than its class's middle (BAND_SHAPE: band contrast against
   * density, fitted on his photos), as a factor on the cloud layers' lightness swing (0.5 … 2; 1 = the class's middle).
   * Review 2026-12-11 C4: the old 0-1 `contrast` was worked out and never drawn.
   */
  bandShade: number;
  /** About how many bands across the disc. */
  bandCount: number;
  /** The main star's tint step used ("K1-4", "B", …), null: none. */
  tintStep: string | null;
  /** Seed for the generated pattern. */
  seed: number;
}

/** The tint steps of plan-1.4.6 §24. */
export function tintStepOf(starType: string | null | undefined, subclass: number | null | undefined): string | null {
  if (!starType) return null;
  const t = starType.trim();
  /*
    No subclass (a looked-up star: Spansh's without a spectral class, EDEXO-API's always): the class's neutral step,
    not subclass 0 (review 2026-12-11 C1: an M7 was tinted as M0-3). K1-4 is the identity gain; M has no middle step,
    so none (no tint), as switchSide and starOffsetLab treat a missing subclass as unknown.
  */
  if (subclass == null) {
    if (t === "K" || t.startsWith("K_")) return "K1-4";
    if (t === "M" || t.startsWith("M_")) return null;
  }
  const sc = subclass ?? 0;
  if (t === "K" || t.startsWith("K_")) return sc === 0 ? "K0" : sc <= 4 ? "K1-4" : sc <= 7 ? "K5-7" : "K8-9";
  if (t === "M" || t.startsWith("M_")) return sc <= 3 ? "M0-3" : "M4-9";
  if (t.startsWith("TTS")) return "TTS";
  if (t.startsWith("AeBe")) return "AeBe";
  if (t === "N") return "N";
  if (t[0] && "ABFG".includes(t[0])) return t[0];
  // No class II was photographed by an O star; its giants look as blue as by a B star (class V by O0, his photos).
  if (t[0] === "O") return "B";
  return null;
}

/**
 * The main star's star-light offset group (STAR_OFFSET): O B A F G K M (giant forms too: "K_OrangeGiant"), N, TTS, AeBe;
 * null for any other star (white dwarfs, black holes, Wolf-Rayet, carbon, brown dwarfs). Mirrors star_group() in
 * docs/perf/1.4.6/fit_q64.py, which fitted STAR_OFFSET.
 */
export function starOffsetGroup(starType: string | null | undefined): string | null {
  const t = (starType ?? "").trim();
  if (["O", "B", "A", "F", "G", "K", "M", "N", "TTS", "AeBe"].includes(t)) return t;
  if (t.length > 2 && t[1] === "_" && "OBAFGKM".includes(t[0]!)) return t[0]!;
  return null;
}

/**
 * The star-light offset (CIELAB) for a class and main star: the class's own table, else the pooled one; `any` for no
 * group. With the subclass known, the group's slope (STAR_SUB_SLOPE) moves it: hotter stars of a group light bluer.
 */
export function starOffsetLab(
  cls: string,
  starType: string | null | undefined,
  subclass?: number | null,
): readonly [number, number, number] {
  const row = STAR_OFFSET[cls] ?? STAR_OFFSET_ANY_CLASS;
  const g = starOffsetGroup(starType);
  const base = (g ? row[g] : undefined) ?? row.any ?? [0, 0, 0];
  const slope = g && g in row && subclass != null ? STAR_SUB_SLOPE[g] : undefined;
  if (!slope) return base;
  const f = (subclass! - 4.5) / 4.5;
  return [base[0] + slope[0] * f, base[1] + slope[1] * f, base[2] + slope[2] * f];
}

/**
 * The game's default green, the colour a rung on a crack keeps (CIELAB, tint off): ED-GGG's System map shots of the
 * four GGGs whose green rung is rung 4 (nearly all-green discs: hue 116-122°, saturation 0.76-0.86, value 0.63-0.69).
 */
export const DEFAULT_GREEN_LAB: readonly [number, number, number] = [60.4, -58.8, 54.8];

/**
 * How far the default green of a rung on a crack reaches along the stops (kernel width, in stops) when it sits BELOW the
 * field's middle (a lower, lighter stop): wider than a layer's colour (FIELD.kernel). Above the middle it reaches like
 * any stop. ED-GGG's System map shots: green rung 3 → ~35 % of the disc green, rung 6 → none (except two class IV),
 * while the fitted field barely reaches either.
 */
export let GREEN_KERNEL = 1.7; // 1.2 until 2026-12-14; re-fitted with the remapped field (docs/perf/1.4.7/layers)
/** Research only: try another reach (docs/perf/1.4.6). */
export function setGreenKernel(k: number): void {
  GREEN_KERNEL = k;
}

/**
 * The default green's reach ABOVE the field's middle (a higher, darker stop), per class; absent: FIELD.kernel like any
 * stop. ED-GGG's System map shots: a green rung 6 shows on the two class IV (58 % and 65 % of the disc) and nowhere
 * else, so class IV's discs read higher up the stops than the shared field says (docs/perf/1.4.7/layers).
 */
export const GREEN_KERNEL_UP: Record<string, number> = { IV: 2.7 };

/**
 * Research only (1.4.9 plan item 9): how the field reads the seven stops. "kernel" (the shipped look) = the Gaussian
 * mix above; "spline" = the game's own palette rule (docs/perf/1.4.9/c2/c2_lib.py spline_W: cubic Hermite pieces
 * between neighbouring stops, tangent = next stop minus previous, the ends their own piece) read at the field's stop
 * position, smoothed by a Gaussian `width` stops wide (0 = the bare spline), with no green reach of its own.
 */
let STOP_BLEND: { mode: "kernel" | "spline"; width: number } = { mode: "kernel", width: 0 };
export function setStopBlend(mode: "kernel" | "spline", width = 0): void {
  STOP_BLEND = { mode, width };
}
/**
 * The game's own palette rule (look.blend "spline") for a giant green on rung 1, 2, 4 or 5 (green stop 0, 1, 3, 4):
 * the stops mixed by the game's cubic spline in sRGB, the palette texture's own encoding, with the game's green stop
 * (gameGreenLab) and the field reaching GAME_CURVE[green stop] along the stops (s = FIELD.centre - reach * z); null:
 * the kernel draws that stop. The spline's overshoot above a low green stop is the pink of those discs; the photo green
 * of DEFAULT_GREEN_LAB is too dim to make any.
 *  - Rungs 1-2, reach 0.65. Class II (shared/classIIGreenLooks.ts, ED-GGG's 15 pictures, fable-ggg-breakdown §15.7;
 *    docs/perf/1.4.9/c2look/c2look_fit.ts): the nine bottom-green discs at 0-0.21 % pink and no green (pictures
 *    0-0.49 %), the six second-layer ones at 2.8-10.9 % pink (median 7.0; pictures 6.8-18.9); on ED-GGG's own pixel
 *    rules green error 0.004, pink 0.021 (spline/sp_measure_low.out). #59 (class III, rung 2): pink 0.10 against the
 *    shot's 0.39, the kernel none.
 *  - Rung 3: the kernel. On the six System map shots a wide curve (reach 1.6) is closer on lightness spread and
 *    saturation (5 of 6) but further on hue (5 of 6) and green share (4 of 6): not shown better.
 *  - Rung 4, reach 0.25: the four discs green all over (#1, #6, #21, #62). Against ED-GGG's System map shots (disc
 *    medians) the kernel's mix with the stop above dulls them, hue 98 / saturation 0.50 / value 0.54 / lightness spread
 *    5.3, the curve 110 / 0.72 / 0.65 / 11.0, the shots 116 / 0.80 / 0.65 / 11.9; green share 0.93 (kernel 1.00, shots
 *    0.99), pink 0.01 (close-ups 0.004). Closer on 3-4 of the 4 discs per measure.
 *  - Rung 5, reach 0.65 (11 GGGs): against the System map shots the kernel draws them 20° too yellow and flat (hue
 *    86 / lightness spread 3.0 against 106 / 13.7), the curve 104 / 7.6, closer on spread for 11 of 11 and on hue for
 *    9 of 11; green share the same (0.72, shots 0.72), pink 0.008.
 *  - Rung 6 (class IV, two GGGs): the kernel; its reach above the field's middle (GREEN_KERNEL_UP) paints their polar
 *    green, the curve at any reach 0.65-1.4 leaves 0.10-0.26 of the disc green against 0.61.
 * docs/ggg-class2-looks-shaders-21122026.md §3-§4.
 */
export const GAME_CURVE: (number | null)[] = [0.65, 0.65, null, 0.25, 0.65, null, null];
/** Research: the curve's reach per green stop (index = green stop; null = the kernel). */
export function setGameCurve(reach: (number | null)[]): void {
  for (let k = 0; k < 7; k++) GAME_CURVE[k] = reach[k] ?? null;
}
/**
 * The game's green stop, sRGB (4, 248, 4) before the layer's strength, at layer k's strength 1 - 0.05 (k + 1) (k = 0 the
 * bottom layer: 0.95, as Braisoo's palette reads 3.8, 235.6, 4.1; ggg-class2-look §9.11, §9.24-§9.25), in CIELAB.
 */
export function gameGreenLab(k: number): Lab {
  return srgbToLab([4, 248 * (1 - 0.05 * (k + 1)), 4]);
}
/** The game's palette rule: the seven stop weights at stop position s (1 = bottom rung ... 7 = top). */
function splineWeights(s: number, out: number[]): void {
  out.fill(0);
  const x = Math.min(6, Math.max(0, s - 1));
  const k = Math.min(5, Math.floor(x));
  const t = x - k;
  const h00 = 2 * t ** 3 - 3 * t ** 2 + 1;
  const h10 = t ** 3 - 2 * t ** 2 + t;
  const h01 = -2 * t ** 3 + 3 * t ** 2;
  const h11 = t ** 3 - t ** 2;
  out[k]! += h00;
  out[k + 1]! += h01;
  for (const [node, hh] of [
    [k, h10],
    [k + 1, h11],
  ] as const) {
    const a = node === 0 ? 0 : node === 6 ? 5 : node - 1;
    const b = node === 0 ? 1 : node === 6 ? 6 : node + 1;
    out[b]! += hh;
    out[a]! -= hh;
  }
}
const SPLINE_TAPS = Array.from({ length: 13 }, (_, i) => (i - 6) / 2); // -3 .. 3 widths
const SPLINE_TAP_W = SPLINE_TAPS.map((o) => Math.exp(-0.5 * o * o));
const SPLINE_TAP_SUM = SPLINE_TAP_W.reduce((a, b) => a + b, 0);
function stopWeightsSpline(s: number, width: number): number[] {
  const w = [0, 0, 0, 0, 0, 0, 0];
  const one = [0, 0, 0, 0, 0, 0, 0];
  if (width <= 0) {
    splineWeights(s, w);
    return w;
  }
  for (let i = 0; i < SPLINE_TAPS.length; i++) {
    splineWeights(s + SPLINE_TAPS[i]! * width, one);
    for (let k = 0; k < 7; k++) w[k]! += (SPLINE_TAP_W[i]! / SPLINE_TAP_SUM) * one[k]!;
  }
  return w;
}

/**
 * Texture per class: eddies (how far band edges are stirred, in latitude radians), streaks (fine along-band noise),
 * storms (oval spots per hemisphere-facing disc, their size as a share of the radius, light or dark). From the class
 * medians of his photos (giant_texture.json: spots, fine, coherence), as statistics only.
 */
const TEXTURE: Record<string, { eddy: number; streak: number; storms: number; stormSize: number; stormLight: boolean; shade: number }> = {
  I: { eddy: 0.075, streak: 0.88, storms: 20, stormSize: 0.077, stormLight: true, shade: 1 },
  ammonia: { eddy: 0.0525, streak: 0.6, storms: 10, stormSize: 0.077, stormLight: true, shade: 1 },
  II: { eddy: 0.09, streak: 0.72, storms: 4, stormSize: 0.064, stormLight: true, shade: 1 },
  III: { eddy: 0.0975, streak: 0.8, storms: 14, stormSize: 0.064, stormLight: true, shade: 1 },
  IV: { eddy: 0.045, streak: 1.5, storms: 30, stormSize: 0.058, stormLight: false, shade: 1 },
  V: { eddy: 0.045, streak: 1.0, storms: 6, stormSize: 0.064, stormLight: false, shade: 1 },
  water: { eddy: 0.06, streak: 0.9, storms: 10, stormSize: 0.077, stormLight: true, shade: 1 },
  waterGiant: { eddy: 0.075, streak: 1.2, storms: 8, stormSize: 0.064, stormLight: true, shade: 1 },
  heliumRich: { eddy: 0.075, streak: 1.2, storms: 8, stormSize: 0.064, stormLight: true, shade: 1 },
  helium: { eddy: 0.075, streak: 1.2, storms: 8, stormSize: 0.064, stormLight: true, shade: 1 },
};

/**
 * The middle density (kg/m³) of each class's photographed ringless giants (look_gallery_input.json, 2026-12-07: 440
 * bodies): BAND_SHAPE's density effect is read against it, so bandShade is 1 for a typical giant of its class. No
 * class IV: drawn with it, its band strength followed his photos worse (Spearman 0.75 -> 0.66 over 36 bodies; class V
 * 0.37 the wrong way -> 0.24 the right way with it), c4_final*.out.
 */
const BAND_REF_DENSITY: Record<string, number> = {
  I: 1098,
  II: 2086,
  III: 2778,
  V: 3061,
  ammonia: 1037,
  water: 2193,
  waterGiant: 8204,
  heliumRich: 1220,
  helium: 1220,
};

/** Band pattern tuning: bands = scale on the class band count, decay = how fast finer band waves weaken. */
const LOOK_TUNE = { bands: 3.0, decay: 0.5 } as const;

/**
 * How the cloud layers are arranged on the disc (owner 2026-12-14: "we hit the color most of the time, but never the
 * cloud layers"). The colours per quantile stay the fitted ones; these move where each layer sits:
 *  - bands: scale on the band frequency (his photos: fewer, wider bands than drawn before);
 *  - sharp: tanh sharpening of the band term, so a band is one layer with a crisp edge rather than a blend;
 *  - streak: scale on the fine along-band streaks;
 *  - env: strength of a per-body envelope over latitude on the band swing, so a few belts stand out and the zones
 *    between them stay quiet (his photos: wide calm stretches and one or two strong belts, not even stripes);
 *  - remap: the field read through its own distribution into normal scores, so the colour quantiles stay the fitted
 *    ones however the arrangement changes (fit_q64.py reads quantile i at a normal score);
 *  - poleFade[class]: share of the band swing lost towards the poles (×(1 − f·sin²lat)).
 * Calibrated on his System map photos, docs/perf/1.4.7/layers (tried and left out there: lighter / darker poles, more
 * or less eddy, an equatorial boost).
 */
export const LAYER_ARRANGE: {
  bands: number;
  sharp: number;
  streak: number;
  env: number;
  remap: boolean;
  poleFade: Record<string, number>;
} = {
  // docs/perf/1.4.7/layers (2026-12-14, variant f2 / hf2), the final score (with peakedness and the equator share):
  // on the half of his photos it was tuned on 10.72 -> 7.87, on the other half 9.37 -> 7.76; colour quantiles
  // unchanged (dE 9.26 -> 9.31, 9.82 -> 9.84). (7.95 -> 6.17 and 7.27 -> 5.81 were the same variant on the earlier
  // score, before those two terms; review 2026-12-15 §5.)
  bands: 0.8,
  sharp: 5,
  streak: 1.25,
  env: 0.5,
  remap: true,
  poleFade: { I: 1, ammonia: 1, water: 0.6, V: 1 },
};

/**
 * The wind's footprint: how drawn-out, level and smooth-edged the pattern is. Measured on his System map photos
 * unrolled to latitude x longitude at the map's own view and on this model's pattern the same way
 * (docs/ggg-wind-research-18122026.md §6, docs/perf/1.4.9/wind/w9_score.py):
 *  - eddy[class], streak[class]: scale on the class's eddies (how far band edges wander) and fine streaks;
 *  - calm: how strongly the body's own draw moves its pattern. The game gives each giant its own level of turbulence,
 *    which nothing in the journal sets (45 numbers tested) and which the cloud layers explain only in part. Two parts,
 *    both from the body's seed (gasGiantWindDraw): the game's c4.x, which sets the streaks' length (GAS_GIANT_C4X),
 *    and the rest of the game's per-body numbers, which no one has tied down yet (a normal draw). Not the planet's real
 *    values: the spread of a class's looks is the game's;
 *  - mix: how much of each part goes into the eddies' and blotches' strength (turbC, turbR) and into the length of the
 *    features along the band (lenC, lenR);
 *  - warp: how far the fine streaks are bent by the eddies, as a share of the class's own (unscaled) eddy. His photos
 *    show straight band edges under slanted streaks: the streaks follow the stirring, the band edges hardly do.
 */
export const WIND_SHAPE: {
  eddy: Record<string, number>;
  streak: Record<string, number>;
  calm: number;
  mix: { turbC: number; turbR: number; lenC: number; lenR: number };
  hotMix: { turbR: number; lenR: number } | null;
  warp: number;
  c4xScale: number;
  hotOwn: boolean;
  c4yAcross: number;
} = {
  // docs/perf/1.4.9/wind (2026-12-19), tuned on a quarter of his ringless photos, checked on two other quarters, then
  // run on all 847: the six measures' mean distance from the photos (w9_score.py "shape") 0.450 -> 0.186, the wind
  // axis's gap over the class-and-layer groups 0.41 -> 0.33.
  // eddy: the band edges as straight as his photos' (ripple of class I / II / V: photos 0.26 / 0.29 / 0.16 deg, drawn
  // 0.69 / 0.76 / 0.51 before, 0.38 / 0.28 / 0.21 with these). Class III keeps its own (0.73 against 0.67 deg). The
  // owner's choice 2026-12-19, by eye on photo sheets, knowing that the 1.4.7 arrangement score, whose banding and
  // edge terms were measured side-on, goes from 7.96 to 10.74 with it (docs/ggg-wind-research-18122026.md §9).
  eddy: { I: 0.3, II: 0.25, IV: 0.4, V: 0.3, ammonia: 0.5, water: 0.4, waterGiant: 0.4, heliumRich: 0.4, helium: 0.4 },
  streak: { II: 0.85, V: 0.7, ammonia: 0.7 },
  // The game's own per-body numbers (1.4.9 plan items 1 and 5; docs/ggg-wind-research-18122026.md §11), tuned on
  // half of his photos and run on all 847: shape 0.186 -> 0.187 (the same), the wind axis over the class-and-layer
  // groups r +0.82 -> +0.85, and each body now follows the game's numbers as his photos do: per unit of c4.x, ln along
  // +0.35 (photos +0.36), ln smear +0.38 (+0.44), the wind axis +0.71 (+0.68); per unit of c4.y's own part, ln across
  // -0.31 (-0.31), ln smear +0.40 (+0.34), ln along +0.10 (+0.03).
  calm: 0.45,
  // c4.x sets the length along the band only (his photos: ln across -0.04 per unit c4.x); the rest of the draw the
  // eddies' strength and a little of the length; from 650 K up, where c4.x has no spread, the rest carries the length
  mix: { turbC: 0, turbR: 1, lenC: 1.5, lenR: 0.2 },
  hotMix: { turbR: 1, lenR: 0.5 },
  warp: 0.6,
  // The per-body draw is the game's c4.x (GAS_GIANT_C4X): its distance from the class's middle in units of c4xScale
  // takes the place of a normal score; hotOwn: from C4X_HOT_K up the middle is C4X_HOT itself (those bodies keep the
  // look they were tuned to), else the class's.
  c4xScale: 0.73,
  hotOwn: true,
  // c4.y (GAS_GIANT_C4Y): how much a body's own part of it makes the fine streaks thinner across the band, as a factor
  // exp(c4yAcross x part) on their across-band frequency (on the eddies too it shortened the streaks along the band,
  // which his photos do not show)
  c4yAcross: 2,
};

/**
 * The game's own per-body wind draw (docs/ggg-wind-research-18122026.md §10.5-10.6, 1.4.9 plan item 1): the number
 * c4.x the game hands its planet-picture shader. It sets how far the streaks run along the band: inside a class +0.66
 * against the streak length in his photos (131 bodies), and the game's own 256 px pictures
 * agree. From 650 K up it is about -0.9 on every body (short streaks: class III's hot end, IV, V); below that it is a
 * draw from -1 to +1 that no Scan number sets. Measured on 1,321 giants (w13_refit.py, after the seventh System map
 * pass; first fitted on 382): per class the 10 / 25 / 50 / 75 / 90 % points below 650 K, and the share at exactly +1.
 * The look draws it from the body's seed with its class's spread: the spread of looks inside a class is the game's,
 * one planet's own value stays unknown.
 */
export const GAS_GIANT_C4X: Readonly<Record<string, { q: readonly [number, number, number, number, number]; top: number }>> = {
  I: { q: [-0.3, 0.09, 0.42, 0.79, 1], top: 0.15 },
  II: { q: [-0.29, 0.15, 0.54, 0.88, 1], top: 0.19 },
  III: { q: [-0.31, -0.06, 0.27, 0.58, 0.94], top: 0.09 },
  water: { q: [-0.19, 0.19, 0.56, 1, 1], top: 0.29 },
  ammonia: { q: [0.19, 0.39, 0.69, 0.95, 1], top: 0.25 },
  heliumRich: { q: [-0.34, -0.04, 0.33, 0.72, 1], top: 0.14 },
};
/** Classes with no spread of their own measured: the nearest one's (IV and V are hot, so C4X_HOT, all but rarely). */
const C4X_LIKE: Readonly<Record<string, string>> = { waterGiant: "water", helium: "heliumRich", IV: "III", V: "III" };
/** From this temperature up c4.x is about -0.9 on every body (105 of 106 between -0.99 and -0.80, median -0.89). */
export const C4X_HOT_K = 650;
export const C4X_HOT = -0.88;

const c4xSpread = (cls: string) => GAS_GIANT_C4X[cls] ?? GAS_GIANT_C4X[C4X_LIKE[cls] ?? "I"]!;

/** c4.x at the share `u` (0..1) of the class's spread: through the measured points, the top share at +1. */
export function c4xAt(cls: string, u: number): number {
  const { q, top } = c4xSpread(cls);
  return u >= 1 - top ? 1 : Math.min(1, throughPoints(q, u, -1, 1));
}

/** The value at the share u (0..1) through the 10 / 25 / 50 / 75 / 90 % points q, lo and hi at the ends. */
function throughPoints(q: readonly number[], u: number, lo: number, hi: number): number {
  const us = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1];
  const vs = [lo, ...q, hi];
  for (let i = 1; i < us.length; i++)
    if (u <= us[i]!) return vs[i - 1]! + ((vs[i]! - vs[i - 1]!) * (u - us[i - 1]!)) / (us[i]! - us[i - 1]!);
  return hi;
}

/**
 * The game's second per-body wind number, c4.y (docs/ggg-wind-research-18122026.md §12, 1.4.9 plan item 5): with c4.x
 * held, it goes with the smear (+0.46 in his photos, +0.38 on the game's own 256 px pictures) through the length across
 * the band (photos: ln across -0.31 per unit of c4.y, ln along +0.03). Unlike c4.x it follows the temperature: class I
 * rises from about -0.7 below 80 K to +0.3 at 120-140 K, class III sits at -0.9, class V at +1. The look model already
 * draws that part through its layers (its across falls with temperature in class I as the photos' does), so only the
 * body's own part is drawn here: per class the 10 / 25 / 50 / 75 / 90 % points of c4.y around its middle (class I:
 * around its line on the temperature, c4.y = 0.0109 T - 1.24), measured on 1,321 giants (w13_refit.py; first 595).
 * Below 650 K only: its tie to the photos was measured there; from 650 K up (class III's hot end, IV, V) the body has
 * no own part here.
 */
export const GAS_GIANT_C4Y: Readonly<Record<string, readonly [number, number, number, number, number]>> = {
  I: [-0.46, -0.25, 0, 0.25, 0.43],
  II: [-0.35, -0.18, 0, 0.24, 0.4],
  III: [-0.11, -0.07, 0, 0.07, 0.12],
  water: [-0.47, -0.23, 0, 0.27, 0.47],
  ammonia: [-0.3, -0.13, 0, 0.19, 0.39],
  heliumRich: [-0.57, -0.22, 0, 0.18, 0.35],
};
const C4Y_LIKE: Readonly<Record<string, string>> = { waterGiant: "water", helium: "heliumRich" };
const c4yPart = (cls: string, u: number): number => {
  const q = GAS_GIANT_C4Y[cls] ?? GAS_GIANT_C4Y[C4Y_LIKE[cls] ?? "I"]!;
  return throughPoints(q, u, q[0] - (q[1] - q[0]), q[4] + (q[4] - q[3]));
};

/**
 * The body's wind draw: its c4.x (from the seed, or C4X_HOT from 650 K up) with the score the pattern uses (z: 0 = the
 * class's middle; above 0 calmer, longer streaks; below, more stirred, shorter), its own part of c4.y (y: 0 = the
 * middle; above 0 thinner across the band), and the rest of the game's per-body draw as a normal score (r). Each from
 * a stream of its own.
 */
export function gasGiantWindDraw(look: Pick<GasGiantLook, "cls" | "ladderTempK" | "seed">): {
  c4x: number;
  z: number;
  y: number;
  r: number;
  hot: boolean;
} {
  const W = WIND_SHAPE;
  const hot = look.ladderTempK >= C4X_HOT_K;
  // each draw from a stream of its own (the waves, storms and envelope keep their numbers)
  const c4x = hot ? C4X_HOT : c4xAt(look.cls, rand((look.seed ^ 0x7f4a7c15) >>> 0)());
  const mid = hot && W.hotOwn ? C4X_HOT : c4xSpread(look.cls).q[2];
  const r = normInv(0.02 + 0.96 * rand((look.seed ^ 0x3c6ef372) >>> 0)());
  const y = hot ? 0 : c4yPart(look.cls, rand((look.seed ^ 0x6a09e667) >>> 0)());
  return { c4x, z: (c4x - mid) / W.c4xScale, y, r, hot };
}

/** Inverse of the standard normal CDF (Acklam's rational approximation, |error| < 1.2e-9 relative). */
function normInv(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q0 = Math.min(1 - 1e-9, Math.max(1e-9, p));
  if (q0 < 0.02425) {
    const q = Math.sqrt(-2 * Math.log(q0));
    return (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  if (q0 > 1 - 0.02425) {
    const q = Math.sqrt(-2 * Math.log(1 - q0));
    return -(((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) / ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1);
  }
  const q = q0 - 0.5;
  const r = q * q;
  return ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) / (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1);
}

/**
 * Texture by the layers under the field (stops 3-5), on top of the class's TEXTURE: the photos show the look follows
 * the cloud layer, not only the class (class III with its middle rungs in the 700-900 K layer is mottled, coherence
 * 0.36 against 0.68 below; class IV reaching the layer above 1,400 K has strong bands). Key "class:B:LLL" (B = crack
 * interval of the bottom rung, LLL = of stops 3, 4, 5), else "class:LLL"; shade / storms (at most 4×) / bands / eddy
 * multiply the class's values, mottle (blotches that mix the stops round the field's middle) is added. Calibrated on his photos' texture measures per key (plan-1.4.6 §54).
 */
export const GAS_GIANT_LAYER_TEXTURE: Record<string, { shade?: number; storms?: number; bands?: number; eddy?: number; mottle?: number }> = {
  "I:000": { shade: 0.933, storms: 2.21, bands: 1.03, mottle: 0.74 },
  "I:011": { shade: 1, storms: 1.52, bands: 0.6, mottle: 0.3 },
  "I:0:111": { shade: 1.306, storms: 1.45, bands: 0.93, mottle: 0.24 },
  "I:111": { shade: 1, storms: 2.07, bands: 0.94, mottle: 0.17 },
  "I:112": { shade: 0.764, storms: 4.0, bands: 0.86, mottle: 0.0 },
  "I:1:111": { shade: 0.667, storms: 2.83, bands: 0.96, mottle: 0.13 },
  // mottle 0.97 until 2026-12-19: at the map's view a class II is as drawn-out as any class (across 1.08 deg, smear
  // 5.0 on his photos; drawn 1.83 and 2.5 with the blotches, 1.09 and 4.6 without), docs/perf/1.4.9/wind
  "II:333": { shade: 1.188, storms: 0.07, bands: 1.02, mottle: 0.3 },
  "III:444": { shade: 1, storms: 1.72, bands: 1.12, mottle: 0.64 },
  "III:455": { shade: 1.103, storms: 0.73, bands: 0.95, mottle: 0.55 },
  "III:4:444": { shade: 1.035, storms: 1.48, bands: 1.05, mottle: 0.68 },
  "III:4:566": { shade: 3.356, storms: 4.0, bands: 1.1, mottle: 1.75 },
  "III:555": { shade: 0.618, storms: 4.0, bands: 0.79, mottle: 1.72 },
  "III:566": { shade: 1, storms: 4.0, bands: 1.1, mottle: 1.72 },
  "III:5:566": { shade: 0.856, storms: 4.0, bands: 1.34, mottle: 1.8 },
  // 784-799 K: the game keeps the mottled look to the class's end (6 photos; none was drawn before 2026-12-19)
  "III:5:666": { shade: 0.7, storms: 4.0, bands: 1.34, mottle: 1.8 },
  "III:666": { shade: 0.7, storms: 4.0, bands: 1.1, mottle: 1.72 },
  "IV:5:666": { shade: 0.789, storms: 2.15, bands: 0.63, mottle: 1.14 },
  "IV:666": { shade: 1, storms: 1.79, bands: 0.78, mottle: 0.96 },
  "IV:667": { shade: 1.025, storms: 0.03, bands: 0.79, mottle: 0.01 },
  "IV:6:666": { shade: 1.358, storms: 0.91, bands: 1.36, mottle: 0.77 },
  "IV:777": { shade: 1.537, storms: 2.02, bands: 0.99, mottle: 0.42 },
  "V:777": { shade: 1.039, storms: 2.36, bands: 0.99, mottle: 0.2 },
  "ammonia:111": { shade: 1, storms: 4.0, bands: 1.11, mottle: 0.29 },
  "ammonia:112": { shade: 1.106, storms: 4.0, bands: 0.87, mottle: 0.63 },
  "ammonia:1:111": { shade: 1.241, storms: 4.0, bands: 1.12, mottle: 0.32 },
  "water:223": { shade: 0.987, storms: 1.8, bands: 0.81, mottle: 0.0 },
  "water:233": { shade: 1.122, storms: 3.17, bands: 1.22, mottle: 0.46 },
  "water:333": { shade: 0.799, storms: 1.55, bands: 0.96, mottle: 0.82 },
};

/**
 * The System map's view of a gas giant, the same for every giant whatever its axial tilt: the bands rise to the right
 * by MAP_BAND_SLANT and the planet is seen from MAP_VIEW_LAT above its equator, so the bands show as slight arcs
 * (lower in the middle). Fitted on 153 well-banded photos of all classes: 12.5 deg (spread 1.0) and 7.5 deg (nine in
 * ten between 4 and 10), docs/perf/1.4.9/wind/w7_view.py. Until 2026-12-19: 11.5 deg and side-on.
 */
export const MAP_BAND_SLANT = (12.5 * Math.PI) / 180;
export const MAP_VIEW_LAT = (7.5 * Math.PI) / 180;

// ---- colour maths (CIELAB D65 ↔ sRGB) ----
const XN = 0.95047;
const ZN = 1.08883;
/** sRGB 0-255 to CIELAB (D65). */
function srgbToLab([r, g, b]: Rgb): Lab {
  const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const R = lin(r);
  const G = lin(g);
  const B = lin(b);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / XN);
  const fy = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B);
  const fz = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / ZN);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function labToLinear([L, a, b]: Lab): Rgb {
  const fy = (L + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const inv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const X = XN * inv(fx);
  const Y = inv(fy);
  const Z = ZN * inv(fz);
  return [
    3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z,
    -0.969266 * X + 1.8760108 * Y + 0.041556 * Z,
    0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z,
  ];
}
function toSrgb(c: number): number {
  const v = Math.min(1, Math.max(0, c));
  return Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
}
function labToRgb(lab: Lab, gain: Rgb | null): Rgb {
  const l = labToLinear(lab);
  const g = gain ?? [1, 1, 1];
  return [toSrgb(l[0] * g[0]), toSrgb(l[1] * g[1]), toSrgb(l[2] * g[2])];
}

/**
 * The colour where the field's value is z (a normal score: the pixel's lightness rank on the disc): the stops read at
 * FIELD.centre − FIELD.spread · z as a kernel mix FIELD.kernel stops wide, plus the class's swing · z (CIELAB).
 * Fitted on 64 colour samples per body (docs/perf/1.4.6/fit_q64.py).
 */
function fieldLab(
  stops: Lab[],
  shade: Lab,
  z: number,
  shadeScale = 1,
  greenStop: number | null = null,
  tail: Lab | null = null,
  greenUp: number | null = null,
  splineSpread: number | null = null,
): Lab {
  const s = FIELD.centre - (splineSpread ?? FIELD.spread) * z;
  const zt = tail && z > 0 ? z : 0;
  const t = tail ?? ([0, 0, 0] as Lab);
  if (splineSpread != null) {
    // A green on the game's curve (GAME_CURVE): its spline over the stops as sRGB, the palette texture's own encoding.
    const sw = stopWeightsSpline(s, 0);
    const rgb = [0, 0, 0];
    for (let k = 0; k < 7; k++) {
      const c = labToRgb(stops[k]!, null);
      for (let i = 0; i < 3; i++) rgb[i]! += sw[k]! * c[i]!;
    }
    const m = srgbToLab(rgb.map((v) => Math.min(255, Math.max(0, v))) as Rgb);
    return [0, 1, 2].map((i) => m[i]! + shade[i]! * z * shadeScale + t[i]! * zt) as Lab;
  }
  const out: Lab = [0, 0, 0];
  let sum = 0;
  const sw = STOP_BLEND.mode === "spline" ? stopWeightsSpline(s, STOP_BLEND.width) : null;
  for (let k = 0; k < 7; k++) {
    if (sw) {
      const st = stops[k]!;
      sum += sw[k]!;
      out[0] += sw[k]! * st[0];
      out[1] += sw[k]! * st[1];
      out[2] += sw[k]! * st[2];
      continue;
    }
    const off = k + 1 - s;
    const d = off / (k === greenStop ? (off < 0 ? GREEN_KERNEL : (greenUp ?? FIELD.kernel)) : FIELD.kernel);
    const w = Math.exp(-0.5 * d * d);
    sum += w;
    const st = stops[k]!;
    out[0] += w * st[0];
    out[1] += w * st[1];
    out[2] += w * st[2];
  }
  return [
    out[0] / sum + shade[0] * z * shadeScale + t[0] * zt,
    out[1] / sum + shade[1] * z * shadeScale + t[1] * zt,
    out[2] / sum + shade[2] * z * shadeScale + t[2] * zt,
  ];
}

/**
 * Which side of class III's blue -> neutral switch table a main star takes (plan-1.4.6 §76): "hot" for O, B and A0-A3,
 * "cool" for A4 and cooler (and an A star without a subclass), "other" for anything else. Mirrors star_side() in
 * docs/perf/1.4.6/fit_q64.py, which fitted CLASS_III_SWITCH.
 */
export function switchSide(starType: string | null | undefined, subclass: number | null | undefined): "hot" | "cool" | "other" {
  const t = (starType ?? "").trim();
  if (t === "O" || t === "B" || (t === "A" && subclass != null && subclass <= 3)) return "hot";
  if (["A", "F", "G", "K", "M", "TTS", "L", "T", "Y"].includes(t)) return "cool";
  return "other";
}

/** A star as the System map, the scan route and the photo alerts know it (any of the fields may be missing). */
export interface StarForLook {
  starType?: string | null;
  subclass?: number | null;
  /** Metres. */
  radius?: number | null;
  surfaceTemperature?: number | null;
  absoluteMagnitude?: number | null;
  stellarMass?: number | null;
  bodyId?: number | null;
}

/**
 * The star the tint, the star offset and class III's switch follow (review 2026-12-10: the System map took the heaviest
 * star, the scan route the lowest absolute magnitude, the fit the brightest): the brightest by radius² × T⁴, as
 * main_star() in docs/perf/1.4.6/all_bands_tint.py; with neither radius nor temperature known, the lowest absolute
 * magnitude, then the heaviest, then the lowest body id.
 */
export function brightestStar<T extends StarForLook>(stars: Iterable<T>): T | null {
  const lum = (s: StarForLook) => (s.radius && s.surfaceTemperature ? s.radius ** 2 * s.surfaceTemperature ** 4 : null);
  let best: T | null = null;
  for (const s of stars) {
    if (!s.starType?.trim()) continue;
    if (!best) {
      best = s;
      continue;
    }
    const a = lum(s);
    const b = lum(best);
    let better: boolean;
    if (a != null || b != null) better = (a ?? -1) > (b ?? -1);
    else if (s.absoluteMagnitude != null || best.absoluteMagnitude != null)
      better = (s.absoluteMagnitude ?? Infinity) < (best.absoluteMagnitude ?? Infinity);
    else if ((s.stellarMass ?? 0) !== (best.stellarMass ?? 0)) better = (s.stellarMass ?? 0) > (best.stellarMass ?? 0);
    else better = (s.bodyId ?? Infinity) < (best.bodyId ?? Infinity);
    if (better) best = s;
  }
  return best;
}

function hashSeed(s: string | number | undefined): number {
  const str = String(s ?? "");
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * A layer's colour at a rung: its interval's ramp (RAMP_KNOTS knots over the place inside the interval). Class III's
 * rung 3 (`stop` 3) reads a ramp of its own where its photos showed one (plan-1.4.6 §80: the same interval paints
 * differently by rung).
 */
function rampLab(cls: LadderClass, cracks: readonly number[], rung: number, stop = -1): { iv: number; lab: Lab } {
  let iv = 0;
  while (iv < cracks.length && rung >= cracks[iv]!) iv++;
  const lo = iv === 0 ? 0 : cracks[iv - 1]!;
  const hi = iv < cracks.length ? cracks[iv]! : 2 * cracks[cracks.length - 1]!;
  const u = Math.min(1, Math.max(0, (rung - lo) / (hi - lo)));
  const own = cls === "III" && stop === 3 ? LAYER_RAMP_RUNG3_III[iv] : null;
  const knots = own ?? LAYER_RAMP[cls]?.[iv] ?? LAYER_RAMP_ANY[iv] ?? null;
  if (!knots || knots.length === 0) return { iv, lab: [40, 5, 10] };
  const n = knots.length; // RAMP_KNOTS
  const x = u * (n - 1);
  const i = Math.min(Math.max(0, n - 2), Math.max(0, Math.floor(x)));
  const f = n === 1 ? 0 : x - i;
  const a = knots[i] ?? knots[0]!;
  const b = knots[i + 1] ?? a;
  const lab: Lab = [a[0] * (1 - f) + b[0] * f, a[1] * (1 - f) + b[1] * f, a[2] * (1 - f) + b[2] * f];
  lab[0] = Math.min(95, Math.max(4, lab[0]));
  return { iv, lab };
}

/**
 * The class whose look a body takes. A helium gas giant looks like the ordinary giant of its temperature (owner
 * 2026-12-07, from System map shots of all 11 in 52 Herculis: pale grey at 1,690-1,700 K like class V, maroon at
 * 1,024 / 1,153 K like class IV, class III looks at 630-800 K, pale at 325 K); only its helium is high.
 */
function lookClassOf(cls: ReturnType<typeof ladderClassOf>, t: number | null | undefined): ReturnType<typeof ladderClassOf> {
  if (cls !== "helium" || t == null) return cls;
  return t < 150 ? "I" : t < 250 ? "II" : t < 800 ? "III" : t < 1400 ? "IV" : "V";
}

/** The predicted look, or null for a body that is not a gas or water giant (or has no temperature). */
export function predictGasGiantLook(input: GasGiantLookInput): GasGiantLook | null {
  const t = input.surfaceTempK;
  const ladderCls = ladderClassOf(input.planetClass);
  const cls = lookClassOf(ladderCls, t);
  if (!cls || t == null || !(t > 0)) return null;
  const nudge = nudgeOf(cls, t);
  const range = nudge === "none" ? null : nudgeRange(cls);
  // A known hidden temperature (a catalogued green class II, or given): the ladder is built from it, not the middle.
  const known = cls === ladderCls ? (input.hiddenTempK ?? (cls === "II" ? classIIGreenTempK(input.bodyName) : null)) : null;
  const hiddenTempK = nudge === "always" && range && known != null && known >= range[0] && known <= range[1] ? known : null;
  const ladderTempK = hiddenTempK ?? (nudge === "always" && range ? (range[0] + range[1]) / 2 : t);
  const density =
    input.massEM && input.radiusM && input.massEM > 0 && input.radiusM > 0 ? gasGiantDensity(input.massEM, input.radiusM) : null;
  const rungs = ladderRungs(cls, ladderTempK, density);
  const cracks = cracksOf(cls);
  const placed = rungs.map((r, k) => rampLab(cls, cracks, r, k));
  const layers = placed.map((p) => p.iv);
  /*
    A rung exactly on a crack (32-bit, as ladderGreen tests it) gets no layer colour: the default green. Review
    2026-12-10: from the body's OWN ladder (a helium giant's helium ladder, as the GGG check reads it; its colours stay
    the ordinary class's), and never from EDSM's whole-kelvin temperatures (tempPrecise false: a rounded value can
    land a rung on a crack; a catalogued GGG's own exact 610 K stays green).
  */
  let greenIdx = -1;
  // From a known hidden temperature the surface value's rounding does not matter.
  if (hiddenTempK != null) greenIdx = rungs.findIndex((r) => cracks.includes(r));
  else if (input.tempPrecise !== false) {
    if (ladderCls && ladderCls !== cls) {
      const ln = nudgeOf(ladderCls, t);
      const lrange = ln === "none" ? null : nudgeRange(ladderCls);
      const lt = ln === "always" && lrange ? (lrange[0] + lrange[1]) / 2 : t;
      const lc = cracksOf(ladderCls);
      greenIdx = ln === "always" ? -1 : ladderRungs(ladderCls, lt, density).findIndex((r) => lc.includes(r));
      if (greenIdx >= rungs.length) greenIdx = -1;
    } else greenIdx = nudge === "always" ? -1 : rungs.findIndex((r) => cracks.includes(r));
  }
  const greenStop = greenIdx >= 0 ? greenIdx : null;
  const splineSpread = greenStop != null ? (GAME_CURVE[greenStop] ?? null) : null;
  const blend = splineSpread != null ? "spline" : "kernel";
  // colour borders at the surface the ladder does not explain (class I: lighter from 140 K, cream below 25.4 K), on
  // every layer stop
  const lift: Lab = [0, 0, 0];
  for (const b of SURFACE_OFFSET) {
    if (b.cls !== cls || t < b.fromK || t >= b.toK) continue;
    lift[0] += b.lab[0];
    lift[1] += b.lab[1];
    lift[2] += b.lab[2];
  }
  // the body's own numbers (fitted on 64 colour samples per body): density, radius, temperature
  const fs = FIELD_SHADE[cls];
  if (fs) {
    const lr = density ? Math.log(density / 1300) : 0;
    const lR = input.radiusM && input.radiusM > 0 ? Math.log(input.radiusM / 7e7) : 0;
    const lT = Math.log(t / 150);
    for (let c = 0; c < 3; c++) lift[c] = lift[c]! + fs.lnRho[c]! * lr + fs.lnR[c]! * lR + fs.lnT[c]! * lT;
  }
  // Class III (plan-1.4.6 §76, §77, §80): past the blue -> neutral switch, which the main star moves, and in the wisp
  // bands (an offset, and more light on the light half of the disc).
  let tailLab: Lab | null = null;
  if (cls === "III") {
    const side = switchSide(input.mainStar?.starType, input.mainStar?.subclass);
    const switchK = side === "hot" ? CLASS_III_SWITCH.hotK : side === "cool" ? CLASS_III_SWITCH.coolK : CLASS_III_SWITCH.otherK;
    const adds: (readonly number[])[] = [];
    if (t >= switchK) adds.push(CLASS_III_SWITCH.lab);
    if (CLASS_III_WISP.bands.some(([lo, hi]) => t >= lo && t <= hi)) {
      adds.push(CLASS_III_WISP.lab);
      tailLab = [...CLASS_III_WISP.lightTail] as Lab;
    }
    for (const a of adds) for (let c = 0; c < 3; c++) lift[c] = lift[c]! + a[c]!;
  }
  // star light the photo tint leaves (plan-1.4.6 §81-§82)
  const so = starOffsetLab(cls, input.mainStar?.starType, input.mainStar?.subclass);
  for (let c = 0; c < 3; c++) lift[c] = lift[c]! + so[c]!;
  const stopsLab: Lab[] = placed.map((p, k) =>
    k === greenStop
      ? blend === "spline"
        ? gameGreenLab(k)
        : ([...DEFAULT_GREEN_LAB] as Lab)
      : ([Math.min(95, Math.max(4, p.lab[0] + lift[0])), p.lab[1] + lift[1], p.lab[2] + lift[2]] as Lab),
  );
  // the lightness swing of the cloud layers under the field (stops 3-6: the dark end reaches stop 6), else the class's
  const shadeLab: Lab = [
    ...(FIELD_SHADE_LAYER[`${cls}:${layers[2]}${layers[3]}${layers[4]}${layers[5]}`] ?? fs?.shade ?? [2, 0, 0]),
  ];
  const tintStep = tintStepOf(input.mainStar?.starType, input.mainStar?.subclass);
  const gain = tintStep ? (STAR_TINT_GAIN[tintStep] ?? null) : null;
  // disc = the field's middle (z 0); light / dark bands = the top / bottom 15 % of the disc's lightness (z ±1.04)
  const disc = labToRgb(fieldLab(stopsLab, shadeLab, 0, 1, null, tailLab, null, splineSpread), gain);
  const light = labToRgb(fieldLab(stopsLab, shadeLab, 1.04, 1, null, tailLab, null, splineSpread), gain);
  const dark = labToRgb(fieldLab(stopsLab, shadeLab, -1.04, 1, null, tailLab, null, splineSpread), gain);
  const shape = BAND_SHAPE[cls] ?? { at: 2, slope: 0, bands: 6 };
  // Band strength against the class's middle density (BAND_REF_DENSITY): only the density's own effect, the class's
  // level is the layers' shade (review 2026-12-11 C4).
  const ref = BAND_REF_DENSITY[cls];
  const cAt = (rho: number) => shape.at + shape.slope * Math.log(rho);
  const bandShade = density != null && ref != null && cAt(ref) > 0.3 ? Math.min(2, Math.max(0.5, cAt(density) / cAt(ref))) : 1;
  return {
    cls,
    ladderTempK,
    nudge,
    nudgeRangeK: range,
    hiddenTempK,
    blend,
    splineSpread,
    rungs,
    layers,
    greenStop,
    stops: stopsLab.map((s) => labToRgb(s, gain)),
    stopsLab,
    shadeLab,
    tailLab,
    tintGain: gain,
    disc,
    light,
    dark,
    bandShade,
    bandCount: Math.max(3, Math.round(shape.bands)),
    tintStep,
    seed: hashSeed(input.seed),
  };
}

/** mulberry32: a small seeded generator for the pattern. */
function rand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- seeded 3-D value noise on the sphere (no seam at the date line) ----
function hash3(seed: number, x: number, y: number, z: number): number {
  let h = seed ^ Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function noise3(seed: number, x: number, y: number, z: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const sz = fz * fz * (3 - 2 * fz);
  const c = (dx: number, dy: number, dz: number) => hash3(seed, xi + dx, yi + dy, zi + dz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  return l(
    l(l(c(0, 0, 0), c(1, 0, 0), sx), l(c(0, 1, 0), c(1, 1, 0), sx), sy),
    l(l(c(0, 0, 1), c(1, 0, 1), sx), l(c(0, 1, 1), c(1, 1, 1), sx), sy),
    sz,
  );
}
/** fbm, centred on 0 (about −1 … 1). */
function fbm3(seed: number, x: number, y: number, z: number, octaves: number): number {
  let s = 0;
  let a = 1;
  let n = 0;
  let f = 1;
  for (let o = 0; o < octaves; o++) {
    s += a * (noise3(seed + o * 7919, x * f, y * f, z * f) * 2 - 1);
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return s / n;
}

/**
 * The cloud field of a look: for a point on the sphere (unit vector, z = the rotation axis), the field value v (about
 * −1.6 … 1.6; the stops are read at centre − amp·v, so negative v = higher stops). Bands from a seeded sum of waves in
 * latitude (about the class's band count), their edges stirred by eddies, fine streaks along the bands, oval storms.
 */
export interface GasGiantField {
  at(x: number, y: number, z: number): number;
  /** The stops' colour at field value v, made lighter or darker with it (sRGB 0-255, three numbers). */
  colour(v: number): Rgb;
}

export function gasGiantField(look: GasGiantLook): GasGiantField {
  const r = rand(look.seed);
  const base = TEXTURE[look.cls] ?? TEXTURE.III!;
  const mid = `${look.layers[2]}${look.layers[3]}${look.layers[4]}`;
  const lay =
    GAS_GIANT_LAYER_TEXTURE[`${look.cls}:${look.layers[0]}:${mid}`] ?? GAS_GIANT_LAYER_TEXTURE[`${look.cls}:${mid}`] ?? {};
  const tex = {
    ...base,
    shade: base.shade * (lay.shade ?? 1),
    storms: Math.round(base.storms * Math.min(4, lay.storms ?? 1)),
    eddy: base.eddy * (lay.eddy ?? 1),
    bands: lay.bands ?? 1,
    mottle: lay.mottle ?? 0,
  };
  const waves = [0, 1, 2, 3, 4].map((i) => ({
    f: look.bandCount * (1 + 0.62 * i) * (0.85 + 0.3 * r()),
    p: r() * Math.PI * 2,
    a: 1 / (1 + LOOK_TUNE.decay * i),
  }));
  const norm = waves.reduce((t, w) => t + w.a, 0) * 0.55;
  const nSeed = (look.seed ^ 0x9e3779b9) >>> 0;
  const storms = Array.from({ length: tex.storms }, () => {
    const lat = (r() * 2 - 1) * 1.05;
    const lon = r() * Math.PI * 2;
    const size = tex.stormSize * (0.4 + 1.2 * r() * r());
    return {
      x: Math.cos(lat) * Math.cos(lon),
      y: Math.cos(lat) * Math.sin(lon),
      z: Math.sin(lat),
      size,
      light: tex.stormLight ? r() < 0.8 : r() < 0.25,
    };
  });
  const T = LOOK_TUNE;
  const A = LAYER_ARRANGE;
  const fade = A.poleFade[look.cls] ?? 0;
  // the envelope's own draws (a separate stream: the storms and waves above keep their numbers)
  const re = rand((look.seed ^ 0x2545f491) >>> 0);
  const env = [
    { f: 2 + 2 * re(), p: re() * Math.PI * 2, a: 1 },
    { f: 4 + 3 * re(), p: re() * Math.PI * 2, a: 0.6 },
  ];
  // the wind (WIND_SHAPE): the body's own draw, the game's c4.x and the rest (gasGiantWindDraw)
  const W = WIND_SHAPE;
  const wd = gasGiantWindDraw(look);
  // from 650 K up c4.x has no spread: the rest of the draw may carry its own share there (hotMix)
  const mix = wd.hot && W.hotMix ? { ...W.mix, ...W.hotMix } : W.mix;
  const turb = W.calm > 0 ? Math.exp(-W.calm * (mix.turbC * wd.z + mix.turbR * wd.r)) : 1;
  // along-band frequency: a body with a low c4.x has shorter streaks
  const hf = W.calm > 0 ? Math.exp(-W.calm * (mix.lenC * wd.z + mix.lenR * wd.r)) : 1;
  // across-band frequency: a body with a high own part of c4.y has thinner features across the band
  const vf = Math.exp(W.c4yAcross * wd.y);
  const eddyAmp = tex.eddy * (W.eddy[look.cls] ?? 1) * turb;
  const mottle = tex.mottle * turb;
  const streakAmp = tex.streak * A.streak * (W.streak[look.cls] ?? 1);
  const warp = tex.eddy * turb * W.warp * 2;
  const raw = (x: number, y: number, z: number): number => {
    const lat = Math.asin(Math.max(-1, Math.min(1, z)));
    // eddies: the latitude the bands are read at is pushed about by a smooth field
    // sheared, not marbled: the stirring changes slowly along a band and quickly across it
    const e = fbm3(nSeed, x * 1.6 * hf, y * 1.6 * hf, z * 7, 3) + 0.6 * fbm3(nSeed + 11, x * 5 * hf, y * 5 * hf, z * 16, 2);
    const latW = lat + eddyAmp * e * 2;
    let v = 0;
    for (const w of waves) v += w.a * Math.sin(w.f * T.bands * tex.bands * A.bands * latW + w.p);
    v /= norm;
    if (A.sharp > 0) v = Math.tanh(A.sharp * v) / Math.tanh(A.sharp);
    if (A.env > 0) v *= Math.exp(A.env * env.reduce((t, w) => t + w.a * Math.sin(w.f * lat + w.p), 0));
    // z is sin(latitude) on the unit sphere: towards the poles the bands may fade
    const s2 = z * z;
    if (fade) v *= 1 - fade * s2;
    // mottle: near-round blotches, so the layers round the field's middle show as patches, not bands (the bands fade
    // as the blotches take over)
    if (mottle > 0) v = v / (1 + mottle) + mottle * 1.6 * fbm3(nSeed + 41, x * 6, y * 6, z * 7, 4);
    // streaks: thin in latitude, long in longitude
    v += streakAmp * fbm3(nSeed + 29, x * 2 * hf, y * 2 * hf, (z * vf + warp * e) * 55, 3); // vf thins the streaks, not their bend (the bend sets their length)
    for (const s of storms) {
      const dx = x - s.x;
      const dy = y - s.y;
      const dz = (z - s.z) * 2; // ovals: twice as tall in latitude units as wide
      const d2 = (dx * dx + dy * dy + dz * dz) / (s.size * s.size);
      if (d2 < 1.6) {
        // an oval: a solid core and a thin rim of the opposite shade
        const core = Math.exp(-d2 * d2 * 1.4);
        const rim = Math.exp(-((Math.sqrt(d2) - 1) ** 2) * 18) * 0.5;
        const sign = s.light ? -1 : 1;
        v = v * (1 - core) + sign * 1.7 * core - sign * rim;
      }
    }
    return Math.max(-1.8, Math.min(1.8, v));
  };
  // the field as a normal score: its spread measured once on 256 seeded points of the sphere
  const rs = rand(look.seed ^ 0x51ed270b);
  const pts = new Float64Array(256);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < 256; i++) {
    const zz = rs() * 2 - 1;
    const ph = rs() * Math.PI * 2;
    const cl = Math.sqrt(1 - zz * zz);
    const v = raw(cl * Math.cos(ph), cl * Math.sin(ph), zz);
    pts[i] = v;
    s1 += v;
    s2 += v * v;
  }
  const mean = s1 / 256;
  const sd = Math.sqrt(Math.max(1e-6, s2 / 256 - mean * mean));
  // remap: the field's own distribution (the same 256 points, sorted) into normal scores
  const sorted = A.remap ? pts.sort() : null;
  const at = (x: number, y: number, z: number): number => {
    const v = raw(x, y, z);
    if (!sorted) return (v - mean) / sd;
    let lo = 0;
    let hi = sorted.length - 1;
    if (v <= sorted[0]!) return normInv(0.5 / 257);
    if (v >= sorted[hi]!) return normInv(256.5 / 257);
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (sorted[m]! <= v) lo = m;
      else hi = m;
    }
    const f = (v - sorted[lo]!) / (sorted[hi]! - sorted[lo]! || 1);
    return normInv((lo + f + 1) / 257);
  };
  /*
    positive field = lighter (the light bands read the lower stops). The lightness swing scaled by the class's and the
    layers' shade and the body's density factor (review 2026-12-11 C4: worked out since bb8ff109, never drawn until now;
    the factors re-fitted against his photos with it drawn, docs/perf/1.4.6/c4_calibrate.py).
  */
  const shadeScale = tex.shade * look.bandShade;
  const colour = (v: number): Rgb =>
    labToRgb(
      fieldLab(look.stopsLab, look.shadeLab, v, shadeScale, look.greenStop, look.tailLab, GREEN_KERNEL_UP[look.cls] ?? null, look.splineSpread),
      look.tintGain,
    );
  return { at, colour };
}

/**
 * The disc as the System map shows it: `size` × `size` RGBA pixels (transparent outside the disc), bands slanted as
 * the map draws them, a soft limb. Same body, same picture.
 */
export function renderGasGiantDisc(look: GasGiantLook, size: number): Uint8ClampedArray {
  const field = gasGiantField(look);
  const px = new Uint8ClampedArray(size * size * 4);
  const c = Math.cos(MAP_BAND_SLANT);
  const s = Math.sin(MAP_BAND_SLANT);
  const vc = Math.cos(MAP_VIEW_LAT);
  const vs = Math.sin(MAP_VIEW_LAT);
  const R = size / 2;
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const sx = (i + 0.5 - R) / R;
      const sy = (R - (j + 0.5)) / R; // up
      const rr = sx * sx + sy * sy;
      const o = (j * size + i) * 4;
      if (rr > 1) continue;
      // screen → planet: undo the slant (bands rise to the right), the axis' picture is screen-up after that
      const ux = sx * c + sy * s;
      const uy = -sx * s + sy * c;
      const depth = Math.sqrt(Math.max(0, 1 - rr));
      // planet coordinates: z = axis, x towards the viewer at the equator, y to the right; the axis' upper end leans
      // towards the viewer by the view's latitude
      const v = field.at(depth * vc - uy * vs, ux, uy * vc + depth * vs);
      const col = field.colour(v);
      const limb = 1 - 0.38 * Math.pow(1 - depth, 1.6);
      const edge = Math.min(1, (1 - Math.sqrt(rr)) * R * 1.5); // anti-aliased rim
      px[o] = col[0] * limb;
      px[o + 1] = col[1] * limb;
      px[o + 2] = col[2] * limb;
      px[o + 3] = Math.round(255 * edge);
    }
  }
  return px;
}

/** The whole planet as an equirectangular map (`w` × `h` RGBA, longitude across, north up), for a 3-D sphere. */
export function renderGasGiantMap(look: GasGiantLook, w: number, h: number): Uint8ClampedArray {
  const field = gasGiantField(look);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) {
    const lat = Math.PI / 2 - ((j + 0.5) / h) * Math.PI;
    const z = Math.sin(lat);
    const cl = Math.cos(lat);
    for (let i = 0; i < w; i++) {
      const lon = ((i + 0.5) / w) * Math.PI * 2;
      const col = field.colour(field.at(cl * Math.cos(lon), cl * Math.sin(lon), z));
      const o = (j * w + i) * 4;
      px[o] = col[0];
      px[o + 1] = col[1];
      px[o + 2] = col[2];
      px[o + 3] = 255;
    }
  }
  return px;
}

export interface GasGiantStripe {
  /** 0 = top (north) … 1 = bottom. */
  y0: number;
  y1: number;
  rgb: Rgb;
}

/**
 * Horizontal stripes for drawing the disc where no pixels can be drawn (`count` of them, top to bottom): the field
 * read down the disc's central meridian. Same colours as the pixel picture, without eddies' sideways detail.
 */
export function gasGiantStripes(look: GasGiantLook, count = 64): GasGiantStripe[] {
  const field = gasGiantField(look);
  const out: GasGiantStripe[] = [];
  for (let k = 0; k < count; k++) {
    const y = (k + 0.5) / count;
    const z = 1 - 2 * y;
    const v = field.at(Math.sqrt(Math.max(0, 1 - z * z)), 0, z);
    out.push({ y0: k / count, y1: (k + 1) / count, rgb: field.colour(v) });
  }
  return out;
}

export function rgbCss([r, g, b]: Rgb): string {
  return `rgb(${r},${g},${b})`;
}
