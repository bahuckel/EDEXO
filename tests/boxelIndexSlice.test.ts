import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  boxelIndexReader,
  clearBoxelIndexSlices,
  readBoxelSlices,
  setBoxelIndexCacheBuilds,
} from "../src/server/boxelIndexSlice.js";
import { TRAITS_MAGIC } from "../src/server/galaxyTraits.js";

interface Sys {
  name: string;
  species: number[];
  tiers: number;
  bodies: number;
  traits: [main: number, stars: number, bodies: number];
}

// A bio-index.bin (bioIndex.ts layout: header, species JSON, 25-byte records, species runs, name run).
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

// A system-traits.bin.gz (galaxyTraits.ts layout), `count` systems.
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

const SYSTEMS: Sys[] = [
  { name: "Other Sector AA-A h0", species: [0], tiers: 1, bodies: 3, traits: [1, 2, 3] },
  { name: "Eol Prou AB-C d1-12", species: [0, 2], tiers: 3, bodies: 40, traits: [4, 0x80000001, 0xffffffff] },
  { name: "Eol Prou AB-C d1-12x", species: [], tiers: 0, bodies: 0, traits: [5, 5, 5] },
  { name: "eol prou ab-c d1-3", species: [1], tiers: 4, bodies: 9, traits: [255, 0, 7] },
  { name: "Eol Prou AB-C d1-0", species: [], tiers: 8, bodies: 1, traits: [2, 6, 0] },
  { name: "Eol Prou AB-C d12-4", species: [2], tiers: 1, bodies: 2, traits: [3, 3, 3] },
];

let dir: string;
let index: string;
let traits: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "edexo-slice-"));
  index = join(dir, "bio-index.bin");
  traits = join(dir, "system-traits.bin.gz");
  writeIndex(index, SYSTEMS);
  writeTraits(traits, SYSTEMS);
  clearBoxelIndexSlices();
  // These test the passes; the index kept on disk has tests/boxelIndexCache.test.ts.
  setBoxelIndexCacheBuilds(false);
});
afterEach(() => {
  clearBoxelIndexSlices();
  rmSync(dir, { recursive: true, force: true });
});

describe("readBoxelSlices: a boxel's systems from the index files", () => {
  it("finds the boxel's systems by name, case aside, with their records and traits", async () => {
    for (const chunk of [4 << 20, 16, 7]) {
      const got = (await readBoxelSlices(["Eol Prou AB-C d1-"], index, traits, chunk))!;
      const m = got.get("eol prou ab-c d1-")!;
      expect([...m.keys()].sort((a, b) => a - b)).toEqual([0, 3, 12]);
      expect(m.get(12)).toEqual({
        sys: { id64: 1001n, name: "Eol Prou AB-C d1-12", x: 1.5, y: -1, z: 2, regionId: 7, tiers: 3, bodyCount: 40, species: ["Aleoida", "Cactoida"] },
        traits: { main: 4, stars: 0x80000001, bodies: 0xffffffff },
      });
      expect(m.get(3)!.sys.species).toEqual(["Bacterium"]);
      expect(m.get(3)!.traits).toEqual({ main: 255, stars: 0, bodies: 7 });
      expect(m.get(0)!.sys.tiers).toBe(8);
    }
  });
  it("reads several boxels in one pass and an unknown one as empty", async () => {
    const got = (await readBoxelSlices(["Eol Prou AB-C d12-", "Nowhere AA-A h"], index, traits))!;
    expect([...got.get("eol prou ab-c d12-")!.keys()]).toEqual([4]);
    expect(got.get("nowhere aa-a h")!.size).toBe(0);
  });
  it("gives no traits when the traits file belongs to another index, and null without an index", async () => {
    writeTraits(traits, SYSTEMS, 4);
    const got = (await readBoxelSlices(["Eol Prou AB-C d1-"], index, traits))!;
    expect(got.get("eol prou ab-c d1-")!.get(12)!.traits).toBeNull();
    expect(await readBoxelSlices(["Eol Prou AB-C d1-"], join(dir, "missing.bin"), traits)).toBeNull();
  });
});

describe("boxelIndexReader", () => {
  it("keeps what it read until the files change", async () => {
    const a = (await boxelIndexReader(["Eol Prou AB-C d1-"], index, traits))!;
    expect(a.known("EOL PROU AB-C D1-").size).toBe(3);
    // A new index file: read again.
    writeIndex(index, [...SYSTEMS, { name: "Eol Prou AB-C d1-77", species: [], tiers: 0, bodies: 0, traits: [0, 0, 0] }]);
    writeTraits(traits, [...SYSTEMS, { name: "", species: [], tiers: 0, bodies: 0, traits: [9, 9, 9] }]);
    const b = (await boxelIndexReader(["Eol Prou AB-C d1-"], index, traits))!;
    expect([...b.known("Eol Prou AB-C d1-").keys()].sort((x, y) => x - y)).toEqual([0, 3, 12, 77]);
    expect(b.known("Eol Prou AB-C d1-").get(77)!.traits).toEqual({ main: 9, stars: 9, bodies: 9 });
  });
  it("is null without an index file", async () => {
    expect(await boxelIndexReader(["Eol Prou AB-C d1-"], join(dir, "none.bin"), null)).toBeNull();
  });
});
