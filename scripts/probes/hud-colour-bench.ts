/**
 * The screen readers on a recoloured HUD (owner 2026-11-06: a commander's custom HUD colour was not read). Shots taken
 * with the game's own HUD colour are recoloured with sample GUIColour matrices and EDEXO's palette
 * (shared/hudColourMatrix.ts, as the game does it), brought back with the inverse matrix, and read. Right is what the
 * reader gets from the same shot untouched; a shot it reads nothing from is left out. Beside it the app's verdict for
 * the matrix (hudColourSupport: only "undo" matrices are read in the app). --hud-only recolours only the HUD's orange /
 * yellow pixels, as the game does (the planet and the stars keep their colours); without it the whole frame.
 *
 *   npx tsx scripts/probes/hud-colour-bench.ts [--hud-only] [--only distance|pitch] [--part 1/4] [--seconds 60]
 *
 * Shots: the .bmp files in Pictures\Frontier Developments\Elite Dangerous. Nothing is written.
 */
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { distanceArea, readTargetDistance } from "../../src/shared/hudTargetDistance.js";
import { HUD_DISTANCE_GLYPHS } from "../../src/shared/hudDistanceGlyphs.js";
import { readHudPitch } from "../../src/shared/hudPitchReader.js";
import { HUD_PITCH_GLYPHS } from "../../src/shared/hudPitchGlyphs.js";
import { applyHudMatrix, hudColourSupport, invertHudMatrix, recolourRgba, undoRecolour, type HudColourMatrix } from "../../src/shared/hudColourMatrix.js";
import { GAME_HUD_PRESETS, matrixForColour } from "../../src/shared/gameHudColour.js";
import { bmp } from "./bmp.js";

/** Sample HUD colours: rows MatrixRed, MatrixGreen, MatrixBlue; and EDEXO's own palette. */
const PRESETS: Record<string, HudColourMatrix> = {
  default: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  blue: [
    [0, 0, 1],
    [0, 1, 0],
    [1, 0, 0],
  ],
  green: [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
  purple: [
    [0.6, 0, 1],
    [0, 0.3, 0],
    [0, 0, 1],
  ],
  cyan: [
    [0, 0.7, 1],
    [0.2, 0.6, 0],
    [0, 0, 1],
  ],
  blue2: [
    [0, 0.47, 1],
    [0, 0.37, 0],
    [1, 0, 0],
  ],
  white: [
    [1, 1, 1],
    [0, 1, 0],
    [0, 0, 1],
  ],
  ...Object.fromEntries(Object.entries(GAME_HUD_PRESETS).map(([name, hex]) => [`own ${name}`, matrixForColour(hex)!])),
};

const DIR = join(homedir(), "Pictures", "Frontier Developments", "Elite Dangerous");
const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const hudOnly = process.argv.includes("--hud-only");
const only = arg("--only");
const [part = 1, parts = 1] = (arg("--part") ?? "1/1").split("/").map(Number);
const seconds = Number(arg("--seconds")) || 60;

/** The game's recolouring: every pixel, or (--hud-only) the HUD's orange / yellow ones (and their glow). */
function recolourAsGame(px: Uint8Array, m: HudColourMatrix): void {
  if (!hudOnly) return recolourRgba(px, m);
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i]!;
    const g = px[i + 1]!;
    const b = px[i + 2]!;
    if (Math.min(r, g) - b < 40 || r < 120) continue;
    const [nr, ng, nb] = applyHudMatrix(m, r, g, b);
    px[i] = Math.min(255, Math.max(0, nr));
    px[i + 1] = Math.min(255, Math.max(0, ng));
    px[i + 2] = Math.min(255, Math.max(0, nb));
  }
}

function crop(img: { data: Uint8Array; w: number }, x: number, y: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) out.set(img.data.subarray(((y + r) * img.w + x) * 4, ((y + r) * img.w + x + w) * 4), r * w * 4);
  return out;
}

const shots = readdirSync(DIR).filter((f, i) => /\.bmp$/i.test(f) && i % parts === part - 1);

for (const what of ["distance", "pitch"] as const) {
  if (only && only !== what) continue;
  const until = Date.now() + seconds * 1000;
  const res = Object.fromEntries(Object.keys(PRESETS).map((k) => [k, { right: 0, unsure: 0, wrong: 0 }]));
  let looked = 0;
  let used = 0;
  for (const name of shots) {
    if (Date.now() > until) break;
    looked++;
    const img = bmp(join(DIR, name));
    const a =
      what === "distance"
        ? distanceArea(img.w, img.h)
        : { x: Math.round(img.w * 0.3), y: Math.round(img.h * 0.3), w: Math.round(img.w * 0.4), h: Math.round(img.h * 0.4) };
    const base = crop(img, a.x, a.y, a.w, a.h);
    const read = (px: Uint8Array): string | null => {
      if (what === "distance") return readTargetDistance(px, a.w, a.h, HUD_DISTANCE_GLYPHS, img.h)?.text ?? null;
      const r = readHudPitch(px, a.w, a.h, HUD_PITCH_GLYPHS, { w: img.w, h: img.h });
      return r ? String(r.boxDeg) : null;
    };
    const truth = read(base.slice());
    if (truth == null) continue;
    used++;
    for (const [preset, m] of Object.entries(PRESETS)) {
      const shown = base.slice();
      recolourAsGame(shown, m);
      const inv = invertHudMatrix(m);
      if (inv) undoRecolour(shown, inv);
      const got = inv ? read(shown) : null;
      res[preset]![got == null ? "unsure" : got === truth ? "right" : "wrong"]++;
    }
  }
  console.log(`\n${what}: ${used} shots read, of ${looked} looked at${hudOnly ? ", HUD pixels recoloured only" : ""} (right / not sure / wrong)`);
  for (const [preset, t] of Object.entries(res)) console.log(`  ${preset.padEnd(10)} ${t.right} / ${t.unsure} / ${t.wrong}   app: ${hudColourSupport(PRESETS[preset])}`);
}
