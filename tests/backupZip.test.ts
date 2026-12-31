/**
 * The backups' zip container (src/server/backupZip.ts): what it writes reads back byte for byte,
 * through our own reader and through the system's unzip where there is one.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { listZip, readZipEntry, ZipWriter } from "../src/server/backupZip.js";

/** A file whose bytes from `at` on cannot be read: a bad sector, or a share that went away. */
const bad = vi.hoisted(() => ({ file: "", at: 0 }));
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  const open = async (file: string, flags: string) => {
    const fh = await fs.open(file, flags);
    if (file !== bad.file) return fh;
    const read = fh.read.bind(fh) as (b: Buffer, o: number, n: number, at: number) => Promise<unknown>;
    return Object.assign(fh, {
      read: (b: Buffer, o: number, n: number, at: number) => (at >= bad.at ? Promise.reject(Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" })) : read(b, o, n, at)),
    });
  };
  return { ...fs, open, default: { ...fs, open } };
});

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(path.join(tmpdir(), "edexo-zip-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("when the archive file itself fails (code review, 2026-10-14)", () => {
  // With no 'error' listener on the output these were uncaught exceptions, and the server's entry exits
  // on those; a drain wait during a failure also never settled.
  it("a folder it cannot open: every call rejects, nothing escapes, abort settles", async () => {
    const w = new ZipWriter(path.join(tmp(), "gone", "out.zip"));
    await expect(w.addBuffer("a.txt", "a")).rejects.toThrow(/ENOENT/);
    expect(w.failed?.message).toMatch(/ENOENT/);
    await expect(w.addBuffer("b.txt", "b")).rejects.toThrow(/ENOENT/);
    await expect(w.finish()).rejects.toThrow(/ENOENT/);
    await w.abort();
  });

  it("a write that fails while a big entry streams in rejects that entry instead of hanging", async () => {
    const d = tmp();
    const big = Buffer.alloc(8_000_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 7919) % 251;
    writeFileSync(path.join(d, "big.bin"), big);
    const w = new ZipWriter(path.join(d, "out.zip"));
    const out = (w as unknown as { out: import("node:fs").WriteStream }).out;
    const adding = w.addFile("big.bin", path.join(d, "big.bin"));
    setImmediate(() => out.destroy(Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })));
    await expect(adding).rejects.toThrow(/ENOSPC/);
    await expect(w.addBuffer("next.txt", "x")).rejects.toThrow(/ENOSPC/);
    await w.abort();
    rmSync(path.join(d, "out.zip"), { force: true }); // the handle is closed: Windows lets it go
  });
});

describe("backup zip", () => {
  it("writes files and buffers that read back exactly, with names and times", async () => {
    const d = tmp();
    const big = Buffer.alloc(3_000_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 7919) % 251;
    writeFileSync(path.join(d, "big.bin"), big);
    writeFileSync(path.join(d, "Journal.2026-09-29T100000.01.log"), '{"event":"Fileheader"}\n'.repeat(5000));
    const zip = path.join(d, "out.zip");
    const w = new ZipWriter(zip);
    const when = new Date(2026, 8, 29, 10, 20, 30);
    await w.addFile("journals/Journal.2026-09-29T100000.01.log", path.join(d, "Journal.2026-09-29T100000.01.log"), when);
    await w.addFile("app-data/big.bin", path.join(d, "big.bin"));
    await w.addBuffer("manifest.json", JSON.stringify({ ok: "ünïcode ✓" }));
    await w.addBuffer("empty.txt", "");
    const bytes = await w.finish();
    expect(bytes).toBe(readFileSync(zip).length);

    const entries = await listZip(zip);
    expect(entries.map((e) => e.name)).toEqual([
      "journals/Journal.2026-09-29T100000.01.log",
      "app-data/big.bin",
      "manifest.json",
      "empty.txt",
    ]);
    expect(entries[0]!.mtime).toEqual(when);
    expect((await readZipEntry(zip, entries[1]!)).equals(big)).toBe(true);
    expect(JSON.parse((await readZipEntry(zip, entries[2]!)).toString("utf8"))).toEqual({ ok: "ünïcode ✓" });
    expect((await readZipEntry(zip, entries[3]!)).length).toBe(0);
    // The journal compresses the way text does.
    expect(entries[0]!.compressed).toBeLessThan(entries[0]!.size / 20);
  });

  it("lays out local headers other tools can walk: data follows each header, then a descriptor", async () => {
    const d = tmp();
    const zip = path.join(d, "a.zip");
    const w = new ZipWriter(zip);
    await w.addBuffer("a.txt", "hello hello hello");
    await w.finish();
    const buf = readFileSync(zip);
    expect(buf.readUInt32LE(0)).toBe(0x04034b50);
    const nameLen = buf.readUInt16LE(26);
    const [e] = await listZip(zip);
    const data = inflateRawSync(buf.subarray(30 + nameLen, 30 + nameLen + e!.compressed));
    expect(data.toString()).toBe("hello hello hello");
    expect(buf.readUInt32LE(30 + nameLen + e!.compressed)).toBe(0x08074b50);
  });

  it("refuses names that would climb out of a folder, and duplicates", async () => {
    const d = tmp();
    const w = new ZipWriter(path.join(d, "b.zip"));
    await expect(w.addBuffer("../evil.txt", "x")).rejects.toThrow(/bad entry name/);
    await expect(w.addBuffer("a//b.txt", "x")).rejects.toThrow(/bad entry name/);
    await w.addBuffer("same.txt", "x");
    await expect(w.addBuffer("same.txt", "y")).rejects.toThrow(/duplicate/);
    await w.finish();
  });

  it("copies an entry as it is, and not one that is damaged: the archive goes on without it", async () => {
    const d = tmp();
    const from = path.join(d, "from.zip");
    const first = new ZipWriter(from);
    const big = Buffer.alloc(900_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * i) % 251;
    await first.addBuffer("big.bin", big);
    await first.addBuffer("small.txt", "small");
    await first.addBuffer("nothing.txt", "");
    await first.finish();
    const [one, small, nothing] = await listZip(from);
    expect(one!.packedCrc).not.toBeNull();

    const copyAll = async (name: string, mark: (e: import("../src/server/backupZip.js").ZipEntry) => import("../src/server/backupZip.js").ZipEntry) => {
      const to = path.join(d, name);
      const w = new ZipWriter(to);
      const took = [await w.addCopy("big.bin", from, mark(one!)), await w.addCopy("small.txt", from, mark(small!)), await w.addCopy("nothing.txt", from, mark(nothing!))];
      if (!took[0]) await w.addBuffer("big.bin", big); // the name is still free
      await w.finish();
      const back = await Promise.all((await listZip(to)).map(async (e) => [e.name, await readZipEntry(to, e)] as const));
      expect(Object.fromEntries(back.map(([n, b]) => [n, b.length]))).toEqual({ "big.bin": big.length, "small.txt": 5, "nothing.txt": 0 });
      expect(back.find(([n]) => n === "big.bin")![1].equals(big)).toBe(true);
      return took;
    };
    /** As a zip of an earlier version, which does not say what the compressed bytes come to. */
    const old = (e: import("../src/server/backupZip.js").ZipEntry) => ({ ...e, packedCrc: null });
    expect(await copyAll("new.zip", (e) => e)).toEqual([true, true, true]);
    expect(await copyAll("old.zip", old)).toEqual([true, true, true]);
    // A byte near its end: the start is in the new archive by then.
    const buf = readFileSync(from);
    buf[30 + "big.bin".length + one!.compressed - 40]! ^= 0xff;
    writeFileSync(from, buf);
    expect(await copyAll("new-damaged.zip", (e) => e)).toEqual([false, true, true]);
    expect(await copyAll("old-damaged.zip", old)).toEqual([false, true, true]);
  });

  it("leaves an entry that cannot be read out of the copy, so that the file itself goes in", async () => {
    const d = tmp();
    const from = path.join(d, "from.zip");
    const first = new ZipWriter(from);
    const big = randomBytes(700_000);
    await first.addBuffer("big.bin", big);
    await first.finish();
    const [one] = await listZip(from);
    Object.assign(bad, { file: from, at: 200_000 });
    try {
      const to = path.join(d, "to.zip");
      const w = new ZipWriter(to);
      expect(await w.addCopy("big.bin", from, one!)).toBe(false);
      expect(w.failed).toBeNull();
      await w.addBuffer("big.bin", big);
      await w.finish();
      const [back] = await listZip(to);
      expect((await readZipEntry(to, back!)).equals(big)).toBe(true);
    } finally {
      bad.file = "";
    }
  });

  it("notices a damaged entry", async () => {
    const d = tmp();
    const zip = path.join(d, "c.zip");
    const w = new ZipWriter(zip);
    await w.addBuffer("a.txt", "some text that is long enough to deflate into several bytes ".repeat(20), new Date());
    await w.finish();
    const [e] = await listZip(zip);
    const buf = readFileSync(zip);
    const nameLen = buf.readUInt16LE(26);
    buf[30 + nameLen + 5]! ^= 0xff;
    writeFileSync(zip, buf);
    await expect(readZipEntry(zip, e!)).rejects.toThrow();
  });
});
