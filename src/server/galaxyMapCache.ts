/*
  The galaxy map's opening data kept on disk (1.4.4 §5a). The overview points (galaxyPoints.ts, 52 MB at stride 1),
  the cell list (galaxyTiles.ts, 0.3 MB) and the main stars (galaxyStarClasses.ts, 5.4 MB) depend only on the bio index
  file, the species prices and, for the stars, the traits file beside the index, yet every
  cold map open built them again: the 248 MB index read and indexed, a pass for the points, another for the tile
  index behind the cells — 0.67 s + 0.48 s on the built server before the map could draw, and again after every
  idle release (galaxyMemory.ts). Read back from here they take tens of milliseconds and no index.

  Kept beside the downloaded index in the user's galaxy folder, named by a hash of what they were built from (the
  index file's path, size and time, the prices, this layout's version): a new index or new prices make new files,
  and writing one deletes the older ones of its kind. Best effort throughout: a file that cannot be read or written
  only costs that open the build it always paid.
*/
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { bioIndexPath } from "./bioIndex.js";
import { galaxyPriceSignature } from "./galaxyValueSearch.js";
import { CELLS_MAGIC, encodeCells, tileIndexAsync, peekTileIndex } from "./galaxyTiles.js";
import { systemTraitsPath } from "./galaxyTraits.js";

/** Bumped when the points or cells layout changes, so files of the old layout are never served. */
const LAYOUT = 1;

/** `points-<stride>`, `cells` or `stars`. */
export type MapCacheKind = `points-${number}` | "cells" | "stars";

/** The folder of the galaxy's derived files kept on disk (this module's, and boxelIndexCache.ts's). */
export function mapCacheDir(): string {
  return path.join(path.dirname(resolveUserSettingsJsonPath()), "galaxy", "map-cache");
}
const cacheDir = mapCacheDir;

const stamp = (file: string) => {
  const { size, mtimeMs } = statSync(file);
  return `${file}|${size}|${mtimeMs}`;
};

/** What a cached file must have been built from; null without an index file (nothing to build either). */
export function mapCacheKey(kind?: MapCacheKind): string | null {
  let from: string;
  try {
    from = stamp(bioIndexPath());
    if (kind === "stars") from += `|${stamp(systemTraitsPath())}`;
  } catch {
    return null;
  }
  return createHash("sha1")
    .update(`${LAYOUT}|${from}|${galaxyPriceSignature()}`)
    .digest("hex")
    .slice(0, 16);
}

const fileOf = (kind: MapCacheKind, key: string) => path.join(cacheDir(), `${kind}-${key}.bin`);

/** The file built from `key`, when there is one and it starts with `magic`; else null. */
export async function readMapCache(kind: MapCacheKind, key: string, magic: string): Promise<Buffer | null> {
  try {
    const buf = await readFile(fileOf(kind, key));
    return buf.length >= magic.length && buf.toString("ascii", 0, magic.length) === magic ? buf : null;
  } catch {
    return null;
  }
}

/**
 * Keeps `buf` as built from `key`: written beside, then renamed in (a torn file is never left under the name), and
 * the older files of its kind deleted. Only when the index file is still the one `key` names — a download that
 * replaced it mid-build must not get the old build filed under the new file's name.
 */
export async function writeMapCache(kind: MapCacheKind, key: string, buf: Buffer): Promise<void> {
  if (mapCacheKey(kind) !== key) return;
  const dir = cacheDir();
  const to = fileOf(kind, key);
  const tmp = `${to}.tmp-${process.pid}`;
  try {
    mkdirSync(dir, { recursive: true });
    await writeFile(tmp, buf);
    await rename(tmp, to);
    for (const name of readdirSync(dir)) {
      if (name.startsWith(`${kind}-`) && name !== path.basename(to)) rmSync(path.join(dir, name), { force: true });
    }
  } catch {
    await rm(tmp, { force: true }).catch(() => undefined);
  }
}

/**
 * The cell list (`/api/galaxy/cells`): from the tile index when it is held, else from disk, else built (and kept on
 * disk). Read from disk, the tile index is then built in the background, off the thread in slices as always, so the
 * map's first close-up tile, pick or search does not wait for it — the map holds it as it did before; only the
 * first frame no longer waits.
 */
export async function galaxyCellsAsync(): Promise<Buffer | null> {
  const held = peekTileIndex();
  if (held) return encodeCells(held);
  const key = mapCacheKey();
  const disk = key ? await readMapCache("cells", key, CELLS_MAGIC) : null;
  if (disk) {
    setImmediate(() => void tileIndexAsync().catch(() => undefined));
    return disk;
  }
  const t = await tileIndexAsync();
  if (!t) return null;
  const buf = encodeCells(t);
  if (key) void writeMapCache("cells", key, buf);
  return buf;
}
