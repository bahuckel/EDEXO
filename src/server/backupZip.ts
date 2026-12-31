/**
 * A small zip writer and reader for the backups (galaxy-plan-28092026, section B).
 *
 * No dependency: Node's zlib does the deflate, this file does the container. The writer puts each
 * file through `deflateRaw` into the archive piece by piece, so a 300 MB journal folder never sits in
 * memory; sizes and the CRC travel in a data descriptor after each entry (general purpose bit 3), which
 * Windows Explorer, 7-Zip and `unzip` all read.
 *
 * **Copying an entry from another zip** (`addCopy`) moves its compressed bytes as they are — no
 * inflate/deflate — and checks them on the way. That is what makes every backup complete without making
 * every backup slow: an unchanged journal or the 0.5 GB bio-bodies file is copied from the previous
 * backup in the time it takes to read it. The check is a CRC of the compressed bytes, kept in the
 * directory entry's extra field; an entry of a backup from before that is unpacked once instead.
 *
 * **One buffer for all reading** ({@link eachPiece}). A stream takes a new one for every piece, and V8, which only
 * sees the small object around it, let 1.9 GB of used ones lie about while a backup of 67,000 files ran.
 *
 * Limits, checked rather than assumed: no ZIP64, so every entry and the whole archive must stay under
 * 4 GiB and there can be at most 65,535 entries. Past either the archive has failed ({@link ZipWriter.failed}): what
 * it has cannot be finished, so nothing more goes in.
 */
import { createWriteStream, type WriteStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { crc32, createDeflateRaw, createInflateRaw, inflateRawSync } from "node:zlib";

const MAX_32 = 0xffffffff;
/** The most files one archive can hold. */
export const MAX_ENTRIES = 0xffff;
/** The extra field with the CRC of the compressed bytes: its id ("ED"), and its length with the id and the size. */
const PACKED_ID = 0x4445;
const PACKED_LEN = 8;

const PIECE = 256 * 1024;
let spare: Buffer | null = null;

/** A file's bytes from `start` to `end` (or its end). A piece is good until `take` is done: then it is filled again. */
async function eachPiece(path: string, start: number, end: number, take: (piece: Buffer) => Promise<void> | void): Promise<void> {
  const fh = await open(path, "r");
  const buf = spare ?? Buffer.allocUnsafeSlow(PIECE);
  spare = null;
  try {
    for (let at = start; at < end; ) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(PIECE, end - at), at);
      if (!bytesRead) return;
      at += bytesRead;
      await take(buf.subarray(0, bytesRead));
    }
  } finally {
    await fh.close();
    spare = buf;
  }
}

/** MS-DOS date and time, local time, 2-second resolution (what every unzip tool shows). */
function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

interface Written {
  name: Buffer;
  /** General purpose flags: 0x0808 streamed with a data descriptor, 0x0800 copied with sizes known. */
  flags: number;
  method: number;
  crc: number;
  packedCrc: number;
  compressed: number;
  size: number;
  offset: number;
  time: number;
  date: number;
}

export class ZipWriter {
  private readonly out: WriteStream;
  private offset = 0;
  private readonly entries: Written[] = [];
  private readonly names = new Set<string>();
  private failure: Error | null = null;

  constructor(path: string) {
    this.out = createWriteStream(path);
    // With no listener, an 'error' here (a full disk, a backup folder that went away) is an uncaught
    // exception, and the server's entry exits on those: the first one is kept and every write after
    // it rejects with it.
    this.out.on("error", (e) => {
      this.failure ??= e;
    });
  }

  /** The archive's own failure (its file's, or past a zip's limits), once it had one; nothing more can be added. */
  get failed(): Error | null {
    return this.failure;
  }

  private write(buf: Buffer): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    this.offset += buf.length;
    return new Promise((resolve, reject) => {
      this.out.write(buf, (err) => {
        if (!err) return resolve();
        // The callback can come before the 'error' event, and after a destroy it only says "destroyed":
        // the stream's own `errored` holds the cause.
        this.failure ??= this.out.errored ?? err;
        reject(this.failure);
      });
    });
  }

  private fail(message: string): never {
    throw (this.failure ??= new Error(message));
  }

  /** The name as it goes in, and room for it. */
  private entryName(name: string): string {
    if (this.failure) throw this.failure;
    const clean = name.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!clean || clean.split("/").some((p) => p === ".." || p === "")) throw new Error(`bad entry name: ${name}`);
    if (this.names.has(clean)) throw new Error(`duplicate entry: ${clean}`);
    if (this.entries.length >= MAX_ENTRIES) this.fail(`more than ${MAX_ENTRIES} files, too many for one zip`);
    return clean;
  }

  /** Add a file from disk under `name` (forward slashes, no leading slash). */
  async addFile(name: string, sourcePath: string, mtime?: Date): Promise<void> {
    const st = await stat(sourcePath);
    if (st.size > MAX_32) throw new Error(`${name} is larger than 4 GB, too large for a zip`);
    await this.addPacked(name, (pack) => eachPiece(sourcePath, 0, Infinity, pack), mtime ?? st.mtime);
  }

  /** Add bytes held in memory (a manifest, an export built in-process). */
  async addBuffer(name: string, data: Buffer | string, mtime = new Date()): Promise<void> {
    const buf = typeof data === "string" ? Buffer.from(data, "utf8") : data;
    await this.addPacked(name, async (pack) => (buf.length ? pack(buf) : undefined), mtime);
  }

  private async addPacked(name: string, source: (pack: (piece: Buffer) => Promise<void>) => Promise<void>, mtime: Date): Promise<void> {
    const clean = this.entryName(name);
    this.names.add(clean);
    const nameBuf = Buffer.from(clean, "utf8");
    const { time, date } = dosDateTime(mtime);
    const offset = this.offset;

    // Local header: CRC and sizes are zero here and follow in the data descriptor (bit 3).
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // version needed: 2.0 (deflate)
    lh.writeUInt16LE(0x0808, 6); // bit 3 data descriptor, bit 11 UTF-8 names
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt16LE(nameBuf.length, 26);
    await this.write(lh);
    await this.write(nameBuf);

    let crc = 0;
    let packedCrc = 0;
    let size = 0;
    let compressed = 0;
    const deflate = createDeflateRaw({ level: 6 });
    /** What waits for the deflater when it stops taking anything (the archive failed): it would never hear back. */
    let stopWaiting: (e: unknown) => void = () => {};
    const written = (async () => {
      for await (const chunk of deflate as AsyncIterable<Buffer>) {
        packedCrc = crc32(chunk, packedCrc);
        compressed += chunk.length;
        await this.write(chunk);
      }
    })().catch((e: unknown) => {
      stopWaiting(e);
      throw e;
    });
    const read = (async () => {
      try {
        await source(async (piece) => {
          crc = crc32(piece, crc);
          size += piece.length;
          await new Promise<void>((resolve, reject) => {
            stopWaiting = reject;
            if (deflate.destroyed) return reject(this.failure ?? new Error(`${clean}: could not be compressed`));
            deflate.write(piece, (e) => (e ? reject(e) : resolve()));
          });
        });
        deflate.end();
      } catch (e) {
        deflate.destroy(e as Error);
        throw e;
      }
    })();
    const [r, w] = await Promise.allSettled([read, written]);
    if (this.failure) throw this.failure;
    for (const x of [r, w]) if (x.status === "rejected") throw x.reason;
    if (size > MAX_32 || this.offset > MAX_32) this.fail("more than 4 GB, too large for one zip");

    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(crc, 4);
    dd.writeUInt32LE(compressed, 8);
    dd.writeUInt32LE(size, 12);
    await this.write(dd);
    this.entries.push({ name: nameBuf, flags: 0x0808, method: 8, crc, packedCrc, compressed, size, offset, time, date });
  }

  /**
   * Copy an entry of another zip under `name`, compressed bytes as they are. False when they are damaged there: then
   * it is not in this archive (a few unused bytes at most), and the caller compresses the file itself.
   */
  async addCopy(name: string, sourceZip: string, e: ZipEntry): Promise<boolean> {
    const clean = this.entryName(name);
    if (e.packedCrc === null && !(await verifyZipEntry(sourceZip, e))) return false;
    let at: number;
    try {
      at = await entryDataOffset(sourceZip, e);
    } catch {
      return false;
    }
    const nameBuf = Buffer.from(clean, "utf8");
    const { time, date } = dosDateTime(e.mtime);
    const offset = this.offset;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 names; sizes are known, so no data descriptor
    lh.writeUInt16LE(e.method, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(e.crc, 14);
    lh.writeUInt32LE(e.compressed, 18);
    lh.writeUInt32LE(e.size, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    await this.write(lh);
    await this.write(nameBuf);
    let packedCrc = 0;
    let compressed = 0;
    try {
      await eachPiece(sourceZip, at, at + e.compressed, (piece) => {
        packedCrc = crc32(piece, packedCrc);
        compressed += piece.length;
        return this.write(piece);
      });
    } catch {
      if (this.failure) throw this.failure;
      return false; // the earlier backup cannot be read there: the file itself goes in
    }
    if (this.offset > MAX_32) this.fail("more than 4 GB, too large for one zip");
    if (compressed !== e.compressed || (e.packedCrc !== null && packedCrc !== e.packedCrc)) return false;
    this.names.add(clean);
    this.entries.push({ name: nameBuf, flags: 0x0800, method: e.method, crc: e.crc, packedCrc, compressed, size: e.size, offset, time, date });
    return true;
  }

  /** Write the central directory and close the file. Returns the archive's size in bytes. */
  async finish(): Promise<number> {
    const cdStart = this.offset;
    for (const e of this.entries) {
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0);
      ch.writeUInt16LE(0x0314, 4); // made by: Unix 2.0 — so the attributes below read as mode bits
      ch.writeUInt16LE(20, 6);
      ch.writeUInt16LE(e.flags, 8);
      ch.writeUInt16LE(e.method, 10);
      ch.writeUInt16LE(e.time, 12);
      ch.writeUInt16LE(e.date, 14);
      ch.writeUInt32LE(e.crc, 16);
      ch.writeUInt32LE(e.compressed, 20);
      ch.writeUInt32LE(e.size, 24);
      ch.writeUInt16LE(e.name.length, 28);
      ch.writeUInt16LE(PACKED_LEN, 30);
      ch.writeUInt32LE((0o100644 << 16) >>> 0, 38); // a regular file, rw-r--r--
      ch.writeUInt32LE(e.offset, 42);
      const packed = Buffer.alloc(PACKED_LEN);
      packed.writeUInt16LE(PACKED_ID, 0);
      packed.writeUInt16LE(PACKED_LEN - 4, 2);
      packed.writeUInt32LE(e.packedCrc, 4);
      await this.write(Buffer.concat([ch, e.name, packed]));
    }
    const cdSize = this.offset - cdStart;
    if (this.offset > MAX_32) this.fail("more than 4 GB, too large for one zip");
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(this.entries.length, 8);
    eocd.writeUInt16LE(this.entries.length, 10);
    eocd.writeUInt32LE(cdSize, 12);
    eocd.writeUInt32LE(cdStart, 16);
    await this.write(eocd);
    await new Promise<void>((resolve, reject) => this.out.end((err?: Error | null) => (err ? reject(err) : resolve())));
    return this.offset;
  }

  /**
   * Close and leave the partial file for the caller to delete (a failed backup). Resolves once the
   * handle is released (Windows will not delete an open file), whether or not the file failed.
   */
  abort(): Promise<void> {
    return new Promise((resolve) => {
      if (this.out.closed) return resolve();
      this.out.once("close", () => resolve());
      this.out.destroy();
    });
  }
}

export interface ZipEntry {
  name: string;
  size: number;
  compressed: number;
  crc: number;
  /** The CRC of the compressed bytes; null in a zip that does not say. */
  packedCrc: number | null;
  mtime: Date;
  /** Offset of the local header. */
  offset: number;
  method: number;
}

/** The entries of a zip, from its central directory. */
export async function listZip(path: string): Promise<ZipEntry[]> {
  const fh = await open(path, "r");
  try {
    const { size } = await fh.stat();
    const tail = Math.min(size, 22 + 0xffff);
    const buf = Buffer.alloc(tail);
    await fh.read(buf, 0, tail, size - tail);
    let at = -1;
    for (let i = tail - 22; i >= 0; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        at = i;
        break;
      }
    }
    if (at < 0) throw new Error("not a zip file (no end of central directory)");
    const count = buf.readUInt16LE(at + 10);
    const cdSize = buf.readUInt32LE(at + 12);
    const cdStart = buf.readUInt32LE(at + 16);
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdStart);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let n = 0; n < count; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error("damaged central directory");
      const method = cd.readUInt16LE(p + 10);
      const time = cd.readUInt16LE(p + 12);
      const date = cd.readUInt16LE(p + 14);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const extra = p + 46 + nameLen;
      const packed = extraLen === PACKED_LEN && cd.readUInt16LE(extra) === PACKED_ID ? cd.readUInt32LE(extra + 4) : null;
      out.push({
        name: cd.toString("utf8", p + 46, p + 46 + nameLen),
        crc: cd.readUInt32LE(p + 16),
        packedCrc: packed,
        compressed: cd.readUInt32LE(p + 20),
        size: cd.readUInt32LE(p + 24),
        offset: cd.readUInt32LE(p + 42),
        method,
        mtime: new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2),
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  } finally {
    await fh.close();
  }
}

/** Where an entry's compressed bytes start (past its local header). */
async function entryDataOffset(path: string, e: ZipEntry): Promise<number> {
  const fh = await open(path, "r");
  try {
    const lh = Buffer.alloc(30);
    await fh.read(lh, 0, 30, e.offset);
    if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error(`damaged entry: ${e.name}`);
    return e.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
  } finally {
    await fh.close();
  }
}

/** CRC-32 and length of a file on disk, read once (no compression). */
export async function fileCrc32(path: string): Promise<{ crc: number; size: number }> {
  let crc = 0;
  let size = 0;
  await eachPiece(path, 0, Infinity, (piece) => {
    crc = crc32(piece, crc);
    size += piece.length;
  });
  return { crc, size };
}

/** Does an entry still unpack to its CRC and size? Piece by piece. False on any damage, never a throw. */
export async function verifyZipEntry(path: string, e: ZipEntry): Promise<boolean> {
  if (e.method !== 8 && e.method !== 0) return false;
  let crc = 0;
  let size = 0;
  const count = (piece: Buffer) => {
    crc = crc32(piece, crc);
    size += piece.length;
  };
  try {
    const at = await entryDataOffset(path, e);
    if (e.method === 0) await eachPiece(path, at, at + e.compressed, count);
    else if (e.compressed > 0) {
      const inflate = createInflateRaw();
      const unpacked = new Promise<void>((resolve, reject) => {
        inflate.on("data", count);
        inflate.on("end", resolve);
        inflate.on("error", reject);
      });
      const fed = eachPiece(path, at, at + e.compressed, (piece) =>
        Promise.race([unpacked, new Promise<void>((resolve, reject) => inflate.write(piece, (err) => (err ? reject(err) : resolve())))]),
      ).then(() => void inflate.end());
      await Promise.all([fed, unpacked]);
    }
  } catch {
    return false;
  }
  return crc === e.crc && size === e.size;
}

/** One entry's bytes, checked against its CRC. */
export async function readZipEntry(path: string, e: ZipEntry): Promise<Buffer> {
  const fh = await open(path, "r");
  try {
    const lh = Buffer.alloc(30);
    await fh.read(lh, 0, 30, e.offset);
    if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error(`damaged entry: ${e.name}`);
    const dataAt = e.offset + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    const raw = Buffer.alloc(e.compressed);
    await fh.read(raw, 0, e.compressed, dataAt);
    const data = e.method === 8 ? inflateRawSync(raw) : e.method === 0 ? raw : null;
    if (!data) throw new Error(`${e.name}: compression method ${e.method} is not supported`);
    if (data.length !== e.size || crc32(data) !== e.crc) throw new Error(`${e.name} is damaged (checksum)`);
    return data;
  } finally {
    await fh.close();
  }
}
