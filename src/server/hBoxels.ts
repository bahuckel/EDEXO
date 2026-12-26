/**
 * The mass code h boxels of the galaxy, one per sector ("Sector AA-A h"): `data/boxel/h-boxels.bin`, made by
 * docs/perf/1.4.10/wolf-rayet/h_boxels_export.mts from the systems Spansh and EDAstro know. Of each boxel: its base
 * address, its highest system number, the numbers already known (no first discovery there) and whether it is a living or
 * a dead one, read from where its known systems are (shared/stellarPlacement.ts `boxelKindFrom`). With that every system
 * of it has its place and its star (shared/stellarTypes.ts `hStarOdds`).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { BoxelKind } from "../shared/stellarPlacement.js";
import type { WindowVerdict } from "../shared/stellarTypes.js";

const MAGIC = "EDEXOWRH";
const VERDICTS: readonly WindowVerdict[] = [null, "alive", "dead", "mixedDead", "mixedAlive", "small", "none"];

export interface HBoxel {
  sector: string;
  base: bigint;
  highest: number;
  /** "alive" (a living boxel) or "dead"; null where the known systems do not tell (hand-placed ones). */
  verdict: WindowVerdict;
  /** Bit n set: system n is known. */
  known: Uint8Array;
}

export const hNumberKnown = (b: HBoxel, n: number): boolean => n <= b.highest && (b.known[n >> 3]! & (1 << (n & 7))) !== 0;

export function parseHBoxels(buf: Buffer): { meta: Record<string, unknown>; boxels: HBoxel[] } {
  if (buf.length < 20 || buf.toString("latin1", 0, 8) !== MAGIC) throw new Error("not an h-boxels file");
  if (buf.readUInt32LE(8) !== 1) throw new Error("h-boxels version is not supported");
  const metaLen = buf.readUInt32LE(12);
  const meta = JSON.parse(buf.toString("utf8", 16, 16 + metaLen)) as Record<string, unknown>;
  let at = 16 + metaLen;
  const count = buf.readUInt32LE(at);
  at += 4;
  const boxels: HBoxel[] = [];
  for (let i = 0; i < count; i++) {
    if (at >= buf.length) throw new Error("h-boxels file is truncated");
    const len = buf.readUInt8(at);
    const sector = buf.toString("utf8", at + 1, at + 1 + len);
    at += 1 + len;
    if (at + 9 > buf.length) throw new Error("h-boxels file is truncated");
    const base = BigInt(buf.readUIntLE(at, 6));
    const highest = buf.readUInt16LE(at + 6);
    const verdict = VERDICTS[buf.readUInt8(at + 8)] ?? null;
    at += 9;
    const bytes = Math.ceil((highest + 1) / 8);
    if (at + bytes > buf.length) throw new Error("h-boxels file is truncated");
    boxels.push({ sector, base, highest, verdict, known: new Uint8Array(buf.subarray(at, at + bytes)) });
    at += bytes;
  }
  return { meta, boxels };
}

interface HBoxels {
  bySector: Map<string, HBoxel>;
  byBase: Map<bigint, HBoxel>;
}
let memo: { root: string; read: HBoxels | null } | null = null;

/** Every h boxel of the shipped file, by its sector's name (lower case) and by its base address; null without the file. */
export function hBoxels(root: string): HBoxels | null {
  if (memo?.root === root) return memo.read;
  let read: HBoxels | null = null;
  try {
    const file = path.join(root, "data", "boxel", "h-boxels.bin");
    if (existsSync(file)) {
      read = { bySector: new Map(), byBase: new Map() };
      for (const b of parseHBoxels(readFileSync(file)).boxels) {
        read.bySector.set(b.sector.toLowerCase(), b);
        read.byBase.set(b.base, b);
      }
    }
  } catch {
    read = null;
  }
  memo = { root, read };
  return read;
}

export function clearHBoxels(): void {
  memo = null;
}

/** A verdict as the placement's kind: a living boxel is its "normal" one, a dead one its "scatter". */
export const hKindOfVerdict = (verdict: WindowVerdict): BoxelKind | null =>
  verdict === "alive" ? "normal" : verdict === "dead" ? "scatter" : null;
export const hVerdictOfKind = (kind: BoxelKind | null | undefined): WindowVerdict =>
  kind === "normal" ? "alive" : kind === "scatter" ? "dead" : null;
