/**
 * Elite's custom HUD colour (owner 2026-11-06: a commander's recoloured HUD was not read, "I immediately got a
 * complaint about it"). The game recolours its HUD with a 3 x 3 matrix in GraphicsConfigurationOverride.xml
 * (Options\Graphics): GUIColour > Default > MatrixRed / MatrixGreen / MatrixBlue, three numbers each. A HUD pixel of the
 * default look (r, g, b) is drawn as r * MatrixRed + g * MatrixGreen + b * MatrixBlue, in linear light: the game draws its
 * HUD before the picture gets the screen's gamma (measured on a HUD drawn red: its orange lands where linear light puts
 * it, a pink the same numbers on screen colours do not give). The screen readers (hudPitchReader.ts,
 * hudTargetDistance.ts) know the default look only, so a frame is brought back to it with the inverse before reading:
 * their glyphs and colour tests stay as they are.
 */

/** Rows MatrixRed, MatrixGreen, MatrixBlue: where the default look's red, green and blue go. */
export type HudColourMatrix = readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];

/** The matrix in a GraphicsConfigurationOverride.xml's text; null when it sets none (the default look) or is unreadable. */
export function parseHudColourMatrix(xml: string): HudColourMatrix | null {
  const block = /<GUIColour>[\s\S]*?<Default>([\s\S]*?)<\/Default>/i.exec(xml)?.[1];
  if (!block) return null;
  const row = (tag: string): [number, number, number] | null => {
    const m = new RegExp(`<${tag}>([^<]*)</${tag}>`, "i").exec(block);
    const v = m?.[1]?.split(",").map((x) => Number(x.trim()));
    return v && v.length === 3 && v.every((x) => Number.isFinite(x)) ? [v[0]!, v[1]!, v[2]!] : null;
  };
  const r = row("MatrixRed");
  const g = row("MatrixGreen");
  const b = row("MatrixBlue");
  return r && g && b ? [r, g, b] : null;
}

export function isIdentityHudMatrix(m: HudColourMatrix): boolean {
  return m.every((row, i) => row.every((v, j) => Math.abs(v - (i === j ? 1 : 0)) < 1e-6));
}

/** A screen value (0-255, sRGB) as light (0-1). */
export function toLight(v: number): number {
  const x = v / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

/** Light as a screen value; below 0 and above 1 it goes on, so a caller sees what the screen cuts off. */
function toScreen(v: number): number {
  return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
}

/** The default look's pixel as the game draws it with `m` (not cut to 0-255). */
export function applyHudMatrix(m: HudColourMatrix, r: number, g: number, b: number): [number, number, number] {
  const [mr, mg, mb] = m;
  const [lr, lg, lb] = [toLight(r), toLight(g), toLight(b)];
  return [
    toScreen(lr * mr[0] + lg * mg[0] + lb * mb[0]),
    toScreen(lr * mr[1] + lg * mg[1] + lb * mb[1]),
    toScreen(lr * mr[2] + lg * mg[2] + lb * mb[2]),
  ];
}

/** The inverse, to bring a recoloured pixel back; null when the matrix loses a colour (determinant near 0). */
export function invertHudMatrix(m: HudColourMatrix): HudColourMatrix | null {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 0.05) return null;
  const k = 1 / det;
  return [
    [(e * i - f * h) * k, (c * h - b * i) * k, (b * f - c * e) * k],
    [(f * g - d * i) * k, (a * i - c * g) * k, (c * d - a * f) * k],
    [(d * h - e * g) * k, (b * g - a * h) * k, (a * e - b * d) * k],
  ];
}

/**
 * The default look's brightest text: the pitch boxes' yellow cores and the target line's orange (hudPitchReader.ts
 * isDigitPx, hudTargetDistance.ts isTextPx), at their top.
 */
const BRIGHTEST_TEXT: readonly (readonly [number, number, number])[] = [
  [255, 235, 10],
  [255, 160, 30],
];

/**
 * Whether the readers can read a HUD drawn with `m`: "default" (nothing to do), "undo" (the inverse brings each frame
 * back), "unsupported" (left unread rather than misread).
 *
 * What the screen cuts off, above its brightest or below black, no inverse can rebuild: a matrix that does it to the
 * readers' own text gave wrong pitch reads and is left out (scripts/probes/hud-colour-bench.ts).
 */
export type HudColourSupport = "default" | "undo" | "unsupported";

export function hudColourSupport(m: HudColourMatrix | null | undefined): HudColourSupport {
  if (!m || isIdentityHudMatrix(m)) return "default";
  if (!invertHudMatrix(m)) return "unsupported";
  for (const [r, g, b] of BRIGHTEST_TEXT) if (applyHudMatrix(m, r, g, b).some((v) => v > 255.5 || v < -0.5)) return "unsupported";
  return "undo";
}

/* The two curves as tables, for whole pictures: a power for every channel of every pixel is far too slow. */
const LIGHT = Float32Array.from({ length: 256 }, (_, v) => toLight(v));
/** Half a step at each value: what rounding a colour to whole numbers can hide. */
const HALF = Float32Array.from({ length: 256 }, (_, v) => (toLight(v + 0.5) - toLight(Math.max(0, v - 0.5))) / 2);
const STEPS = 16383;
const SCREEN = Uint8Array.from({ length: STEPS + 1 }, (_, i) => Math.round(toScreen(i / STEPS)));
const screenOf = (v: number) => (v <= 0 ? 0 : v >= 1 ? 255 : SCREEN[(v * STEPS + 0.5) | 0]!);

/** Recolour an RGBA buffer in place with `m`, as the game does, cut to 0-255. */
export function recolourRgba(rgba: Uint8Array | Uint8ClampedArray, m: HudColourMatrix): void {
  const [[rr, rg, rb], [gr, gg, gb], [br, bg, bb]] = m;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = LIGHT[rgba[i]!]!;
    const g = LIGHT[rgba[i + 1]!]!;
    const b = LIGHT[rgba[i + 2]!]!;
    rgba[i] = screenOf(r * rr + g * gr + b * br);
    rgba[i + 1] = screenOf(r * rg + g * gg + b * bg);
    rgba[i + 2] = screenOf(r * rb + g * gb + b * bb);
  }
}

/** Below this much light (a screen value of about 48) rounding shows: a step of a bright channel is a dark one's glow. */
const DARK = 0.03;

/**
 * Bring a recoloured frame back to the default look in place, with the inverse of its matrix. A channel no brighter than
 * the rounding of the frame's own values can make it counts as dark: the readers tell the digits' yellow by how little
 * blue it has.
 */
export function undoRecolour(rgba: Uint8Array | Uint8ClampedArray, inverse: HudColourMatrix): void {
  for (let i = 0; i < rgba.length; i += 4) {
    const [r, g, b] = [rgba[i]!, rgba[i + 1]!, rgba[i + 2]!];
    for (let k = 0; k < 3; k++) {
      const [mr, mg, mb] = [inverse[0][k]!, inverse[1][k]!, inverse[2][k]!];
      const v = LIGHT[r]! * mr + LIGHT[g]! * mg + LIGHT[b]! * mb;
      const hidden = v < DARK && v <= HALF[r]! * Math.abs(mr) + HALF[g]! * Math.abs(mg) + HALF[b]! * Math.abs(mb);
      rgba[i + k] = hidden ? 0 : screenOf(v);
    }
  }
}
