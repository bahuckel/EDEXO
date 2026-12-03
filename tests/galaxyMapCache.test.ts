/**
 * The galaxy map's opening data kept on disk (1.4.4 §5a, galaxyMapCache.ts): named by what it was built from, read
 * back without the bio index, and built again — never served — when the index file changes.
 */
import { mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A folder of its own whatever the run set: the stand-in bio-index.bin below would be read by every later run there.
process.env.EDEXO_USER_DATA_DIR = mkdtempSync(path.join(tmpdir(), "edexo-map-cache-"));

const indexReads = vi.hoisted(() => ({ n: 0 }));
vi.mock("../src/server/bioIndex.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/bioIndex.js")>()),
  loadBioIndexAsync: vi.fn(async () => {
    indexReads.n++;
    return null;
  }),
}));

const { mapCacheKey, readMapCache, writeMapCache } = await import("../src/server/galaxyMapCache.js");
const { clearGalaxyPoints, galaxyPointsAsync, POINTS_MAGIC } = await import("../src/server/galaxyPoints.js");
const { resolveUserSettingsJsonPath } = await import("../src/server/paths.js");

const galaxyDir = () => path.join(path.dirname(resolveUserSettingsJsonPath()), "galaxy");
const cacheDir = () => path.join(galaxyDir(), "map-cache");
/** A stand-in bio-index.bin in the test's own user folder (bioIndexPath prefers it to the project's). */
function fakeIndexFile(bytes: string, mtime: number): void {
  mkdirSync(galaxyDir(), { recursive: true });
  const file = path.join(galaxyDir(), "bio-index.bin");
  writeFileSync(file, bytes);
  utimesSync(file, mtime, mtime);
}
const points = (tag: string) => Buffer.from(`${POINTS_MAGIC}${tag}`, "ascii");

beforeEach(() => {
  indexReads.n = 0;
  clearGalaxyPoints();
  fakeIndexFile("index one", 1_700_000_000);
});
afterEach(() => clearGalaxyPoints());

describe("the map's opening data on disk", () => {
  it("is named by the index file: another file, another key", () => {
    const one = mapCacheKey();
    expect(one).toMatch(/^[0-9a-f]{16}$/);
    expect(mapCacheKey()).toBe(one);
    fakeIndexFile("index two, longer", 1_700_000_100);
    expect(mapCacheKey()).not.toBe(one);
  });

  it("reads back what was written, and nothing under another key or magic", async () => {
    const key = mapCacheKey()!;
    await writeMapCache("points-1", key, points("A"));
    expect((await readMapCache("points-1", key, POINTS_MAGIC))?.toString("ascii")).toBe(`${POINTS_MAGIC}A`);
    expect(await readMapCache("points-1", key, "EDXCEL01")).toBeNull();
    expect(await readMapCache("points-4", key, POINTS_MAGIC)).toBeNull();
    expect(await readMapCache("points-1", "0000000000000000", POINTS_MAGIC)).toBeNull();
  });

  it("keeps one file per kind: a new index's build replaces the old one", async () => {
    await writeMapCache("points-1", mapCacheKey()!, points("A"));
    await writeMapCache("cells", mapCacheKey()!, Buffer.from("EDXCEL01x"));
    fakeIndexFile("index two, longer", 1_700_000_100);
    await writeMapCache("points-1", mapCacheKey()!, points("B"));
    const names = readdirSync(cacheDir());
    expect(names.filter((n) => n.startsWith("points-1-"))).toEqual([`points-1-${mapCacheKey()}.bin`]);
    expect(names.filter((n) => n.startsWith("cells-"))).toHaveLength(1); // another kind: left alone
  });

  it("is not written under a key the index file no longer has", async () => {
    const stale = mapCacheKey()!;
    fakeIndexFile("index two, longer", 1_700_000_100);
    await writeMapCache("points-1", stale, points("A"));
    expect(await readMapCache("points-1", stale, POINTS_MAGIC)).toBeNull();
  });

  it("serves the overview points from disk without reading the index", async () => {
    await writeMapCache("points-1", mapCacheKey()!, points("disk"));
    const buf = await galaxyPointsAsync(1);
    expect(buf?.toString("ascii")).toBe(`${POINTS_MAGIC}disk`);
    expect(indexReads.n).toBe(0);
  });

  it("reads the index when the file on disk is of another index", async () => {
    await writeMapCache("points-1", mapCacheKey()!, points("old"));
    fakeIndexFile("index two, longer", 1_700_000_100);
    expect(await galaxyPointsAsync(1)).toBeNull(); // the stand-in index reads as none
    expect(indexReads.n).toBe(1);
  });
});
