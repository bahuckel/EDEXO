/**
 * How a main star looks on the galaxy map ("Colour by: Star"): its light's colour, how far it reaches and how bright it
 * is, by class. Seen side by side on a map a real red dwarf would vanish beside a blue giant (a factor of millions), so
 * the steps are for the eye; their order is the stars' own.
 *
 * On the wire one byte a system, in the bio index's order (server/galaxyStarClasses.ts): 0 = not recorded, else the
 * class's place in STAR_CLASSES + 1, plus {@link STAR_GIANT} where a giant or supergiant is in the system.
 */
import { STAR_CLASSES, STAR_NONE } from "./galaxyTraits.js";

export const STAR_GIANT = 32;
const GIANT_BIT = STAR_CLASSES.findIndex((c) => c.key === "SG");

export interface StarLook {
  /** sRGB, 0 - 1. */
  colour: readonly [number, number, number];
  /** Times the size of a star like the Sun. */
  size: number;
  /** Times its light. */
  light: number;
}

/** A system whose main star nobody recorded: a plain grey-white dot. */
export const UNKNOWN_STAR: StarLook = { colour: [0.72, 0.74, 0.8], size: 0.75, light: 0.6 };

const LOOKS: Record<string, StarLook> = {
  O: { colour: [0.3, 0.48, 1], size: 2, light: 1.9 },
  B: { colour: [0.4, 0.6, 1], size: 1.7, light: 1.6 },
  A: { colour: [0.6, 0.77, 1], size: 1.35, light: 1.3 },
  F: { colour: [0.92, 0.94, 1], size: 1.15, light: 1.1 },
  G: { colour: [1, 0.86, 0.5], size: 1, light: 1 },
  K: { colour: [1, 0.6, 0.22], size: 0.9, light: 0.9 },
  M: { colour: [1, 0.34, 0.14], size: 0.75, light: 0.8 },
  L: { colour: [0.85, 0.25, 0.18], size: 0.65, light: 0.7 },
  T: { colour: [0.72, 0.2, 0.36], size: 0.6, light: 0.65 },
  Y: { colour: [0.52, 0.18, 0.42], size: 0.6, light: 0.6 },
  TTS: { colour: [1, 0.55, 0.28], size: 0.95, light: 0.9 },
  AeBe: { colour: [0.56, 0.7, 1], size: 1.5, light: 1.4 },
  W: { colour: [0.6, 0.5, 1], size: 1.9, light: 1.9 },
  C: { colour: [1, 0.3, 0.12], size: 1.3, light: 1 },
  D: { colour: [0.86, 0.94, 1], size: 0.7, light: 0.9 },
  N: { colour: [0.36, 0.66, 1], size: 1.25, light: 1.5 },
  H: { colour: [1, 0.62, 0.3], size: 1.25, light: 1 },
  SG: { colour: [1, 0.6, 0.34], size: 2, light: 1.5 },
};

/** The looks by wire code without the giant's bit: 0 = not recorded, then STAR_CLASSES' order. */
export const STAR_LOOKS: readonly StarLook[] = [UNKNOWN_STAR, ...STAR_CLASSES.map((c) => LOOKS[c.key] ?? UNKNOWN_STAR)];

/** A class's wire code without the giant's bit ({@link STAR_LOOKS}' place). */
export const starCode = (key: string): number => STAR_CLASSES.findIndex((c) => c.key === key) + 1;

/** One system's byte from its traits (shared/galaxyTraits.ts): main star class and the classes present. */
export function starByte(main: number, present: number): number {
  const cls = main === STAR_NONE || main >= STAR_CLASSES.length ? 0 : main + 1;
  return cls | ((present >>> GIANT_BIT) & 1 ? STAR_GIANT : 0);
}

/** `rgb(...)` for the map's legend. */
export function starCss(key: string): string {
  const [r, g, b] = (STAR_LOOKS[starCode(key)] ?? UNKNOWN_STAR).colour;
  return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
}
