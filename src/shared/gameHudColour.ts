/**
 * The game's own HUD colour from a palette (owner 2026-12-20: "Only replacing orange with red/blue/yellow/custom HEX
 * color from a palette"; EDHM gets the priority when it is there). Elite recolours its HUD with the 3 x 3 matrix in
 * GraphicsConfigurationOverride.xml (hudColourMatrix.ts: a default pixel (r, g, b) is drawn as r * MatrixRed + g *
 * MatrixGreen + b * MatrixBlue, in linear light). This builds the matrix that turns the HUD's orange into the colour
 * picked:
 *
 *   - the orange goes to the colour picked;
 *   - white stays white, so greys and white text stay neutral;
 *   - one pure primary stays itself (blue, or green when blue would make the matrix lose a colour), which fixes the
 *     last of the nine numbers.
 *
 * A matrix moves every colour at once: the blue opposite the orange (the shields) moves the other way, so with a blue
 * HUD the shields turn orange. Only a shader mod such as EDHM changes one element and not the others.
 */
import { applyHudMatrix, hudColourSupport, invertHudMatrix, isIdentityHudMatrix, toLight, type HudColourMatrix, type HudColourSupport } from "./hudColourMatrix.js";
import { hexToRgb, rgbToHex } from "./appThemes.js";

export { hexToRgb };

type Rgb = readonly [number, number, number];

/** The HUD's own orange, 0-255: what the game paints the text and lines of its panels in. */
export const HUD_ORANGE: Rgb = [255, 111, 0];

/** The palette (owner: red, blue, yellow, or a hex of one's own). */
export const GAME_HUD_PRESETS: Readonly<Record<"red" | "blue" | "yellow", string>> = {
  red: "#ff2a14",
  blue: "#3d9cff",
  yellow: "#ffd21f",
};

type M3 = [[number, number, number], [number, number, number], [number, number, number]];

function det(m: HudColourMatrix): number {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

function mul(a: HudColourMatrix, b: HudColourMatrix): M3 {
  const out: M3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i]![j] = a[i]![0]! * b[0]![j]! + a[i]![1]! * b[1]![j]! + a[i]![2]! * b[2]![j]!;
  return out;
}

const round = (v: number) => Math.round(v * 10000) / 10000 + 0;

/** S x M = T for the pinned colours, as light (rows: orange, white, the kept primary); null when S or M loses a colour. */
function solve(target: readonly number[], keep: readonly number[]): M3 | null {
  const o = HUD_ORANGE.map(toLight) as [number, number, number];
  const S: M3 = [o, [1, 1, 1], [...keep] as [number, number, number]];
  const T: M3 = [[...target] as [number, number, number], [1, 1, 1], [...keep] as [number, number, number]];
  // S's rows are fixed (the orange, white, a primary): its determinant is about 0.84 (blue kept) or -1 (green).
  const Si = invertHudMatrix(S);
  if (!Si) return null;
  const M = mul(Si, T);
  return Math.abs(det(M)) < 1e-6 ? null : M;
}

const tidy = (M: M3): HudColourMatrix => M.map((row) => row.map(round)) as unknown as HudColourMatrix;

/**
 * The matrix that draws the HUD's orange as `hex` (white kept white, one primary kept); null for a hex that is not
 * #RRGGBB. Each pinned colour is a row of S (default look) and of T (as drawn): S x M = T, so M = S^-1 x T.
 *
 * Blue is kept when it can be (green when keeping blue would lose a colour: a target as red as it is green). The HUD's
 * brightest text sits above the orange, so a target at full brightness pushes it past what the screen can show
 * and the readers can no longer undo it (hudColourSupport): the target is then dimmed a step at a time, up to 15 %,
 * until they can. A grey or white target has no matrix that keeps white apart from it: the HUD goes grey.
 */
export function matrixForColour(hex: string): HudColourMatrix | null {
  const t = hexToRgb(hex);
  if (!t) return null;
  let first: M3 | null = null;
  for (const keep of [
    [0, 0, 1],
    [0, 1, 0],
  ]) {
    for (let k = 1; k >= 0.849; k -= 0.01) {
      const M = solve(
        t.map((v) => toLight(v * k)),
        keep,
      );
      if (!M) break;
      first ??= M;
      if (hudColourSupport(tidy(M)) !== "unsupported") return tidy(M);
    }
  }
  if (first) return tidy(first);
  // Grey: every channel to the target's grey, weighted so the orange lands on it.
  const w = [0.2126, 0.7152, 0.0722];
  const o = HUD_ORANGE.reduce((sum, v, i) => sum + toLight(v) * w[i]!, 0);
  return tidy(w.map((wi) => t.map((v) => (wi * toLight(v)) / o)) as M3);
}

/** The HUD's orange as the game draws it with `m`, "#rrggbb"; null when that is the orange itself. */
export function orangeDrawnWith(m: HudColourMatrix | null): string | null {
  return m && !isIdentityHudMatrix(m) ? rgbToHex(applyHudMatrix(m, ...HUD_ORANGE).join(",")) : null;
}

/** What the screen readers make of the HUD in `hex` (hudColourMatrix.ts); "unsupported" leaves them unread. */
export function colourSupport(hex: string): HudColourSupport {
  return hudColourSupport(matrixForColour(hex));
}

const fmt = (v: number) => String(round(v));

/** The GUIColour block for `m`, as the game reads it. */
export function guiColourBlock(m: HudColourMatrix, nl = "\r\n"): string {
  const row = (r: readonly number[]) => r.map(fmt).join(", ");
  return [
    "  <GUIColour>",
    "    <Default>",
    "      <LocalisationName>Standard</LocalisationName>",
    `      <MatrixRed>${row(m[0])}</MatrixRed>`,
    `      <MatrixGreen>${row(m[1])}</MatrixGreen>`,
    `      <MatrixBlue>${row(m[2])}</MatrixBlue>`,
    "    </Default>",
    "  </GUIColour>",
  ].join(nl);
}

/** Where the file's GUIColour block is, its line end with it: not one in a comment, which the game does not read. */
function blockAt(xml: string): { block: string; start: number; end: number } | null {
  for (const m of xml.matchAll(/<!--[\s\S]*?-->|([ \t]*<GUIColour>[\s\S]*?<\/GUIColour>)[ \t]*(?:\r?\n)?/gi))
    if (m[1]) return { block: m[1], start: m.index, end: m.index + m[0].length };
  return null;
}

/** The file's GUIColour block (as written there), or null when it has none. */
export const readGuiColourBlock = (xml: string): string | null => blockAt(xml)?.block ?? null;

/**
 * The file with its GUIColour block replaced by `block` (null: taken out), everything else kept. A missing or empty
 * file becomes a whole one; `<GraphicsConfig />` is opened to hold the block.
 */
export function withGuiColour(xml: string, given: string | null): string {
  // The file's own line ends (outside the block it holds); the block is written in them.
  const at = blockAt(xml);
  const rest = at ? xml.slice(0, at.start) + xml.slice(at.end) : xml;
  const nl = !xml.trim() || rest.includes("\r\n") ? "\r\n" : "\n";
  const block = given ? given.replace(/\r?\n/g, nl) : null;
  if (at) return xml.slice(0, at.start) + (block ? block + nl : "") + xml.slice(at.end);
  let s = xml.trim() ? xml : `<?xml version="1.0" encoding="UTF-8" ?>${nl}<GraphicsConfig />${nl}`;
  if (!block) return s;
  if (/<GraphicsConfig\s*\/>/i.test(s)) s = s.replace(/<GraphicsConfig\s*\/>/i, `<GraphicsConfig>${nl}</GraphicsConfig>`);
  if (/<\/GraphicsConfig>/i.test(s)) return s.replace(/<\/GraphicsConfig>/i, `${block}${nl}</GraphicsConfig>`);
  // No root to put it in (not a file the game wrote): a whole file of our own.
  return `<?xml version="1.0" encoding="UTF-8" ?>${nl}<GraphicsConfig>${nl}${block}${nl}</GraphicsConfig>${nl}`;
}
