/**
 * The game's HUD near a planet, drawn for a test with made-up numbers, in the measures its reader goes by
 * (src/shared/hudPictureReader.ts) and with the characters it knows: the ladder with its two boxes, the compass tape with
 * its box, the altitude scale with the height, the place under it and the gravity.
 */
import type { HudPicture } from "../src/shared/hudPicture.js";
import { CELL_H, CELL_W } from "../src/shared/hudPicture.js";
import { BOLD, HUD_CHARACTERS, THIN } from "../src/shared/hudPictureGlyphs.js";
import { DEGREE, HALF, TAPE_DEGREE } from "../src/shared/hudPictureReader.js";
import { HUD_FIGURES } from "../src/shared/hudReadWire.js";

const RAD = Math.PI / 180;
const ADVANCE = 0.72;

export interface DrawnHud {
  pitchDeg: number;
  /** Past 90, the ship upside down: the game keeps the figures the right way up, and the ladder counts the other way. */
  rollDeg: number;
  /** What its boxes say: the ladder is a tenth finer. */
  pitchBox: string;
  headingDeg: number;
  headingBox: string;
  height: string;
  latitude: string;
  longitude: string;
  gravity: string;
}
type Place = (a: number, b: number) => [number, number];

/**
 * `bright`: how strong the HUD is set, 0 to 1; `sway`: how much lower it hangs, in shares of the screen's height. Nothing
 * of a part left out of `hud` is drawn.
 */
export function drawHud(hud: Partial<DrawnHud>, { screenW = 2176, screenH = 1224, bright = 1, sway = 0 } = {}): HudPicture {
  const x0 = Math.round(screenW / 2 + HUD_FIGURES.x0 * screenH);
  const y0 = Math.round(HUD_FIGURES.y0 * screenH);
  const w = Math.round((HUD_FIGURES.x1 - HUD_FIGURES.x0) * screenH);
  const h = Math.round((HUD_FIGURES.y1 - HUD_FIGURES.y0) * screenH);
  const ink = new Uint8Array(w * h);
  const put = (x: number, y: number, v: number) => {
    const i = (y - y0) * w + x - x0;
    if (x >= x0 && y >= y0 && x < x0 + w && y < y0 + h) ink[i] = Math.max(ink[i]!, Math.round(v * bright));
  };
  const stroke = ([ax, ay]: [number, number], [bx, by]: [number, number], thick = 1.6) => {
    const long = Math.hypot(bx - ax, by - ay);
    for (let y = Math.floor(Math.min(ay, by) - 3); y <= Math.max(ay, by) + 3; y++)
      for (let x = Math.floor(Math.min(ax, bx) - 3); x <= Math.max(ax, bx) + 3; x++) {
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (long * long)));
        const far = Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
        put(x, y, 235 * Math.max(0, Math.min(1, thick / 2 + 0.5 - far)));
      }
  };
  const outline = (at: Place, corners: [number, number][]) => corners.forEach((c, i) => stroke(at(...c), at(...corners[(i + 1) % corners.length]!), 2));
  /** A line of text with its middle at `a`, `b`, its figures `high`. */
  const write = (at: Place, slant: number, text: string, a: number, b: number, high: number, bold = false) => {
    const squares = Uint8Array.from(atob(bold ? BOLD : THIN), (c) => c.charCodeAt(0));
    const each = high * ADVANCE;
    const [cx, cy] = at(a, b);
    const cos = Math.cos(slant * RAD);
    const sin = Math.sin(slant * RAD);
    const reach = Math.ceil(text.length * each) + high;
    for (let y = Math.floor(cy - reach); y <= cy + reach; y++)
      for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
        const along = (x - cx) * cos + (y - cy) * sin + (text.length * each) / 2;
        const down = -(x - cx) * sin + (y - cy) * cos + high / 2;
        const n = Math.floor(along / each);
        if (n < 0 || n >= text.length) continue;
        const u = ((along - n * each) / each) * CELL_W - 0.5;
        const v = (down / high) * (CELL_H - 2) + 0.5;
        const c = HUD_CHARACTERS.indexOf(text[n]!) * CELL_H;
        const value = (i: number, j: number) => (i < 0 || j < 0 || i >= CELL_W || j >= CELL_H ? 0 : squares[(c + j) * CELL_W + i]!);
        const i = Math.floor(u);
        const j = Math.floor(v);
        const light = (value(i, j) * (1 - u + i) + value(i + 1, j) * (u - i)) * (1 - v + j) + (value(i, j + 1) * (1 - u + i) + value(i + 1, j + 1) * (u - i)) * (v - j);
        put(x, y, 255 * Math.pow(light / 255, 1 / 2.4));
      }
  };
  const turned = (cx: number, cy: number, slant: number): Place => (a, b) => [
    cx + a * Math.cos(slant * RAD) - b * Math.sin(slant * RAD),
    cy + sway * screenH + a * Math.sin(slant * RAD) + b * Math.cos(slant * RAD),
  ];

  const long = screenH * 0.049;
  const short = long * 0.44;
  if (hud.pitchDeg != null) {
    const roll = hud.rollDeg ?? 0;
    const over = Math.abs(roll) > 90;
    const slant = over ? roll - Math.sign(roll) * 180 : roll;
    const at = turned(screenW / 2, screenH * 0.51, slant);
    const half = long * HALF;
    for (const side of [-1, 1]) {
      // Each points at the other.
      outline(at, [[1, -1], [-0.6, -1], [-1, 0], [-0.6, 1], [1, 1]].map(([a, b]) => [side * (half + (a! * long) / 2), (b! * short) / 2] as [number, number]));
      write(at, slant, hud.pitchBox!, side * (half + long * 0.06), 0, short * 0.6, true);
      const px = half * DEGREE;
      for (let v = Math.ceil(hud.pitchDeg - 8.5); v <= hud.pitchDeg + 8.5; v++) {
        const b = (hud.pitchDeg - v) * (over ? -px : px);
        stroke(at(side * half * 0.75, b), at(side * half * (v % 5 ? 0.795 : 0.835), b));
        if (v % 5 === 0 && Math.abs(b) > half * 0.12) write(at, slant, String(v), side * (half * 0.873 + (String(v).length * half * 0.05) / 2), b, (half * 0.05) / ADVANCE);
      }
    }
  }
  if (hud.headingDeg != null) {
    const at = turned(screenW / 2, screenH * 0.235, 0);
    outline(at, [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [(a! * long) / 2, (b! * short) / 2] as [number, number]));
    write(at, 0, hud.headingBox!, 0, 0, short * 0.6, true);
    const px = short * TAPE_DEGREE;
    for (let v = Math.ceil((hud.headingDeg - 9) / 2) * 2; v <= hud.headingDeg + 9; v += 2) {
      const a = (v - hud.headingDeg) * px;
      stroke(at(a, short * 0.85), at(a, short * (v % 10 ? 1.15 : 1.5)));
      if (v % 10 === 0 && Math.abs(a) > long) write(at, 0, String((v + 360) % 360), a, 0, short * 0.55);
    }
  }
  if (hud.height != null) {
    const lean = 3;
    const half = screenH * 0.09;
    const at = turned(screenW / 2 + screenH * 0.46, screenH * 0.48, lean);
    stroke(at(0, -half), at(0, half), 2);
    const high = screenH * 0.0125;
    const from = (text: string, a: number, b: number) => write(at, lean, text, a + (text.length * high * ADVANCE) / 2, b, high);
    from(hud.height, high * 1.5, -half * 0.3);
    if (hud.latitude != null) from(hud.latitude, 0, half + high * 2);
    if (hud.longitude != null) from(hud.longitude, 0, half + high * 3.5);
    if (hud.gravity != null) from(hud.gravity, high * 1.5, half * 0.4);
  }
  return { w, h, x: x0, y: y0, screenW, screenH, ink };
}
