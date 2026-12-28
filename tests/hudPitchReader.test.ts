/**
 * The pitch read off the game's HUD (owner, 2026-11-04): the two boxes beside the centre found as a mirrored pair, the
 * left one read first, the minus told apart, a crop of the middle read like the whole frame (shared/hudPitchReader.ts),
 * and the HUD's number taking over from the flight-path estimate while fresh (server/liveFix.ts). The frames are drawn
 * with a plain 5 x 7 font and a glyph table made from it, so the logic is tested without any picture of the game; the
 * real table (hudPitchGlyphs.ts) is measured against real captures.
 */
import { describe, expect, it } from "vitest";
import {
  discoverPitchColours,
  findPitchBoxes,
  glyphVector,
  readHudHeading,
  readHudPitch,
  readHudPitchAnyColour,
  type HudGlyphs,
} from "../src/shared/hudPitchReader.js";
import { GAME_HUD_PRESETS, matrixForColour } from "../src/shared/gameHudColour.js";
import { invertHudMatrix, recolourRgba, undoRecolour } from "../src/shared/hudColourMatrix.js";
import { lookFromColour, type Rgb } from "../src/shared/hudTextLook.js";
import { GameStateStore } from "../src/server/gameState.js";
import { applyLiveFix, setHudPitch } from "../src/server/liveFix.js";
import { projectMarks, viewOf } from "../src/client/aim/project.js";

const W = 2000;
const H = 900;
const S = 3; // pixels per font dot
const FONT: Record<string, string[]> = {
  "0": ["#####", "#...#", "#...#", "#...#", "#...#", "#...#", "#####"],
  "1": ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  "2": ["#####", "....#", "....#", "#####", "#....", "#....", "#####"],
  "8": ["#####", "#...#", "#...#", "#####", "#...#", "#...#", "#####"],
  "9": ["#####", "#...#", "#...#", "#####", "....#", "....#", "#####"],
};

function frame(): Uint8ClampedArray {
  const f = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) f.set([110, 100, 92, 255], i * 4);
  return f;
}
const YELLOW_RGB: Rgb = [240, 220, 10];
const dot = (f: Uint8ClampedArray, x: number, y: number, c: Rgb) => {
  for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) f.set([...c, 255], ((y + sy) * W + x + sx) * 4);
};

/** Draw a string ("-10") with its left edge at `x`, centred on `y`. */
function draw(f: Uint8ClampedArray, text: string, x: number, y: number, c: Rgb = YELLOW_RGB): void {
  const top = Math.round(y - (7 * S) / 2);
  let cx = x;
  for (const ch of text) {
    if (ch === "-") {
      for (let k = 0; k < 4; k++) dot(f, cx + k * S, top + 3 * S, c);
      cx += 6 * S;
      continue;
    }
    FONT[ch]!.forEach((row, ry) => [...row].forEach((d, rx) => d === "#" && dot(f, cx + rx * S, top + ry * S, c)));
    cx += 7 * S;
  }
}

/** The font's glyph table, cut the way the real one was: each digit read from a drawn pair (the yellow look). */
const YELLOW: Record<string, number[][]> = Object.fromEntries(
  Object.keys(FONT).map((d) => {
    const f = frame();
    draw(f, d, 860, 450);
    draw(f, d, 1120, 450);
    return [d, [glyphVector(f, W, findPitchBoxes(f, W, H)!.left.digits[0]!)]];
  }),
);
const GLYPHS: HudGlyphs = { yellow: YELLOW };

describe("HUD pitch reader", () => {
  it("reads the left box of the mirrored pair, with its minus", () => {
    const f = frame();
    draw(f, "-20", 840, 450);
    draw(f, "-20", 1120, 450);
    // No ladder drawn: the middle of the degree the box shows (the game drops the fraction).
    expect(readHudPitch(f, W, H, GLYPHS)).toMatchObject({ boxDeg: -20, pitchDeg: -20.5, boxes: 2, pxPerDeg: null });
  });

  it("tells the minus on bright ground that inks a little everywhere (2026-11-06: -19 over sand read as 19)", () => {
    const f = frame();
    for (let i = 0; i < W * H; i++) f.set([200, 180, 52, 255], i * 4); // ink 0.4, the sand behind his gear-down box
    draw(f, "-19", 840, 450);
    draw(f, "-19", 1120, 450);
    expect(readHudPitch(f, W, H, GLYPHS)?.boxDeg).toBe(-19);
    const g = frame();
    for (let i = 0; i < W * H; i++) g.set([200, 180, 52, 255], i * 4);
    draw(g, "19", 858, 450);
    draw(g, "19", 1120, 450);
    expect(readHudPitch(g, W, H, GLYPHS)?.boxDeg).toBe(19);
  });

  it.each(Object.entries(GAME_HUD_PRESETS))("reads a HUD in EDEXO's %s once the colour is undone", (_name, hex) => {
    const f = frame();
    draw(f, "-20", 840, 450);
    draw(f, "-20", 1120, 450);
    const m = matrixForColour(hex)!;
    recolourRgba(f, m);
    undoRecolour(f, invertHudMatrix(m)!);
    expect(readHudPitch(f, W, H, GLYPHS)?.boxDeg).toBe(-20);
  });

  it("keeps nothing of the last frame in its kept masks (review §4.3.4)", () => {
    const f = frame();
    draw(f, "-20", 840, 450);
    draw(f, "-20", 1120, 450);
    expect(readHudPitch(f, W, H, GLYPHS)?.boxDeg).toBe(-20);
    // The same size, nothing drawn: the masks from the read above are reused and must read as empty.
    expect(readHudPitch(frame(), W, H, GLYPHS)).toBeNull();
    // A smaller crop next, then the full frame again: still read.
    expect(readHudPitch(frame().subarray(0, 400 * 300 * 4), 400, 300, GLYPHS, { w: W, h: H })).toBeNull();
    expect(readHudPitch(f, W, H, GLYPHS)?.boxDeg).toBe(-20);
  });

  it("reads a nose-up pitch without a minus, and the roll from the boxes' tilt", () => {
    const f = frame();
    draw(f, "89", 850, 430);
    draw(f, "89", 1114, 470);
    const r = readHudPitch(f, W, H, GLYPHS)!;
    expect(r.boxDeg).toBe(89);
    expect(r.pitchDeg).toBe(89.5);
    expect(r.rollDeg).toBeGreaterThan(5);
  });

  it("finds nothing without a mirrored pair, and reads a crop of the middle like the whole frame", () => {
    const f = frame();
    draw(f, "-10", 840, 450);
    expect(readHudPitch(f, W, H, GLYPHS)).toBeNull();
    draw(f, "-10", 1120, 450);
    const cw = W * 0.4;
    const ch = H * 0.4;
    const ox = (W - cw) / 2;
    const oy = (H - ch) / 2;
    const crop = new Uint8ClampedArray(cw * ch * 4);
    for (let y = 0; y < ch; y++) crop.set(f.subarray(((y + oy) * W + ox) * 4, ((y + oy) * W + ox + cw) * 4), y * cw * 4);
    expect(readHudPitch(crop, cw, ch, GLYPHS, { w: W, h: H })).toMatchObject({ boxDeg: -10 });
  });

  it("takes the fraction from the ladder's 5-degree rungs, and the screen's pixels per degree", () => {
    // Nose at -10.4: the box shows -10; rungs every 5 degrees right of the left box, at the screen's own spacing
    // (25.3 px a degree at 1440 rows: 15.8 at 900).
    const f = frame();
    draw(f, "-10", 840, 450);
    draw(f, "-10", 1120, 450);
    const orange = (x: number, y: number) => f.set([230, 140, 40, 255], (y * W + x) * 4);
    const ppd = 15.8;
    const boxY = 450 - 0.5; // the drawn string's middle row
    for (const v of [-5, -10, -15]) {
      const y = Math.round(boxY - (v - -10.4) * ppd);
      for (let x = 912; x < 945; x++) for (let k = 0; k < 3; k++) orange(x, y - 1 + k);
    }
    const r = readHudPitch(f, W, H, GLYPHS)!;
    expect(r.boxDeg).toBe(-10);
    expect(r.pitchDeg).toBeCloseTo(-10.4, 1);
    expect(r.pxPerDeg).toBeCloseTo(15.8, 0);
  });

  it("reads the heading off the tape: the box, and the fraction from the 10-degree ticks under it", () => {
    // Heading 29.4: the box shows 29 (centred on the screen's centre line), long ticks every 10, 12 px a degree.
    const f = frame();
    draw(f, "29", 982, 243);
    const orange = (x: number, y: number) => f.set([230, 140, 40, 255], (y * W + x) * 4);
    for (let deg = 14; deg <= 44; deg += 2) {
      const x = Math.round(1000 + (deg - 29.4) * 12);
      const long = deg % 10 === 0;
      for (let y = 262; y < 262 + (long ? 24 : 10); y++) for (let k = 0; k < 3; k++) orange(x - 1 + k, y);
    }
    const r = readHudHeading(f, W, H, GLYPHS, { ox: 0, oy: 0, screen: { w: W, h: H } })!;
    expect(r.boxDeg).toBe(29);
    expect(r.headingDeg).toBeCloseTo(29.4, 0);
    expect(r.pxPerDeg).toBeCloseTo(12, 0);
  });

  /*
    Review 2026-11-10 E6 / T16: a white star (the HUD is drawn additively: yellow over white is white) on the leading
    "1" of 180 left a valid "80". A white blob beside the figures now makes the reading not sure.
  */
  const at = { ox: 0, oy: 0, screen: { w: W, h: H } };
  const x180 = 1000 - Math.round((3 * 7 * S) / 2);
  it("reads a clean 180 heading box", () => {
    const f = frame();
    draw(f, "180", x180, 243);
    expect(readHudHeading(f, W, H, GLYPHS, at)?.boxDeg).toBe(180);
  });
  it("does not read 180 as 80 with a star over its 1", () => {
    const f = frame();
    draw(f, "180", x180, 243);
    const cx = x180 + 2 * S + 1;
    const cy = Math.round(243 - (7 * S) / 2) + 10;
    for (let y = cy - 5; y <= cy + 5; y++)
      for (let x = cx - 5; x <= cx + 5; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= 25) f.set([255, 255, 255, 255], (y * W + x) * 4);
    expect(readHudHeading(f, W, H, GLYPHS, at)?.boxDeg ?? null).not.toBe(80);
  });

  /*
    A recoloured HUD (owner's EDHM shots, 2026-11-07): grey digits in a green outline, the ladder's labels the same grey
    but free-standing. Dark ground, as on his planet.
  */
  const GREY: Rgb = [150, 150, 150];
  const GREEN: Rgb = [0, 160, 0];
  const dark = () => {
    const f = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) f.set([25, 15, 15, 255], i * 4);
    return f;
  };
  /** A box: the string in grey, a 2-pixel green outline 8 rows above and below its digits, wider than the string. */
  function boxed(f: Uint8ClampedArray, text: string, x: number, y: number): void {
    draw(f, text, x, y, GREY);
    const top = Math.round(y - (7 * S) / 2);
    const right = x + text.length * 7 * S;
    for (const ly of [top - 8, top - 7, top + 7 * S + 6, top + 7 * S + 7])
      for (let lx = x - 30; lx < right + 10; lx++) f.set([...GREEN, 255], (ly * W + lx) * 4);
  }
  /** The font's glyphs cut in the grey's own ink, as the any-colour table is cut. */
  const ANY: Record<string, number[][]> = Object.fromEntries(
    Object.keys(FONT).map((d) => {
      const f = dark();
      boxed(f, d, 860, 450);
      boxed(f, d, 1120, 450);
      const pair = findPitchBoxes(f, W, H, { w: W, h: H }, lookFromColour(GREY), true)!;
      return [d, [glyphVector(f, W, pair.left.digits[0]!, undefined, undefined, lookFromColour(GREY).ink)]];
    }),
  );

  it("reads a recoloured HUD's boxes by their outline, learning the digits' and outline's colours", () => {
    const f = dark();
    boxed(f, "-10", 840, 480);
    boxed(f, "-10", 1120, 480);
    // The ladder's labels: the same grey, mirrored, nearer the centre line, no outline.
    draw(f, "-9", 870, 440, GREY);
    draw(f, "-9", 1100, 440, GREY);
    expect(readHudPitch(f, W, H, GLYPHS)).toBeNull();
    const [c] = discoverPitchColours(f, W, H);
    expect(c!.text[0]).toBeGreaterThan(130);
    expect(c!.frame[1]).toBeGreaterThan(c!.frame[0] + 100);
    const r = readHudPitchAnyColour(f, W, H, GLYPHS, ANY)!;
    expect(r.reading).toMatchObject({ boxDeg: -10, style: "learned" });
    // The colours learned read the next frame without looking for them again.
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, ANY, { w: W, h: H }, r.colours, false)?.reading.boxDeg).toBe(-10);
  });

  it("reads no recoloured pair without outlines, and the game's own look as before", () => {
    const f = dark();
    draw(f, "-10", 840, 450, GREY);
    draw(f, "-10", 1120, 450, GREY);
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, ANY)).toBeNull();
    const g = frame();
    draw(g, "-10", 840, 450);
    draw(g, "-10", 1120, 450);
    expect(readHudPitchAnyColour(g, W, H, GLYPHS, ANY)).toMatchObject({ reading: { boxDeg: -10, style: "yellow" }, colours: null });
  });

  it("finds the boxes in the hue EDHM's ini names, brightness free, and searches blind when the hint is wrong", () => {
    const f = dark();
    boxed(f, "-10", 840, 480);
    boxed(f, "-10", 1120, 480);
    // The ini says a brighter white than the screen shows (his 243 grey drawn at 150): the hue is what counts.
    const hint = { text: [243, 243, 243] as Rgb, frame: [0, 213, 0] as Rgb };
    expect(discoverPitchColours(f, W, H, { w: W, h: H }, hint)).toHaveLength(1);
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, ANY, { w: W, h: H }, null, true, hint)?.reading.boxDeg).toBe(-10);
    // A stale hint (another theme's purple) finds nothing; the blind search still reads.
    const stale = { text: [120, 30, 200] as Rgb, frame: [255, 165, 0] as Rgb };
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, ANY, { w: W, h: H }, null, true, stale)?.reading.boxDeg).toBe(-10);
  });

  it("does not take the game's own look for boxes in the hinted colours that did not read; a stale hint still does", () => {
    const f = dark();
    boxed(f, "-10", 840, 480);
    boxed(f, "-10", 1120, 480);
    // The game's yellow, as an orange EDHM theme passes for it (theme bench: 1198 "66" read 68 by the orange table).
    draw(f, "-20", 870, 400);
    draw(f, "-20", 1100, 400);
    const noOne = Object.fromEntries(Object.entries(ANY).filter(([d]) => d !== "1"));
    const hint = { text: [243, 243, 243] as Rgb, frame: [0, 213, 0] as Rgb };
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, noOne, { w: W, h: H }, null, true, hint)).toBeNull();
    const stale = { text: [120, 30, 200] as Rgb, frame: [255, 165, 0] as Rgb };
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, noOne, { w: W, h: H }, null, true, stale)?.reading).toMatchObject({ boxDeg: -20, style: "yellow" });
  });

  /*
    Review 2026-11-10 E2 / T16: pitchCapture.ts searches colours only every fourth frame of a run of misses; the frames
    between took the early return, which read the unframed pair the discovering frame refused (null, -20, null, -20 on
    the scene above). With a hint those frames now read nothing.
  */
  it("in pitchCapture's loop, with no learned colours, never takes the pair a discovering frame refused", () => {
    const f = dark();
    boxed(f, "-10", 840, 480);
    boxed(f, "-10", 1120, 480);
    draw(f, "-20", 870, 400);
    draw(f, "-20", 1100, 400);
    const noOne = Object.fromEntries(Object.entries(ANY).filter(([d]) => d !== "1"));
    const hint = { text: [243, 243, 243] as Rgb, frame: [0, 213, 0] as Rgb };
    let colours: ReturnType<typeof readHudPitchAnyColour> extends infer R ? (R extends { colours: infer C } ? C : never) | null : never = null;
    let misses = 0;
    const read: (number | null)[] = [];
    for (let i = 0; i < 8; i++) {
      const found = readHudPitchAnyColour(f, W, H, GLYPHS, noOne, { w: W, h: H }, colours, misses % 4 === 0, hint);
      if (found) colours = found.colours;
      misses = found ? 0 : misses + 1;
      read.push(found?.reading.boxDeg ?? null);
    }
    expect(read).not.toContain(-20);
  });

  /*
    His cyan theme (2026-11-13): the glow joined the minus to the digits (0754 "-36", 0762 "-84"), and the digits to the
    box's own outline (0759 "-73", the 3 against the slanted edge of the box's point), one piece too wide for digits.
  */
  it("reads a rolled HUD set upright by its ladder's slant, the roll and centre in the frame's own terms", () => {
    const f = frame();
    draw(f, "-20", 840, 450);
    draw(f, "-20", 1120, 450);
    // The ladder's short dashes, two columns of them, turning with the HUD.
    for (const x of [930, 1050]) for (let y = 330; y <= 570; y += 24) for (let k = 0; k < 15 * 3; k++) f.set([...YELLOW_RGB, 255], ((y + Math.floor(k / 15)) * W + x + (k % 15)) * 4);
    // Rolled right 15 degrees: the right box lower.
    const a = (15 * Math.PI) / 180;
    const g = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const sx = Math.round(W / 2 + (x - W / 2) * Math.cos(a) + (y - H / 2) * Math.sin(a));
        const sy = Math.round(H / 2 - (x - W / 2) * Math.sin(a) + (y - H / 2) * Math.cos(a));
        const s = sx >= 0 && sx < W && sy >= 0 && sy < H ? (sy * W + sx) * 4 : 0;
        g.set(f.subarray(s, s + 4), (y * W + x) * 4);
      }
    const r = readHudPitchAnyColour(g, W, H, GLYPHS, {})!;
    expect(r.reading.boxDeg).toBe(-20);
    expect(r.reading.rollDeg).toBeCloseTo(15, 0);
    // The centre between the two boxes, turned with them.
    const mid = { x: (840 + 1120 + 3 * 7 * S) / 2, y: 450 };
    const cx = W / 2 + (mid.x - W / 2) * Math.cos(a) - (mid.y - H / 2) * Math.sin(a);
    const cy = H / 2 + (mid.x - W / 2) * Math.sin(a) + (mid.y - H / 2) * Math.cos(a);
    expect(Math.hypot(r.reading.centre.x - cx, r.reading.centre.y - cy)).toBeLessThan(10);
  });

  it("reads a minus joined to the digits", () => {
    const f = frame();
    for (const x of [840, 1120]) {
      draw(f, "-20", x, 450);
      // The glow's bridge: the minus's row carried on to the 2.
      const top = Math.round(450 - (7 * S) / 2);
      for (const k of [4, 5]) dot(f, x + k * S, top + 3 * S, YELLOW_RGB);
    }
    expect(readHudPitch(f, W, H, GLYPHS)?.boxDeg).toBe(-20);
  });

  it("reads the digits of a recoloured box whose closed outline they are joined to", () => {
    const f = dark();
    for (const x of [840, 1120]) {
      draw(f, "-8", x, 480, GREY);
      // A closed 2-pixel outline in the digits' own grey, its right side a pixel from the 8 (x + 18 to x + 32), one
      // bridged.
      const top = Math.round(480 - (7 * S) / 2);
      const [lx, rx, ty, by] = [x - 50, x + 34, top - 8, top + 7 * S + 7];
      for (let px = lx; px <= rx + 1; px++) for (const py of [ty, ty + 1, by - 1, by]) f.set([...GREY, 255], (py * W + px) * 4);
      for (let py = ty; py <= by; py++) for (const px of [lx, lx + 1, rx, rx + 1]) f.set([...GREY, 255], (py * W + px) * 4);
      f.set([...GREY, 255], ((top + 3 * S) * W + x + 33) * 4);
    }
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, ANY)?.reading.boxDeg).toBe(-8);
  });

  it("reads a recoloured box whose own side, in the digits' colour, stands far taller beside them", () => {
    const f = dark();
    boxed(f, "-10", 840, 480);
    boxed(f, "-10", 1120, 480);
    // The right box's side drawn in the digits' grey (a star on it, his 0981: 5 x 27 beside 14-high digits), 7 px wide
    // and 40 high, 6 px after the 0. On a screen of 1800 rows, so a piece that tall is not dropped as too tall for text.
    const top = Math.round(480 - (7 * S) / 2);
    for (let y = top - 10; y < top + 30; y++) for (let x = 1120 + 3 * 7 * S + 6; x < 1120 + 3 * 7 * S + 13; x++) f.set([...GREY, 255], (y * W + x) * 4);
    // The pair in the learned colour, both boxes with their two digits (the colour-blind cut reads these clean digits
    // anyway; on his 0981 it had broken the 2).
    const pair = findPitchBoxes(f, W, H, { w: W, h: 1800 }, lookFromColour(GREY), true);
    expect([pair?.left.digits.length, pair?.right.digits.length]).toEqual([2, 2]);
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, ANY, { w: W, h: 1800 })?.reading.boxDeg).toBe(-10);
  });

  it("does not take a corner of a box's outline, in the digits' colour, for a digit", () => {
    const f = dark();
    boxed(f, "-10", 840, 480);
    boxed(f, "-10", 1120, 480);
    // His 0332: the right box's top line and right side as one grey piece, 40 x 21, over the 0 and ending above the
    // digits' bottom (so it does not hold them).
    const top = Math.round(480 - (7 * S) / 2);
    for (let x = 1145; x <= 1184; x++) for (const y of [top - 3, top - 2]) f.set([...GREY, 255], (y * W + x) * 4);
    for (let y = top - 3; y <= top + 17; y++) for (const x of [1183, 1184]) f.set([...GREY, 255], (y * W + x) * 4);
    const pair = findPitchBoxes(f, W, H, { w: W, h: H }, lookFromColour(GREY), true);
    expect([pair?.left.digits.length, pair?.right.digits.length]).toEqual([2, 2]);
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, ANY)?.reading.boxDeg).toBe(-10);
  });

  it("does not take ground near the digits' colour beside a box for a digit lost", () => {
    const f = dark();
    boxed(f, "10", 840, 480);
    boxed(f, "10", 1120, 480);
    // A grey ground patch left of the left box's digits: not the digits' colour, but near enough to ink.
    const top = Math.round(480 - (7 * S) / 2);
    for (let y = top; y < top + 7 * S; y++) for (let x = 840 - 19; x < 840 - 3; x++) f.set([100, 100, 100, 255], (y * W + x) * 4);
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, ANY)?.reading.boxDeg).toBe(10);
  });

  it("reads a recoloured box with a star on one digit's end", () => {
    const f = dark();
    boxed(f, "20", 840, 480);
    boxed(f, "20", 1120, 480);
    // A white star under the left box's 2, touching it and reaching 5 rows below the digits.
    const bottom = Math.round(480 - (7 * S) / 2) + 7 * S - 1;
    for (let y = bottom + 1; y <= bottom + 5; y++) for (let x = 841; x <= 844; x++) f.set([255, 255, 255, 255], (y * W + x) * 4);
    expect(readHudPitchAnyColour(f, W, H, GLYPHS, ANY)?.reading.boxDeg).toBe(20);
  });

  it("tells 8 from 9 by their strokes when their glyphs score the same", () => {
    // A table where 8 and 9 share one sample: the glyph cannot choose, the left stroke's lower part can.
    const same = { yellow: { ...YELLOW, "9": YELLOW["8"]! } };
    for (const [text, want] of [
      ["-8", -8],
      ["-9", -9],
    ] as const) {
      const f = frame();
      draw(f, text, 840, 450);
      draw(f, text, 1120, 450);
      expect(readHudPitch(f, W, H, same)?.boxDeg).toBe(want);
    }
    // And a 0 against an 8 stays not sure: the strokes leave 0 out, and this 0 has no slash to tell it by.
    const f = frame();
    draw(f, "-0", 840, 450);
    draw(f, "-0", 1120, 450);
    expect(readHudPitch(f, W, H, { yellow: { ...YELLOW, "8": YELLOW["0"]! } })).toBeNull();
  });

  it("tells a slashed 0 from an 8 by the stroke across the middle when their glyphs score the same", () => {
    // The game's 0 is slashed, upper right to lower left; drawn so here for this test only.
    const plain = FONT["0"]!;
    FONT["0"] = ["#####", "#...#", "#..##", "#.#.#", "##..#", "#...#", "#####"];
    try {
      const sample = (d: string) => {
        const f = frame();
        draw(f, d, 860, 450);
        draw(f, d, 1120, 450);
        return glyphVector(f, W, findPitchBoxes(f, W, H)!.left.digits[0]!);
      };
      // Each of 0 and 8 holds both samples: the glyph cannot choose.
      const both = [sample("0"), sample("8")];
      const same = { yellow: { ...YELLOW, "0": both, "8": both } };
      for (const [text, want] of [
        ["-80", -80],
        ["-8", -8],
        ["-10", -10],
      ] as const) {
        const f = frame();
        draw(f, text, 840, 450);
        draw(f, text, 1120, 450);
        expect(readHudPitch(f, W, H, same)?.boxDeg).toBe(want);
      }
    } finally {
      FONT["0"] = plain;
    }
  });

  it("says not sure for a digit it has no glyph for", () => {
    const f = frame();
    draw(f, "-10", 840, 450);
    draw(f, "-10", 1120, 450);
    const { "1": _one, ...noOne } = YELLOW;
    expect(readHudPitch(f, W, H, { yellow: noOne })).toBeNull();
  });
});

describe("HUD pitch in the live fix", () => {
  const fix = { latDeg: 10, lonDeg: 20, planetRadiusM: 1_000_000, bodyName: "A 1", headingDeg: 0, altitudeM: 40, temperatureK: null, gravityG: null };

  it("takes the HUD's number while fresh, then the estimate again; never on foot", () => {
    const store = new GameStateStore();
    setHudPitch(store, { pitchDeg: -20, rollDeg: 3 }, 1000);
    applyLiveFix(store, { ...fix }, 2000);
    expect(store.exoOrganicLastFix).toMatchObject({ pitchDeg: -20, rollDeg: 3, pitchFromHud: true });
    applyLiveFix(store, { ...fix, latDeg: 10.0001 }, 9000);
    expect(store.exoOrganicLastFix!.pitchFromHud).toBe(false);
    setHudPitch(store, { pitchDeg: -20, rollDeg: 0 }, 9000);
    applyLiveFix(store, { ...fix, altitudeM: null }, 9100);
    expect(store.exoOrganicLastFix!.pitchFromHud).toBe(false);
  });
});

describe("screen marker roll", () => {
  it("turns a mark's place with the HUD's roll", () => {
    const view = viewOf(2000, 1000, 50);
    const mark = { kind: "codex" as const, eastM: 100, northM: 400, distanceM: Math.hypot(100, 400), label: "x" };
    const base = { radiusM: 500, headingDeg: 0, minSampleDistanceM: 0, marks: [mark], altitudeM: 50, pitchDeg: 0 };
    const [flat] = projectMarks(base, view);
    const [rolled] = projectMarks({ ...base, rollDeg: 30 }, view);
    // Same distance from the centre, turned 30 degrees.
    const d = (s: { x: number; y: number }) => Math.hypot(s.x - 1000, s.y - 500);
    expect(d(rolled!)).toBeCloseTo(d(flat!), 3);
    const ang = (s: { x: number; y: number }) => (Math.atan2(s.y - 500, s.x - 1000) * 180) / Math.PI;
    expect(ang(rolled!) - ang(flat!)).toBeCloseTo(30, 1);
  });
});
