/**
 * The galaxy index's systems of a few boxels, read from the files without holding the index (1.4.4 plan §1a, target
 * 1b). The Boxels table needs, per saved boxel, the systems the index knows (their species, tiers, body count) and
 * their star and body traits; loading the whole index for that held ~490 MB in the server (bio-index.bin 251 MB read
 * whole, its tile arrays, system-traits.bin.gz unpacked) while Boxels was open. Here: one pass over the record table
 * (species counts), one over the name run (which names belong to the boxels asked), then reads of those records only,
 * and one streamed pass over the traits — a few MB held, and the answer kept until the files change.
 *
 * When the index is already held (the galaxy map is open) {@link heldIndexReader} answers from it: the same systems.
 * The file format is bioIndex.ts's (scripts/build-bio-index.ts) and galaxyTraits.ts's.
 */
import { closeSync, createReadStream, existsSync, openSync, readSync, statSync } from "node:fs";
import { createGunzip } from "node:zlib";
import { parseBoxel } from "../shared/boxel.js";
import type { BioIndexSystem } from "./bioIndex.js";
import { sectorOrdinals } from "./galaxyFind.js";
import type { TileIndex } from "./galaxyTiles.js";
import { TRAITS_MAGIC, type SystemTraits } from "./galaxyTraits.js";
import { boxelIndexCacheFile, buildBoxelIndexCache, readFromBoxelIndexCache } from "./boxelIndexCache.js";

const MAGIC = "EDEXOBIO";
const RECORD = 25;
const CHUNK = 4 << 20;

/** A system's star and body traits, as system-traits.bin.gz holds them (galaxyTraits.ts). */
export interface TraitBits {
  main: number;
  stars: number;
  bodies: number;
}

export interface IndexedSystem {
  sys: BioIndexSystem;
  traits: TraitBits | null;
}

/** The index's systems of one boxel, by system number. */
export interface BoxelIndexReader {
  known(prefix: string): ReadonlyMap<number, IndexedSystem>;
}

/** From an index already in memory: the sector's systems whose name is the boxel's (what the table did before). */
export function heldIndexReader(t: TileIndex, traits: SystemTraits | null): BoxelIndexReader {
  return {
    known(prefix) {
      const out = new Map<number, IndexedSystem>();
      const b = parseBoxel(`${prefix}0`);
      if (!b) return out;
      for (const i of sectorOrdinals(t, b.sector)) {
        const n = numberIn(t.index.nameOf(i), prefix);
        if (n == null) continue;
        const ok = traits && i < traits.count;
        out.set(n, {
          sys: t.index.systemAt(i),
          traits: ok ? { main: traits.main[i]!, stars: traits.stars[i]!, bodies: traits.bodies[i]! } : null,
        });
      }
      return out;
    },
  };
}

/** The boxel number in `name`, case aside, or null when the name is not one of the boxel's (shared/boxel.ts). */
function numberIn(name: string, prefix: string): number | null {
  if (name.length <= prefix.length || name.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) return null;
  const rest = name.slice(prefix.length);
  return /^\d+$/.test(rest) ? Number(rest) : null;
}

const yieldNow = () => new Promise<void>((r) => setImmediate(r));

function readAt(fd: number, at: number, len: number): Buffer {
  const b = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const n = readSync(fd, b, got, len - got, at + got);
    if (n <= 0) break;
    got += n;
  }
  return got === len ? b : b.subarray(0, got);
}

interface Found {
  prefix: string;
  n: number;
  ord: number;
  name: string;
}

/**
 * Reads the boxels' systems (by prefix, as saved: "Eol Prou AB-C d1-") from `indexFile` and `traitsFile`. Null when
 * the index file is missing or unreadable. Traits only when their count is the index's (galaxyTraits.ts says why).
 */
export async function readBoxelSlices(
  prefixes: readonly string[],
  indexFile: string,
  traitsFile: string | null,
  /** Bytes read at a time (tests make it small to cross records and names between reads). */
  chunkBytes = CHUNK,
): Promise<Map<string, Map<number, IndexedSystem>> | null> {
  if (!existsSync(indexFile)) return null;
  const out = new Map<string, Map<number, IndexedSystem>>();
  for (const p of prefixes) out.set(p.toLowerCase(), new Map());
  if (!prefixes.length) return out;
  let fd: number;
  try {
    fd = openSync(indexFile, "r");
  } catch {
    return null;
  }
  try {
    const head = readAt(fd, 0, 20);
    if (head.length < 20 || head.toString("ascii", 0, 8) !== MAGIC) return null;
    const count = head.readUInt32LE(12);
    const jsonLen = head.readUInt32LE(16);
    const species = (JSON.parse(readAt(fd, 20, jsonLen).toString("utf8")) as { species: string[] }).species;
    const tableAt = 20 + jsonLen;

    // Species counts (byte 21 of each record): where each system's run starts, and where the names begin.
    const counts = new Uint8Array(count);
    const per = Math.max(1, Math.floor(chunkBytes / RECORD));
    let total = 0;
    for (let i = 0; i < count; i += per) {
      const k = Math.min(per, count - i);
      const b = readAt(fd, tableAt + i * RECORD, k * RECORD);
      for (let j = 0; j < k; j++) {
        const c = b[j * RECORD + 21]!;
        counts[i + j] = c;
        total += c;
      }
      await yieldNow();
    }
    const runsAt = tableAt + count * RECORD;
    const namesAt = runsAt + total;

    // The name run: u8 length + UTF-8, one per system. Only names starting with one of the prefixes are decoded.
    const wanted = prefixes.map((p) => ({ p, low: Buffer.from(p.toLowerCase(), "utf8") }));
    const byFirst = new Map<number, typeof wanted>();
    for (const w of wanted) {
      const f = w.low[0]!;
      for (const key of [f, f >= 97 && f <= 122 ? f - 32 : f]) {
        const list = byFirst.get(key) ?? [];
        if (!list.includes(w)) list.push(w);
        byFirst.set(key, list);
      }
    }
    const found: Found[] = [];
    const size = statSync(indexFile).size;
    let at = namesAt;
    let ord = 0;
    let carry: Buffer = Buffer.alloc(0);
    while (ord < count && at < size) {
      const chunk = readAt(fd, at, Math.min(chunkBytes, size - at));
      at += chunk.length;
      const b: Buffer = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      let p = 0;
      while (ord < count && p < b.length) {
        const len = b[p]!;
        if (p + 1 + len > b.length) break;
        const list = len ? byFirst.get(b[p + 1]!) : undefined;
        if (list) {
          for (const w of list) {
            const pl = w.low.length;
            if (len <= pl) continue;
            let same = true;
            for (let q = 0; q < pl; q++) {
              const c = b[p + 1 + q]!;
              const lower = c >= 65 && c <= 90 ? c + 32 : c;
              if (lower !== w.low[q]) {
                same = false;
                break;
              }
            }
            if (!same) continue;
            const name = b.toString("utf8", p + 1, p + 1 + len);
            const n = numberIn(name, w.p);
            if (n != null) found.push({ prefix: w.p.toLowerCase(), n, ord, name });
          }
        }
        p += 1 + len;
        ord++;
      }
      carry = b.subarray(p);
      await yieldNow();
    }

    // Their records and species runs.
    found.sort((x, y) => x.ord - y.ord);
    const runStart = new Map<number, number>();
    let sum = 0;
    let next = 0;
    for (let i = 0; i < count && next < found.length; i++) {
      while (next < found.length && found[next]!.ord === i) runStart.set(found[next++]!.ord, sum);
      sum += counts[i]!;
    }
    const traits = traitsFile ? await readTraits(traitsFile, count, found.map((f) => f.ord)) : null;
    for (const f of found) {
      const r = readAt(fd, tableAt + f.ord * RECORD, RECORD);
      const run = readAt(fd, runsAt + runStart.get(f.ord)!, counts[f.ord]!);
      const sp: string[] = [];
      for (const s of run) {
        const name = species[s];
        if (name) sp.push(name);
      }
      out.get(f.prefix)!.set(f.n, {
        sys: {
          id64: r.readBigUInt64LE(0),
          name: f.name,
          x: r.readFloatLE(8),
          y: r.readFloatLE(12),
          z: r.readFloatLE(16),
          regionId: r[20]!,
          tiers: r[22]!,
          bodyCount: r.readUInt16LE(23),
          species: sp,
        },
        traits: traits?.get(f.ord) ?? null,
      });
    }
    return out;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

/** The traits of `ords` from system-traits.bin.gz, streamed; null when missing, unreadable or of another index. */
async function readTraits(file: string, indexCount: number, ords: readonly number[]): Promise<Map<number, TraitBits> | null> {
  if (!existsSync(file) || !ords.length) return ords.length ? null : new Map();
  const sorted = [...new Set(ords)].sort((a, b) => a - b);
  const out = new Map<number, TraitBits>(sorted.map((o) => [o, { main: 0, stars: 0, bodies: 0 }]));
  // Byte positions wanted, in order: main at 12 + i, stars at starsAt + 4i (4 bytes), bodies after all stars.
  let count = -1;
  let starsAt = 0;
  let pos = 0;
  const head: number[] = [];
  const want: { at: number; ord: number; field: "main" | "stars" | "bodies"; byte: number }[] = [];
  let w = 0;
  try {
    const stream = createReadStream(file).pipe(createGunzip());
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      let i = 0;
      while (count < 0 && i < chunk.length) {
        head.push(chunk[i++]!);
        pos++;
        if (head.length === 12) {
          if (Buffer.from(head.slice(0, 8)).toString("ascii") !== TRAITS_MAGIC) return null;
          count = Buffer.from(head).readUInt32LE(8);
          if (count !== indexCount) return null;
          const pad = (12 + count) % 4 ? 4 - ((12 + count) % 4) : 0;
          starsAt = 12 + count + pad;
          for (const o of sorted) want.push({ at: 12 + o, ord: o, field: "main", byte: 0 });
          for (const o of sorted) for (let k = 0; k < 4; k++) want.push({ at: starsAt + o * 4 + k, ord: o, field: "stars", byte: k });
          for (const o of sorted)
            for (let k = 0; k < 4; k++) want.push({ at: starsAt + count * 4 + o * 4 + k, ord: o, field: "bodies", byte: k });
        }
      }
      const end = pos + (chunk.length - i);
      while (w < want.length && want[w]!.at < end) {
        const x = want[w++]!;
        const v = chunk[i + (x.at - pos)]!;
        const t = out.get(x.ord)!;
        if (x.field === "main") t.main = v;
        else t[x.field] = (t[x.field] + v * 2 ** (8 * x.byte)) >>> 0;
      }
      pos = end;
      if (count >= 0 && w >= want.length) {
        stream.destroy();
        break;
      }
    }
  } catch {
    return null;
  }
  return count >= 0 && w >= want.length ? out : null;
}

let cache: { key: string; slices: Map<string, Map<number, IndexedSystem>> } | null = null;
let pending: Promise<unknown> | null = null;

function filesKey(indexFile: string, traitsFile: string | null): string {
  const s = (f: string | null) => {
    if (!f || !existsSync(f)) return "-";
    const st = statSync(f);
    return `${st.size}:${st.mtimeMs}`;
  };
  return `${indexFile}|${s(indexFile)}|${s(traitsFile)}`;
}

/**
 * A reader for these boxels from the files, reading only the prefixes not read since the files last changed; null
 * when there is no index file. One read at a time: a second caller waits for the first.
 */
export async function boxelIndexReader(
  prefixes: readonly string[],
  indexFile: string,
  traitsFile: string | null,
): Promise<BoxelIndexReader | null> {
  while (pending) await pending.catch(() => undefined);
  if (!existsSync(indexFile)) return null;
  const key = filesKey(indexFile, traitsFile);
  if (!cache || cache.key !== key) cache = { key, slices: new Map() };
  const missing = [...new Set(prefixes.map((p) => p.toLowerCase()))].filter((p) => !cache!.slices.has(p));
  if (missing.length) {
    const asked = prefixes.filter((p) => missing.includes(p.toLowerCase()));
    // The index kept on disk answers in a few reads (boxelIndexCache.ts); without it, the passes, and it is built.
    const cacheFile = boxelIndexCacheFile(indexFile, traitsFile);
    const fromCache = cacheFile && existsSync(cacheFile) ? readFromBoxelIndexCache(cacheFile, asked, indexFile) : null;
    const job = fromCache ? Promise.resolve(fromCache) : readBoxelSlices(asked, indexFile, traitsFile);
    if (!fromCache && cacheFile) buildCacheSoon(indexFile, traitsFile, cacheFile);
    pending = job;
    try {
      const got = await job;
      if (!got) return null;
      for (const [p, m] of got) cache.slices.set(p, m);
    } finally {
      pending = null;
    }
  }
  const slices = cache.slices;
  return { known: (prefix) => slices.get(prefix.toLowerCase()) ?? new Map() };
}

/** The cache file being built, so a build runs once per pair of files (boxelIndexCache.ts). */
let building: string | null = null;

/** Builds the on-disk index after this answer, once; a failure only leaves the passes in use. */
function buildCacheSoon(indexFile: string, traitsFile: string | null, cacheFile: string): void {
  if (building === cacheFile || !cacheBuilds) return;
  building = cacheFile;
  setImmediate(() => {
    void buildBoxelIndexCache(indexFile, traitsFile, cacheFile)
      .catch(() => false)
      .finally(() => {
        if (building === cacheFile) building = null;
      });
  });
}

/** Builds the on-disk index for these files when there is none yet (the warm-up after boot, boxelWarmup.ts). */
export function ensureBoxelIndexCache(indexFile: string, traitsFile: string | null): void {
  const cacheFile = boxelIndexCacheFile(indexFile, traitsFile);
  if (cacheFile && !existsSync(cacheFile)) buildCacheSoon(indexFile, traitsFile, cacheFile);
}

let cacheBuilds = true;
/** Tests that time or count the passes turn the background build off. */
export function setBoxelIndexCacheBuilds(on: boolean): void {
  cacheBuilds = on;
}

/** Forget what was read (tests; a new index download). */
export function clearBoxelIndexSlices(): void {
  cache = null;
}
