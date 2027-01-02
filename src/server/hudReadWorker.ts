/**
 * The thread that reads the game's HUD (the launcher's option "through EDEXO's DLL"): it holds the pipe the DLL connects
 * to, asks it for pictures (shared/hudReadWire.ts) and reads the numbers in them. Of several that came meanwhile only
 * the newest is read. Nothing is kept, and nothing leaves the PC: the pictures end here, the numbers go to the server
 * (hudRead.ts).
 */
import net from "node:net";
import { isMainThread, parentPort, workerData } from "node:worker_threads";
import { readHudPicture, type HudReading } from "../shared/hudPictureReader.js";
import { HUD_DISTANCE_GLYPHS } from "../shared/hudDistanceGlyphs.js";
import { HUD_DISTANCE_GLYPHS_ORANGE } from "../shared/hudDistanceGlyphsOrange.js";
import { distanceArea, readTargetDistanceAnyColour, type Rgb } from "../shared/hudTargetDistance.js";
import {
  askFor,
  colourPictureFrom,
  HEADER_BYTES,
  HELLO_BYTES,
  HUD_ALONE,
  HUD_FIGURES,
  hudPictureFrom,
  isHello,
  pictureHeader,
  type HudPart,
  type HudPictureHeader,
} from "../shared/hudReadWire.js";

/** What the server wants read: each every so many milliseconds, 0 for not at all. */
export interface HudReadAsk {
  hudMs: number;
  targetMs: number;
}
export type HudReadSays =
  | { kind: "state"; state: "waiting" | "busy" | "on" }
  | { kind: "hud"; reading: HudReading; screenH: number; ageMs: number; ms: number }
  | { kind: "target"; distLs: number | null; ageMs: number; ms: number };

/** Reading takes at most this share of the time: a slow PC gets fewer pictures a second instead of a busy core. */
const MOST_BUSY = 0.35;
/** The pipe is taken (another EDEXO): tried again after this. */
const TRY_AGAIN_MS = 5000;
/** Round the last distance read, in shares of the height: its line moves little from picture to picture. */
const NEAR = { left: 0.14, right: 0.32, up: 0.12, down: 0.08 };
/** Asked for anew once the line is this far from the middle of the part asked for. */
const MOVED = 0.03;
/** Pictures in a row without a distance before the whole area is looked through again, and before its colour is forgotten. */
const LOST_AFTER = 2;
const FORGET_COLOUR_AFTER = 8;
/** From then on the whole area is looked through only this often: near a planet it is some 4 MB a picture, all of it lit. */
const SEARCH_MS = 1000;

/** The times of the last readings: the middle one. */
function times(): { add(ms: number): number } {
  const last: number[] = [];
  return {
    add(ms) {
      last.push(ms);
      if (last.length > 15) last.shift();
      return [...last].sort((a, b) => a - b)[last.length >> 1]!;
    },
  };
}

export function startHudReading(pipe: string, say: (m: HudReadSays) => void): { ask(a: HudReadAsk): void; stop(): void } {
  let want: HudReadAsk = { hudMs: 0, targetMs: 0 };
  let game: net.Socket | null = null;
  let stopped = false;
  let again: ReturnType<typeof setTimeout> | null = null;

  const took = { hud: times(), target: times() };
  let slow = { hud: 0, target: 0 };
  let sent = "";
  let aspect = 21 / 9;
  /** The last distance's line, where its part was asked for; null: the whole area. */
  let home: { x: number; y: number } | null = null;
  let colour: Rgb | null = null;
  let misses = 0;

  const targetPart = (): HudPart => {
    if (home) return { x0: home.x - NEAR.left, x1: home.x + NEAR.right, y0: Math.max(0, home.y - NEAR.up), y1: Math.min(1, home.y + NEAR.down) };
    const a = distanceArea(aspect * 1000, 1000);
    return { x0: a.x / 1000 - aspect / 2, x1: (a.x + a.w) / 1000 - aspect / 2, y0: a.y / 1000, y1: (a.y + a.h) / 1000 };
  };
  const often = (ms: number, slowest: number) => (ms ? Math.max(ms, Math.round(slowest / MOST_BUSY / 10) * 10) : 0);
  const askGame = () => {
    if (!game) return;
    const targetMs = want.targetMs && misses >= FORGET_COLOUR_AFTER ? Math.max(want.targetMs, SEARCH_MS) : want.targetMs;
    const b = askFor({ everyMs: often(want.hudMs, slow.hud), part: HUD_FIGURES }, { everyMs: often(targetMs, slow.target), part: targetPart() });
    const key = b.toString("latin1");
    if (key === sent) return;
    sent = key;
    game.write(b);
  };

  const readHud = (p: HudPictureHeader, b: Buffer) => {
    const from = performance.now();
    const pic = hudPictureFrom(p, b);
    if (!pic) return;
    const reading = readHudPicture(pic);
    const ms = performance.now() - from;
    slow = { ...slow, hud: took.hud.add(ms) };
    say({ kind: "hud", reading, screenH: p.screenH, ageMs: p.ageMs + ms, ms });
  };
  const readTarget = (p: HudPictureHeader, b: Buffer) => {
    const from = performance.now();
    const px = colourPictureFrom(p, b);
    if (!px) return;
    aspect = p.screenW / p.screenH;
    const r = readTargetDistanceAnyColour(px, p.w, p.h, HUD_DISTANCE_GLYPHS, p.screenH, colour, HUD_DISTANCE_GLYPHS_ORANGE, null);
    const ms = performance.now() - from;
    if (r) {
      colour = r.colour;
      misses = 0;
      const x = (p.x + r.reading.x - p.screenW / 2) / p.screenH;
      const y = (p.y + r.reading.y) / p.screenH;
      if (!home || Math.hypot(x - home.x, y - home.y) > MOVED) home = { x, y };
    } else {
      misses++;
      if (misses >= LOST_AFTER) home = null;
      if (misses >= FORGET_COLOUR_AFTER) colour = null;
    }
    slow = { ...slow, target: took.target.add(ms) };
    say({ kind: "target", distLs: r?.reading.distLs ?? null, ageMs: p.ageMs + ms, ms });
  };

  const welcome = (s: net.Socket) => {
    if (game) return void s.destroy(); // one game at a time
    game = s;
    sent = "";
    home = null;
    let greeted = false;
    let parts: Buffer[] = [];
    let have = 0;
    let header: HudPictureHeader | null = null;
    const newest: [HudPictureHeader, Buffer][] = [];
    let reading = false;
    const need = () => (!greeted ? HELLO_BYTES : header ? header.bytes : HEADER_BYTES);
    const readNewest = () => {
      reading = false;
      for (const [p, b] of newest.splice(0)) (p.kind === HUD_ALONE ? readHud : readTarget)(p, b);
      askGame();
    };
    s.on("data", (d) => {
      parts.push(d);
      have += d.length;
      while (have >= need()) {
        const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts, have);
        const n = need();
        const b = all.subarray(0, n);
        parts = n < have ? [all.subarray(n)] : [];
        have -= n;
        if (!greeted) {
          if (!isHello(b)) return void s.destroy();
          greeted = true;
          say({ kind: "state", state: "on" });
          askGame();
        } else if (!header) {
          header = pictureHeader(b);
          if (!header) return void s.destroy();
        } else {
          const i = newest.findIndex(([p]) => p.kind === header!.kind);
          if (i >= 0) newest.splice(i, 1);
          newest.push([header, b]);
          header = null;
        }
      }
      // After what else has already come: an older picture is then not read at all.
      if (newest.length && !reading) {
        reading = true;
        setImmediate(readNewest);
      }
    });
    s.on("error", () => s.destroy());
    s.on("close", () => {
      if (game !== s) return;
      game = null;
      newest.length = 0;
      if (!stopped) say({ kind: "state", state: "waiting" });
    });
  };

  const server = net.createServer(welcome);
  const listen = () => {
    again = null;
    if (!stopped) server.listen(pipe);
  };
  server.on("listening", () => say({ kind: "state", state: "waiting" }));
  server.on("error", () => {
    say({ kind: "state", state: "busy" });
    if (!stopped) again ??= setTimeout(listen, TRY_AGAIN_MS);
  });
  listen();

  return {
    ask(a) {
      if (!a.targetMs) {
        home = null;
        misses = 0;
      }
      want = a;
      askGame();
    },
    stop() {
      stopped = true;
      if (again) clearTimeout(again);
      game?.destroy();
      server.close();
    },
  };
}

if (!isMainThread && parentPort) {
  const port = parentPort;
  const reading = startHudReading((workerData as { pipe: string }).pipe, (m) => port.postMessage(m));
  port.on("message", (a: HudReadAsk) => reading.ask(a));
}
