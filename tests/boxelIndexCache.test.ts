/**
 * The Boxels table's index kept on disk (1.4.4, boxelIndexCache.ts): built from bio-index.bin and the traits, it
 * answers exactly what the passes over both files answer (readBoxelSlices), and the reader uses it once it is built.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  boxelIndexReader,
  clearBoxelIndexSlices,
  readBoxelSlices,
  setBoxelIndexCacheBuilds,
} from "../src/server/boxelIndexSlice.js";
import { boxelIndexCacheFile, buildBoxelIndexCache, readFromBoxelIndexCache } from "../src/server/boxelIndexCache.js";
import { TRAITS_MAGIC } from "../src/server/galaxyTraits.js";

// The reader builds into the user's galaxy folder: one of this file's own, whatever the run set.
process.env.EDEXO_USER_DATA_DIR = mkdtempSync(join(tmpdir(), "edexo-bxi-user-"));

interface Sys {
  name: string;
  species: number[];
  tiers: number;
  bodies: number;
  traits: [main: number, stars: number, bodies: number];
}

// A bio-index.bin (bioIndex.ts layout), as tests/boxelIndexSlice.test.ts writes it.
function writeIndex(file: string, systems: Sys[]): void {
  const json = Buffer.from(JSON.stringify({ species: ["Aleoida", "Bacterium", "Cactoida"] }), "utf8");
  const head = Buffer.alloc(20);
  head.write("EDEXOBIO", 0, "ascii");
  head.writeUInt16LE(3, 8);
  head.writeUInt32LE(systems.length, 12);
  head.writeUInt32LE(json.length, 16);
  const table = Buffer.alloc(systems.length * 25);
  const runs: number[] = [];
  const names: Buffer[] = [];
  systems.forEach((s, i) => {
    const o = i * 25;
    table.writeBigUInt64LE(BigInt(1000 + i), o);
    table.writeFloatLE(i + 0.5, o + 8);
    table.writeFloatLE(-i, o + 12);
    table.writeFloatLE(2 * i, o + 16);
    table[o + 20] = 7;
    table[o + 21] = s.species.length;
    table[o + 22] = s.tiers;
    table.writeUInt16LE(s.bodies, o + 23);
    runs.push(...s.species);
    const n = Buffer.from(s.name, "utf8");
    names.push(Buffer.from([n.length]), n);
  });
  writeFileSync(file, Buffer.concat([head, json, table, Buffer.from(runs), ...names]));
}

function writeTraits(file: string, systems: Sys[], count = systems.length): void {
  const pad = (12 + count) % 4 ? 4 - ((12 + count) % 4) : 0;
  const starsAt = 12 + count + pad;
  const raw = Buffer.alloc(starsAt + count * 8);
  raw.write(TRAITS_MAGIC, 0, "ascii");
  raw.writeUInt32LE(count, 8);
  systems.slice(0, count).forEach((s, i) => {
    raw[12 + i] = s.traits[0];
    raw.writeUInt32LE(s.traits[1], starsAt + i * 4);
    raw.writeUInt32LE(s.traits[2], starsAt + count * 4 + i * 4);
  });
  writeFileSync(file, gzipSync(raw));
}

const BASE: Sys[] = [
  { name: "Other Sector AA-A h0", species: [0], tiers: 1, bodies: 3, traits: [1, 2, 3] },
  { name: "Eol Prou AB-C d1-12", species: [0, 2], tiers: 3, bodies: 40, traits: [4, 0x80000001, 0xffffffff] },
  { name: "Eol Prou AB-C d1-12x", species: [], tiers: 0, bodies: 0, traits: [5, 5, 5] },
  { name: "eol prou ab-c d1-3", species: [1], tiers: 4, bodies: 9, traits: [255, 0, 7] },
  { name: "Eol Prou AB-C d1-0", species: [], tiers: 8, bodies: 1, traits: [2, 6, 0] },
  { name: "Eol Prou AB-C d12-4", species: [2], tiers: 1, bodies: 2, traits: [3, 3, 3] },
  { name: "Sol", species: [], tiers: 0, bodies: 9, traits: [7, 1, 1] },
  { name: "Eol Prou AB-C d1-12", species: [1, 1], tiers: 2, bodies: 5, traits: [9, 9, 9] }, // the same name again
];
// Many more, so names and records cross the small read chunks below.
const SYSTEMS: Sys[] = [
  ...BASE,
  ...Array.from({ length: 300 }, (_, i): Sys => ({
    name: `Pyriveae ${["AA-A", "BB-B", "CC-C"][i % 3]} c${i % 5}-${i}`,
    species: i % 4 ? [i % 3] : [],
    tiers: i % 16,
    bodies: i,
    traits: [i % 20, i * 7, i * 13],
  })),
];
const PREFIXES = [
  "Eol Prou AB-C d1-",
  "EOL PROU AB-C D12-",
  "Other Sector AA-A h",
  "Nowhere AA-A h",
  "Pyriveae AA-A c0-",
  "Pyriveae BB-B c1-",
  "pyriveae cc-c c2-",
];

let dir: string;
let index: string;
let traits: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "edexo-bxi-"));
  index = join(dir, "bio-index.bin");
  traits = join(dir, "system-traits.bin.gz");
  writeIndex(index, SYSTEMS);
  writeTraits(traits, SYSTEMS);
  clearBoxelIndexSlices();
});
afterEach(() => {
  setBoxelIndexCacheBuilds(true);
  rmSync(dir, { recursive: true, force: true });
});

describe("the Boxels index kept on disk", () => {
  it("answers what the passes answer, for any read size", async () => {
    const want = await readBoxelSlices(PREFIXES, index, traits);
    for (const chunk of [7, 64, 4096, 4 << 20]) {
      const out = join(dir, `cache-${chunk}.bin`);
      expect(await buildBoxelIndexCache(index, traits, out, chunk)).toBe(true);
      expect(readFromBoxelIndexCache(out, PREFIXES, index)).toEqual(want);
    }
  });

  it("answers without traits when there is no traits file, or one numbered by another index", async () => {
    for (const t of [null, "other"] as const) {
      if (t === "other") writeTraits(traits, SYSTEMS, SYSTEMS.length - 1);
      const tf = t === null ? null : traits;
      const out = join(dir, `cache-${t}.bin`);
      expect(await buildBoxelIndexCache(index, tf, out)).toBe(true);
      const got = readFromBoxelIndexCache(out, PREFIXES, index)!;
      expect(got).toEqual(await readBoxelSlices(PREFIXES, index, tf));
      expect([...got.get("eol prou ab-c d1-")!.values()].every((s) => s.traits === null)).toBe(true);
    }
  });

  it("is not read for another index", async () => {
    const out = join(dir, "cache.bin");
    await buildBoxelIndexCache(index, traits, out);
    writeIndex(index, SYSTEMS.slice(1));
    expect(readFromBoxelIndexCache(out, PREFIXES, index)).toBeNull();
  });

  it("is named by both files, so a new index or traits file gets a new one", () => {
    const a = boxelIndexCacheFile(index, traits);
    writeTraits(traits, SYSTEMS.slice(0, 5), 5);
    expect(boxelIndexCacheFile(index, traits)).not.toBe(a);
    expect(boxelIndexCacheFile(join(dir, "missing.bin"), traits)).toBeNull();
  });

  it("is built by the reader after an answer from the passes, and answers the next boxels", async () => {
    const first = await boxelIndexReader(["Eol Prou AB-C d1-"], index, traits);
    const file = boxelIndexCacheFile(index, traits)!;
    await vi.waitFor(() => expect(existsSync(file)).toBe(true));
    clearBoxelIndexSlices();
    const again = await boxelIndexReader(PREFIXES, index, traits);
    const want = await readBoxelSlices(PREFIXES, index, traits);
    for (const p of PREFIXES) expect(again!.known(p)).toEqual(want!.get(p.toLowerCase()));
    expect(first!.known("Eol Prou AB-C d1-")).toEqual(again!.known("eol prou ab-c d1-"));
  });

  it("is not built when builds are off", async () => {
    setBoxelIndexCacheBuilds(false);
    await boxelIndexReader(["Eol Prou AB-C d1-"], index, traits);
    await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(boxelIndexCacheFile(index, traits)!)).toBe(false);
  });
});
