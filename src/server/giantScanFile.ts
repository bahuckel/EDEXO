/**
 * The file edexo_hud.dll's gas giant scanner writes (native/edexo-hud/src/giants.h), read as it grows: a first line
 * naming the game session, then one line per picture, tab-separated: when it was drawn (UTC), how much the game
 * flattened the body, and the palette's 256 colours in hex. The DLL starts the file afresh each game session.
 */
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { PALETTE_ENTRIES } from "./giantPicture.js";

export function giantScanFile(env: NodeJS.ProcessEnv = process.env): string | null {
  return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "ED Exo Compare", "hud-dll", "giant_scans.tsv") : null;
}

export interface DrawnGiant {
  /** Milliseconds since 1970. */
  at: number;
  flattening: number;
  rgb: Uint8Array;
}

/** One line of the file; null for the first line and anything broken. */
export function parseDrawnGiant(line: string): DrawnGiant | null {
  const [utc, flat, hex] = line.trimEnd().split("\t");
  const at = Date.parse(utc ?? "");
  const flattening = flat ? Number(flat) : NaN;
  if (!Number.isFinite(at) || !Number.isFinite(flattening)) return null;
  if (hex?.length !== PALETTE_ENTRIES * 6 || !/^[0-9a-f]+$/i.test(hex)) return null;
  return { at, flattening, rgb: Buffer.from(hex, "hex") };
}

/** The most read in one go: a long session's file is taken in pieces. */
const CHUNK = 4 * 1024 * 1024;
/** Enough of the first line to tell one game session's file from the next. */
const HEAD = 64;

/** Whole lines added since the last call. Starts again when the file is another session's. */
export function createLineTail(file: string): () => string[] {
  let offset = 0;
  let head = "";
  let rest = "";
  return () => {
    let fd: number;
    try {
      fd = openSync(file, "r");
    } catch {
      return []; // not there yet, or the DLL holds it
    }
    try {
      const size = fstatSync(fd).size;
      const top = Buffer.alloc(Math.min(HEAD, size));
      readSync(fd, top, 0, top.length, 0);
      const now = top.toString("latin1").split("\n")[0]!;
      if (size < offset || now !== head) {
        offset = 0;
        rest = "";
        head = now;
      }
      if (size === offset) return [];
      const buf = Buffer.alloc(Math.min(CHUNK, size - offset));
      offset += readSync(fd, buf, 0, buf.length, offset);
      const lines = (rest + buf.toString("latin1")).split("\n");
      rest = lines.pop()!;
      return lines;
    } catch {
      return [];
    } finally {
      closeSync(fd);
    }
  };
}
