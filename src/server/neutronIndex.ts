/**
 * Every neutron star that is its system's main star (plan 8, owner 2026-10-13), for the neutron route planner: 3.5 M of
 * them, built by docs/perf/build_neutrons.py from the Spansh dump, an optional download beside the galaxy index.
 *
 * Laid out by 1,280 ly sector cell (about 320 neutron stars, 5 KB, a cell): the cell table is read once, and a cell's
 * records only when a route comes near it, through a small cache let go with the galaxy map's others. A plan from the
 * bubble to Colonia touches a few hundred cells — a few MB — never the 56 MB file.
 *
 * File: "EDEXONEU", u32 version 1, u32 meta length, meta JSON, u32 cells, 14-byte cells (sector x y z u16, first
 * record u32, count u32), 16-byte records (x y z u16 at 1/32 ly from the cell's corner, scoop u16 — 0 none, else 1 +
 * the scoopable star's distance from arrival in 10 ls —, id64 u64), u32 named, 8-byte (record, string offset)
 * pairs, u8-length UTF-8 strings. A name not stored is the procedural one its address gives.
 */
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import path from "node:path";
import { getProjectRoot } from "./paths.js";
import { loadSectorNames } from "./expedition.js";
import { proceduralSystemName } from "../shared/id64.js";
import { SECTOR_ORIGIN, SECTOR_SIZE_LY } from "../shared/sectorName.js";
import { readCellFile, type FileCell } from "./cellFile.js";
import { countStar, emptyCounts, type StarCounts } from "./neutronDensity.js";
import { handBack, handBackDue } from "./neutronSearchParts.js";
import { checkMagic, ReleaseFile, userGalaxyDir, type DownloadProgress } from "./releaseFile.js";

const MAGIC = "EDEXONEU";
const REC_B = 16;
export const NEUTRONS_FILE = "neutrons.bin";
export const NEUTRONS_REMOTE = "neutrons.bin.gz";
export const NEUTRONS_META_REMOTE = "neutrons.meta.json";
/** Cells kept in memory at once (about 5 KB each): a plan across the galaxy fits. */
const CELL_CACHE = 4096;

export interface NeutronStar {
  /** Record index in the file: stable for a file, used to ask for the name. */
  i: number;
  x: number;
  y: number;
  z: number;
  /** Distance from arrival of the system's own scoopable star (ls), or null when it has none. */
  scoopLs: number | null;
  /**
   * A predicted neutron star (server/predictedNeutrons.ts): how likely it is one, 0-1. Absent: a neutron star someone
   * logged.
   */
  chance?: number;
  /** Not where the ship arrives: the system's star `body` ("B"), this far from it (server/secondNeutrons.ts). */
  second?: { ls: number; body: string };
  /** Known from a plotted route, not from a visit: no scan of it has been sent in (server/newerNeutrons.ts). */
  routeOnly?: boolean;
}

/** Sub-cubes a side in a loaded sector cell (80 ly each). */
const SUB = 16;
const subOf = (d: number) => Math.min(SUB - 1, Math.max(0, Math.floor((d * SUB) / SECTOR_SIZE_LY)));
/** A sector cell's key: 16 bits an axis, -1 (no cell) off the grid. */
const cellKey = (x: number, y: number, z: number) =>
  x < 0 || y < 0 || z < 0 || x > 0xffff || y > 0xffff || z > 0xffff ? -1 : (x * 0x10000 + y) * 0x10000 + z;

/** A sector cell's low corner (ly). */
const cornerOf = (c: FileCell) => ({
  x: SECTOR_ORIGIN.x + c.sx * SECTOR_SIZE_LY,
  y: SECTOR_ORIGIN.y + c.sy * SECTOR_SIZE_LY,
  z: SECTOR_ORIGIN.z + c.sz * SECTOR_SIZE_LY,
});

/** A sector cell's stars, by sub-cube, with the cell's corner. */
interface LoadedCell {
  x: number;
  y: number;
  z: number;
  /** Only the sub-cubes with stars: a sector holds a few hundred, an array of all 4,096 cost 32 KB a cell. */
  buckets: Map<number, NeutronStar[]>;
  /** One bit a sub-cube, set where it has stars (512 bytes): a query skips the empty ones without a lookup. */
  filled: Uint32Array;
}

export class NeutronIndex {
  readonly meta: { neutrons: number; dump?: string; builtAt?: string; named?: number };
  readonly count: number;
  private readonly cells: FileCell[];
  /** Sector cell → its index; the key a number (cells are 16-bit a side), not a string made on every query. */
  private readonly byKey = new Map<number, number>();
  private readonly recAt: number;
  private readonly named: Map<number, number>;
  private readonly str: (off: number) => string;
  private readonly cache = new Map<number, LoadedCell>();
  private counts: StarCounts | null = null;
  private readonly sectorOf: (x: number, y: number, z: number) => string | null;

  constructor(
    private readonly fd: number,
    root: string,
  ) {
    const f = readCellFile<NeutronIndex["meta"]>(fd, MAGIC, "neutron index", REC_B);
    this.meta = f.meta;
    this.cells = f.cells;
    this.count = f.count;
    this.recAt = f.recAt;
    this.named = f.named;
    this.str = f.str;
    f.cells.forEach((c, i) => this.byKey.set(cellKey(c.sx, c.sy, c.sz), i));
    const names = loadSectorNames(root);
    this.sectorOf = (x, y, z) => names.byCell.get(`${x},${y},${z}`)?.name ?? null;
  }

  private cell(c: number): LoadedCell {
    const hit = this.cache.get(c);
    if (hit) return hit;
    const cell = this.cells[c]!;
    const buf = Buffer.alloc(cell.count * REC_B);
    readSync(this.fd, buf, 0, buf.length, this.recAt + cell.first * REC_B);
    const { x: cx, y: cy, z: cz } = cornerOf(cell);
    const out: NeutronStar[] = [];
    for (let k = 0; k < cell.count; k++) {
      const o = k * REC_B;
      const sc = buf.readUInt16LE(o + 6);
      out.push({
        i: cell.first + k,
        x: cx + buf.readUInt16LE(o) / 32,
        y: cy + buf.readUInt16LE(o + 2) / 32,
        z: cz + buf.readUInt16LE(o + 4) / 32,
        scoopLs: sc === 0 ? null : (sc - 1) * 10,
      });
    }
    // Bucketed by sub-cube, so a query reads the stars near it, not the whole sector's (tens of thousands near the core).
    const buckets = new Map<number, NeutronStar[]>();
    for (const n of out) {
      const b = subOf(n.x - cx) * SUB * SUB + subOf(n.y - cy) * SUB + subOf(n.z - cz);
      const list = buckets.get(b);
      if (list) list.push(n);
      else buckets.set(b, [n]);
    }
    const filled = new Uint32Array((SUB * SUB * SUB) / 32);
    for (const b of buckets.keys()) filled[b >>> 5]! |= 1 << (b & 31);
    const loaded = { x: cx, y: cy, z: cz, buckets, filled };
    if (this.cache.size >= CELL_CACHE) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(c, loaded);
    return loaded;
  }

  /** The stars counted in cubes (neutronDensity.ts): the file read through once, then kept with the index (6 MB). */
  async starCounts(signal?: AbortSignal): Promise<StarCounts> {
    if (this.counts) return this.counts;
    const far = SECTOR_SIZE_LY - 1;
    const counts = emptyCounts(this.cells.map(cornerOf).flatMap((c) => [c, { x: c.x + far, y: c.y + far, z: c.z + far }]));
    const buf = Buffer.alloc(REC_B * 0x10000);
    for (const cell of this.cells) {
      const { x: cx, y: cy, z: cz } = cornerOf(cell);
      for (let k = 0; k < cell.count; ) {
        const want = Math.min(buf.length, (cell.count - k) * REC_B);
        const got = Math.floor(readSync(this.fd, buf, 0, want, this.recAt + (cell.first + k) * REC_B) / REC_B);
        if (!got) break;
        for (let o = 0; o < got * REC_B; o += REC_B)
          countStar(counts, { x: cx + buf.readUInt16LE(o) / 32, y: cy + buf.readUInt16LE(o + 2) / 32, z: cz + buf.readUInt16LE(o + 4) / 32 });
        k += got;
      }
      if (handBackDue()) await handBack(signal);
    }
    return (this.counts = counts);
  }

  /** Neutron stars within `r` ly of a point. */
  within(p: { x: number; y: number; z: number }, r: number): NeutronStar[] {
    const out: NeutronStar[] = [];
    const r2 = r * r;
    this.subCubes(p, r, (_x, _y, _z, stars) => {
      for (const n of stars) {
        const dx = n.x - p.x;
        const dy = n.y - p.y;
        const dz = n.z - p.z;
        if (dx * dx + dy * dy + dz * dz <= r2) out.push(n);
      }
    });
    return out;
  }

  /**
   * Every sub-cube with stars in the box round `p` (± `r` a side), with its corner. Where the box covers more
   * sub-cubes than the sector holds (a wide search), the sector's own are walked instead of each place looked up.
   */
  private subCubes(
    p: { x: number; y: number; z: number },
    r: number,
    each: (x0: number, y0: number, z0: number, stars: NeutronStar[]) => void,
  ): void {
    const side = SECTOR_SIZE_LY / SUB;
    const lo = (v: number, o: number) => Math.floor((v - r - o) / SECTOR_SIZE_LY);
    const hi = (v: number, o: number) => Math.floor((v + r - o) / SECTOR_SIZE_LY);
    for (let sx = lo(p.x, SECTOR_ORIGIN.x); sx <= hi(p.x, SECTOR_ORIGIN.x); sx++)
      for (let sy = lo(p.y, SECTOR_ORIGIN.y); sy <= hi(p.y, SECTOR_ORIGIN.y); sy++)
        for (let sz = lo(p.z, SECTOR_ORIGIN.z); sz <= hi(p.z, SECTOR_ORIGIN.z); sz++) {
          const c = this.byKey.get(cellKey(sx, sy, sz));
          if (c == null) continue;
          const cell = this.cell(c);
          const x0 = subOf(p.x - r - cell.x);
          const x1 = subOf(p.x + r - cell.x);
          const y0 = subOf(p.y - r - cell.y);
          const y1 = subOf(p.y + r - cell.y);
          const z0 = subOf(p.z - r - cell.z);
          const z1 = subOf(p.z + r - cell.z);
          if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > cell.buckets.size) {
            for (const [b, stars] of cell.buckets) {
              const bx = Math.floor(b / (SUB * SUB));
              const by = Math.floor(b / SUB) % SUB;
              const bz = b % SUB;
              if (bx < x0 || bx > x1 || by < y0 || by > y1 || bz < z0 || bz > z1) continue;
              each(cell.x + bx * side, cell.y + by * side, cell.z + bz * side, stars);
            }
          } else
            for (let bx = x0; bx <= x1; bx++)
              for (let by = y0; by <= y1; by++)
                for (let bz = z0; bz <= z1; bz++) {
                  const b = bx * SUB * SUB + by * SUB + bz;
                  if (!(cell.filled[b >>> 5]! & (1 << (b & 31)))) continue;
                  each(cell.x + bx * side, cell.y + by * side, cell.z + bz * side, cell.buckets.get(b)!);
                }
        }
  }

  /**
   * Neutron stars within `r` ly of `p` that bring `to` nearer, the most promising first: sub-cubes go by the most
   * distance to `to` they could gain, and one is skipped when that is no more than `floor(near)` (the gain the planner
   * still takes from a star at least `near` ly from `p`: it keeps more of the close ones); the walk stops once
   * `floor(0)` is reached. Near the core a supercharge reaches tens of thousands of neutron stars; the planner wants a
   * few dozen.
   */
  eachToward(
    p: { x: number; y: number; z: number },
    r: number,
    to: { x: number; y: number; z: number },
    visit: (n: NeutronStar, gain: number, d: number) => void,
    floor: (near: number) => number,
  ): void {
    const left = Math.hypot(to.x - p.x, to.y - p.y, to.z - p.z);
    const side = SECTOR_SIZE_LY / SUB;
    // Distance from a point to a box, per axis.
    const gap = (v: number, lo: number) => Math.max(lo - v, 0, v - (lo + side));
    const boxes: { stars: NeutronStar[]; most: number; near: number }[] = [];
    // What a box must beat already, before any star is kept: most of the boxes round a point lie behind or beside it.
    const least = Math.max(0, floor(0));
    this.subCubes(p, r, (x0, y0, z0, stars) => {
      const near = Math.hypot(gap(p.x, x0), gap(p.y, y0), gap(p.z, z0));
      if (near > r) return;
      const most = left - Math.hypot(gap(to.x, x0), gap(to.y, y0), gap(to.z, z0));
      if (most > least) boxes.push({ stars, most, near });
    });
    boxes.sort((a, b) => b.most - a.most);
    const r2 = r * r;
    for (const box of boxes) {
      if (box.most <= floor(0)) return;
      if (box.most <= floor(box.near)) continue;
      for (const n of box.stars) {
        const dx = n.x - p.x;
        const dy = n.y - p.y;
        const dz = n.z - p.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r2) continue;
        const gain = left - Math.hypot(to.x - n.x, to.y - n.y, to.z - n.z);
        if (gain > 0) visit(n, gain, Math.sqrt(d2));
      }
    }
  }

  /** The system's name: stored where its address does not give it, else the procedural one. */
  nameOf(i: number): string {
    const stored = this.named.get(i);
    if (stored != null) return this.str(stored);
    const buf = Buffer.alloc(8);
    readSync(this.fd, buf, 0, 8, this.recAt + i * REC_B + 8);
    return (
      proceduralSystemName(buf.readBigUInt64LE(0), this.sectorOf) ?? `Neutron star ${buf.readBigUInt64LE(0)}`
    );
  }

  /** The system's address (id64), for what is known about it elsewhere (the route's values, plan 1.3.3 R-3). */
  addressOf(i: number): number {
    const buf = Buffer.alloc(8);
    readSync(this.fd, buf, 0, 8, this.recAt + i * REC_B + 8);
    return Number(buf.readBigUInt64LE(0));
  }

  /** The addresses of a sector's stars (by its number on each axis): which newer ones this file has already. */
  sectorIds(x: number, y: number, z: number): Set<bigint> {
    const out = new Set<bigint>();
    const c = this.byKey.get(cellKey(x, y, z));
    if (c == null) return out;
    const cell = this.cells[c]!;
    const buf = Buffer.alloc(cell.count * REC_B);
    readSync(this.fd, buf, 0, buf.length, this.recAt + cell.first * REC_B);
    for (let o = 8; o < buf.length; o += REC_B) out.add(buf.readBigUInt64LE(o));
    return out;
  }

  close(): void {
    this.cache.clear();
    closeSync(this.fd);
  }
}

export function neutronsFilePath(projectRoot = getProjectRoot()): string {
  const own = path.join(userGalaxyDir(), NEUTRONS_FILE);
  if (existsSync(own)) return own;
  return path.join(projectRoot, "data", "galaxy", NEUTRONS_FILE);
}

let cached: { file: string; index: NeutronIndex } | null = null;

export function loadNeutronIndex(root = getProjectRoot()): NeutronIndex | null {
  const file = neutronsFilePath(root);
  if (cached?.file === file) return cached.index;
  if (!existsSync(file)) return null;
  const fd = openSync(file, "r");
  try {
    cached = { file, index: new NeutronIndex(fd, root) };
  } catch (e) {
    closeSync(fd);
    throw e;
  }
  return cached.index;
}

/**
 * A plan holds the index it began with. Closing its file at once (a finished download, the galaxy's idle release) closed
 * it under a running plan (review 2026-11-10 B13), so the old one is closed a while later: a plan takes seconds, and
 * the open file does not stop the new one being renamed into place.
 */
const CLOSE_AFTER_MS = 10 * 60_000;

export function clearNeutronIndex(): void {
  const old = cached?.index;
  cached = null;
  if (old) setTimeout(() => old.close(), CLOSE_AFTER_MS).unref();
}

export interface NeutronsStatus {
  present: boolean;
  neutrons: number | null;
  dump: string | null;
  downloading: DownloadProgress | null;
  error: string | null;
  release: { neutrons: number; dump: string | null; bytes: number } | null;
}

const remote = new ReleaseFile<NonNullable<NeutronsStatus["release"]>>();

export function neutronsStatus(): NeutronsStatus {
  let meta: NeutronIndex["meta"] | null = null;
  try {
    meta = loadNeutronIndex()?.meta ?? null;
  } catch {
    meta = null;
  }
  return {
    present: meta != null,
    neutrons: meta?.neutrons ?? null,
    dump: meta?.dump ?? null,
    downloading: remote.downloading,
    error: remote.error,
    release: remote.offer,
  };
}

export async function probeNeutronsRelease(fetchImpl: typeof fetch = fetch): Promise<void> {
  await remote.ask(
    NEUTRONS_META_REMOTE,
    (j) =>
      typeof j.neutrons === "number" && typeof j.bytes === "number"
        ? { neutrons: j.neutrons, dump: (j.dump as string | undefined) ?? null, bytes: j.bytes }
        : undefined,
    { fetchImpl },
  );
}

export async function downloadNeutrons(onDone: () => void, fetchImpl: typeof fetch = fetch): Promise<void> {
  await remote.download(
    {
      remote: NEUTRONS_REMOTE,
      file: NEUTRONS_FILE,
      gunzip: true,
      check: (part) => checkMagic(part, MAGIC, "the download is not a neutron index"),
      letGo: clearNeutronIndex,
    },
    onDone,
    fetchImpl,
  );
}
