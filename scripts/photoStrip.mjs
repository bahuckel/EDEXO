/**
 * The strip EDEXO puts under a saved screenshot (client/pictureStamp.ts `stampStrip`): an even line in the HUD's colour
 * over the whole width, and under it an even dark band with the mark and the details. The details belong to the photo
 * full-screen; its small versions are the picture alone (gen-image-derivatives.mjs). Found by its look and not by its
 * colours, which are the HUD's of whoever took it.
 */
import sharp from "sharp";

/** The strip is never more of the picture than this, and never less high than that. */
const MOST = 0.15;
const LEAST_PX = 24;
/** A JPEG mixes what is within a block of 8 pixels: the line with the picture above it, the band with the line. */
const BLOCK = 8;
/** How far that moves the brightness along the line (most of its pixels; the rest may be further off), and in the band. */
const LINE_EVEN = 30;
const BAND_EVEN = 10;

/** Where the picture ends and the strip begins, in pixels from the top; null without one. @param {string | Buffer} picture */
export async function stripTop(picture) {
  const { width, height } = await sharp(picture).metadata();
  const from = Math.floor(height * (1 - MOST));
  const rows = height - from;
  // Brightness alone: the colours of a JPEG are mixed further than that.
  const px = await sharp(picture).extract({ left: 0, top: from, width, height: rows }).removeAlpha().greyscale().raw().toBuffer();
  /** A row's brightness, darkest first. */
  const row = (y) => px.subarray(y * width, (y + 1) * width).slice().sort();
  const edges = (y) => [0, 1, 2, 3, 4, 5].flatMap((i) => [px[y * width + i], px[(y + 1) * width - 1 - i]]);
  const bandLight = px[(rows - 1) * width];
  const isBand = (y) => edges(y).every((v) => Math.abs(v - bandLight) <= BAND_EVEN);
  // Up from the bottom as long as the band's two edges are even, left of the mark and right of the text.
  let top = rows;
  while (top > 0 && isBand(top - 1)) top--;
  if (top === 0 || rows - top < LEAST_PX) return null;
  // The line is the brightest even row just above it; on a dark picture the line alone ends the band.
  for (let y = top - 1; y >= Math.max(0, top - BLOCK); y--) {
    const r = row(y);
    const [low, mid, high] = [0.05, 0.5, 0.95].map((p) => r[Math.floor(p * (width - 1))]);
    if (high - low > LINE_EVEN || mid - bandLight < 20) continue;
    // Right under the line the band is even over the whole width: neither mark nor text reaches it.
    const under = row(Math.min(rows - 1, top + 2));
    if (under[width - 1] - under[0] > 2 * BAND_EVEN) return null;
    // All of the line, and the picture's last row it is mixed into.
    let first = y;
    while (first > 0 && y - first < BLOCK) {
      const up = row(first - 1);
      if (up[Math.floor(0.95 * (width - 1))] - up[Math.floor(0.05 * (width - 1))] > LINE_EVEN) break;
      first--;
    }
    return from + Math.max(0, first - 1);
  }
  return null;
}
