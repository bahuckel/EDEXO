/**
 * The ship's pitch, read off the game's own HUD (owner, 2026-11-04: "it should take the angle … off the screen").
 * Status.json has no pitch; the cockpit HUD shows it in two boxes either side of the centre, at the pitch ladder's
 * current rung ("-10", "89"). This finds those boxes in a frame of the game and reads them:
 *
 * - the digits are the HUD's brightest yellow (about 240, 220, 10); the game draws them blurred, holes filled, so a
 *   digit is matched as a whole against glyphs cut from the owner's own screenshots (hudPitchGlyphs.ts): normalised
 *   correlation of a small grey image;
 * - the two boxes are a mirrored pair about the screen's centre, which is what picks them out of the other yellow text
 *   (the latitude readout, the ladder's labels); the line through them gives the roll;
 * - the minus is a short bar left of the digits, told by the yellow at their middle height and none above or below.
 *
 * Pure (a frame in, a reading out), so it is tested on the owner's screenshots; the capture is the screen marker's
 * (aim/). Null when it cannot be sure: no boxes (SRV, on foot, a menu), a glyph not close enough, the two disagreeing.
 *
 * A recoloured HUD (EDHM; owner 2026-11-07, his green theme: grey or white digits in a green box, the ladder's labels in
 * the same grey) is read by readHudPitchAnyColour: the boxes found by their shape and their outline, the colours
 * learned from them.
 */

export {
  GLYPH_H,
  GLYPH_W,
  components,
  glyphVector,
  matchDigit,
  matchGlyph,
  scratchMask,
  styleInk,
} from "./hudPitchPieces.js";
export type { HudGlyphs, HudStyleName, PitchGlyphs, PitchReading } from "./hudPitchPieces.js";
export { findPitchBoxes } from "./hudPitchBoxes.js";
export type { FrameScreen, PitchBox } from "./hudPitchBoxes.js";
export {
  discoverPitchColours,
  pitchPairsAnyColour,
  readBox,
  readHudPitch,
  readHudPitchAnyColour,
} from "./hudPitchRead.js";
export type { PitchColours } from "./hudPitchRead.js";
export { readHudHeading } from "./hudHeadingReader.js";
export type { HeadingReading } from "./hudHeadingReader.js";
