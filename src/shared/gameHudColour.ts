/**
 * The game's own HUD colour from a palette (owner 2026-12-20: "Only replacing orange with red/blue/yellow/custom HEX
 * color from a palette"; EDHM gets the priority when it is there). Elite recolours its HUD with the 3 x 3 matrix in
 * GraphicsConfigurationOverride.xml (hudColourMatrix.ts: a default pixel (r, g, b) is drawn as r * MatrixRed + g *
 * MatrixGreen + b * MatrixBlue). This builds the matrix that turns the HUD's orange into the colour picked:
 *
 *   - the orange (measured: the commonest HUD pixel on the owner's 40 latest F10 shots, default theme, 2026-12-20) goes
 *     to the colour picked;
 *   - white stays white, so greys and white text stay neutral;
 *   - one pure primary stays itself (blue, or green when blue would make the matrix lose a colour), which fixes the
 *     last of the nine numbers.
 *
 * A matrix moves every colour at once: the blue opposite the orange (the shields) moves the other way, so with a blue
 * HUD the shields turn orange. Only a shader mod such as EDHM changes one element and not the others.
 */
import { hudColourSupport, type HudColourMatrix, type HudColourSupport } from "./hudColourMatrix.js";

type Rgb = readonly [number, number, number];

/** The HUD's own orange, 0-255 (owner's F10 shots, default theme: 25 % of the orange pixels sit at 252/108/4). */
export const HUD_ORANGE: Rgb = [252, 108, 4];

/** The palette (owner: red, blue, yellow, or a hex of one's own). */
export const GAME_HUD_PRESETS: Readonly<Record<"red" | "blue" | "yellow", string>> = {
  red: "#ff3b2f",
  blue: "#3d9cff",
  yellow: "#ffd21f",
};

export function hexToRgb(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

type M3 = [[number, number, number], [number, number, number], [number, number, number]];

function det(m: M3): number {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

function inverse(m: M3): M3 | null {
  const D = det(m);
  if (Math.abs(D) < 1e-9) return null;
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const k = 1 / D;
  return [
    [(e * i - f * h) * k, (c * h - b * i) * k, (b * f - c * e) * k],
    [(f * g - d * i) * k, (a * i - c * g) * k, (c * d - a * f) * k],
    [(d * h - e * g) * k, (b * g - a * h) * k, (a * e - b * d) * k],
  ];
}

function mul(a: M3, b: M3): M3 {
  const out: M3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i]![j] = a[i]![0]! * b[0]![j]! + a[i]![1]! * b[1]![j]! + a[i]![2]! * b[2]![j]!;
  return out;
}

const round = (v: number) => Math.round(v * 10000) / 10000 + 0;

/** S x M = T for the pinned colours (rows: orange, white, the kept primary); null when S or M loses a colour. */
function solve(target: readonly number[], keep: readonly number[]): M3 | null {
  const o = [HUD_ORANGE[0] / 255, HUD_ORANGE[1] / 255, HUD_ORANGE[2] / 255] as [number, number, number];
  const S: M3 = [o, [1, 1, 1], [...keep] as [number, number, number]];
  const T: M3 = [[...target] as [number, number, number], [1, 1, 1], [...keep] as [number, number, number]];
  const Si = inverse(S);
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
 * brightest text sits above the measured orange, so a target at full brightness pushes it past what the screen can show
 * and the readers can no longer undo it (hudColourSupport): the target is then dimmed a step at a time, up to 15 %,
 * until they can. A grey or white target has no matrix that keeps white apart from it: the HUD goes grey.
 */
export function matrixForColour(hex: string): HudColourMatrix | null {
  const t = hexToRgb(hex);
  if (!t) return null;
  const target = [t[0] / 255, t[1] / 255, t[2] / 255];
  let first: M3 | null = null;
  for (const keep of [
    [0, 0, 1],
    [0, 1, 0],
  ]) {
    for (let k = 1; k >= 0.849; k -= 0.01) {
      const M = solve(
        target.map((v) => v * k),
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
  const o = HUD_ORANGE[0] * w[0]! + HUD_ORANGE[1] * w[1]! + HUD_ORANGE[2] * w[2]!;
  return tidy(w.map((wi) => target.map((tv) => (wi * tv * 255) / o)) as M3);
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

const BLOCK_RE = /[ \t]*<GUIColour>[\s\S]*?<\/GUIColour>[ \t]*(\r?\n)?/i;

/** The file's GUIColour block (as written there), or null when it has none. */
export function readGuiColourBlock(xml: string): string | null {
  const m = /[ \t]*<GUIColour>[\s\S]*?<\/GUIColour>/i.exec(xml);
  return m ? m[0] : null;
}

/**
 * The file with its GUIColour block replaced by `block` (null: taken out), everything else kept. A missing or empty
 * file becomes a whole one; `<GraphicsConfig />` is opened to hold the block.
 */
export function withGuiColour(xml: string, given: string | null): string {
  // The file's own line ends (outside the block it holds); the block is written in them.
  const nl = !xml.trim() || xml.replace(BLOCK_RE, "").includes("\r\n") ? "\r\n" : "\n";
  const block = given ? given.replace(/\r?\n/g, nl) : null;
  let s = xml.trim() ? xml : `<?xml version="1.0" encoding="UTF-8" ?>${nl}<GraphicsConfig />${nl}`;
  if (BLOCK_RE.test(s)) return s.replace(BLOCK_RE, block ? block + nl : "");
  if (!block) return s;
  if (/<GraphicsConfig\s*\/>/i.test(s)) s = s.replace(/<GraphicsConfig\s*\/>/i, `<GraphicsConfig>${nl}</GraphicsConfig>`);
  if (/<\/GraphicsConfig>/i.test(s)) return s.replace(/<\/GraphicsConfig>/i, `${block}${nl}</GraphicsConfig>`);
  // No root to put it in (not a file the game wrote): a whole file of our own.
  return `<?xml version="1.0" encoding="UTF-8" ?>${nl}<GraphicsConfig>${nl}${block}${nl}</GraphicsConfig>${nl}`;
}
