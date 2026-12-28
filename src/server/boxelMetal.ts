/**
 * Each boxel's metallicity as the arrival stars scanned on EDDN read it (data/boxel/boxel-metal.bin, built by
 * docs/perf/1.4.5/metal_table_build.py, mass code e by docs/perf/1.4.10/metal-e/; shared/metallicity.ts). 6.12 million
 * boxels of mass codes b to e in 21 MB, 38.6 million in 125 MB with the full download. The file stays on disk: a sparse
 * index, one entry in 256, says where a look-up reads, and it decodes at most 256 boxels. The index is kept in the map
 * cache folder, so the file is walked once, not on every start.
 */
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { readBoxelHeader, readVarint } from "./boxelFile.js";
import { fileStamp } from "./boxelIndexCache.js";
import { mapCacheDir } from "./galaxyMapCache.js";
import { PagedFile } from "./pagedFile.js";
import type { BoxelMetal } from "../shared/metallicity.js";
import { METAL_TABLE } from "../shared/metallicityTable.js";
import { boxelTemperatureFactor, temperatureWitness } from "../shared/stellarScoop.js";
import type { ArrivalStarScan } from "../shared/stellarScoop.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import { boxelPositionSet } from "./boxelPositions.js";
import { metalFileSha, metalFullFilePath } from "./boxelMetalFile.js";
import { developerNumbersIn } from "./developerPopulatedSystems.js";

const MAGIC = "EDEXOMET";
const STRIDE = 256;

interface CodePart {
  /** How many entries the code has, and where they end in the file. */
  count: number;
  end: number;
  /** Every STRIDE-th entry: its boxel key and where it starts in the file. */
  keys: Float64Array;
  offsets: Uint32Array;
}

export interface MetalTable {
  meta: Record<string, unknown>;
  /** The file's bytes from one place to another. */
  bytes: (from: number, end: number) => Buffer;
  /** The same for a walk over many boxels in file order ({@link metalBoxelsIn}): read in bigger pieces. */
  walk: (from: number, end: number) => Buffer;
  q: number;
  min: number;
  /**
   * What its values are: arrival-star temperature factors (the EDDN year's, shipped; or the downloaded full file's, from
   * Spansh's dump too) or gas giant helium, % (EDAstro).
   */
  from: "eddn" | "spansh" | "edastro";
  codes: Map<number, CodePart>;
  close: () => void;
}

interface MetalIndex {
  meta: Record<string, unknown>;
  codes: Map<number, CodePart>;
}

/** One walk over the whole file: its meta, and where every STRIDE-th entry is. Throws when it is not such a file. */
function indexMetalFile(buf: Buffer): MetalIndex {
  const { meta, at: dataAt } = readBoxelHeader(buf, MAGIC, "boxel-metal");
  const c = { at: dataAt };
  const codes = new Map<number, CodePart>();
  while (c.at < buf.length) {
    if (c.at + 5 > buf.length) throw new Error("boxel-metal file is truncated");
    const mc = buf.readUInt8(c.at);
    const count = buf.readUInt32LE(c.at + 1);
    let at = c.at + 5;
    const slots = Math.ceil(count / STRIDE);
    const keys = new Float64Array(slots);
    const offsets = new Uint32Array(slots);
    let key = 0;
    for (let i = 0; i < count; i++) {
      const slot = i % STRIDE === 0 ? i / STRIDE : -1;
      if (slot >= 0) offsets[slot] = at;
      // Most gaps are one byte: read here, without a call for each of the millions.
      let gap = at < buf.length ? buf[at]! : 0x80;
      if (gap < 0x80) at++;
      else {
        c.at = at;
        gap = readVarint(buf, c);
        at = c.at;
      }
      if (gap === 0 && i > 0) throw new Error("boxel-metal file is not sorted");
      key += gap;
      if (slot >= 0) keys[slot] = key;
      at += 2;
    }
    if (at > buf.length) throw new Error("boxel-metal file is truncated");
    codes.set(mc, { count, end: at, keys, offsets });
    c.at = at;
  }
  return { meta, codes };
}

function tableOf(index: MetalIndex, full: boolean, bytes: MetalTable["bytes"], walk: MetalTable["walk"], close: () => void): MetalTable {
  const { meta, codes } = index;
  return {
    meta,
    bytes,
    walk,
    q: Number(meta.q ?? 0.0003),
    min: Number(meta.min ?? 0.95),
    from: meta.kind === "helium" ? "edastro" : full ? "spansh" : "eddn",
    codes,
    close,
  };
}

/** The table over a file held in memory: the small helium one. */
export function parseMetalTable(buf: Buffer, full = false): MetalTable {
  const bytes = (from: number, end: number) => buf.subarray(from, end);
  return tableOf(indexMetalFile(buf), full, bytes, bytes, () => undefined);
}

const INDEX_MAGIC = "EDEXOMIX";
interface IndexHead {
  /** The file it was made from: its size, time and checksum. */
  key: string;
  meta: Record<string, unknown>;
  /** Per mass code: the code, its count, its end and its slots. */
  parts: [number, number, number, number][];
}

/** The kept index of `key`'s file, or null: none, another file's, or a broken one. */
function readKeptIndex(file: string, key: string): MetalIndex | null {
  try {
    if (!existsSync(file)) return null;
    const buf = readFileSync(file);
    const { meta: head, at: from } = readBoxelHeader<IndexHead>(buf, INDEX_MAGIC, "boxel-metal index");
    if (head.key !== key) return null;
    let at = from;
    const take = (n: number) => {
      if (at + n > buf.length) throw new Error("truncated");
      // A copy: the numbers must start on their own size, and the file's buffer is let go.
      const part = new Uint8Array(buf.subarray(at, (at += n)));
      return part.buffer;
    };
    const codes = new Map<number, CodePart>();
    for (const [mc, count, end, slots] of head.parts)
      codes.set(mc, { count, end, keys: new Float64Array(take(slots * 8)), offsets: new Uint32Array(take(slots * 4)) });
    return at === buf.length ? { meta: head.meta, codes } : null;
  } catch {
    return null;
  }
}

function keepIndex(file: string, key: string, index: MetalIndex): void {
  const head: IndexHead = { key, meta: index.meta, parts: [...index.codes].map(([mc, p]) => [mc, p.count, p.end, p.keys.length]) };
  const json = Buffer.from(JSON.stringify(head));
  const start = Buffer.alloc(16);
  start.write(INDEX_MAGIC, 0, "latin1");
  start.writeUInt32LE(1, 8);
  start.writeUInt32LE(json.length, 12);
  const raw = (a: Float64Array | Uint32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, Buffer.concat([start, json, ...[...index.codes.values()].flatMap((p) => [raw(p.keys), raw(p.offsets)])]));
  } catch {
    /* walked again next time */
  }
}

/** Where a metallicity file's index is kept (`full`: the downloaded file's). */
export function metalIndexPath(full: boolean): string {
  return path.join(mapCacheDir(), full ? "boxel-metal-full.idx" : "boxel-metal.idx");
}

/** Pages of this many bytes, at most this many held (4 MB): his own boxels are asked again after every jump. */
const PAGE = 4096;
const PAGES = 1024;
/** A walk's pages (1 MB held): it goes through the file in order, so the look-ups' small ones would cost it 30,000 reads. */
const WALK_PAGE = 65_536;
const WALK_PAGES = 16;

function openMetalTable(file: string, full: boolean): MetalTable {
  const kept = metalIndexPath(full);
  const stamp = () => `${fileStamp(file)}|${full ? (metalFileSha(file) ?? "-") : "-"}`;
  const key = stamp();
  let index = readKeptIndex(kept, key);
  if (!index) {
    index = indexMetalFile(readFileSync(file));
    keepIndex(kept, key, index);
  }
  const size = statSync(file).size;
  const pages = new PagedFile(file, size, PAGE, PAGES);
  const walk = new PagedFile(file, size, WALK_PAGE, WALK_PAGES);
  const close = () => {
    pages.close();
    walk.close();
  };
  // Opened now and not at the first look-up: from here on it reads the file the index is of, whatever takes its place.
  pages.bytes(0, 1);
  walk.bytes(0, 1);
  if (stamp() !== key) {
    close();
    return openMetalTable(file, full);
  }
  return tableOf(index, full, (from, end) => pages.bytes(from, end - from), (from, end) => walk.bytes(from, end - from), close);
}

/** A block of boxels on a mass code's grid of the whole galaxy, both ends in (shared/id64.ts `grid`). */
export interface GridBox {
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

/** Whether any key from `first` to `last` (a boxel's address without its mass code) can lie in the box. */
function mayReach(first: number, last: number, box: GridBox, ySpan: number, zSpan: number): boolean {
  const xSize = ySpan * zSpan;
  const x0 = Math.floor(first / xSize);
  const x1 = Math.floor(last / xSize);
  if (x1 < box.min[0] || x0 > box.max[0]) return false;
  if (x0 !== x1) return true;
  const y0 = Math.floor((first - x0 * xSize) / zSpan);
  const y1 = Math.floor((last - x0 * xSize) / zSpan);
  if (y1 < box.min[1] || y0 > box.max[1]) return false;
  return y0 !== y1 || (last % zSpan >= box.min[2] && first % zSpan <= box.max[2]);
}

/**
 * Every boxel of a mass code the file knows with a reading of `least` or more inside `box` (the whole galaxy without
 * one), in the file's order: `each` gets its base address, its place on the grid and its reading. The file is sorted by
 * address, which is x, then y, then z, so the index says which of its blocks can hold the box's boxels and the others are
 * not read. `fits` leaves boxels out by their place before anything else is done with them. Pauses once a block.
 */
export function* metalBoxelsIn(
  table: MetalTable | null,
  code: number,
  box: GridBox | null,
  least: number,
  each: (base: number, gx: number, gy: number, gz: number, factor: number, witnesses: number) => void,
  fits: ((gx: number, gy: number, gz: number) => boolean) | null = null,
): Generator<void, void> {
  const part = table?.codes.get(code);
  if (!table || !part) return;
  const zSpan = 2 ** (14 - code);
  const ySpan = 2 ** (13 - code);
  const slots = part.keys.length;
  // The reading as the file writes it, one byte: compared before anything is worked out, as most boxels fall here.
  const leastByte = Math.ceil((least - table.min) / table.q - 1e-6);
  const pastBox = box ? (box.max[0] + 1) * ySpan * zSpan : Infinity;
  for (let s = 0; s < slots; s++) {
    const first = (part.keys[s]! - code) / 8;
    // Past the box's last x: nothing further on can reach it.
    if (first >= pastBox) return;
    const last = s + 1 < slots ? (part.keys[s + 1]! - code) / 8 - 1 : 2 ** 41;
    if (box && !mayReach(first, last, box, ySpan, zSpan)) continue;
    const buf = table.walk(part.offsets[s]!, part.offsets[s + 1] ?? part.end);
    const c = { at: 0 };
    // The place moves on by the gaps in whole numbers: dividing the address anew for each of 38 million took 10 s.
    let gz = first % zSpan;
    let gy = Math.floor(first / zSpan) % ySpan;
    let gx = Math.floor(first / zSpan / ySpan);
    for (let i = 0; c.at < buf.length; i++) {
      let gap = buf[c.at]!;
      if (gap < 0x80) c.at++;
      else gap = readVarint(buf, c);
      // The first one's key is the index's own.
      if (i > 0) {
        gz += gap / 8;
        if (gz >= zSpan) {
          const over = Math.floor(gz / zSpan);
          gz -= over * zSpan;
          gy += over;
          if (gy >= ySpan) {
            gx += Math.floor(gy / ySpan);
            gy %= ySpan;
          }
        }
      }
      const f = buf[c.at]!;
      c.at += 2;
      if (f < leastByte) continue;
      if (box && (gx < box.min[0] || gx > box.max[0] || gy < box.min[1] || gy > box.max[1] || gz < box.min[2] || gz > box.max[2])) continue;
      if (fits && !fits(gx, gy, gz)) continue;
      each(((gx * ySpan + gy) * zSpan + gz) * 8 + code, gx, gy, gz, Math.round((table.min + f * table.q) * 10000) / 10000, buf[c.at - 1]!);
    }
    yield;
  }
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
  try {
    const buf = table.bytes(part.offsets[lo]!, part.offsets[lo + 1] ?? part.end);
    const c = { at: 0 };
    let key = part.keys[lo]!;
    for (let i = 0; c.at < buf.length; i++) {
      const gap = readVarint(buf, c);
      // The first one's key is the index's own.
      if (i > 0) key += gap;
      if (key === base) {
        const f = buf.readUInt8(c.at);
        const w = buf.readUInt8(c.at + 1);
        return { factor: Math.round((table.min + f * table.q) * 10000) / 10000, witnesses: w, from: table.from };
      }
      if (key > base) return null;
      c.at += 2;
    }
  } catch {
    /* the disk did not answer, or not with what the index says: not known, as without the file */
  }
  return null;
}

const cache = new Map<string, MetalTable | null>();

function readTable(file: string, open: () => MetalTable): MetalTable | null {
  if (cache.has(file)) return cache.get(file)!;
  let table: MetalTable | null = null;
  try {
    table = existsSync(file) ? open() : null;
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
  const shipped = path.join(root, "data", "boxel", name);
  if (name === "boxel-metal-he.bin") return readTable(shipped, () => parseMetalTable(readFileSync(shipped)));
  const file = metalFullFilePath();
  return readTable(file, () => openMetalTable(file, true)) ?? readTable(shipped, () => openMetalTable(shipped, false));
}

export function clearMetalTable(): void {
  for (const table of cache.values()) table?.close();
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
