/**
 * Reading the pitch: one box, the pair, the colours found on screen, any HUD colour, the rolled ladder (split out
 * of hudPitchReader.ts, 1.4.4 §4: moves only).
 */
import {
  findingLook,
  hueLook,
  lookFromColour,
  sameColour,
  strokeColour,
  type Rgb,
  type TextLook,
} from "./hudTextLook.js";
import { slashDigit, strokeDigit } from "./hudPitchRoundDigits.js";
import {
  type FrameScreen,
  type PitchBox,
  findPitchBoxes,
  framedOnly,
  hasMinus,
  lookBoxes,
  nothingLeftOut,
  pitchPair,
} from "./hudPitchBoxes.js";
import {
  GLYPH_H,
  GLYPH_W,
  type HudGlyphs,
  type HudStyleName,
  MIN_MARGIN,
  MIN_MATCH,
  type PitchGlyphs,
  type PitchReading,
  type Rect,
  type Rgba,
  components,
  glyphVector,
  isLadderPx,
  isStarPx,
  lookOf,
  nearestGlyphs,
  refineFromLadder,
  scratchMask,
} from "./hudPitchPieces.js";

/** A box's number, or null when a digit is not sure. */
export function readBox(
  rgba: Rgba,
  w: number,
  b: PitchBox,
  glyphs: PitchGlyphs,
  look: HudStyleName | TextLook = "yellow",
  minMatch = MIN_MATCH,
  minMargin = MIN_MARGIN,
): number | null {
  if (!b.digits.length || b.digits.length > 2) return null;
  const ink = lookOf(look).ink;
  let text = "";
  for (const c of b.digits) {
    const [best, score, runnerUp, second] = nearestGlyphs(glyphVector(rgba, w, c, GLYPH_W, GLYPH_H, ink), glyphs);
    let d = best != null && score >= minMatch && score - second >= minMargin ? best : null;
    // Two of 6, 8 and 9 about as close: the strokes tell, when they do.
    if (d == null && best != null && runnerUp != null && score >= minMatch && "689".includes(best) && "689".includes(runnerUp)) {
      const s = strokeDigit(rgba, w, c);
      if (s === best || s === runnerUp) d = s;
    }
    // 0 and 8 about as close: the stroke across the middle tells, when it does. A 9 can score as 0 and 8 (its middle
    // bar is an 8's): an 8 also needs the strokes' 8, whose lower left is closed.
    if (d == null && best != null && runnerUp != null && score >= minMatch && [best, runnerUp].sort().join("") === "08") {
      const s = slashDigit(rgba, w, c);
      if (s === "0" || (s === "8" && strokeDigit(rgba, w, c) === "8")) d = s;
    }
    if (d == null) return null;
    text += d;
  }
  const value = Number(text) * (b.minus ? -1 : 1);
  return Math.abs(value) <= 90 ? value : null;
}

/**
 * Read the HUD's pitch from an RGBA frame `w` x `h`; null when it cannot be sure. `glyphs`: digit to glyph vector
 * (hudPitchGlyphs.ts). Both boxes must read the same number (in full-size frames both read clean).
 */
export function readHudPitch(
  rgba: Rgba,
  w: number,
  h: number,
  glyphs: HudGlyphs,
  screen: FrameScreen = { w, h },
  framings: readonly boolean[] = [true, false],
  /** Each look's boxes, kept between calls on the same frame (readHudPitchAnyColour tries the framed, later the plain). */
  seen?: Map<HudStyleName, PitchBox[] | null>,
): PitchReading | null {
  for (const styleName of ["yellow", "orange"] as const) {
    const g = glyphs[styleName];
    if (!g) continue;
    // The boxes with their outline first: the ladder's "0" labels are a mirrored pair too, nearer the centre than the
    // boxes when the nose is just under the horizon (his 0010, "-1" read 0); the plain nearest pair stays the fallback.
    const found = seen?.has(styleName) ? seen.get(styleName)! : lookBoxes(rgba, w, h, screen, styleName);
    seen?.set(styleName, found);
    if (!found) continue;
    for (const framed of framings) {
      const pair = pitchPair(framed ? framedOnly(rgba, w, h, found) : found, w, h, screen);
      const r = pair && readPair(rgba, w, h, screen, pair, g, styleName, styleName, isLadderPx);
      if (r) return r;
    }
  }
  return null;
}

/** Both boxes of a pair read, the same, and the fraction from the ladder; null when not sure. */
function readPair(
  rgba: Rgba,
  w: number,
  h: number,
  screen: FrameScreen,
  pair: { left: PitchBox; right: PitchBox },
  glyphs: PitchGlyphs,
  look: HudStyleName | TextLook,
  style: PitchReading["style"],
  isLadder: (r: number, g: number, b: number) => boolean,
  minMatch = MIN_MATCH,
  minMargin = MIN_MARGIN,
): PitchReading | null {
  // A recoloured HUD's boxes: its learned colour can lose a dim digit or a tilted minus in both boxes at once. The left
  // box only: the right one's arrow points left, beside its digits.
  if (style === "learned" && !nothingLeftOut(rgba, w, pair.left, lookOf(look).ink)) return null;
  const l = readBox(rgba, w, pair.left, glyphs, look, minMatch, minMargin);
  const r = readBox(rgba, w, pair.right, glyphs, look, minMatch, minMargin);
  // Both, the same: a digit with no glyph yet is read as its nearest neighbour (a 6 as a 9, 2026-11-04 test), and two
  // boxes agreeing on a wrong number is far rarer than one box being wrong.
  if (l == null || r == null || l !== r) return null;
  const rollDeg = (Math.atan2(pair.right.y - pair.left.y, pair.right.x - pair.left.x) * 180) / Math.PI;
  const found = refineFromLadder(rgba, w, h, pair.left, l, rollDeg, screen.h * 0.01757, isLadder);
  // No rungs: the middle of the degree the box stands for (it drops the fraction: -9 is -9.0 to -9.99).
  const mid = l === 0 ? 0 : l + 0.5 * Math.sign(l);
  // A rung missed doubles the spacing (his -3 came out -1.8): the spacing must be the screen's (25.3 px a degree at
  // 1440 rows, measured on 30 of his shots, within a fifth), and the result inside the box's own degree.
  const lo = l < 0 ? l - 1 : l === 0 ? -1 : l;
  const hi = l < 0 ? l : l === 0 ? 1 : l + 1;
  const plausible =
    !!found && Math.abs(found.pxPerDeg / (screen.h * 0.01757) - 1) <= 0.2 && found.pitchDeg >= lo - 0.15 && found.pitchDeg <= hi + 0.15;
  const fine = plausible ? { ...found!, pitchDeg: Math.max(lo + 0.05, Math.min(hi - 0.05, found!.pitchDeg)) } : null;
  return {
    pitchDeg: fine ? fine.pitchDeg : mid,
    rollDeg,
    boxes: 2,
    boxDeg: l,
    pxPerDeg: fine ? fine.pxPerDeg : null,
    style,
    centre: { x: (pair.left.x + pair.right.x) / 2, y: (pair.left.y + pair.right.y) / 2 },
  };
}

/** A recoloured HUD's pitch box colours: its digits' and its outline's (the ladder's rungs are drawn like the outline). */
export interface PitchColours {
  text: Rgb;
  frame: Rgb;
}

/*
  Strict, then soft: his green theme's gear-up digits are a dim grey (strokes 120-160), its gear-down ones white.
*/
const PITCH_FINDING_LOOKS: readonly TextLook[] = [findingLook(170, 90), findingLook(115, 60)];

type Pair = { left: PitchBox; right: PitchBox };

/**
 * Each framed mirrored pair found, with its colours: in the hue the mod's settings name (`hint`, EDHM's ini) when given,
 * and colour-blind only when that finds none (the hint saves the two blind sweeps, and a stale one costs one sweep).
 */
function discoverPitchPairs(
  rgba: Rgba,
  w: number,
  h: number,
  screen: FrameScreen,
  hint?: PitchColours | null,
): { colours: PitchColours; pair: Pair; hinted: boolean }[] {
  const out: { colours: PitchColours; pair: Pair; hinted: boolean }[] = [];
  const hinted = hint ? findPitchBoxes(rgba, w, h, screen, hueLook(hint.text), true) : null;
  if (hinted) {
    const text = strokeColour(rgba, w, [...hinted.left.digits, ...hinted.right.digits]);
    out.push({ colours: { text, frame: hinted.left.frame! }, pair: hinted, hinted: true });
    return out;
  }
  for (const finding of PITCH_FINDING_LOOKS) {
    const pair = findPitchBoxes(rgba, w, h, screen, finding, true);
    if (!pair) continue;
    const text = strokeColour(rgba, w, [...pair.left.digits, ...pair.right.digits]);
    if (!out.some((o) => sameColour(o.colours.text, text))) out.push({ colours: { text, frame: pair.left.frame! }, pair, hinted: false });
  }
  return out;
}

/** The colours a recoloured HUD draws its pitch boxes in: each framed mirrored pair found colour-blind gives one. */
export function discoverPitchColours(
  rgba: Rgba,
  w: number,
  h: number,
  screen: FrameScreen = { w, h },
  hint?: PitchColours | null,
): PitchColours[] {
  return discoverPitchPairs(rgba, w, h, screen, hint).map((p) => p.colours);
}

/** A box found colour-blind, its minus told in the learned colour's ink. */
function minusIn(rgba: Rgba, w: number, b: PitchBox, look: TextLook): PitchBox {
  const top = Math.min(...b.digits.map((c) => c.y0));
  const bottom = Math.max(...b.digits.map((c) => c.y1));
  return { ...b, minus: hasMinus(rgba, w, Math.min(...b.digits.map((c) => c.x0)), top, bottom, look.ink, b.x < w / 2) };
}

/**
 * The any-colour table's least match (as the distance reader's: a lower one let a wrong digit through), and how far ahead
 * of the next digit: his cyan theme's slashed 0 read as 8 at 0.04 (a 40 read 48, held out); 0.05 and up none wrong,
 * 0.06 for room (165 right, 158 not sure, 0 wrong of 323 held out, 2026-11-07).
 */
const ANY_MIN_MATCH = 0.85;
const ANY_MIN_MARGIN = 0.06;

/**
 * The pitch in any HUD colour, as `readAnyColourUpright` reads it; a frame it cannot read, when the ship is rolled, set
 * upright first and read again (2026-11-13: his cyan shots 0775 / 0777, rolled 9 degrees: the boxes' slanted lines ran
 * through their digits and nothing read). The roll and the HUD's centre come back in the frame's own terms.
 */
export function readHudPitchAnyColour(
  rgba: Rgba,
  w: number,
  h: number,
  glyphs: HudGlyphs,
  anyGlyphs: PitchGlyphs,
  screen: FrameScreen = { w, h },
  known?: PitchColours | null,
  discover = true,
  hint?: PitchColours | null,
): { reading: PitchReading; colours: PitchColours | null } | null {
  const found = readAnyColourUpright(rgba, w, h, glyphs, anyGlyphs, screen, known, discover, hint);
  /*
    Read tilted, a box's minus leaves the middle rows it is looked for in: the roll the boxes give is checked upright
    (theme bench 2026-11-13: his 1116 "-74", rolled 8 degrees, read 74 in nine themes; upright, -74 in all). Unread,
    the roll comes from the ladder.
  */
  // A tilted read with its minus seen is checked too, but stands when the upright read fails (that can lose a digit:
  // 1043 "-24" in a gold theme read 4 upright); tilted, a 9's gap fills with glow and reads 8 in both boxes (his 1117
  // "-69", saved only by its 6 not reading). Unread, only on the frames that search for colours or know them (the
  // capture's others take the game's look only).
  const tilted = found && Math.abs(found.reading.rollDeg) >= 3;
  const roll = found ? (tilted ? found.reading.rollDeg : null) : discover || known ? ladderRoll(rgba, w, h, screen) : null;
  if (roll == null) return found;
  // Turned pixel for pixel first, then blended: each reads shots the other does not (1207 the first, 0775 the second).
  let again: ReturnType<typeof readAnyColourUpright> = null;
  for (const blend of [false, true]) {
    again = readAnyColourUpright(turnedFrame(rgba, w, h, roll, blend), w, h, glyphs, anyGlyphs, screen, known, discover, hint);
    if (again) break;
  }
  // A tilted read without its minus, not read upright, is not sure (his 1116 in a dark purple theme: -74 read 74); read
  // both ways, they must agree.
  if (!again && found && found.reading.boxDeg < 0) return found;
  if (!again || (found && found.reading.boxDeg !== again.reading.boxDeg)) return null;
  const a = (roll * Math.PI) / 180;
  const dx = again.reading.centre.x - w / 2;
  const dy = again.reading.centre.y - h / 2;
  const centre = { x: w / 2 + dx * Math.cos(a) - dy * Math.sin(a), y: h / 2 + dx * Math.sin(a) + dy * Math.cos(a) };
  return { ...again, reading: { ...again.reading, rollDeg: again.reading.rollDeg + roll, centre } };
}

/**
 * The ship's roll from the pitch ladder, degrees as `PitchReading.rollDeg`; null when the HUD looks level. The ladder
 * turns with the roll, its short dashes with it: each short straight piece's slant (second moments) is taken, and the
 * slant most of them share away from level (within 1.5 degrees, at least 12 of them) is the roll. Level pieces are the HUD's parts that do
 * not turn (the altitude scale's ticks, the reticle). Measured on his 0775 / 0777: -10 and -8 against -9.4 and -8.7
 * read once upright; an upright read holds within about a degree either way.
 */
function ladderRoll(rgba: Rgba, w: number, h: number, screen: FrameScreen): number | null {
  const look = PITCH_FINDING_LOOKS[1]!;
  const sh = screen.h;
  const mask = scratchMask("roll", w * h);
  const rx0 = Math.max(0, Math.floor(w / 2 - screen.w * 0.2));
  const rx1 = Math.min(w, Math.ceil(w / 2 + screen.w * 0.2));
  const ry0 = Math.max(0, Math.floor(h / 2 - sh * 0.2));
  const ry1 = Math.min(h, Math.ceil(h / 2 + sh * 0.2));
  for (let y = ry0; y < ry1; y++) mask.fill(0, y * w + rx0, y * w + rx1);
  for (let y = ry0; y < ry1; y++)
    for (let x = rx0; x < rx1; x++) {
      const i = (y * w + x) * 4;
      const r = rgba[i]!;
      const g = rgba[i + 1]!;
      const b = rgba[i + 2]!;
      if (look.isText(r, g, b) && !isStarPx(r, g, b)) mask[y * w + x] = 1;
    }
  const slants: number[] = [];
  for (const c of components(mask, w, rx0, ry0, rx1, ry1)) {
    const len = Math.hypot(c.x1 - c.x0 + 1, c.y1 - c.y0 + 1);
    if (len < sh * 0.006 || len > sh * 0.03) continue;
    let n = 0;
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (let y = c.y0; y <= c.y1; y++)
      for (let x = c.x0; x <= c.x1; x++)
        if (mask[y * w + x]) {
          n++;
          sx += x;
          sy += y;
          sxx += x * x;
          syy += y * y;
          sxy += x * y;
        }
    const mx = sx / n;
    const my = sy / n;
    const vx = sxx / n - mx * mx;
    const vy = syy / n - my * my;
    const cxy = sxy / n - mx * my;
    const half = Math.sqrt(((vx - vy) / 2) ** 2 + cxy * cxy);
    const long = (vx + vy) / 2 + half;
    const short = (vx + vy) / 2 - half;
    // Straight and long for its width (a dash: 10 x 3 px, about 11 to 1), not a digit or a star's glow.
    if (short > 0 ? long / short < 5 : long < 4) continue;
    const slant = (0.5 * Math.atan2(2 * cxy, vx - vy) * 180) / Math.PI;
    if (Math.abs(slant) <= 30) slants.push(slant);
  }
  let best: number[] = [];
  for (const t of slants) {
    if (Math.abs(t) < 3) continue;
    const near = slants.filter((u) => Math.abs(u - t) <= 1.5);
    if (near.length > best.length) best = near;
  }
  // Fewer is the reticle's arcs or a ladder half off the frame (upright shots: 7 to 10; rolled ones: 18 to 30).
  if (best.length < 12) return null;
  return best.reduce((s, t) => s + t, 0) / best.length;
}

/**
 * The frame turned by `deg` about its middle (outside the frame black), into a kept buffer: each pixel the nearest
 * one, or blended from the four round it. The blend fills the pixel or two between a box's digits and its outline and
 * can join them (his 1207 "55", turned 3 degrees, read nothing); the nearest pixel breaks a thin stroke instead (0775).
 */
function turnedFrame(rgba: Rgba, w: number, h: number, deg: number, blend: boolean): Uint8Array {
  const out = scratchMask("turned", w * h * 4);
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const cx = w / 2;
  const cy = h / 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const d = (y * w + x) * 4;
      out[d + 3] = 255;
      // Each pixel of the upright frame from where it stands in the rolled one.
      const sx = cx + (x - cx) * cos - (y - cy) * sin;
      const sy = cy + (x - cx) * sin + (y - cy) * cos;
      if (!blend) {
        const nx = Math.round(sx);
        const ny = Math.round(sy);
        const inside = nx >= 0 && ny >= 0 && nx < w && ny < h;
        const i = (ny * w + nx) * 4;
        for (let k = 0; k < 3; k++) out[d + k] = inside ? rgba[i + k]! : 0;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h) {
        out[d] = out[d + 1] = out[d + 2] = 0;
        continue;
      }
      const fx = sx - x0;
      const fy = sy - y0;
      const i = (y0 * w + x0) * 4;
      const j = i + w * 4;
      for (let k = 0; k < 3; k++)
        out[d + k] = Math.round((rgba[i + k]! * (1 - fx) + rgba[i + 4 + k]! * fx) * (1 - fy) + (rgba[j + k]! * (1 - fx) + rgba[j + 4 + k]! * fx) * fy);
    }
  return out;
}

/**
 * The pitch in any HUD colour, with the colours it was read in, to keep for the next frames. The game's own yellow and
 * orange first, as they always were read (`glyphs`), unless a recoloured HUD was learned; then `known`, else each colour
 * found on the frame (`discover`: finding them doubles a frame's time, so the capture looks once a second; `hint`: the
 * colours a mod's settings name, EDHM's ini, looked for first), with `anyGlyphs` (hudPitchGlyphsAny.ts): only framed
 * boxes, the ladder in the outline's colour.
 */
function readAnyColourUpright(
  rgba: Rgba,
  w: number,
  h: number,
  glyphs: HudGlyphs,
  anyGlyphs: PitchGlyphs,
  screen: FrameScreen = { w, h },
  known?: PitchColours | null,
  discover = true,
  hint?: PitchColours | null,
): { reading: PitchReading; colours: PitchColours | null } | null {
  /*
    The game's own look first, unless EDHM's ini says the HUD is recoloured (`hint`): a yellow EDHM theme passes for the
    game's yellow, and that path, made for the default look, took the ladder's labels for the boxes (his Domini Inferni
    shots, 1191 "21" read 25: ten wrong of 59). With a hint the recoloured path, outline required, goes first.
  */
  const seen = new Map<HudStyleName, PitchBox[] | null>();
  const defaultLook = (framings?: readonly boolean[]) => {
    const reading = known ? null : readHudPitch(rgba, w, h, glyphs, screen, framings, seen);
    return reading ? { reading, colours: null } : null;
  };
  /*
    A frame without the search (the capture looks for colours once a second): the game's look only, and not at all with
    a hint. With one, the searching frame takes the game's look only when the hinted colours are not on the frame,
    which this frame cannot tell; it read the unframed pair the searching frame had refused, a ladder label (review
    2026-11-10 E2: null, -20, null, -20 on the test scene).
  */
  if (!known && !discover) return hint ? null : defaultLook();
  /*
    Without a hint the game's framed boxes first, its unframed pairs only after the recoloured path: on an orange or
    gold EDHM theme those were the ladder's labels (theme bench, colour-unknown frames: 1203 "79" read 75 on Orokin
    Vision Black, 1226 "-70" read -75 on three themes).
  */
  if (!hint) {
    const found = defaultLook([true]);
    if (found) return found;
  }
  // The hint first; a hinted pair that does not read is followed by the colour-blind search (the theme bench: on light
  // grey themes the hue matched a pair the search would not have chosen, 1,983 against 2,026 of 2,688 read).
  let hintOnScreen = false;
  for (const tryHint of hint && !known ? [hint, null] : [hint ?? null]) {
    const tries = pitchPairsAnyColour(rgba, w, h, screen, known, tryHint);
    hintOnScreen ||= tries.some((t) => t.hinted);
    for (const { colours, look, pair } of tries) {
      const reading = readPair(rgba, w, h, screen, pair, anyGlyphs, look, "learned", lookFromColour(colours.frame).isText, ANY_MIN_MATCH, ANY_MIN_MARGIN);
      if (!reading) continue;
      // A minus in both boxes of the same pair cut the other way, missed in this cut: not sure (his 1009, a rolled box's
      // outline across the digits' bottom rows hid it: -15 read 15). The other way round is a dim minus the other cut
      // missed, and reads right.
      const near = (a: PitchBox, b: PitchBox) => Math.abs(a.x - b.x) < a.dh && Math.abs(a.y - b.y) < a.dh;
      if (reading.boxDeg >= 0 && tries.some((t) => near(t.pair.left, pair.left) && t.pair.left.minus && t.pair.right.minus)) return null;
      return { reading, colours };
    }
  }
  /*
    The game's own look last: its unframed pairs without a hint; with one, only when the hinted colours are not on the
    frame (a stale hint). Boxes in the hinted colours that did not read are not the game's look: on orange themes its
    orange table read them (theme bench, 1198 "66" read 68 on Coach Purple and Orange).
  */
  if (hintOnScreen) return null;
  return defaultLook(hint ? [true, false] : [false]);
}

/**
 * The framed pairs a recoloured HUD's pitch could be read from, in the order they are tried: `known`'s colours, else
 * each found on the frame; in the learned colour, else as found colour-blind (a star beside a white box joins its string
 * in the colour). The glyph builder cuts its samples from them (scripts/build-hud-pitch-glyphs-any.ts).
 */
export function pitchPairsAnyColour(
  rgba: Rgba,
  w: number,
  h: number,
  screen: FrameScreen = { w, h },
  known?: PitchColours | null,
  hint?: PitchColours | null,
): { colours: PitchColours; look: TextLook; pair: Pair; hinted: boolean }[] {
  const out: { colours: PitchColours; look: TextLook; pair: Pair; hinted: boolean }[] = [];
  for (const { colours, pair: seen, hinted } of known ? [{ colours: known, pair: null, hinted: false }] : discoverPitchPairs(rgba, w, h, screen, hint)) {
    const look = lookFromColour(colours.text);
    const inColour = findPitchBoxes(rgba, w, h, screen, look, true) ?? (seen ? nearPair(rgba, w, h, screen, look, seen) : null);
    if (inColour) out.push({ colours, look, pair: inColour, hinted });
    if (seen) out.push({ colours, look, pair: { left: minusIn(rgba, w, seen.left, look), right: minusIn(rgba, w, seen.right, look) }, hinted });
  }
  return out;
}

/**
 * The pair found colour-blind, cut again in its learned colour round where it stands: a dim grey theme over grey
 * ground marks more of the middle than MAX_TEXT_SHARE (his 0973: 23 %, the search gives up), while the colour-blind
 * cut broke its digits (a 2 in pieces, dropped: "82" read as 8). The band is the pair's rows and a few digits either
 * side, small enough to cut however full; framed and paired as ever.
 */
function nearPair(rgba: Rgba, w: number, h: number, screen: FrameScreen, look: TextLook, seen: Pair): Pair | null {
  const { left, right } = seen;
  const dh = Math.max(left.dh, right.dh);
  const band: Rect = {
    x0: Math.floor(Math.min(left.x, right.x) - dh * 4),
    y0: Math.floor(Math.min(left.y, right.y) - dh * 2),
    x1: Math.ceil(Math.max(left.x, right.x) + dh * 4),
    y1: Math.ceil(Math.max(left.y, right.y) + dh * 2),
  };
  const found = lookBoxes(rgba, w, h, screen, look, band);
  return found && pitchPair(framedOnly(rgba, w, h, found), w, h, screen);
}
