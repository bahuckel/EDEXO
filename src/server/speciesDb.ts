/*
  The species database and the price list as the server holds them (split out of snapshot.ts, discuss item 30,
  1.3.1): loaded from the tree with each species' rarity tier and starlight range, reloaded on request, the
  generation counter the per-body caches are keyed on, and the Encyclopedia's rows built once per database.
*/
import type { EncyclopediaSpeciesRowDTO, SpeciesDatabase, SpeciesEntry } from "../shared/types.js";
import { getProjectRoot } from "./paths.js";
import { bumpMatchCacheEpoch } from "./matchCacheEpoch.js";
import { clearStarlightRangesCache, starlightRangeFor } from "./starlightRanges.js";
import { resolveSpeciesPhoto } from "./speciesPhotos.js";
import { loadSpeciesDatabaseFromTree } from "./speciesTreeLoader.js";
import { loadPriceList, lookupPrice, type PriceIndex } from "./priceList.js";
import { clearFootCatalogSpeciesDb } from "./footScannedCatalog.js";
import {
  feederProfileBodyCount,
  loadExomasteryProfile,
  maxExomasteryProfileSampleCount,
} from "./exomasteryProfile.js";
import { setExoOrganicSpeciesDb } from "./exoOrganicTracker.js";
import { clearSpeciesRarityCache, speciesRarity } from "./speciesRarityData.js";

/**
 * Bumped whenever the species database or price list is reloaded, so per-body caches keyed on it
 * drop automatically. See {@link computeBody}.
 */
let speciesDataGeneration = 0;

let cachedDb: SpeciesDatabase = { species: [] };
/** Whoever asks first loads them: no module has to import another for its load. */
let loaded = false;
let cachedPrices: PriceIndex = new Map();

/** Called after every reload (snapshot.ts drops its per-body cache). */
const reloadListeners = new Set<() => void>();
export function onSpeciesReload(listener: () => void): void {
  reloadListeners.add(listener);
}

/**
 * The per-body results built on the species data (snapshot.ts's computeBody, the match cache) dropped: the next read
 * computes them again. A reload of the tree does it, and so does "Refresh exomastery" (speciesCacheReload.ts), which
 * clears the tables those results were ranked with (review 2026-11-07: they kept serving the old ones).
 */
export function dropSpeciesComputed(): void {
  speciesDataGeneration += 1;
  for (const l of reloadListeners) l();
  bumpMatchCacheEpoch();
}

/** Which load of the species database and price list this is: per-body caches are keyed on it. */
export function speciesGeneration(): number {
  return speciesDataGeneration;
}

/** Tag every species with its rarity tier (EDSM codex + extras + own new sightings) — the DNA badge reads it. */
export function tagRarity(db: SpeciesDatabase, root: string): void {
  for (const e of db.species) {
    const r = speciesRarity(root, e.id);
    if (r) e.rarity = r;
    else delete e.rarity;
  }
}

/** A fresh database starts from the files again (Refresh exomastery re-reads them). */
function withRarity(db: SpeciesDatabase, root: string): SpeciesDatabase {
  clearSpeciesRarityCache();
  tagRarity(db, root);
  // The starlight ranges ride along for the Encyclopedia card; the gate reads them server-side.
  clearStarlightRangesCache();
  for (const e of db.species) {
    const s = starlightRangeFor(e.id);
    if (s) e.starlight = { gate: s.gate, lo: s.lo, hi: s.hi, n: s.n };
  }
  return db;
}

export function loadSpeciesDatabase(): SpeciesDatabase {
  loaded = true;
  const root = getProjectRoot();
  cachedDb = withRarity(loadSpeciesDatabaseFromTree(root), root);
  setExoOrganicSpeciesDb(cachedDb);
  // The foot catalog keeps its own copy of the tree; a reload has to reach it too.
  clearFootCatalogSpeciesDb();
  // The per-body caches built on the old tree (snapshot.ts's computeBody) are dropped.
  dropSpeciesComputed();
  cachedPrices = loadPriceList(root);
  if (!cachedDb.species.length) {
    console.warn("ED Exo Compare — no species loaded; add data/species/<genus>/… (*_new.json or *.json)");
  }
  return cachedDb;
}

export function getCachedPrices(): PriceIndex {
  if (!loaded) loadSpeciesDatabase();
  return cachedPrices;
}

export function getCachedSpeciesDatabase(): SpeciesDatabase {
  if (!loaded) loadSpeciesDatabase();
  return cachedDb;
}

/*
  The Encyclopedia's rows, built once per species database (UI review P5, 2026-09-29). Building them
  re-read every species' files on every open of
  the Encyclopedia; the files only change when the feeder or a photo refresh reloads the species
  caches, which clears this one too (speciesCacheReload.ts `reloadSpeciesDerivedCaches`).
*/
let encyclopediaCache: { db: SpeciesDatabase; rows: EncyclopediaSpeciesRowDTO[] } | null = null;

export function clearEncyclopediaPayloadCache(): void {
  encyclopediaCache = null;
}

/** Loads the species when the database came up empty at start. */
function ensureSpecies(root: string): void {
  if (cachedDb.species.length) return;
  cachedDb = withRarity(loadSpeciesDatabaseFromTree(root), root);
  setExoOrganicSpeciesDb(cachedDb);
}

export function buildEncyclopediaPayload(): EncyclopediaSpeciesRowDTO[] {
  const root = getProjectRoot();
  ensureSpecies(root);
  if (encyclopediaCache?.db === cachedDb) return encyclopediaCache.rows;
  const rows = buildEncyclopediaRows(root);
  encyclopediaCache = { db: cachedDb, rows };
  return rows;
}

function buildEncyclopediaRows(root: string): EncyclopediaSpeciesRowDTO[] {
  return cachedDb.species.map((entry) => {
    const { photoUrl, photoNote, photoUrls, photoVariants, photoCreditByUrl } = resolveSpeciesPhoto(
      entry,
      root,
    );
    const exomasteryProfile = loadExomasteryProfile(root, entry);
    const exomasteryProfileFilePresent = exomasteryProfile != null;
    const exomasteryDataInsufficient =
      exomasteryProfile != null && maxExomasteryProfileSampleCount(exomasteryProfile) === 1;
    const exomasteryFeederBodyCount = exomasteryProfile ? feederProfileBodyCount(exomasteryProfile) : 0;
    return {
      entry,
      priceCredits: lookupPrice(cachedPrices, entry.displayName, entry.id),
      photoUrl,
      photoNote,
      photoUrls,
      ...(photoVariants.length ? { photoVariants } : {}),
      ...(photoCreditByUrl ? { photoCreditByUrl } : {}),
      exomasteryFeederBodyCount,
      exomasteryProfileFilePresent,
      exomasteryEncyclopediaAvailable: exomasteryProfileFilePresent,
      exomasteryDataInsufficient,
    };
  });
}

/** Resolve a species row for Encyclopedia HTTP APIs (validated genus folder name). */
export function findSpeciesEntryForEncyclopedia(
  genusDataDir: string,
  speciesEntryId: string,
): SpeciesEntry | null {
  if (!genusDataDir || genusDataDir.includes("..") || /[/\\]/.test(genusDataDir)) return null;
  if (!speciesEntryId) return null;
  ensureSpecies(getProjectRoot());
  return cachedDb.species.find((e) => e.genusDataDir === genusDataDir && e.id === speciesEntryId) ?? null;
}
