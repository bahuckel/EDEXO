/**
 * Each boxel's metallicity as the EDDN year's arrival stars read it (data/boxel/boxel-metal.bin, built by
 * docs/perf/1.4.5/metal_table_build.py; docs/plan-1.4.5.md §1d; shared/metallicity.ts). 5.84 million boxels of mass
 * codes b to e: the file stays in memory as it is (about 20 MB) with a sparse index, one entry in 256, so a look-up
 * decodes at most 256 boxels and nothing builds a map of millions.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { BoxelMetal } from "../shared/metallicity.js";
import { METAL_TABLE } from "../shared/metallicityTable.js";
import { boxelTemperatureFactor, temperatureWitness } from "../shared/stellarScoop.js";
import type { ArrivalStarScan } from "../shared/stellarScoop.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import { boxelPositionSet } from "./boxelPositions.js";
import { metalFullFilePath } from "./boxelMetalFile.js";
import { developerNumbersIn } from "./developerPopulatedSystems.js";

const MAGIC = "EDEXOMET";
const STRIDE = 256;

interface CodePart {
  /** Where the code's entries start in the buffer, and how many there are. */
  start: number;
  count: number;
  /** Every STRIDE-th entry: its boxel key and its byte offset (the key before it, to resume the gaps). */
  keys: Float64Array;
  prevKeys: Float64Array;
  offsets: Uint32Array;
}

export interface MetalTable {
  meta: Record<string, unknown>;
  buf: Buffer;
  q: number;
  min: number;
  /**
   * What its values are: arrival-star temperature factors (the EDDN year's, shipped; or the downloaded full file's, from
   * Spansh's dump too) or gas giant helium, % (EDAstro).
   */
  from: "eddn" | "spansh" | "edastro";
  codes: Map<number, CodePart>;
}

function readVarint(buf: Buffer, at: number): [number, number] {
  let v = 0;
  let scale = 1;
  for (;;) {
    if (at >= buf.length) throw new Error("boxel-metal file is truncated");
    const b = buf[at++]!;
    v += (b & 0x7f) * scale;
    scale *= 128;
    if (b < 0x80) return [v, at];
  }
}

export function parseMetalTable(buf: Buffer, full = false): MetalTable {
  if (buf.length < 16 || buf.toString("latin1", 0, 8) !== MAGIC) throw new Error("not a boxel-metal file");
  const version = buf.readUInt32LE(8);
  if (version !== 1) throw new Error(`boxel-metal version ${version} is not supported`);
  const metaLen = buf.readUInt32LE(12);
  let at = 16 + metaLen;
  if (at > buf.length) throw new Error("boxel-metal file is truncated");
  const meta = JSON.parse(buf.toString("utf8", 16, at)) as Record<string, unknown>;
  const codes = new Map<number, CodePart>();
  while (at < buf.length) {
    if (at + 5 > buf.length) throw new Error("boxel-metal file is truncated");
    const mc = buf.readUInt8(at);
    const count = buf.readUInt32LE(at + 1);
    at += 5;
    const start = at;
    const slots = Math.ceil(count / STRIDE);
    const keys = new Float64Array(slots);
    const prevKeys = new Float64Array(slots);
    const offsets = new Uint32Array(slots);
    let key = 0;
    for (let i = 0; i < count; i++) {
      if (i % STRIDE === 0) {
        prevKeys[i / STRIDE] = key;
        offsets[i / STRIDE] = at;
      }
      const [gap, next] = readVarint(buf, at);
      if (i > 0 && gap === 0) throw new Error("boxel-metal file is not sorted");
      key += gap;
      if (i % STRIDE === 0) keys[i / STRIDE] = key;
      at = next + 2;
      if (at > buf.length) throw new Error("boxel-metal file is truncated");
    }
    codes.set(mc, { start, count, keys, prevKeys, offsets });
  }
  return {
    meta,
    buf,
    q: Number(meta.q ?? 0.0003),
    min: Number(meta.min ?? 0.95),
    from: meta.kind === "helium" ? "edastro" : full ? "spansh" : "eddn",
    codes,
  };
}

/** The boxel's metallicity in the file (`base`: its system 0's address), null when the file does not know it. */
export function fileMetalOf(table: MetalTable | null, code: number, base: number): BoxelMetal | null {
  const part = table?.codes.get(code);
  if (!table || !part || !part.keys.length) return null;
  // The last index entry at or under `base`.
  let lo = 0;
  let hi = part.keys.length - 1;
  if (base < part.keys[0]!) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (part.keys[mid]! <= base) lo = mid;
    else hi = mid - 1;
  }
  let at = part.offsets[lo]!;
  let key = part.prevKeys[lo]!;
  const left = Math.min(STRIDE, part.count - lo * STRIDE);
  for (let i = 0; i < left; i++) {
    const [gap, next] = readVarint(table.buf, at);
    key += gap;
    if (key === base) {
      const f = table.buf.readUInt8(next);
      const w = table.buf.readUInt8(next + 1);
      return { factor: Math.round((table.min + f * table.q) * 10000) / 10000, witnesses: w, from: table.from };
    }
    if (key > base) return null;
    at = next + 2;
  }
  return null;
}

const cache = new Map<string, MetalTable | null>();

function readTable(file: string, full: boolean): MetalTable | null {
  if (cache.has(file)) return cache.get(file)!;
  let table: MetalTable | null = null;
  try {
    table = existsSync(file) ? parseMetalTable(readFileSync(file), full) : null;
  } catch {
    table = null;
  }
  cache.set(file, table);
  return table;
}

/**
 * A shipped file under `root`, read once; null when it is missing or broken. `boxel-metal.bin`: the EDDN year's
 * temperature factors (b to e), or the full file in its place once he has downloaded it (server/boxelMetalFile.ts:
 * Spansh's main stars too, every boxel of the shipped one); `boxel-metal-he.bin`: EDAstro's gas giant helium for a, f,
 * g and h (owner 2026-12-05).
 */
export function loadMetalTable(root: string, name: "boxel-metal.bin" | "boxel-metal-he.bin" = "boxel-metal.bin"): MetalTable | null {
  if (name === "boxel-metal.bin") {
    const full = readTable(metalFullFilePath(), true);
    if (full) return full;
  }
  return readTable(path.join(root, "data", "boxel", name), false);
}

export function clearMetalTable(): void {
  cache.clear();
}

/** The mass codes whose boxels read their metallicity off gas giant helium (their stars cannot show it). */
export const HELIUM_METAL_CODES: readonly string[] = ["a", "f", "g", "h"];

/** His own gas giant helium readings in a boxel's systems (`systemHeliumOf` per system), as its metallicity. */
export function gasGiantMetalOf(readings: readonly number[]): BoxelMetal | null {
  if (!readings.length) return null;
  const mean = readings.reduce((a, b) => a + b, 0) / readings.length;
  return { factor: Math.round(mean * 100) / 100, witnesses: readings.length, from: "gasGiants" };
}

/**
 * The boxel's metallicity factor from his scans of its arrival stars (the median of the calm-path witnesses, as the star
 * set reads it), for every mass code the table covers. Mass code e too, which the star set leaves out because its
 * stars' class needs no factor (owner 2026-12-05: "No chip on the e-boxel" he discovered himself, so the EDDN year's
 * file cannot know it). Null when the boxel cannot be placed or the code is not measured.
 */
export function scansMetalFactor(
  prefix: string,
  upTo: number,
  here: { name: string; pos: Vec3 } | null,
  scans: ReadonlyMap<number, ArrivalStarScan>,
): { factor: number | null; witnesses: number } | null {
  if (!scans.size) return null;
  const { frame, after } = boxelPositionSet(prefix, upTo, here);
  if (!frame || !after || !METAL_TABLE[frame.code]) return null;
  const handPlaced = developerNumbersIn(frame.base);
  const witnesses: { ratio: number; calm: boolean }[] = [];
  for (const [n, scan] of scans) {
    const at = after.get(n);
    if (at == null || handPlaced.has(n)) continue;
    const w = temperatureWitness(frame.base | (BigInt(n) << frame.shift), frame.code, at, scan, true);
    if (w) witnesses.push(w);
  }
  return { factor: boxelTemperatureFactor(witnesses), witnesses: witnesses.length };
}

/** A boxel's metallicity: his scans' factor first, else the file's. */
export function boxelMetalOf(
  scans: { factor: number | null; witnesses: number } | null,
  table: MetalTable | null,
  code: number,
  base: number,
): BoxelMetal | null {
  if (scans?.factor != null && scans.witnesses > 0) return { factor: scans.factor, witnesses: scans.witnesses, from: "scan" };
  return fileMetalOf(table, code, base);
}
