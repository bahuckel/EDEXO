/**
 * The two strips along Sol's X and Z axes where heavy stars are replaced by small ones (the void cross,
 * shared/bodyFeatures.ts). Measured on 730,000 main stars of mass codes f to h and on the d and e boxels of the
 * replaced map (data/boxel/boxel-replaced.bin). A boxel is in or out as a whole, by its low corner:
 *
 * - **inner**, the corner within 400 ly of either axis: every heavy star is replaced, in mass codes d (born with 1.44
 *   solar masses or more) to h, at every height and distance from Sol. What stands there is a T Tauri star in e to h
 *   (99-100 % in f to h) and a K, M or G dwarf in d. Lighter stars are as elsewhere, but none of them is a white dwarf
 *   or a giant.
 * - **outer**, within 1,400 ly: only stars born with 16 solar masses or more, so all of h (100 %) and most of g (92 %;
 *   the rest are the stars they were born as). A g star born lighter is not touched (1 %).
 */
import type { MassCode } from "./boxelAdvice.js";
import type { Vec3 } from "./boxelOrder.js";
import type { StarOdds } from "./stellarTypes.js";

export type StarGap = "inner" | "outer";

const INNER_LY = 400;
const OUTER_LY = 1400;
/** 16 solar masses, in the dice's 1/256 steps. */
const OUTER_FROM_MASS = 4096;

/** Whether a boxel whose low corner is `origin` is in the inner strips. */
export const inInnerGap = (origin: Vec3): boolean => Math.min(Math.abs(origin[0]), Math.abs(origin[2])) < INNER_LY;

/** The strip that replaces a heavy star of mass code d to h born with `birthMass` (1/256 solar masses); null: none. */
export function starGapOf(code: MassCode, origin: Vec3, birthMass: number): StarGap | null {
  if (code < "d") return null;
  const off = Math.min(Math.abs(origin[0]), Math.abs(origin[2]));
  if (off < INNER_LY) return "inner";
  return off < OUTER_LY && birthMass >= OUTER_FROM_MASS ? "outer" : null;
}

/**
 * How often a replaced star of the outer strips is a T Tauri star, by the boxel's height (its window kind,
 * shared/stellarClass.ts windowKindOfCorner). A boxel's replaced stars are alike: where its other known ones are all
 * T Tauri stars or none is, so is this one (`none`, `all`: h 1,959 and 743 systems, g 1,822 and 2,597).
 */
const OUTER_T_TAURI: Record<"g" | "h", { disc: number; wide: number; none: number; all: number }> = {
  g: { disc: 0.9, wide: 0.45, none: 0.054, all: 0.927 },
  h: { disc: 0.995, wide: 0.13, none: 0.002, all: 0.997 },
};
/** What the others are there (in g some keep the star they were born as). */
const OUTER_OTHERS: Record<"g" | "h", Record<"calm" | "young", Record<string, number>>> = {
  g: {
    calm: { K: 0.219, M: 0.207, B: 0.184, G: 0.118, D: 0.098, L: 0.062, AeBe: 0.047, F: 0.02, C: 0.016, H: 0.012, O: 0.012 },
    young: { K: 0.258, B: 0.215, M: 0.208, G: 0.136, L: 0.072, F: 0.043, AeBe: 0.03, H: 0.02, O: 0.014 },
  },
  h: {
    calm: { K: 0.298, M: 0.268, D: 0.164, G: 0.151, L: 0.07, F: 0.027, C: 0.021 },
    young: { K: 0.314, M: 0.298, G: 0.228, L: 0.089, F: 0.065 },
  },
};

/**
 * The odds of a mass code f to h system's main star in the strips. `disc`: its boxel's window kind; `seen`: the share
 * of T Tauri stars among the boxel's other known replaced stars, null with none known.
 */
export function gapStarOdds(
  code: "f" | "g" | "h",
  gap: StarGap,
  young: boolean,
  disc: boolean,
  seen: number | null = null,
): StarOdds {
  if (gap === "inner" || code === "f") return [{ key: "TTS", share: 0.996 }];
  const t = OUTER_T_TAURI[code];
  const tTauri = seen != null ? Math.min(t.all, Math.max(t.none, seen)) : disc ? t.disc : t.wide;
  const others = Object.entries(OUTER_OTHERS[code][young ? "young" : "calm"]);
  return [{ key: "TTS", share: tTauri }, ...others.map(([key, share]) => ({ key, share: share * (1 - tTauri) }))];
}
