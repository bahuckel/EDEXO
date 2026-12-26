/**
 * The full boxel metallicity file as a separate download (owner 2026-12-05: "Big factor file > Separate download";
 * src/server/boxelMetalFile.ts): the release's meta, the download unpacked and checked against its SHA-256, a bad one
 * left out, and the metallicity look-up reading the downloaded file in place of the shipped one.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { downloadMetalFile, metalFileSha, metalFileStatus, metalFullFilePath, probeMetalFileRelease, resetMetalFileRelease } from "../src/server/boxelMetalFile.js";
import { clearMetalTable, fileMetalOf, loadMetalTable, metalIndexPath, parseMetalTable } from "../src/server/boxelMetal.js";

/** A boxel-metal file with one code-d boxel (key 5, factor byte 170 → 0.95 + 170 × 0.0003 = 1.001, 2 witnesses). */
function tinyFile(boxels = 1): Buffer {
  const meta = Buffer.from(JSON.stringify({ q: 0.0003, min: 0.95, boxels }), "utf8");
  const head = Buffer.alloc(16);
  head.write("EDEXOMET", 0, "latin1");
  head.writeUInt32LE(1, 8);
  head.writeUInt32LE(meta.length, 12);
  const part = Buffer.alloc(5);
  part.writeUInt8(3, 0);
  part.writeUInt32LE(1, 1);
  return Buffer.concat([head, meta, part, Buffer.from([5, 170, 2])]);
}

const prevDir = process.env.EDEXO_USER_DATA_DIR;
let dir = "";
beforeAll(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "edexo-metalfile-"));
  process.env.EDEXO_USER_DATA_DIR = dir;
});
afterAll(() => {
  if (prevDir == null) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = prevDir;
  clearMetalTable();
});
beforeEach(() => {
  resetMetalFileRelease();
  clearMetalTable();
  rmSync(metalFullFilePath(), { force: true });
  rmSync(`${metalFullFilePath()}.sha256`, { force: true });
  rmSync(metalIndexPath(true), { force: true });
});

function fakeFetch(file: Buffer, sha: string, boxels = 1): typeof fetch {
  const gz = gzipSync(file);
  return (async (url: string | URL) => {
    const u = String(url);
    if (u.endsWith("boxel-metal.meta.json")) return new Response(JSON.stringify({ boxels, bytes: gz.length, sha256: sha }), { status: 200 });
    if (u.endsWith("boxel-metal.bin.gz")) return new Response(gz, { status: 200, headers: { "content-length": String(gz.length) } });
    return new Response("", { status: 404 });
  }) as typeof fetch;
}

describe("the full metallicity file", () => {
  it("lives beside the settings, under galaxy/", () => {
    expect(metalFullFilePath().startsWith(dir)).toBe(true);
    expect(metalFileStatus()).toMatchObject({ present: false, boxels: null, release: null });
  });

  it("downloads, unpacks and checks it, then the look-up reads it", async () => {
    const file = tinyFile();
    let done = 0;
    await downloadMetalFile(() => done++, fakeFetch(file, createHash("sha256").update(file).digest("hex")));
    expect(done).toBe(1);
    const st = metalFileStatus();
    expect(st).toMatchObject({ present: true, boxels: 1, error: null, release: { boxels: 1 } });
    clearMetalTable();
    const t = loadMetalTable(path.join(__dirname, ".."));
    expect(t?.from).toBe("spansh");
    expect(fileMetalOf(t, 3, 5)).toEqual({ factor: 1.001, witnesses: 2, from: "spansh" });
  });

  // Owner 2026-12-15 ("update check + upload"): a file already here is offered again when the release holds another.
  it("says when the release holds a newer file: another count, or another checksum once it is known", async () => {
    const file = tinyFile();
    const sha = createHash("sha256").update(file).digest("hex");
    await downloadMetalFile(() => {}, fakeFetch(file, sha));
    expect(metalFileSha()).toBe(sha);
    expect(metalFileStatus()).toMatchObject({ present: true, update: false });
    // The same count, another checksum (a rebuild of the same boxels).
    resetMetalFileRelease();
    await probeMetalFileRelease(fakeFetch(file, "a".repeat(64)), 1, true);
    expect(metalFileStatus().update).toBe(true);
    // A file from before 1.4.7 has no checksum beside it: only the count tells.
    rmSync(`${metalFullFilePath()}.sha256`, { force: true });
    expect(metalFileSha()).toBeNull();
    expect(metalFileStatus().update).toBe(false);
    resetMetalFileRelease();
    await probeMetalFileRelease(fakeFetch(file, "a".repeat(64), 2), 1, true);
    expect(metalFileStatus().update).toBe(true);
    // The update replaces it whole and keeps the new checksum.
    const newer = tinyFile(2);
    const newerSha = createHash("sha256").update(newer).digest("hex");
    await downloadMetalFile(() => {}, fakeFetch(newer, newerSha, 2));
    expect(metalFileStatus()).toMatchObject({ present: true, boxels: 2, update: false });
    expect(metalFileSha()).toBe(newerSha);
  });

  it("leaves out a download that does not match the release's checksum", async () => {
    let done = 0;
    await downloadMetalFile(() => done++, fakeFetch(tinyFile(), "0".repeat(64)));
    expect(done).toBe(0);
    expect(existsSync(metalFullFilePath())).toBe(false);
    expect(existsSync(`${metalFullFilePath()}.part`)).toBe(false);
    expect(metalFileStatus().error).toMatch(/checksum/);
  });

  it("a download asks the release anew, and does not freeze the ten-minute asking (review 2026-12-05 night)", async () => {
    const file = tinyFile();
    let metaAsks = 0;
    const base = fakeFetch(file, createHash("sha256").update(file).digest("hex"));
    const counting = (async (url: string | URL, init?: RequestInit) => {
      if (String(url).endsWith("boxel-metal.meta.json")) metaAsks++;
      return base(url, init);
    }) as typeof fetch;
    await downloadMetalFile(() => undefined, counting);
    expect(metaAsks).toBe(1);
    expect(metalFileStatus().present).toBe(true);
    await probeMetalFileRelease(counting, Date.now() + 11 * 60_000);
    expect(metaAsks).toBe(2);
  });

  it("a second press while the release is asked starts nothing more", async () => {
    const file = tinyFile();
    let gzAsks = 0;
    const base = fakeFetch(file, createHash("sha256").update(file).digest("hex"));
    const counting = (async (url: string | URL, init?: RequestInit) => {
      if (String(url).endsWith("boxel-metal.bin.gz")) gzAsks++;
      return base(url, init);
    }) as typeof fetch;
    await Promise.all([downloadMetalFile(() => undefined, counting), downloadMetalFile(() => undefined, counting)]);
    expect(gzAsks).toBe(1);
  });

  it("says so when the release offers no such file", async () => {
    await downloadMetalFile(() => undefined, (async () => new Response("", { status: 404 })) as typeof fetch);
    expect(metalFileStatus().error).toMatch(/does not offer/);
  });

  it("without the download the shipped file is read", () => {
    mkdirSync(path.dirname(metalFullFilePath()), { recursive: true });
    writeFileSync(metalFullFilePath(), "not a metal file");
    clearMetalTable();
    expect(loadMetalTable(path.join(__dirname, ".."))?.from).toBe("eddn");
  });
});

/** A boxel-metal file of `n` boxels for each of two mass codes, their keys 1 to 300 apart, and what each holds. */
function longFile(n: number, shift = 0): { file: Buffer; holds: [code: number, key: number, factor: number, witnesses: number][] } {
  const meta = Buffer.from(JSON.stringify({ q: 0.0003, min: 0.95, boxels: 2 * n }), "utf8");
  const head = Buffer.alloc(16);
  head.write("EDEXOMET", 0, "latin1");
  head.writeUInt32LE(1, 8);
  head.writeUInt32LE(meta.length, 12);
  const body: number[] = [];
  const holds: [number, number, number, number][] = [];
  for (const code of [2, 3]) {
    const count = Buffer.alloc(4);
    count.writeUInt32LE(n);
    body.push(code, ...count);
    let key = 0;
    for (let i = 0; i < n; i++) {
      let gap = 1 + ((i * 7919 + code) % 300);
      key += gap;
      const f = (i * 31 + shift) % 256;
      const w = 1 + (i % 200);
      holds.push([code, key, Math.round((0.95 + f * 0.0003) * 10000) / 10000, w]);
      for (; gap >= 128; gap = Math.floor(gap / 128)) body.push((gap % 128) | 0x80);
      body.push(gap, f, w);
    }
  }
  return { file: Buffer.concat([head, meta, Buffer.from(body)]), holds };
}

describe("the file read from the disk by its kept index", () => {
  const root = path.join(__dirname, "..");
  const put = (file: Buffer) => {
    clearMetalTable();
    mkdirSync(path.dirname(metalFullFilePath()), { recursive: true });
    writeFileSync(metalFullFilePath(), file);
  };

  it("answers for every boxel of it, and for none between them, as the file held whole does", () => {
    const { file, holds } = longFile(3000);
    put(file);
    for (const table of [parseMetalTable(file, true), loadMetalTable(root)!]) {
      expect(table.from).toBe("spansh");
      const have = new Set(holds.map(([code, key]) => `${code}:${key}`));
      let wrong = 0;
      for (const [code, key, factor, witnesses] of holds) {
        const got = fileMetalOf(table, code, key);
        if (got?.factor !== factor || got.witnesses !== witnesses) wrong++;
        if (!have.has(`${code}:${key + 1}`) && fileMetalOf(table, code, key + 1)) wrong++;
      }
      expect(wrong).toBe(0);
      expect(fileMetalOf(table, 4, holds[0]![1])).toBeNull();
    }
  });

  it("walks the file once: the next start reads the kept index", () => {
    const { file, holds } = longFile(600);
    put(file);
    expect(loadMetalTable(root)!.codes.get(3)!.count).toBe(600);
    const made = statSync(metalIndexPath(true)).mtimeMs;
    clearMetalTable();
    const again = loadMetalTable(root)!;
    expect(statSync(metalIndexPath(true)).mtimeMs).toBe(made);
    const [code, key, factor] = holds.at(-1)!;
    expect(fileMetalOf(again, code, key)?.factor).toBe(factor);
  });

  it("makes the index again for another file, and for a broken one", () => {
    put(longFile(600).file);
    loadMetalTable(root);
    const other = longFile(700, 9);
    put(other.file);
    const [code, key, factor] = other.holds.at(-1)!;
    expect(fileMetalOf(loadMetalTable(root), code, key)?.factor).toBe(factor);
    clearMetalTable();
    const whole = readFileSync(metalIndexPath(true));
    writeFileSync(metalIndexPath(true), whole.subarray(0, whole.length - 10));
    expect(fileMetalOf(loadMetalTable(root), code, key)?.factor).toBe(factor);
    expect(readFileSync(metalIndexPath(true)).equals(whole)).toBe(true);
    clearMetalTable();
    writeFileSync(metalIndexPath(true), "not an index");
    expect(fileMetalOf(loadMetalTable(root), code, key)?.factor).toBe(factor);
  });

  it("a download takes the place of the file while it is read", async () => {
    const old = longFile(600);
    put(old.file);
    const table = loadMetalTable(root)!;
    expect(fileMetalOf(table, 2, old.holds[0]![1])).not.toBeNull();
    const newer = longFile(900, 40);
    await downloadMetalFile(clearMetalTable, fakeFetch(newer.file, createHash("sha256").update(newer.file).digest("hex"), 1800));
    expect(metalFileStatus()).toMatchObject({ present: true, boxels: 1800, error: null });
    const [code, key, factor] = newer.holds.at(-1)!;
    expect(fileMetalOf(loadMetalTable(root), code, key)?.factor).toBe(factor);
  });
});
