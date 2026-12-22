/**
 * Every index the app downloads from its `galaxy-index` release goes the same way: whole beside the settings or not at
 * all, the old file kept when anything goes wrong, and the reason on screen.
 */
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadMetalFile, metalFileStatus, resetMetalFileRelease } from "../src/server/boxelMetalFile.js";
import { replaceOpenFilesTogether } from "../src/server/atomicWrite.js";
import { downloadGalaxyIndex, galaxyIndexStatus } from "../src/server/galaxyIndexFiles.js";
import { clearJumponiumIndex, downloadJumponium, jumponiumIndexStatus } from "../src/server/jumponiumIndex.js";
import { clearNeutronIndex, downloadNeutrons, neutronsStatus } from "../src/server/neutronIndex.js";
import { boxelFactsStatus, clearBoxelFacts, downloadBoxelFacts } from "../src/server/predictedNeutrons.js";
import { GALAXY_INDEX_RELEASE_API } from "../src/server/releaseFile.js";
import { downloadStations, stationsStatus } from "../src/server/stationsFile.js";

let dir: string;
let galaxy: string;
let before: string | undefined;
beforeEach(() => {
  before = process.env.EDEXO_USER_DATA_DIR;
  dir = mkdtempSync(path.join(os.tmpdir(), "edexo-rel-"));
  galaxy = path.join(dir, "galaxy");
  process.env.EDEXO_USER_DATA_DIR = dir;
  resetMetalFileRelease();
});
afterEach(() => {
  vi.useRealTimers();
  if (before === undefined) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = before;
  clearNeutronIndex();
  clearJumponiumIndex();
  clearBoxelFacts();
  rmSync(dir, { recursive: true, force: true });
});

const sha = (b: string | Uint8Array) => createHash("sha256").update(b).digest("hex");
/** A file with this magic and an empty header: enough for the check each download makes. */
function fileOf(magic: string, meta: object = {}): Buffer {
  const json = Buffer.from(JSON.stringify(meta));
  const head = Buffer.alloc(16);
  head.write(magic, 0, "latin1");
  head.writeUInt32LE(1, 8);
  head.writeUInt32LE(json.length, 12);
  return Buffer.concat([head, json, Buffer.alloc(64)]);
}

type Row = {
  what: string;
  remote: string;
  file: string;
  good: Buffer;
  wrong: RegExp;
  run: (onDone: () => void, f: typeof fetch) => Promise<void>;
  status: () => { downloading: unknown; error: string | null };
};
const ROWS: Row[] = [
  { what: "neutron stars", remote: "neutrons.bin.gz", file: "neutrons.bin", good: fileOf("EDEXONEU"), wrong: /not a neutron index/, run: downloadNeutrons, status: neutronsStatus },
  { what: "jumponium", remote: "laboratory.bin.gz", file: "laboratory.bin", good: fileOf("EDEXOLAB"), wrong: /not a jumponium index/, run: downloadJumponium, status: jumponiumIndexStatus },
  { what: "boxel facts", remote: "boxel-neutron-facts.bin.gz", file: "boxel-neutron-facts.bin", good: fileOf("EDEXOBXF"), wrong: /not a boxel facts table/, run: downloadBoxelFacts, status: boxelFactsStatus },
  { what: "boxel metallicity", remote: "boxel-metal.bin.gz", file: "boxel-metal-full.bin", good: fileOf("EDEXOMET", { boxels: 7 }), wrong: /checksum/, run: downloadMetalFile, status: metalFileStatus },
];

/** The release, holding `packed` under the row's name (and the metallicity file's meta with the good file's checksum). */
const serve = (row: Row, packed: Uint8Array | number): typeof fetch =>
  (async (url: string) => {
    const name = String(url).split("/").pop()!;
    if (name.endsWith(".meta.json")) return new Response(JSON.stringify({ boxels: 7, bytes: row.good.length, sha256: sha(row.good) }));
    if (name !== row.remote) return new Response("", { status: 404 });
    if (typeof packed === "number") return new Response("", { status: packed });
    return new Response(new Uint8Array(packed), { headers: { "content-length": String(packed.length) } });
  }) as unknown as typeof fetch;

describe.each(ROWS)("the $what download", (row) => {
  const target = () => path.join(galaxy, row.file);
  const old = () => {
    mkdirSync(galaxy, { recursive: true });
    writeFileSync(target(), "the old file");
  };
  const keptOld = () => {
    expect(readFileSync(target(), "utf8")).toBe("the old file");
    expect(readdirSync(galaxy)).toEqual([row.file]);
    expect(row.status().downloading).toBeNull();
  };

  it("unpacks the file into its place and says it is done", async () => {
    old();
    const done = vi.fn();
    await row.run(done, serve(row, gzipSync(row.good)));
    expect(row.status().error).toBeNull();
    expect(row.status().downloading).toBeNull();
    expect(done).toHaveBeenCalledTimes(1);
    expect(readFileSync(target()).equals(row.good)).toBe(true);
    expect(readdirSync(galaxy).some((n) => n.endsWith(".part"))).toBe(false);
  });

  it("keeps the old file when the release refuses, the file is cut, or it is another file", async () => {
    const done = vi.fn();
    old();
    await row.run(done, serve(row, 503));
    expect(row.status().error).toBe(`${row.remote}: HTTP 503`);
    keptOld();
    const whole = gzipSync(row.good);
    await row.run(done, serve(row, whole.subarray(0, whole.length - 12)));
    expect(row.status().error).toBeTruthy();
    keptOld();
    await row.run(done, serve(row, gzipSync(Buffer.from("something else entirely, long enough"))));
    expect(row.status().error).toMatch(row.wrong);
    keptOld();
    expect(done).not.toHaveBeenCalled();
  });
});

describe("the stations download", () => {
  it("keeps the old file when the new one is not a stations index", async () => {
    mkdirSync(galaxy, { recursive: true });
    await downloadStations(() => {}, (async () => new Response(gzipSync(Buffer.alloc(80)))) as unknown as typeof fetch);
    expect(stationsStatus().error).toBeTruthy();
    expect(stationsStatus().downloading).toBeNull();
    expect(readdirSync(galaxy)).toEqual([]);
  });
});

// Review 2026-12-21, SVC-B1: both files were renamed plainly, so one open reader threw 250 MB away.
describe("the galaxy index beside an open reader", () => {
  const NAMES = ["bio-index.bin", "system-traits.bin.gz"];
  const release = (text: string) =>
    (async (url: string) => {
      const body = (n: string) => `${text}:${n}`;
      if (String(url) === GALAXY_INDEX_RELEASE_API)
        return new Response(JSON.stringify({ assets: NAMES.map((name) => ({ name, digest: `sha256:${sha(body(name))}` })) }));
      return new Response(body(String(url).split("/").pop()!));
    }) as unknown as typeof fetch;
  const read = (n: string) => readFileSync(path.join(galaxy, n), "utf8");

  it("goes in while the old files are being read", async () => {
    await downloadGalaxyIndex(() => {}, release("old"));
    const open = NAMES.map((n) => openSync(path.join(galaxy, n), "r"));
    try {
      await downloadGalaxyIndex(() => {}, release("new"));
      expect(galaxyIndexStatus().error).toBeNull();
      expect(NAMES.map(read)).toEqual(NAMES.map((n) => `new:${n}`));
    } finally {
      open.forEach((fd) => closeSync(fd));
    }
  });

  it("puts the first file back when the second cannot go in", () => {
    mkdirSync(galaxy, { recursive: true });
    const files = NAMES.map((n) => ({ target: path.join(galaxy, n), part: path.join(galaxy, `${n}.part`) }));
    for (const f of files) writeFileSync(f.target, "old");
    writeFileSync(files[0]!.part, "new"); // the second one's part is missing
    expect(() => replaceOpenFilesTogether(files)).toThrow(/ENOENT/);
    expect(NAMES.map(read)).toEqual(["old", "old"]);
    expect(readdirSync(galaxy).sort()).toEqual([...NAMES].sort());
  });
});
