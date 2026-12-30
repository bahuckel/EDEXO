/**
 * The game's own HUD colour from a palette (with EDHM active, EDHM's counts). Elite recolours its HUD with the 3 x 3
 * matrix in GraphicsConfigurationOverride.xml (hudColourMatrix.ts: a default pixel (r, g, b) is drawn as r * MatrixRed +
 * g * MatrixGreen + b * MatrixBlue, in linear light). This builds the matrix that draws the HUD's orange in the colour
 * picked.
 *
 * There is no one orange: the panels are painted in 255 / 111 / 0, the cockpit's own text, lines and bars in lighter ones,
 * with up to twice the green (measured in pictures of one cockpit in the game's colours and drawn red). A matrix that only takes the panels' green away leaves those orange, whatever red is picked. So:
 *
 *   - the red of every one of them goes to the colour picked, and little of their green is let through (GREEN_LEFT): they
 *     all come out in one hue. Close to the game's own orange more is, and at that orange it is the game's own look;
 *   - white stays white, so greys and white text stay neutral;
 *   - a green keeps its hue and is darker; the blues move, toward cyan with a red HUD, to orange with a blue one.
 *
 * A matrix moves every colour at once. Only a shader mod such as EDHM changes one element and not the others.
 */
import { applyHudMatrix, hudColourSupport, isIdentityHudMatrix, toLight, type HudColourMatrix, type HudColourSupport } from "./hudColourMatrix.js";
import { hexToRgb, rgbToHex } from "./appThemes.js";

export { hexToRgb };

type Rgb = readonly [number, number, number];

/** The HUD's own orange, 0-255: what the game paints the text and lines of its panels in (the cockpit's own are lighter). */
export const HUD_ORANGE: Rgb = [255, 111, 0];

/** The palette, beside a colour of one's own. */
export const GAME_HUD_PRESETS: Readonly<Record<"red" | "blue" | "yellow", string>> = {
  red: "#ff2a14",
  blue: "#3d9cff",
  yellow: "#ffd21f",
};

type M3 = [[number, number, number], [number, number, number], [number, number, number]];

const round = (v: number) => Math.round(v * 10000) / 10000 + 0;
const tidy = (M: M3): HudColourMatrix => M.map((row) => row.map(round)) as unknown as HudColourMatrix;

/** Green by red, as light: the panels' orange, and the middle one of the cockpit's (0.16 to 0.36). */
const PANELS = toLight(HUD_ORANGE[1]);
const BETWEEN = 0.25;
/** How much of the green is let through in a colour that is not an orange, and from how far on (degrees of hue). */
const GREEN_LEFT = 0.2;
const FAR = 15;
/** Where a green goes, by preference: the first that keeps the matrix's three colours apart. */
const GREENS: readonly Rgb[] = [
  [0, 1, 0],
  [0, 0.4, 0.6],
  [0.6, 0.4, 0],
];

/** A colour's hue in degrees; null for a grey. */
export function hueOf([r, g, b]: Rgb): number | null {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  if (d < 1e-9) return null;
  return (60 * (max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) + 360) % 360;
}
/** Degrees between two hues, the short way round. */
export const hueApart = (a: number, b: number): number => Math.abs(((a - b + 540) % 360) - 180);

/** `target` as light, `far` from the game's orange (0 to 1), `left` of the green let through: see the top. Its rows add up to white. */
function build(target: Rgb, far: number, green: Rgb, left: number): M3 {
  const at = PANELS + (BETWEEN - PANELS) * far;
  const G = green.map((v) => v * left);
  const R = target.map((v, i) => v - at * G[i]!);
  return [R, G, R.map((v, i) => 1 - v - G[i]!)] as M3;
}

/**
 * The matrix that draws the HUD's oranges as `hex`; null for a hex that is not #RRGGBB.
 *
 * The HUD's brightest text sits above the orange, so a target at full brightness can push it past what the screen can show
 * and the readers can no longer undo it (hudColourSupport): the target is then dimmed a step at a time, up to 15 %,
 * until they can. A dark one gets more green, as much as it takes for them to tell the three colours apart. A grey or
 * white target has no matrix that keeps white apart from it: the HUD goes grey.
 */
export function matrixForColour(hex: string): HudColourMatrix | null {
  const t = hexToRgb(hex);
  if (!t) return null;
  const hue = hueOf(t);
  let first: M3 | null = null;
  if (hue != null) {
    const far = Math.min(1, hueApart(hue, hueOf(HUD_ORANGE)!) / FAR);
    for (let left = (1 - (1 - GREEN_LEFT) * far) * toLight(Math.max(...t)); left <= 1; left *= 1.25)
      for (const green of GREENS)
        for (let k = 1; k >= 0.849; k -= 0.01) {
          const M = build(t.map((v) => toLight(v * k)) as unknown as Rgb, far, green, left);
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

/** The middle one of the cockpit's oranges (BETWEEN), 0-255. */
const MIDDLE: Rgb = [255, 137, 0];

/** What the cockpit's oranges look like with `m`, "#rrggbb"; null when they stay as they are. */
export function orangeDrawnWith(m: HudColourMatrix | null): string | null {
  return m && !isIdentityHudMatrix(m) ? rgbToHex(applyHudMatrix(m, ...MIDDLE).join(",")) : null;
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
