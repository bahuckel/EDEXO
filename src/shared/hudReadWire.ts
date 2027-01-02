/**
 * What EDEXO and its DLL in the game say to each other about the pictures of the game's HUD (the DLL's side:
 * native/edexo-hud/src/hudread.cpp). The DLL says hello; EDEXO asks for a kind of picture every so many milliseconds,
 * and of which part of the screen; the DLL sends them until asked otherwise. All numbers are 32 bits, little-endian.
 */
import type { HudPicture } from "./hudPicture.js";

export const HUD_READ_PIPE = "\\\\.\\pipe\\edexo-hud-read";
const HELLO = 0x52445845;
const ASK = 0x51445845;
const PICTURE = 0x50445845;
const VERSION = 1;
export const HELLO_BYTES = 8;
export const HEADER_BYTES = 48;
/** More than a whole screen of the largest monitors takes: a length above it is no picture's. */
const MOST_BYTES = 64 << 20;

/** The two kinds: the game's HUD alone, and the picture as it is (a target's name and distance are not in the HUD's own pass). */
export const HUD_ALONE = 0;
export const AS_IT_IS = 1;

/** A part of the screen in shares of its height: from its middle across, from its top down. */
export interface HudPart {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** How often (milliseconds; 0: not at all), and of which part. */
export interface HudWant {
  everyMs: number;
  part: HudPart;
}

/**
 * Where the HUD's figures are: the ladder and the tape round its middle, and the numbers right of them. The HUD sways
 * with the ship: climbing hard, the place on the planet hangs a tenth of the screen lower than in level flight.
 */
export const HUD_FIGURES: HudPart = { x0: -0.53, y0: 0.18, x1: 0.72, y1: 0.8 };

export function isHello(b: Buffer): boolean {
  return b.readUInt32LE(0) === HELLO && b.readUInt32LE(4) === VERSION;
}

export function askFor(hud: HudWant, asItIs: HudWant): Buffer {
  const b = Buffer.alloc(HEADER_BYTES);
  b.writeUInt32LE(ASK, 0);
  b.writeUInt32LE(VERSION, 4);
  [hud, asItIs].forEach((w, i) => {
    const at = 8 + i * 20;
    b.writeUInt32LE(Math.max(0, Math.round(w.everyMs)), at);
    [w.part.x0, w.part.y0, w.part.x1, w.part.y1].forEach((v, k) => b.writeInt32LE(Math.round(v * 1e4), at + 4 + k * 4));
  });
  return b;
}

export interface HudPictureHeader {
  kind: typeof HUD_ALONE | typeof AS_IT_IS;
  /** How many bytes follow. */
  bytes: number;
  x: number;
  y: number;
  w: number;
  h: number;
  screenW: number;
  screenH: number;
  /** How old the picture was as it was sent. */
  ageMs: number;
}

/** A picture's header; null for anything else. */
export function pictureHeader(b: Buffer): HudPictureHeader | null {
  const [magic, version, kind, bytes, x, y, w, h, screenW, screenH, ageUs] = Array.from({ length: 11 }, (_, i) => b.readUInt32LE(i * 4)) as [
    number, number, number, number, number, number, number, number, number, number, number,
  ];
  if (magic !== PICTURE || version !== VERSION || (kind !== HUD_ALONE && kind !== AS_IT_IS) || bytes > MOST_BYTES) return null;
  if (!w || !h || x + w > screenW || y + h > screenH || w * h > MOST_BYTES) return null;
  return { kind, bytes, x, y, w, h, screenW, screenH, ageMs: ageUs / 1000 };
}

/** The runs of dark and lit pixels undone: `put` gets each run of lit ones. False when they do not fill the picture. */
function runs(b: Buffer, pixels: number, each: number, put: (pixel: number, from: number, count: number) => void): boolean {
  let pixel = 0;
  let at = 0;
  while (at + 4 <= b.length) {
    pixel += b.readUInt16LE(at);
    const lit = b.readUInt16LE(at + 2);
    at += 4;
    if (pixel + lit > pixels || at + lit * each > b.length) return false;
    if (lit) put(pixel, at, lit);
    pixel += lit;
    at += lit * each;
  }
  return pixel === pixels && at === b.length;
}

/** The HUD alone, a byte a pixel. */
export function hudPictureFrom(p: HudPictureHeader, b: Buffer): HudPicture | null {
  const ink = new Uint8Array(p.w * p.h);
  if (!runs(b, ink.length, 1, (pixel, from, count) => ink.set(b.subarray(from, from + count), pixel))) return null;
  return { w: p.w, h: p.h, x: p.x, y: p.y, screenW: p.screenW, screenH: p.screenH, ink };
}

/** The picture as it is, as a canvas holds one (red, green, blue and full alpha a pixel). */
export function colourPictureFrom(p: HudPictureHeader, b: Buffer): Uint8ClampedArray | null {
  const px = new Uint8ClampedArray(p.w * p.h * 4);
  for (let i = 3; i < px.length; i += 4) px[i] = 255;
  const whole = runs(b, p.w * p.h, 3, (pixel, from, count) => {
    for (let i = 0; i < count; i++) {
      px[(pixel + i) * 4] = b[from + i * 3]!;
      px[(pixel + i) * 4 + 1] = b[from + i * 3 + 1]!;
      px[(pixel + i) * 4 + 2] = b[from + i * 3 + 2]!;
    }
  });
  return whole ? px : null;
}
