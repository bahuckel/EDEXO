/**
 * The galaxy map's filters (owner, 2026-10-04, overnight Q14): "Star Type, Planet Type" and the exobio
 * genera, shop style, and the systems that have the thing lit while the rest dim or go.
 *
 * The answer is a **bitset over bio-index ordinals** — the number every point on the map already
 * carries (overview point k is ordinal k × stride, a tile point names its own) — so the client can mark
 * its points without a second list of systems. 5.3 M systems are 660 kB of bits.
 *
 * Facets combine the way a shop's do: any of the ticks inside one facet, all of the facets that have a
 * tick. Exobio (genera and species), main star, stars present, planet types, features.
 *
 * Star and body traits come from `data/galaxy/system-traits.bin.gz` (scripts/build-system-traits.ts).
 * The Spansh bio export it is built from keeps **every star** but only the **planets that matter for
 * biology** (keepReason: codex, evidence, thin, anemone, shards…), so a planet trait reads "a world
 * with biology of that kind", and plain gas giants are absent.
 * Without it the Bodies tab says so and only exobio filters.
 */
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzip, gunzipSync } from "node:zlib";
import { peekBioIndex, type BioIndex } from "./bioIndex.js";
import { getProjectRoot } from "./paths.js";
import { galaxyIndexFilePath } from "./galaxyIndexFiles.js";
import { BODY_TRAITS, STAR_CLASSES } from "../shared/galaxyTraits.js";

export const TRAITS_MAGIC = "EDXTRT01";

export interface SystemTraits {
  count: number;
  /** Main star class per ordinal (STAR_CLASSES index, 255 = not recorded). */
  main: Uint8Array;
  /** Star classes present per ordinal (bit per STAR_CLASSES). */
  stars: Uint32Array;
  /** Planet classes and features present per ordinal (bit per BODY_TRAITS). */
  bodies: Uint32Array;
}

export function systemTraitsPath(projectRoot = getProjectRoot()): string {
  return galaxyIndexFilePath("system-traits.bin.gz", projectRoot);
}

/** Read a traits buffer (already gunzipped). Throws on a wrong magic or a short file. */
export function parseSystemTraits(raw: Buffer): SystemTraits {
  if (raw.toString("ascii", 0, 8) !== TRAITS_MAGIC) throw new Error("not a system-traits file");
  const count = raw.readUInt32LE(8);
  const pad = (12 + count) % 4 ? 4 - ((12 + count) % 4) : 0;
  const starsAt = 12 + count + pad;
  if (raw.length < starsAt + count * 8) throw new Error("system-traits file is short");
  // Copied out of the (possibly unaligned) Buffer pool into arrays of their own.
  const main = new Uint8Array(raw.subarray(12, 12 + count));
  const stars = new Uint32Array(count);
  const bodies = new Uint32Array(count);
  Buffer.from(stars.buffer).set(raw.subarray(starsAt, starsAt + count * 4));
  Buffer.from(bodies.buffer).set(raw.subarray(starsAt + count * 4, starsAt + count * 8));
  return { count, main, stars, bodies };
}

let cached: SystemTraits | null | undefined;

/*
  A traits file is numbered by one bio-index.bin (scripts/build-system-traits.ts): beside another, ordinal i is some
  other system's record. 2026-11-25: the galaxy-index download carried the EDSM-merged index (5,406,581 systems) with
  traits built for 5,337,927, so the map's star and body ticks matched nothing and the boxel table could read another
  system's stars. Handed out only when the counts agree with the index held now (never loaded here for it).
*/
function fitsHeldIndex(t: SystemTraits | null): SystemTraits | null {
  const index = peekBioIndex();
  return t && index && t.count !== index.systemCount ? null : t;
}

/** The traits if held now and fitting the held index, else null — never a read. */
export function peekSystemTraits(): SystemTraits | null {
  return fitsHeldIndex(cached ?? null);
}

/** The traits were read but belong to another bio-index than the one held (the map's drawer says so). */
export function systemTraitsStale(): boolean {
  return cached != null && fitsHeldIndex(cached) === null;
}

/** The traits, or null on a build without the file or when they belong to another index. Read once and held. */
export function loadSystemTraits(file = systemTraitsPath()): SystemTraits | null {
  if (cached !== undefined) return fitsHeldIndex(cached);
  if (!existsSync(file)) return (cached = null);
  try {
    cached = parseSystemTraits(gunzipSync(readFileSync(file)));
  } catch (e) {
    console.warn(`ED Exo Compare — system traits unreadable, continuing without them: ${String(e)}`);
    cached = null;
  }
  return fitsHeldIndex(cached);
}

let pending: Promise<SystemTraits | null> | null = null;
/** Bumped by a clear: a read from before it is not kept, and nobody joins it (bioIndex.ts says why). */
let generation = 0;

/** The same, read and unzipped off the main thread (bioIndex.ts loadBioIndexAsync says why). */
export function loadSystemTraitsAsync(file = systemTraitsPath()): Promise<SystemTraits | null> {
  if (cached !== undefined) return Promise.resolve(fitsHeldIndex(cached));
  if (pending) return pending;
  const gen = generation;
  const p: Promise<SystemTraits | null> = (async () => {
    let read: SystemTraits | null = null;
    try {
      if (existsSync(file)) read = parseSystemTraits(await promisify(gunzip)(await readFile(file)));
    } catch (e) {
      console.warn(`ED Exo Compare — system traits unreadable, continuing without them: ${String(e)}`);
    }
    if (gen !== generation) return fitsHeldIndex(read);
    if (cached === undefined) cached = read;
    return fitsHeldIndex(cached ?? null);
  })().finally(() => {
    if (pending === p) pending = null;
  });
  pending = p;
  return p;
}

/** Let the 48 MB go when the map has been idle (galaxyMemory.ts); the next use reads it again. */
export function clearSystemTraits(): void {
  cached = undefined;
  countsCache = null;
  pending = null;
  generation++;
}

export interface GalaxyFilter {
  /** Species ids (bio-index ids). */
  species?: string[];
  /** Genus data dirs: every species of the genus. */
  genera?: string[];
  /** Main star class keys (STAR_CLASSES). */
  mainStars?: string[];
  /** Star class keys present anywhere in the system. */
  stars?: string[];
  /** Planet class keys (BODY_TRAITS, the planet part). */
  planets?: string[];
  /** Feature keys (BODY_TRAITS, the feature part). */
  features?: string[];
}

const bitsOf = (list: readonly { key: string }[], keys: string[] | undefined): number => {
  let m = 0;
  for (const k of keys ?? []) {
    const i = list.findIndex((t) => t.key === k);
    if (i >= 0) m |= 1 << i;
  }
  return m >>> 0;
};

/**
 * Which ordinals pass the filter, as bits (ordinal i is bit i & 7 of byte i >> 3). `matched` counts
 * them. An empty filter passes nothing — the caller should not ask.
 *
 * `speciesGenus` maps a bio-index species id to its genus dir, for the genus ticks.
 */
export function galaxyFilterMask(
  filter: GalaxyFilter,
  index: Pick<BioIndex, "systemCount" | "species" | "forEachRegionSpecies">,
  traits: SystemTraits | null,
  speciesGenus: (speciesId: string) => string | null,
): { bits: Uint8Array; matched: number } {
  const n = index.systemCount;
  const bits = new Uint8Array((n + 7) >> 3);
  const wantedSpecies = new Set<number>();
  const genera = new Set(filter.genera ?? []);
  const species = new Set(filter.species ?? []);
  index.species.forEach((id, i) => {
    const g = speciesGenus(id);
    if (species.has(id) || (g != null && genera.has(g))) wantedSpecies.add(i);
  });
  const exobio = genera.size + species.size > 0;
  // A tick that names nothing in the index (a genus nobody recorded) still narrows to nothing.
  let bio: Uint8Array | null = null;
  if (exobio) {
    bio = new Uint8Array(n);
    if (wantedSpecies.size)
      index.forEachRegionSpecies((i, _r, s) => {
        if (s >= 0 && wantedSpecies.has(s)) bio![i] = 1;
      });
  }
  const mainMask = bitsOf(STAR_CLASSES, filter.mainStars);
  const starMask = bitsOf(STAR_CLASSES, filter.stars);
  const planetMask = bitsOf(BODY_TRAITS, filter.planets);
  const featureMask = bitsOf(BODY_TRAITS, filter.features);
  const wantsTraits = mainMask || starMask || planetMask || featureMask;
  if (!exobio && !wantsTraits) return { bits, matched: 0 };
  if (wantsTraits && (!traits || traits.count !== n)) return { bits, matched: 0 };
  let matched = 0;
  for (let i = 0; i < n; i++) {
    if (bio && !bio[i]) continue;
    if (traits && wantsTraits) {
      if (mainMask && (traits.main[i] === 255 || !((mainMask >>> traits.main[i]!) & 1))) continue;
      if (starMask && !(traits.stars[i]! & starMask)) continue;
      if (planetMask && !(traits.bodies[i]! & planetMask)) continue;
      if (featureMask && !(traits.bodies[i]! & featureMask)) continue;
    }
    bits[i >> 3]! |= 1 << (i & 7);
    matched++;
  }
  return { bits, matched };
}

/**
 * How many systems hold each trait, for the picker's counts. Computed once per process (a 5 M pass,
 * ~60 ms) and held.
 */
let countsCache: { main: number[]; stars: number[]; bodies: number[] } | null = null;
export function systemTraitCounts(traits: SystemTraits): { main: number[]; stars: number[]; bodies: number[] } {
  if (countsCache) return countsCache;
  const main = new Array<number>(STAR_CLASSES.length).fill(0);
  const stars = new Array<number>(STAR_CLASSES.length).fill(0);
  const bodies = new Array<number>(BODY_TRAITS.length).fill(0);
  for (let i = 0; i < traits.count; i++) {
    const m = traits.main[i]!;
    if (m < main.length) main[m]! += 1;
    const s = traits.stars[i]!;
    if (s) for (let b = 0; b < stars.length; b++) if ((s >>> b) & 1) stars[b]! += 1;
    const t = traits.bodies[i]!;
    if (t) for (let b = 0; b < bodies.length; b++) if ((t >>> b) & 1) bodies[b]! += 1;
  }
  countsCache = { main, stars, bodies };
  return countsCache;
}
