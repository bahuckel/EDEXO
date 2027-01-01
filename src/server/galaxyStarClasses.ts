/**
 * Every system's main star for the 3D map's "Colour by: Star": one byte each in the bio index's order, which the map's
 * points already name (overview point k is system k × stride, a tile point carries its own number). Apart from the point
 * files, so only a map that colours by star asks for its 5.4 MB, and the files kept on disk stay as they are.
 *
 * Layout: "EDXSTR01", u32 system count, then the bytes (shared/starLook.ts `starByte`).
 */
import { starByte } from "../shared/starLook.js";
import { loadBioIndexAsync } from "./bioIndex.js";
import { mapCacheKey, readMapCache, writeMapCache } from "./galaxyMapCache.js";
import { loadSystemTraitsAsync, type SystemTraits } from "./galaxyTraits.js";
import { SLICE, runSliced } from "./sliced.js";

export const STARS_MAGIC = "EDXSTR01";
export const STARS_HEADER = 12;

function* starSteps(traits: SystemTraits): Generator<void, Buffer> {
  const buf = Buffer.alloc(STARS_HEADER + traits.count);
  buf.write(STARS_MAGIC, 0, "ascii");
  buf.writeUInt32LE(traits.count, 8);
  for (let i = 0; i < traits.count; i++) {
    buf[STARS_HEADER + i] = starByte(traits.main[i]!, traits.stars[i]!);
    if (i % SLICE === SLICE - 1) yield;
  }
  return buf;
}

/**
 * The file the map asks for, or null without star data that fits the index. From disk when it was built before, so a map
 * that opens reads neither the index nor the traits for it; else built in slices, the server answering others meanwhile.
 */
export async function galaxyStarClassesAsync(): Promise<Buffer | null> {
  const key = mapCacheKey("stars");
  if (!key) return null;
  const disk = await readMapCache("stars", key, STARS_MAGIC);
  if (disk) return disk;
  // The index held first: the traits are handed out only when they fit it (galaxyTraits.ts fitsHeldIndex).
  if (!(await loadBioIndexAsync())) return null;
  const traits = await loadSystemTraitsAsync();
  if (!traits) return null;
  const buf = await runSliced(starSteps(traits));
  void writeMapCache("stars", key, buf);
  return buf;
}
