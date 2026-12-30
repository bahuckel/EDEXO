/**
 * Boxels that replace their heavier arrival stars by small ones, read from the boxels round a place (owner,
 * 2026-11-29: "ship the file and my scans override"). Whether a boxel does it is a property of its region, about
 * 160 ly across: the mass code d boxels of one mass code e boxel agree 95 % of the time, and two nearest scanned
 * boxels that replace say the next one does 98.5 % of the time (boxel-star-placement-23112026 §3w). It is
 * not on the boxel's own dice, so it ships: `data/boxel/boxel-replaced.bin`, built by
 * docs/perf/ggg-study-23112026/forge_replaced_export.py from the EDDN year's arrival-star scans (577,879 mass code d
 * and 80,504 e boxels, 0.8 MB). Judged on a quarter held out: the stars called dead by their age that are the small
 * star in their place drop from 10.0 % (the distance tables alone) to 3.5 %.
 *
 * His own boxels go over the file's (`noteOwnReplaced`): what his scans showed of a boxel is that boxel's verdict for
 * its neighbours; inside a boxel his scans decide anyway (server/boxelStars.ts).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { readBoxelHeader, readVarint } from "./boxelFile.js";
import type { Vec3 } from "../shared/boxelOrder.js";
import { inInnerGap } from "../shared/heavyStarGap.js";
import { SECTOR_ORIGIN } from "../shared/sectorName.js";

const MAGIC = "EDEXOREP";
/** The boxels asked: the nearest this many with a verdict, within this far (300 ly: §3w's best before it flattens). */
export const REPLACED_NEIGHBOURS = 8;
export const REPLACED_RADIUS_LY = 300;
/** A neighbour weighs 1 / its distance, no more than at this distance (a boxel's own verdict, at 0, too). */
const NEAREST_LY = 40;
/** The tables' share counts as one neighbour this far away. */
const PRIOR_AT_LY = 80;
const CELL_LY = REPLACED_RADIUS_LY;

export interface ReplacedTable {
  meta: Record<string, unknown>;
  /** Each boxel's base address (its system 0's; below 2^44, exact in a double). */
  bases: Float64Array;
  /** x, y, z of each boxel's centre, light years: whole numbers, which 32 bits hold as they are. */
  centres: Float32Array;
  /** 1 where the boxel replaces its heavy stars. */
  replaced: Uint8Array;
  /**
   * 300 ly cells → the boxels whose centre is in it, as sorted arrays (1.4.4: a Map of 165,052 arrays held ~50 MB of
   * heap for the session): the cells' keys ascending, where each cell's boxels start in `cellOrder` (one more entry
   * than keys), and the boxel indexes cell by cell, ascending within a cell.
   */
  cellKeys: Uint32Array;
  cellStart: Uint32Array;
  cellOrder: Uint32Array;
}

/** The boxels (indexes) whose centre is in this cell, ascending; empty for a cell with none. */
export function boxelsInCell(table: ReplacedTable, key: number): Uint32Array {
  const keys = table.cellKeys;
  let lo = 0;
  let hi = keys.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const k = keys[mid]!;
    if (k === key) return table.cellOrder.subarray(table.cellStart[mid]!, table.cellStart[mid + 1]!);
    if (k < key) lo = mid + 1;
    else hi = mid - 1;
  }
  return EMPTY_CELL;
}
const EMPTY_CELL = new Uint32Array(0);

/** The centre of the boxel whose system 0 has this address, light years. */
export function boxelCentreOf(base: number): Vec3 {
  const out = new Float64Array(3);
  centreInto(base, out, 0);
  return [out[0]!, out[1]!, out[2]!];
}

/*
  The centre written in place, no closure and no array per boxel (1.4.4 §3: the table's 658,383 boxels took ~330 ms
  to read on the first Boxels table, the shipped bundle wrapping a per-call closure each time).
*/
function centreInto(base: number, out: Float64Array | Float32Array, at: number): void {
  const mc = base % 8;
  const per = 2 ** (7 - mc);
  const cube = 10 * 2 ** mc;
  let v = Math.floor(base / 8);
  // Low to high: boxel z, sector z, boxel y, sector y, boxel x, sector x (shared/stellarPlacement.ts boxelFrameAt).
  const bz = v % per;
  v = Math.floor(v / per);
  const sz = v % 128;
  v = Math.floor(v / 128);
  const by = v % per;
  v = Math.floor(v / per);
  const sy = v % 64;
  v = Math.floor(v / 64);
  const bx = v % per;
  v = Math.floor(v / per);
  const sx = v % 128;
  out[at] = SECTOR_ORIGIN.x + (sx * per + bx + 0.5) * cube;
  out[at + 1] = SECTOR_ORIGIN.y + (sy * per + by + 0.5) * cube;
  out[at + 2] = SECTOR_ORIGIN.z + (sz * per + bz + 0.5) * cube;
}

const cellKey = (x: number, y: number, z: number) =>
  ((Math.floor(x / CELL_LY) + 512) * 1024 + (Math.floor(y / CELL_LY) + 512)) * 1024 + (Math.floor(z / CELL_LY) + 512);

/** Parses the file; throws on anything that is not one. */
export function parseReplacedTable(buf: Buffer): ReplacedTable {
  const { meta, at } = readBoxelHeader(buf, MAGIC, "boxel-replaced");
  const c = { at };
  // Each mass code's boxels in arrays of their own size, joined below.
  const parts: { bases: Float64Array; replaced: Uint8Array }[] = [];
  let n = 0;
  while (c.at < buf.length) {
    if (c.at + 5 > buf.length) throw new Error("boxel-replaced file is truncated");
    const mc = buf.readUInt8(c.at);
    const count = buf.readUInt32LE(c.at + 1);
    c.at += 5;
    // A count past the file's own bytes is not one: no array is made for it.
    if (count > buf.length) throw new Error("boxel-replaced file is truncated");
    const codeBases = new Float64Array(count);
    const codeReplaced = new Uint8Array(count);
    let key = 0;
    for (let i = 0; i < count; i++) {
      const gap = readVarint(buf, c);
      if (i > 0 && gap === 0) throw new Error("boxel-replaced file is not sorted");
      key += gap;
      codeBases[i] = key * 8 + mc;
    }
    const bytes = Math.ceil(count / 8);
    if (c.at + bytes > buf.length) throw new Error("boxel-replaced file is truncated");
    for (let i = 0; i < count; i++) codeReplaced[i] = (buf[c.at + (i >> 3)]! >> (i & 7)) & 1;
    c.at += bytes;
    parts.push({ bases: codeBases, replaced: codeReplaced });
    n += count;
  }
  const bases = new Float64Array(n);
  const replaced = new Uint8Array(n);
  let filled = 0;
  for (const part of parts) {
    bases.set(part.bases, filled);
    replaced.set(part.replaced, filled);
    filled += part.bases.length;
  }
  const centres = new Float32Array(n * 3);
  // Each boxel's cell, numbered as they turn up; then the cells by their key, the boxels counted and placed in order.
  const cellOf = new Uint32Array(n);
  const numberOf = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    centreInto(bases[i]!, centres, i * 3);
    const k = cellKey(centres[i * 3]!, centres[i * 3 + 1]!, centres[i * 3 + 2]!);
    let cell = numberOf.get(k);
    if (cell === undefined) numberOf.set(k, (cell = numberOf.size));
    cellOf[i] = cell;
  }
  const distinct = numberOf.size;
  const cellKeys = Uint32Array.from(numberOf.keys()).sort();
  const placeOf = new Uint32Array(distinct);
  for (let j = 0; j < distinct; j++) placeOf[numberOf.get(cellKeys[j]!)!] = j;
  const cellStart = new Uint32Array(distinct + 1);
  for (let i = 0; i < n; i++) {
    const j = placeOf[cellOf[i]!]!;
    cellOf[i] = j;
    cellStart[j + 1] = cellStart[j + 1]! + 1;
  }
  for (let j = 0; j < distinct; j++) cellStart[j + 1] = cellStart[j + 1]! + cellStart[j]!;
  const fill = cellStart.slice(0, distinct);
  const cellOrder = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    const j = cellOf[i]!;
    cellOrder[fill[j]!] = i;
    fill[j] = fill[j]! + 1;
  }
  return { meta, bases, centres, replaced, cellKeys, cellStart, cellOrder };
}

/** A boxel's verdict that does not come from the file: one of his own. */
export interface OwnReplaced {
  at: Vec3;
  replaced: boolean;
}

/**
 * The share of heavy stars replaced at `at`, from the nearest boxels with a verdict (the file's, his own over them)
 * and the tables' share for the place (`prior`), which counts as one neighbour 80 ly away. `exclude`: a boxel whose
 * own verdict is left out (the self-check judges a boxel without it). `witnesses`: how many neighbours spoke. The
 * boxels of the void cross are no witnesses: they replace their stars for where they are, and only they do
 * (shared/heavyStarGap.ts); the callers answer for a boxel in it without asking here.
 */
export function nearReplaced(
  table: ReplacedTable | null,
  at: Vec3,
  prior: number,
  opts: { exclude?: number; own?: ReadonlyMap<number, OwnReplaced> } = {},
): { share: number; witnesses: number } {
  const near: [number, number][] = [];
  const consider = (base: number, x: number, y: number, z: number, replaced: boolean) => {
    const d = Math.hypot(x - at[0], y - at[1], z - at[2]);
    if (d > REPLACED_RADIUS_LY) return;
    const half = 5 * 2 ** (base % 8);
    if (!inInnerGap([x - half, y - half, z - half])) near.push([d, replaced ? 1 : 0]);
  };
  if (table) {
    const ix = Math.floor(at[0] / CELL_LY);
    const iy = Math.floor(at[1] / CELL_LY);
    const iz = Math.floor(at[2] / CELL_LY);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const list = boxelsInCell(table, ((ix + dx + 512) * 1024 + (iy + dy + 512)) * 1024 + (iz + dz + 512));
          for (const i of list) {
            const base = table.bases[i]!;
            if (base === opts.exclude || opts.own?.has(base)) continue;
            const c = i * 3;
            consider(base, table.centres[c]!, table.centres[c + 1]!, table.centres[c + 2]!, table.replaced[i] === 1);
          }
        }
  }
  for (const [base, o] of opts.own ?? []) {
    if (base !== opts.exclude) consider(base, o.at[0], o.at[1], o.at[2], o.replaced);
  }
  near.sort((a, b) => a[0] - b[0]);
  let weight = 0;
  let replaced = 0;
  for (const [d, r] of near.slice(0, REPLACED_NEIGHBOURS)) {
    const w = 1 / Math.max(d, NEAREST_LY);
    weight += w;
    replaced += w * r;
  }
  const prior1 = 1 / PRIOR_AT_LY;
  return {
    share: (replaced + prior1 * prior) / (weight + prior1),
    witnesses: Math.min(near.length, REPLACED_NEIGHBOURS),
  };
}

let cache: { root: string; table: ReplacedTable | null } | null = null;

/** The shipped table, read once; null where the file is missing (the tables alone then, as before). */
export function loadReplacedTable(root: string): ReplacedTable | null {
  if (cache?.root === root) return cache.table;
  const file = path.join(root, "data", "boxel", "boxel-replaced.bin");
  let table: ReplacedTable | null = null;
  try {
    table = existsSync(file) ? parseReplacedTable(readFileSync(file)) : null;
  } catch {
    table = null;
  }
  cache = { root, table };
  return table;
}

const own = new Map<number, OwnReplaced>();
let ownVersion = 0;

/** What his scans showed of a boxel (`base`: its system 0's address): its verdict for its neighbours from now on. */
export function noteOwnReplaced(base: number, at: Vec3, replaced: boolean): void {
  if (own.get(base)?.replaced === replaced) return;
  own.set(base, { at, replaced });
  ownVersion++;
}

export const ownReplaced = (): ReadonlyMap<number, OwnReplaced> => own;
/** Changes whenever a verdict of his does: the star predictions asked before are stale then. */
export const ownReplacedVersion = (): number => ownVersion;

export function clearOwnReplaced(): void {
  own.clear();
  ownVersion++;
}
