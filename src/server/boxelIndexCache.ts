/*
  The Boxels table's systems from an index kept on disk (1.4.4 "Boxels first open", owner 2026-12-03).

  boxelIndexSlice.ts reads a boxel's systems straight from bio-index.bin and system-traits.bin.gz without holding the
  index: a pass over all 5.4 M records for their species counts, one over all the names, then the matches, and one
  streamed pass over the traits — ~0.25 s + ~0.15 s for every boxel not read since the files changed, the bulk of the
  table's first open. This file is what those passes find, written once per index and traits file:
  - per system: where its species run starts, where its name starts, and its traits (main star, stars, bodies);
  - a hash table from a boxel prefix (a name less its trailing digits, lowercased) to the systems with that prefix.
  A lookup hashes the prefix, reads that bucket's systems, checks each name exactly as the slice reader does, then
  reads its record, species run and traits: a few small reads per system, no pass over anything. Same answers as
  readBoxelSlices (tests/boxelIndexCache.test.ts compares both).

  Built in the background after a table answered from the passes (boxelIndexSlice.ts), in slices so the server keeps
  answering; kept in the galaxy map-cache folder, named by the two files' size and time, older builds deleted.
*/
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync } from "node:fs";
import { open, readFile, rename, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { gunzip } from "node:zlib";
import { promisify } from "node:util";
import type { BioIndexSystem } from "./bioIndex.js";
import { parseSystemTraits } from "./galaxyTraits.js";
import { mapCacheDir } from "./galaxyMapCache.js";
import type { IndexedSystem } from "./boxelIndexSlice.js";

const MAGIC = "EDXBXI01";
/** bio-index.bin: its magic, and the bytes of one system's record (bioIndex.ts). */
export const INDEX_MAGIC = "EDEXOBIO";
export const RECORD = 25;
const HEAD = 32;
const BUCKET_BITS = 20;
const BUCKETS = 1 << BUCKET_BITS;
const NONE = 0xffffffff;
/** Bumped when the layout changes, so an old build is never read. */
const LAYOUT = 1;
export const CHUNK = 4 << 20;
const gunzipAsync = promisify(gunzip);

/** FNV-1a over bytes `b[from, to)`, ASCII letters lowercased (the slice reader compares names that way). */
function prefixHash(b: Uint8Array, from: number, to: number): number {
  let h = 0x811c9dc5;
  for (let i = from; i < to; i++) {
    let c = b[i]!;
    if (c >= 65 && c <= 90) c += 32;
    h = Math.imul(h ^ c, 0x01000193);
  }
  return h >>> 0;
}

/** The boxel number in `name`, case aside, or null when the name is not one of the boxel's (shared/boxel.ts). */
export function numberIn(name: string, prefix: string): number | null {
  if (name.length <= prefix.length || name.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) return null;
  const rest = name.slice(prefix.length);
  return /^\d+$/.test(rest) ? Number(rest) : null;
}

/** A system from its record in bio-index.bin and the species its run names. */
export function systemFromRecord(r: Buffer, name: string, run: Uint8Array, species: readonly string[]): BioIndexSystem {
  const sp: string[] = [];
  for (const s of run) {
    const nm = species[s];
    if (nm) sp.push(nm);
  }
  return {
    id64: r.readBigUInt64LE(0),
    name,
    x: r.readFloatLE(8),
    y: r.readFloatLE(12),
    z: r.readFloatLE(16),
    regionId: r[20]!,
    tiers: r[22]!,
    bodyCount: r.readUInt16LE(23),
    species: sp,
  };
}

/** A file's size and time, "-" without one: another file under the same name reads otherwise. */
export function fileStamp(f: string | null): string {
  if (!f || !existsSync(f)) return "-";
  const st = statSync(f);
  return `${st.size}:${st.mtimeMs}`;
}

/** The cache file for this index and traits file (named by their size and time); null without an index file. */
export function boxelIndexCacheFile(indexFile: string, traitsFile: string | null): string | null {
  if (!existsSync(indexFile)) return null;
  const key = createHash("sha1")
    .update(`${LAYOUT}|${indexFile}|${fileStamp(indexFile)}|${traitsFile ?? ""}|${fileStamp(traitsFile)}`)
    .digest("hex")
    .slice(0, 16);
  return path.join(mapCacheDir(), `boxel-index-${key}.bin`);
}

export const yieldNow = () => new Promise<void>((r) => setImmediate(r));

export function readAt(fd: number, at: number, len: number): Buffer {
  const b = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const n = readSync(fd, b, got, len - got, at + got);
    if (n <= 0) break;
    got += n;
  }
  return got === len ? b : b.subarray(0, got);
}

/**
 * Builds the cache file for `indexFile` (and `traitsFile` when its count is the index's) at `outFile`. Resolves false
 * when the index cannot be read; never throws. Holds ~120 MB while it runs, nothing after.
 */
export async function buildBoxelIndexCache(
  indexFile: string,
  traitsFile: string | null,
  outFile: string,
  /** Bytes read at a time (tests make it small to cross records and names between reads). */
  chunkBytes = CHUNK,
): Promise<boolean> {
  // The files' stamp as the build starts: checked again before the copy is put in place.
  const startKey = boxelIndexCacheFile(indexFile, traitsFile);
  let fd: number;
  try {
    fd = openSync(indexFile, "r");
  } catch {
    return false;
  }
  let count: number;
  let jsonLen: number;
  let total = 0;
  let runStart: Uint32Array;
  let nameOff: Uint32Array;
  let bucketOf: Uint32Array;
  try {
    const head = readAt(fd, 0, 20);
    if (head.length < 20 || head.toString("ascii", 0, 8) !== INDEX_MAGIC) return false;
    count = head.readUInt32LE(12);
    jsonLen = head.readUInt32LE(16);
    const tableAt = 20 + jsonLen;
    runStart = new Uint32Array(count);
    const per = Math.max(1, Math.floor(chunkBytes / RECORD));
    for (let i = 0; i < count; i += per) {
      const k = Math.min(per, count - i);
      const b = readAt(fd, tableAt + i * RECORD, k * RECORD);
      for (let j = 0; j < k; j++) {
        runStart[i + j] = total;
        total += b[j * RECORD + 21]!;
      }
      await yieldNow();
    }
    const namesAt = tableAt + count * RECORD + total;
    const size = statSync(indexFile).size;
    nameOff = new Uint32Array(count);
    bucketOf = new Uint32Array(count).fill(NONE);
    let at = namesAt;
    let ord = 0;
    let carry: Buffer = Buffer.alloc(0);
    while (ord < count && at < size) {
      const chunk = readAt(fd, at, Math.min(chunkBytes, size - at));
      const base = at - carry.length;
      at += chunk.length;
      const b: Buffer = carry.length ? Buffer.concat([carry, chunk]) : chunk;
      let p = 0;
      while (ord < count && p < b.length) {
        const len = b[p]!;
        if (p + 1 + len > b.length) break;
        nameOff[ord] = base + p - namesAt;
        // The prefix is the name less its trailing digits; a name without any is no boxel's system.
        let end = p + 1 + len;
        while (end > p + 1 && b[end - 1]! >= 48 && b[end - 1]! <= 57) end--;
        if (end < p + 1 + len && end > p + 1) bucketOf[ord] = prefixHash(b, p + 1, end) & (BUCKETS - 1);
        p += 1 + len;
        ord++;
      }
      carry = b.subarray(p);
      await yieldNow();
    }
    if (ord < count) return false;
  } catch {
    return false;
  } finally {
    closeSync(fd);
  }

  // Counting sort by bucket: each bucket's systems in index order, as the slice reader meets them.
  const bucketStart = new Uint32Array(BUCKETS + 1);
  for (let i = 0; i < count; i++) if (bucketOf[i] !== NONE) bucketStart[bucketOf[i]! + 1]!++;
  for (let h = 0; h < BUCKETS; h++) bucketStart[h + 1]! += bucketStart[h]!;
  const ords = new Uint32Array(bucketStart[BUCKETS]!);
  const fill = bucketStart.slice(0, BUCKETS);
  for (let i = 0; i < count; i++) {
    const h = bucketOf[i]!;
    if (h !== NONE) ords[fill[h]!++] = i;
  }
  await yieldNow();

  // Traits only when they are numbered by this index (galaxyTraits.ts says why).
  let traits: ReturnType<typeof parseSystemTraits> | null = null;
  if (traitsFile && existsSync(traitsFile)) {
    try {
      const t = parseSystemTraits(await gunzipAsync(await readFile(traitsFile)));
      if (t.count === count) traits = t;
    } catch {
      traits = null;
    }
  }

  const header = Buffer.alloc(HEAD);
  header.write(MAGIC, 0, "ascii");
  header.writeUInt32LE(count, 8);
  header.writeUInt32LE(jsonLen, 12);
  header.writeUInt32LE(total, 16);
  header.writeUInt32LE(BUCKET_BITS, 20);
  header.writeUInt32LE(traits ? 1 : 0, 24);
  header.writeUInt32LE(ords.length, 28);
  const view = (a: Uint32Array | Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  const parts: Buffer[] = [header, view(runStart), view(nameOff), view(bucketStart), view(ords)];
  if (traits) {
    const pad = count % 4 ? 4 - (count % 4) : 0;
    parts.push(view(traits.main), Buffer.alloc(pad), view(traits.stars), view(traits.bodies));
  }
  const tmp = `${outFile}.tmp-${process.pid}`;
  try {
    mkdirSync(path.dirname(outFile), { recursive: true });
    const fh = await open(tmp, "w");
    try {
      for (const part of parts) await fh.write(part);
    } finally {
      await fh.close();
    }
    // The index or traits file changed while this was built (a download): this copy is already old. Drop it and
    // touch nothing else: the build for the new files may be running beside it (review R8).
    if (boxelIndexCacheFile(indexFile, traitsFile) !== startKey) {
      await rm(tmp, { force: true }).catch(() => undefined);
      return false;
    }
    await rename(tmp, outFile);
    const dir = path.dirname(outFile);
    for (const name of readdirSync(dir)) {
      // Older copies go; another build's unfinished .tmp file stays.
      if (name.startsWith("boxel-index-") && name !== path.basename(outFile) && !name.includes(".tmp-")) rmSync(path.join(dir, name), { force: true });
    }
    return true;
  } catch {
    await rm(tmp, { force: true }).catch(() => undefined);
    return false;
  }
}

/**
 * The boxels' systems (by prefix, as saved) from `cacheFile`, the same map readBoxelSlices gives; null when the cache
 * does not fit `indexFile` or either file cannot be read (the caller then reads the passes).
 */
export function readFromBoxelIndexCache(
  cacheFile: string,
  prefixes: readonly string[],
  indexFile: string,
): Map<string, Map<number, IndexedSystem>> | null {
  let cfd = -1;
  let ifd = -1;
  try {
    cfd = openSync(cacheFile, "r");
    ifd = openSync(indexFile, "r");
    const h = readAt(cfd, 0, HEAD);
    const ih = readAt(ifd, 0, 20);
    if (h.length < HEAD || h.toString("ascii", 0, 8) !== MAGIC) return null;
    if (ih.length < 20 || ih.toString("ascii", 0, 8) !== INDEX_MAGIC) return null;
    const count = h.readUInt32LE(8);
    const jsonLen = h.readUInt32LE(12);
    const total = h.readUInt32LE(16);
    const bits = h.readUInt32LE(20);
    const hasTraits = h.readUInt32LE(24) === 1;
    const indexed = h.readUInt32LE(28);
    if (count !== ih.readUInt32LE(12) || jsonLen !== ih.readUInt32LE(16) || bits !== BUCKET_BITS) return null;
    const species = (JSON.parse(readAt(ifd, 20, jsonLen).toString("utf8")) as { species: string[] }).species;
    const tableAt = 20 + jsonLen;
    const runsAt = tableAt + count * RECORD;
    const namesAt = runsAt + total;
    const runStartAt = HEAD;
    const nameOffAt = runStartAt + count * 4;
    const bucketAt = nameOffAt + count * 4;
    const ordsAt = bucketAt + (BUCKETS + 1) * 4;
    const mainAt = ordsAt + indexed * 4;
    const starsAt = mainAt + count + (count % 4 ? 4 - (count % 4) : 0);
    const bodiesAt = starsAt + count * 4;
    const u32 = (fd: number, at: number) => readAt(fd, at, 4).readUInt32LE(0);

    const out = new Map<string, Map<number, IndexedSystem>>();
    for (const p of prefixes) out.set(p.toLowerCase(), new Map());
    for (const p of prefixes) {
      const low = Buffer.from(p.toLowerCase(), "utf8");
      const bucket = prefixHash(low, 0, low.length) & (BUCKETS - 1);
      const range = readAt(cfd, bucketAt + bucket * 4, 8);
      const from = range.readUInt32LE(0);
      const to = range.readUInt32LE(4);
      if (to <= from) continue;
      const ordBuf = readAt(cfd, ordsAt + from * 4, (to - from) * 4);
      const into = out.get(p.toLowerCase())!;
      for (let k = 0; k < to - from; k++) {
        const ord = ordBuf.readUInt32LE(k * 4);
        const nameAt = namesAt + u32(cfd, nameOffAt + ord * 4);
        const len = readAt(ifd, nameAt, 1)[0]!;
        const name = readAt(ifd, nameAt + 1, len).toString("utf8");
        const n = numberIn(name, p);
        if (n == null) continue;
        const r = readAt(ifd, tableAt + ord * RECORD, RECORD);
        const run = readAt(ifd, runsAt + u32(cfd, runStartAt + ord * 4), r[21]!);
        into.set(n, {
          sys: systemFromRecord(r, name, run, species),
          traits: hasTraits
            ? { main: readAt(cfd, mainAt + ord, 1)[0]!, stars: u32(cfd, starsAt + ord * 4), bodies: u32(cfd, bodiesAt + ord * 4) }
            : null,
        });
      }
    }
    return out;
  } catch {
    return null;
  } finally {
    if (cfd >= 0) closeSync(cfd);
    if (ifd >= 0) closeSync(ifd);
  }
}
