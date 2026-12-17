/**
 * Predicted neutron stars for the route plotter (owner, 2026-11-29: "Route plotter should include predicted neutron
 * stars, but have a separate option for it and the % of how sure EDEXO is that its a neutron star", and "if a route is
 * set it takes Point A and Point B and only predicts between the two"; docs/plan-29112026-predicted-neutrons.md).
 *
 * A system nobody has logged can be told a neutron star from its address alone (shared/stellarClass.ts): its arrival
 * star's birth mass and age path are its first rolls, and its age comes from its boxel's age window — the window the
 * EDDN year's scans of the boxel show, or every window a boxel at its height can have, with how many of them say
 * "dead". Where it is comes from the boxel's placement (shared/stellarPlacement.ts). What the address cannot give is
 * in a small table, `boxel-neutron-facts.bin` (docs/perf/ggg-study-23112026/forge_bxf_build.py, from Spansh's dump
 * and the EDDN year): per mass code d and e boxel, its highest known system number (only systems that exist are
 * predicted), the EDDN path-A arrival-star ages, and the logged numbers among the heavy, calm systems (only unlogged
 * ones are predicted: the logged neutron stars are in neutrons.bin).
 *
 * File: "EDEXOBXF", u32 version 1, u32 meta length, meta JSON, u32 cells, 18-byte cells (sector x y z u16, byte offset
 * u32 from the blocks' start, byte length u32, boxels u32), the blocks. A block: for d then e a varint count, then per
 * boxel a varint place delta (place = z + side × (y + side × x) in the cell, side 16 for d and 8 for e), varint
 * highest number, u8 readings, per reading varint number and varint journal age, varint skipped numbers, per number
 * varint delta.
 */
import { closeSync, createWriteStream, existsSync, fstatSync, mkdirSync, openSync, readSync, rmSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import type { Vec3 } from "../shared/boxelOrder.js";
import { proceduralSystemName } from "../shared/id64.js";
import { SECTOR_ORIGIN, SECTOR_SIZE_LY } from "../shared/sectorName.js";
import { boxelFrame, likelyBoxelKind, predictBoxelPlacement, systemRolls, systemRollsParts } from "../shared/stellarPlacement.js";
import {
  ageReading,
  arrivalStageFromRolls,
  boxelAgeWindowFrom,
  boxelAgeWindows,
  STAR_STAGE_SHARE,
} from "../shared/stellarClass.js";
import { replacedShare } from "../shared/stellarReplaced.js";
import type { NeutronIndex, NeutronStar } from "./neutronIndex.js";
import { getProjectRoot, resolveUserSettingsJsonPath } from "./paths.js";
import { loadSectorNames } from "./expedition.js";
import { loadReplacedTable, nearReplaced, ownReplaced, ownReplacedVersion } from "./boxelReplacedMap.js";
import { catalogueSystemsIn, loadCatalogueTable } from "./boxelCatalogue.js";
import { superchargeReach } from "./neutronRoute.js";
import { GALAXY_INDEX_BASE_URL } from "./galaxyIndexFiles.js";
import { stallGuard } from "./stallGuard.js";
import { errorText } from "./errorText.js";
import { replaceOpenFile } from "./atomicWrite.js";

/** The least chance a predicted neutron star needs to be planned with, unless the drawer says otherwise (owner, 2026-11-29: "80%"). */
export const PREDICTED_MIN_CHANCE = 0.8;

const MAGIC = "EDEXOBXF";
const CELL_B = 18;
export const FACTS_FILE = "boxel-neutron-facts.bin";
/** Cells kept in memory at once: a route across the galaxy touches a few hundred. */
const CELL_CACHE = 2048;
/** As the Boxels table: no prediction past this system number (server/boxelPositions.ts PREDICT_MAX_NUMBER). */
const MAX_NUMBER = 1000;
/** Born with 1.44 solar masses and more (1/256): a dead d star is a neutron star (stellarClass.ts NEUTRON_FROM_MASS). */
const NEUTRON_FROM_MASS = 369;
/**
 * Mass code e: a dead star born under 5 solar masses is a neutron star; from 5 up about one in five or six is a black
 * hole instead (docs/boxel-star-placement-23112026.md §3j: 11 % of the dead, 17 to 20 % at 6). A black hole does not
 * supercharge the drive.
 */
const E_BLACK_HOLE_FROM = 1280;
/**
 * Measured, not the §3j figure: of the mass code e stars born 5 solar masses and up that the EDDN windows call dead,
 * 69.5 % are neutron stars in boxels flown whole (780 stars; docs/perf/ggg-study-23112026/forge_bxf_judge.ts with
 * COMPLETE=0.8); the rest black holes.
 */
const E_NEUTRON_SHARE_HEAVY = 0.7;
/**
 * With no EDDN reading in the boxel the age comes from every window its height allows, and the share of them that
 * say "dead" sorts the stars only a little: in boxels flown whole (systems logged whatever their star), d stars the
 * windows call dead at 50-60 % were neutron stars for 57 %, 60-70 % for 63 %, 70-80 % for 68 %, 80-90 % for 69 %,
 * 90 % and more for 72 % (1,185 stars); e 60-90 % for about 55 %, 90 % and more 70 % (423). So the chance shown is
 * the measured one (forge_bxf_judge.ts COMPLETE=0.8, 2026-11-29). The EDDN-window calls hold as they are (99.9 % at
 * 90 % and more, 3,177 stars).
 */
const HEIGHT_CHANCE: Record<"d" | "e", readonly (readonly [below: number, measured: number])[]> = {
  d: [[0.6, 0.57], [0.7, 0.63], [0.8, 0.68], [0.9, 0.69], [Infinity, 0.72]],
  e: [[0.9, 0.55], [Infinity, 0.7]],
};
/**
 * The most a star's chance can be when its boxel's age comes from the height alone (no EDDN reading narrows it): the
 * top of {@link HEIGHT_CHANCE}, or under half (a call under half keeps its share). Asked for more (the drawer's 80 %
 * by default), such a boxel has no star to give, and is not rolled at all: on the owner's 22,500 ly route 33,970 of
 * the corridor's 36,403 boxels, 2.6 s of a first plan's 5.8 s building predicted stars (1.4.7, plan-1.4.6 §103).
 */
export function heightOnlyMost(code: "d" | "e"): number {
  return Math.max(0.5, ...HEIGHT_CHANCE[code].map(([, measured]) => measured));
}
const HEIGHT_ONLY_MOST = { d: heightOnlyMost("d"), e: heightOnlyMost("e") } as const;

/** One boxel's facts. */
export interface BoxelFact {
  code: "d" | "e";
  base: bigint;
  top: number;
  readings: { n: number; age: number }[];
  skip: ReadonlySet<number>;
}

function readVarint(buf: Buffer, at: { o: number }): number {
  let v = 0;
  let mul = 1;
  for (;;) {
    const b = buf[at.o++]!;
    v += (b & 0x7f) * mul;
    if (b < 0x80) return v;
    mul *= 128;
  }
}

const cellKey = (x: number, y: number, z: number) => (x * 0x10000 + y) * 0x10000 + z;

/** The boxel's system 0 address from its place on its mass code's grid. */
function baseOf(mc: 3 | 4, gx: number, gy: number, gz: number): bigint {
  return BigInt(mc) | (BigInt(gz) << 3n) | (BigInt(gy) << BigInt(17 - mc)) | (BigInt(gx) << BigInt(30 - 2 * mc));
}

export class BoxelFacts {
  readonly meta: Record<string, unknown>;
  private readonly cells = new Map<number, { off: number; len: number }>();
  private readonly blocksAt: number;
  private readonly cache = new Map<number, BoxelFact[]>();

  constructor(private readonly fd: number) {
    const head = Buffer.alloc(16);
    readSync(fd, head, 0, 16, 0);
    if (head.toString("latin1", 0, 8) !== MAGIC) throw new Error("not a boxel facts file");
    if (head.readUInt32LE(8) !== 1) throw new Error(`boxel facts version ${head.readUInt32LE(8)} is not supported`);
    const metaLen = head.readUInt32LE(12);
    const metaBuf = Buffer.alloc(metaLen + 4);
    readSync(fd, metaBuf, 0, metaLen + 4, 16);
    this.meta = JSON.parse(metaBuf.toString("utf8", 0, metaLen)) as Record<string, unknown>;
    const n = metaBuf.readUInt32LE(metaLen);
    const table = Buffer.alloc(n * CELL_B);
    readSync(fd, table, 0, table.length, 16 + metaLen + 4);
    this.blocksAt = 16 + metaLen + 4 + table.length;
    let end = 0;
    for (let c = 0; c < n; c++) {
      const o = c * CELL_B;
      const off = table.readUInt32LE(o + 6);
      const len = table.readUInt32LE(o + 10);
      this.cells.set(cellKey(table.readUInt16LE(o), table.readUInt16LE(o + 2), table.readUInt16LE(o + 4)), { off, len });
      end = Math.max(end, off + len);
    }
    if (this.blocksAt + end > fstatSync(fd).size) throw new Error("boxel facts file is truncated");
  }

  /** The d and e boxels with facts in a sector cell of the 1,280 ly grid. */
  cell(sx: number, sy: number, sz: number): BoxelFact[] {
    const k = cellKey(sx, sy, sz);
    const hit = this.cache.get(k);
    if (hit) return hit;
    const c = this.cells.get(k);
    const out: BoxelFact[] = [];
    if (c) {
      const buf = Buffer.alloc(c.len);
      readSync(this.fd, buf, 0, c.len, this.blocksAt + c.off);
      const at = { o: 0 };
      for (const mc of [3, 4] as const) {
        const side = 128 >> mc;
        const count = readVarint(buf, at);
        let place = 0;
        for (let b = 0; b < count; b++) {
          place += readVarint(buf, at);
          const top = readVarint(buf, at);
          const readings: { n: number; age: number }[] = [];
          const nr = buf[at.o++]!;
          for (let r = 0; r < nr; r++) readings.push({ n: readVarint(buf, at), age: readVarint(buf, at) });
          const ns = readVarint(buf, at);
          const skip = new Set<number>();
          let last = 0;
          for (let s = 0; s < ns; s++) skip.add((last += readVarint(buf, at)));
          const lx = Math.floor(place / (side * side));
          const ly = Math.floor(place / side) % side;
          const lz = place % side;
          out.push({
            code: mc === 3 ? "d" : "e",
            base: baseOf(mc, sx * side + lx, sy * side + ly, sz * side + lz),
            top,
            readings,
            skip,
          });
        }
      }
    }
    if (this.cache.size >= CELL_CACHE) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(k, out);
    return out;
  }

  close(): void {
    this.cache.clear();
    closeSync(this.fd);
  }
}

function userGalaxyDir(): string {
  return path.join(path.dirname(resolveUserSettingsJsonPath()), "galaxy");
}

export function boxelFactsFilePath(projectRoot = getProjectRoot()): string {
  const own = path.join(userGalaxyDir(), FACTS_FILE);
  if (existsSync(own)) return own;
  return path.join(projectRoot, "data", "galaxy", FACTS_FILE);
}

let cached: { file: string; facts: BoxelFacts } | null = null;

/** The facts table, or null when it is not downloaded. */
export function loadBoxelFacts(root = getProjectRoot()): BoxelFacts | null {
  const file = boxelFactsFilePath(root);
  if (cached?.file === file) return cached.facts;
  if (!existsSync(file)) return null;
  const fd = openSync(file, "r");
  try {
    cached = { file, facts: new BoxelFacts(fd) };
  } catch (e) {
    closeSync(fd);
    throw e;
  }
  return cached.facts;
}

export function clearBoxelFacts(): void {
  const old = cached?.facts;
  cached = null;
  boxelCache.clear();
  // A plan may still hold it: closed a while later, as the neutron index is (neutronIndex.ts).
  if (old) setTimeout(() => old.close(), 10 * 60_000).unref();
}

type Pt = { x: number; y: number; z: number };

/** A predicted neutron star: where its boxel's placement puts it, and how likely it is one. */
export interface PredictedNeutron {
  x: number;
  y: number;
  z: number;
  address: bigint;
  /** 0-1: the share of the ages its boxel's windows can give that make it dead, less what replaces such stars. */
  chance: number;
}

export interface PredictOptions {
  /** How far from the way a star can still serve, ly (the supercharged reach). */
  reachLy: number;
  minChance: number;
  /** System addresses found not to be neutron stars (the live route's): left out. */
  notNeutron?: ReadonlySet<string>;
  /** The share of such stars the boxels round a place replace (server/boxelReplacedMap.ts), given the tables' share. */
  replaced?: (centre: Vec3, prior: number, base: number) => number;
  /** A boxel's catalogue stars by system number (server/boxelCatalogue.ts): not rolled, but they steer placement. */
  catalogue?: (base: bigint) => ReadonlyMap<number, Vec3>;
  signal?: AbortSignal;
}

function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const len2 = ab.x * ab.x + ab.y * ab.y + ab.z * ab.z;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y + (p.z - a.z) * ab.z) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * ab.x), p.y - (a.y + t * ab.y), p.z - (a.z + t * ab.z));
}

/** The predicted neutron stars of one boxel at `minChance` and up. */
export function boxelNeutrons(fact: BoxelFact, opts: Omit<PredictOptions, "reachLy" | "signal">): PredictedNeutron[] {
  const frame = boxelFrame(fact.base);
  if (!frame) return [];
  const code = frame.code as "d" | "e";
  const half = frame.cubeLy / 2;
  const centre: Vec3 = [frame.origin[0] + half, frame.origin[1] + half, frame.origin[2] + half];
  const top = Math.min(fact.top, MAX_NUMBER);
  const addressOf = (n: number) => frame.base | (BigInt(n) << frame.shift);
  const readings = fact.readings.flatMap((r) => {
    const read = ageReading(addressOf(r.n), r.age);
    return read ? [read] : [];
  });
  const window = boxelAgeWindowFrom(code, readings);
  const windows = window ? null : boxelAgeWindows(code, centre[1], readings);
  if (!window && !windows) return [];
  const fromScans = window != null || windows!.fromScans;
  if (!fromScans && opts.minChance > HEIGHT_ONLY_MOST[code]) return [];
  const catalogue = opts.catalogue?.(frame.base) ?? new Map<number, Vec3>();
  /*
    What replaces such stars there: every star asked here is heavy (d from 1.44 solar masses, e all), so one share.
    Asked once a candidate turns up: most boxels along a route have none, and the neighbours' look-up was a sixth of
    a first plan's time (plan 1.4.4 §10a).
  */
  let replaced: number | null = null;
  const replacedHere = (): number => {
    if (replaced == null) {
      const prior = replacedShare(code, NEUTRON_FROM_MASS, centre);
      replaced = opts.replaced ? opts.replaced(centre, prior, Number(frame.base)) : prior;
    }
    return replaced;
  };
  const stageRight = STAR_STAGE_SHARE[code]!.base.stage;
  const found: { n: number; chance: number }[] = [];
  /*
    The address as two 32-bit halves, without BigInt in the loop (plan 1.4.4 §10a): mass codes d and e put the system
    number at bit 35 or 32 (boxelFrame's shift), so it lands in the high half only, above the base's own high bits.
  */
  const baseHi = Number(frame.base >> 32n);
  const baseLo = Number(frame.base & 0xffffffffn);
  const numberShift = Number(frame.shift) - 32;
  const notNeutron = opts.notNeutron?.size ? opts.notNeutron : null;
  for (let n = 0; n <= top; n++) {
    if (fact.skip.has(n) || catalogue.has(n)) continue;
    if (notNeutron?.has(String(addressOf(n)))) continue;
    // Four rolls: the star's dice and its age read them too, so the star is told from these without hashing again.
    const v =
      numberShift >= 0 ? systemRollsParts((baseHi | (n << numberShift)) >>> 0, baseLo, 4) : systemRolls(addressOf(n), 4);
    // Calm (path A or old) and heavy: the only ones a boxel's age can make a neutron star.
    if (!(v[1]! % 100 <= 50 || v[2]! % 100 >= 75)) continue;
    const birth = code === "d" ? 230 + (v[0]! % 230) : 460 + (v[0]! % 1100);
    if (code === "d" && birth < NEUTRON_FROM_MASS) continue;
    // The stage does not need the placement (`after` only moves the temperature): asked at 0.
    const star = arrivalStageFromRolls(v, code, 0, window, windows);
    if (!star?.aged || (star.stage !== "neutron" && star.stage !== "collapsed")) continue;
    const neutronShare = code === "e" && birth >= E_BLACK_HOLE_FROM ? E_NEUTRON_SHARE_HEAVY : 1;
    const model = (star.chance ?? 1) * stageRight * (1 - replacedHere()) * neutronShare;
    // From the height alone: what such calls measured (HEIGHT_CHANCE), not the windows' share; under half the windows
    // the call is no better than its share (measured 32 % where it was mapped up), so it keeps it.
    const chance = fromScans || model < 0.5 ? model : HEIGHT_CHANCE[code].find(([below]) => model < below)![1];
    if (chance >= opts.minChance) found.push({ n, chance });
  }
  if (!found.length) return [];
  const kind = likelyBoxelKind(frame.code, top, centre);
  if (!kind) return [];
  const placed = predictBoxelPlacement(frame, found[found.length - 1]!.n, catalogue, kind.kind, new Set(catalogue.keys()));
  if (!placed) return [];
  return found.flatMap(({ n, chance }) => {
    const p = placed.positions.get(n);
    return p ? [{ x: p[0], y: p[1], z: p[2], address: addressOf(n), chance }] : [];
  });
}

/**
 * Each boxel's predicted neutron stars from the last plans, by its address and the least chance asked: a re-plot in
 * flight asks for most of the same boxels again, and should put the next stop on the HUD in a second, not the
 * several a first plan takes. The systems found not to be neutron stars are left out after (they change on the way).
 */
const BOXEL_CACHE = 200_000;
const boxelCache = new Map<string, PredictedNeutron[]>();
/** The own-replaced version the cached chances were worked out with: his scans move them (review R4). */
let boxelCacheOwn = -1;
function cachedBoxel(fact: BoxelFact, opts: Omit<PredictOptions, "reachLy" | "signal">): PredictedNeutron[] {
  const own = ownReplacedVersion();
  if (own !== boxelCacheOwn) {
    boxelCache.clear();
    boxelCacheOwn = own;
  }
  const key = `${fact.base}|${opts.minChance}`;
  let hit = boxelCache.get(key);
  if (!hit) {
    hit = boxelNeutrons(fact, { ...opts, notNeutron: undefined });
    if (boxelCache.size >= BOXEL_CACHE) boxelCache.delete(boxelCache.keys().next().value!);
    boxelCache.set(key, hit);
  }
  return opts.notNeutron?.size ? hit.filter((p) => !opts.notNeutron!.has(String(p.address))) : hit;
}

/** Forget the cached boxels (a new facts table, the replaced map or the catalogue changed; tests). */
export function clearPredictedCache(): void {
  boxelCache.clear();
}

/**
 * The predicted neutron stars within `reachLy` of the legs between `waypoints`, at `minChance` and up. Hands the
 * event loop back as it goes.
 */
export async function predictNeutronsAlong(
  facts: Pick<BoxelFacts, "cell">,
  waypoints: readonly Pt[],
  opts: PredictOptions,
): Promise<PredictedNeutron[]> {
  const out: PredictedNeutron[] = [];
  const seen = new Set<bigint>();
  let since = 0;
  for (let w = 1; w < waypoints.length; w++) {
    const a = waypoints[w - 1]!;
    const b = waypoints[w]!;
    const pad = opts.reachLy + 160;
    const lo = (v: number, o: number) => Math.floor((v - pad - o) / SECTOR_SIZE_LY);
    const hi = (v: number, o: number) => Math.floor((v + pad - o) / SECTOR_SIZE_LY);
    for (let sx = lo(Math.min(a.x, b.x), SECTOR_ORIGIN.x); sx <= hi(Math.max(a.x, b.x), SECTOR_ORIGIN.x); sx++)
      for (let sy = lo(Math.min(a.y, b.y), SECTOR_ORIGIN.y); sy <= hi(Math.max(a.y, b.y), SECTOR_ORIGIN.y); sy++)
        for (let sz = lo(Math.min(a.z, b.z), SECTOR_ORIGIN.z); sz <= hi(Math.max(a.z, b.z), SECTOR_ORIGIN.z); sz++) {
          // A sector cell wholly out of reach of the leg: skipped before its boxels are read.
          const cx = SECTOR_ORIGIN.x + (sx + 0.5) * SECTOR_SIZE_LY;
          const cy = SECTOR_ORIGIN.y + (sy + 0.5) * SECTOR_SIZE_LY;
          const cz = SECTOR_ORIGIN.z + (sz + 0.5) * SECTOR_SIZE_LY;
          if (distToSegment({ x: cx, y: cy, z: cz }, a, b) > opts.reachLy + SECTOR_SIZE_LY * 0.87) continue;
          for (const fact of facts.cell(sx, sy, sz)) {
            // No EDDN reading: from the height alone it cannot reach the chance asked (boxelNeutrons says the same).
            if (!fact.readings.length && opts.minChance > HEIGHT_ONLY_MOST[fact.code]) continue;
            if (seen.has(fact.base)) continue;
            const frame = boxelFrame(fact.base);
            if (!frame) continue;
            const h = frame.cubeLy / 2;
            const centre = { x: frame.origin[0] + h, y: frame.origin[1] + h, z: frame.origin[2] + h };
            if (distToSegment(centre, a, b) > opts.reachLy + h * 1.74) continue;
            seen.add(fact.base);
            for (const p of cachedBoxel(fact, opts)) if (distToSegment(p, a, b) <= opts.reachLy) out.push(p);
            if (++since >= 200) {
              since = 0;
              await new Promise((r) => setImmediate(r));
              opts.signal?.throwIfAborted();
            }
          }
        }
  }
  return out;
}

/** Grid cells an axis (offset so negative coordinates fit): ±50,000 ly in 80 ly cells is ±625. */
const GRID_AXIS = 4096;
/** Fine cells a side of a coarse one: a look-up first skips the empty coarse cells (most of space off a corridor). */
const GRID_COARSE = 8;

/** One fine cell of {@link predictedGrid}: its low corner and its stars. */
interface GridBox<S> {
  x0: number;
  y0: number;
  z0: number;
  stars: S[];
}

/**
 * Stars in `side` ly cells, the cells grouped `GRID_COARSE` a side, both keyed by number (1.4.7, plan-1.4.6 §103):
 * the predicted stars sit in a corridor along the route, and a supercharge's look-up round a point (up to 1,500 ly
 * where neutron stars are few) read every 80 ly cell of its cube by a text key (59,000 at 1,500 ly, 1,000 at a ×4
 * supercharge's 360), nearly all empty, on every step of the search: 8 of a plan's 14 s on the owner's 22,500 ly
 * route (1.4.6, docs/research-13122026/neutron-route.md). Coordinates up to ±160,000 ly. `eachToward` goes as the neutron
 * index's ({@link NeutronIndex.eachToward}): cells by the most distance to `to` they could gain, skipping those
 * that cannot beat `floor(near)` (the visits it skips are ones the planner would turn down).
 */
export function predictedGrid<S extends Pt>(stars: readonly S[], side: number) {
  const ix = (v: number, size: number) => Math.floor(v / size) + GRID_AXIS / 2;
  const keyOf = (x: number, y: number, z: number) => (x * GRID_AXIS + y) * GRID_AXIS + z;
  const fine = new Map<number, GridBox<S>>();
  for (const s of stars) {
    const fx = ix(s.x, side);
    const fy = ix(s.y, side);
    const fz = ix(s.z, side);
    const k = keyOf(fx, fy, fz);
    const box = fine.get(k);
    if (box) box.stars.push(s);
    else {
      const half = GRID_AXIS / 2;
      fine.set(k, { x0: (fx - half) * side, y0: (fy - half) * side, z0: (fz - half) * side, stars: [s] });
    }
  }
  const coarseSide = side * GRID_COARSE;
  const coarse = new Map<number, GridBox<S>[]>();
  for (const box of fine.values()) {
    const k = keyOf(ix(box.x0, coarseSide), ix(box.y0, coarseSide), ix(box.z0, coarseSide));
    const list = coarse.get(k);
    if (list) list.push(box);
    else coarse.set(k, [box]);
  }
  // Distance from a coordinate to a cell's span on that axis.
  const gap = (v: number, lo: number) => Math.max(lo - v, 0, v - (lo + side));
  /** The fine cells with a part within `r` of `p`, with how near that part is. */
  const boxesNear = (p: Pt, r: number, each: (box: GridBox<S>, near: number) => void) => {
    for (let cx = ix(p.x - r, coarseSide); cx <= ix(p.x + r, coarseSide); cx++)
      for (let cy = ix(p.y - r, coarseSide); cy <= ix(p.y + r, coarseSide); cy++)
        for (let cz = ix(p.z - r, coarseSide); cz <= ix(p.z + r, coarseSide); cz++) {
          const list = coarse.get(keyOf(cx, cy, cz));
          if (!list) continue;
          for (const box of list) {
            const near = Math.hypot(gap(p.x, box.x0), gap(p.y, box.y0), gap(p.z, box.z0));
            if (near <= r) each(box, near);
          }
        }
  };
  return {
    /** Every star within `r` ly of `p`, with its distance. */
    within(p: Pt, r: number, each: (s: S, d: number) => void): void {
      const r2 = r * r;
      boxesNear(p, r, (box) => {
        for (const s of box.stars) {
          const d2 = (s.x - p.x) ** 2 + (s.y - p.y) ** 2 + (s.z - p.z) ** 2;
          if (d2 <= r2) each(s, Math.sqrt(d2));
        }
      });
    },
    /** The stars within `r` of `p` that bring `to` nearer by more than `floor(their distance)`, likeliest cells first. */
    eachToward(p: Pt, r: number, to: Pt, visit: (s: S, gain: number, d: number) => void, floor: (near: number) => number): void {
      const left = Math.hypot(to.x - p.x, to.y - p.y, to.z - p.z);
      const least = Math.max(0, floor(0));
      const boxes: { box: GridBox<S>; most: number; near: number }[] = [];
      boxesNear(p, r, (box, near) => {
        const most = left - Math.hypot(gap(to.x, box.x0), gap(to.y, box.y0), gap(to.z, box.z0));
        if (most > least) boxes.push({ box, most, near });
      });
      boxes.sort((a, b) => b.most - a.most);
      const r2 = r * r;
      for (const { box, most, near } of boxes) {
        if (most <= floor(0)) return;
        if (most <= floor(near)) continue;
        for (const s of box.stars) {
          const d2 = (s.x - p.x) ** 2 + (s.y - p.y) ** 2 + (s.z - p.z) ** 2;
          if (d2 > r2) continue;
          const d = Math.sqrt(d2);
          const gain = left - Math.hypot(to.x - s.x, to.y - s.y, to.z - s.z);
          if (gain > 0 && gain > floor(d)) visit(s, gain, d);
        }
      }
    },
  };
}

/** Record numbers of the predicted stars in the planner's index start here (the known ones are far fewer). */
export const PREDICTED_FROM = 1 << 30;
/** A neutron star the planner may use, with its chance when it is a predicted one. */
export type PlannerStar = NeutronStar & { chance?: number };
type PlannerIndex = Pick<NeutronIndex, "within" | "nameOf"> & Partial<Pick<NeutronIndex, "eachToward" | "addressOf">>;

/**
 * The planner's index: the known neutron stars (when the index is downloaded) and the predicted ones, the
 * predicted ones' record numbers from {@link PREDICTED_FROM}. `root`: for the procedural names.
 */
export function withPredicted(
  known: PlannerIndex | null,
  all: readonly PredictedNeutron[],
  root = getProjectRoot(),
): Required<PlannerIndex> & { predicted: number } {
  const SIDE = 80;
  /*
    The surest two in each 40 ly cell: a supercharge's reach high over the plane holds thousands, which add search time
    and nothing a plan can use (the corridor of a 17,000 ly leg: 739,000 down to about a tenth).
  */
  const THIN = 40;
  const PER_CELL = 2;
  const cells = new Map<string, PredictedNeutron[]>();
  for (const p of all) {
    const k = `${Math.floor(p.x / THIN)},${Math.floor(p.y / THIN)},${Math.floor(p.z / THIN)}`;
    const list = cells.get(k);
    if (!list) cells.set(k, [p]);
    else if (list.length < PER_CELL) list.push(p);
    else {
      const worst = list.reduce((w, q, j) => (q.chance < list[w]!.chance ? j : w), 0);
      if (p.chance > list[worst]!.chance) list[worst] = p;
    }
  }
  const predicted = [...cells.values()].flat();
  const stars: PlannerStar[] = predicted.map((p, k) => ({ i: PREDICTED_FROM + k, x: p.x, y: p.y, z: p.z, scoopLs: null, chance: p.chance }));
  const grid = predictedGrid(stars, SIDE);
  const names = loadSectorNames(root);
  const sectorOf = (x: number, y: number, z: number) => names.byCell.get(`${x},${y},${z}`)?.name ?? null;
  return {
    // The planner keeps places for refuel stops while there are any (neutronRoute.ts searchLeg `reserveFuel`).
    predicted: predicted.length,
    within(p, r) {
      const out: NeutronStar[] = known ? known.within(p, r) : [];
      grid.within(p, r, (s) => out.push(s));
      return out;
    },
    eachToward(p, r, to, visit, floor) {
      known?.eachToward?.(p, r, to, visit, floor);
      if (!known?.eachToward && known) {
        const left = Math.hypot(to.x - p.x, to.y - p.y, to.z - p.z);
        for (const n of known.within(p, r)) {
          const gain = left - Math.hypot(to.x - n.x, to.y - n.y, to.z - n.z);
          if (gain > 0) visit(n, gain, Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z));
        }
      }
      grid.eachToward(p, r, to, visit, floor);
    },
    nameOf(i) {
      if (i < PREDICTED_FROM) return known!.nameOf(i);
      const p = predicted[i - PREDICTED_FROM]!;
      return proceduralSystemName(p.address, sectorOf) ?? `System ${p.address}`;
    },
    addressOf(i) {
      if (i < PREDICTED_FROM) return known?.addressOf?.(i) ?? 0;
      return Number(predicted[i - PREDICTED_FROM]!.address);
    },
  };
}

/**
 * The index a plan goes by: the known neutron stars, and with `predicted` the predicted ones along the legs between
 * `waypoints` too (as far as a supercharge from a lighter tank reaches off the way). `predicted: 0` and `facts:
 * false` when the facts table is not downloaded: the plan goes on with the known ones. Null: neither is at hand.
 */
export async function plannerIndex(
  known: PlannerIndex | null,
  waypoints: readonly Pt[],
  opts: {
    rangeLy: number;
    boost: number;
    predicted: { minChance: number } | null;
    notNeutron?: Iterable<string>;
    root?: string;
    signal?: AbortSignal;
  },
): Promise<{ index: PlannerIndex; predicted: number; facts: boolean } | null> {
  if (!opts.predicted) return known ? { index: known, predicted: 0, facts: false } : null;
  const root = opts.root ?? getProjectRoot();
  const facts = loadBoxelFacts(root);
  if (!facts) return known ? { index: known, predicted: 0, facts: false } : null;
  const found = await predictNeutronsAlong(facts, waypoints, {
    // A part tank reaches further than the full one (neutronRoute.ts rangeByFuel): room for it.
    reachLy: superchargeReach(opts.rangeLy * 1.25, opts.boost),
    minChance: opts.predicted.minChance,
    notNeutron: new Set(opts.notNeutron ?? []),
    replaced: (centre, prior) => nearReplaced(loadReplacedTable(root), centre, prior, { own: ownReplaced() }).share,
    catalogue: (base) => {
      const t = loadCatalogueTable(root);
      return t ? catalogueSystemsIn(t, base) : new Map();
    },
    signal: opts.signal,
  });
  return { index: withPredicted(known, found, root), predicted: found.length, facts: true };
}

export const FACTS_REMOTE = "boxel-neutron-facts.bin.gz";

export interface BoxelFactsStatus {
  present: boolean;
  /** Boxels of mass codes d and e in the table, when present. */
  boxels: number | null;
  builtAt: string | null;
  downloading: { done: number; total: number | null } | null;
  error: string | null;
}

let factsDownloading: BoxelFactsStatus["downloading"] = null;
let factsError: string | null = null;

export function boxelFactsStatus(root = getProjectRoot()): BoxelFactsStatus {
  let meta: Record<string, unknown> | null = null;
  try {
    meta = loadBoxelFacts(root)?.meta ?? null;
  } catch {
    meta = null;
  }
  const count = (k: string) => Number((meta?.[k] as { boxels?: number } | undefined)?.boxels ?? 0);
  return {
    present: meta != null,
    boxels: meta ? count("massCoded") + count("massCodee") : null,
    builtAt: typeof meta?.builtAt === "string" ? meta.builtAt : null,
    downloading: factsDownloading,
    error: factsError,
  };
}

/** The facts table from the galaxy-index release, beside neutrons.bin (as neutronIndex.ts downloads that). */
export async function downloadBoxelFacts(onDone: () => void, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (factsDownloading) return;
  factsError = null;
  const dir = userGalaxyDir();
  const part = path.join(dir, `${FACTS_FILE}.part`);
  try {
    mkdirSync(dir, { recursive: true });
    factsDownloading = { done: 0, total: null };
    const guard = stallGuard(FACTS_REMOTE);
    const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${FACTS_REMOTE}`, { redirect: "follow", signal: guard.signal });
    if (!r.ok || !r.body) throw new Error(`${FACTS_REMOTE}: HTTP ${r.status}`);
    const total = Number(r.headers.get("content-length"));
    factsDownloading = { done: 0, total: Number.isFinite(total) && total > 0 ? total : null };
    const body = Readable.fromWeb(r.body as import("node:stream/web").ReadableStream<Uint8Array>);
    body.on("data", (chunk: Buffer) => {
      guard.touch();
      if (factsDownloading) factsDownloading = { ...factsDownloading, done: factsDownloading.done + chunk.length };
    });
    await pipeline(body, createGunzip(), createWriteStream(part), { signal: guard.signal }).finally(guard.done);
    const head = Buffer.alloc(8);
    const pfd = openSync(part, "r");
    readSync(pfd, head, 0, 8, 0);
    closeSync(pfd);
    if (head.toString("latin1") !== MAGIC) throw new Error("the download is not a boxel facts table");
    clearBoxelFacts();
    replaceOpenFile(part, path.join(dir, FACTS_FILE));
    factsDownloading = null;
    onDone();
  } catch (e) {
    factsDownloading = null;
    factsError = errorText(e);
    rmSync(part, { force: true });
  }
}
