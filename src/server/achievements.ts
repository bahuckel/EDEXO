/**
 * Achievements (owner, 2026-09-27) — the catalogue, the commander's progress, and the tracked one.
 *
 * The catalogue is EDSM's codex dump per region (`data/codex/edsm-codex-regions.json`, the Codex map's
 * file): the plant entries found in each region, with the rarity tiers from `speciesRarityData.ts`,
 * and the star and world entries for the non-exobiology sets (2026-09-28). The Sights sets come from
 * the EDAstro points-of-interest file, when the commander has downloaded it.
 *
 * Progress is all journal: `GameStateStore.achievementDone` (plants), `codexMapLogged` (stars,
 * worlds), `visitedSystems` (sights). The rules and the set shapes are in `shared/achievements.ts`;
 * the names he chose are in `data/achievements/names.json`.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  achievementDto,
  achievementEntries,
  achievementProgress,
  buildAchievementSets,
  isEntryDone,
  plantEntry,
  systemNameKey,
  type AchievementProgress,
  type AchievementSet,
  type PlantEntry,
} from "../shared/achievements.js";
import { codexSpeciesKey } from "../shared/codexLog.js";
import { regionJoinKey } from "../shared/regionMap.js";
import type {
  AchievementAdvanceDTO,
  AchievementDetailDTO,
  AchievementsDTO,
  TrackedAchievementDTO,
} from "../shared/types.js";
import { codexRegionsData } from "./codexMap.js";
import { poiRecords, readPoiStatus, type PoiRecord } from "./edastroPoi.js";
import { matchCacheEpoch } from "./matchCacheEpoch.js";
import { regionForSystem } from "./regionMapData.js";
import { regionalRarity, speciesIdForCodexKey, speciesRarity } from "./speciesRarityData.js";
import { namedColourVariants, speciesColourCountsFor, speciesColourCountsInRegion } from "./codexVariantCounts.js";
import type { RarityTier } from "../shared/speciesRarity.js";

export interface AchievementStoreView {
  achievementDone: ReadonlyMap<string, string>;
  trackedAchievementId: string | null;
  commanderPos: { x: number; y: number; z: number } | null;
  /** Every codex entry, any category: `regionJoinKey|entryKey`. */
  codexMapLogged?: ReadonlySet<string>;
  /** System address → name, every system arrived in. */
  visitedSystems?: ReadonlyMap<number, string>;
}

type SpeciesList = readonly { id: string; displayName: string }[];

interface Catalogue {
  signature: string;
  /** The completions the sets were built with, and later ones that changed nothing in them. */
  doneThen: Set<string>;
  source: string;
  entries: Map<string, PlantEntry>;
  sets: AchievementSet[];
  byId: Map<string, AchievementSet>;
  /** Our species id → its plant entries. */
  bySpecies: Map<string, PlantEntry[]>;
  regionNames: Map<string, string>;
  /** Sight key (system name) → where it is, for the tracked set's distances. */
  poiCoords: Map<string, { x: number; y: number; z: number }>;
  poiData: boolean;
}

let memo: Catalogue | null = null;
let names: { root: string; value: Record<string, string> } | null = null;
/*
  The POI file's state for the catalogue's key, read at most once a second (HUD review 2026-12-10, §88a item 12): with a
  set tracked, each snapshot asked it three times (the body list, the summary, the HUD line), each a stat and a file read.
*/
let poiState: { atMs: number; have: boolean; fetchedAtMs: number | null } | null = null;
function poiStateNow(nowMs = Date.now()): { have: boolean; fetchedAtMs: number | null } {
  if (poiState && nowMs - poiState.atMs >= 0 && nowMs - poiState.atMs < 1000) return poiState;
  const s = readPoiStatus(nowMs);
  poiState = { atMs: nowMs, have: s.haveData, fetchedAtMs: s.fetchedAtMs };
  return poiState;
}

export function achievementNamesPath(projectRoot: string): string {
  return path.join(projectRoot, "data", "achievements", "names.json");
}

function loadNames(projectRoot: string): Record<string, string> {
  if (names?.root === projectRoot) return names.value;
  let value: Record<string, string> = {};
  try {
    const f = achievementNamesPath(projectRoot);
    if (existsSync(f)) {
      const j = JSON.parse(readFileSync(f, "utf8")) as Record<string, unknown>;
      for (const [k, v] of Object.entries(j)) if (!k.startsWith("_") && typeof v === "string") value[k] = v;
    }
  } catch {
    value = {};
  }
  names = { root: projectRoot, value };
  return value;
}

/** Refresh exomastery / tests: re-read the names and rebuild the sets. */
export function clearAchievementsCache(): void {
  memo = null;
  names = null;
  poiState = null;
}

/**
 * Plants the EDSM codex dump does not have yet (built 2026-09-27), with the regions they are known in.
 * Ingensradices unicus: HIP 87621 only, first logged 2025-11-13 (EDAstro codex), sampled Log → Sample
 * → Sample on HIP 87621 2 a (EDDN, 2026-09-20). It is its own genus.
 */
export const EXTRA_PLANT_ENTRIES: { key: string; name: string; regions: string[] }[] = [
  { key: "codex_ent_ingensradices_unicus", name: "Ingensradices Unicus", regions: ["Inner Orion Spur"] },
];

/** How many sights a region's set holds (owner: "4-5 in every galactic region"). */
export const SIGHTS_PER_REGION = 5;

/**
 * The points of interest for each region's Sights set: planetary and stellar ones with a system to
 * fly to, best rated first, three planetary and two stellar where the region has them, one per
 * system. Stable for a given file, so progress does not wander between refreshes.
 */
export function chooseRegionSights(
  rows: readonly PoiRecord[],
  regionOf: (r: PoiRecord) => string,
): Map<string, PoiRecord[]> {
  const byRegion = new Map<string, PoiRecord[]>();
  for (const r of rows) {
    if ((r.group !== "planetary" && r.group !== "stellar") || !r.system.trim()) continue;
    const rk = regionOf(r);
    if (!rk) continue;
    const list = byRegion.get(rk) ?? [];
    list.push(r);
    byRegion.set(rk, list);
  }
  const rank = (a: PoiRecord, b: PoiRecord) =>
    (b.rating ?? 0) - (a.rating ?? 0) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  const out = new Map<string, PoiRecord[]>();
  for (const [rk, list] of byRegion) {
    const picked: PoiRecord[] = [];
    const systems = new Set<string>();
    const take = (r: PoiRecord) => {
      const sk = systemNameKey(r.system);
      if (picked.length >= SIGHTS_PER_REGION || systems.has(sk)) return;
      systems.add(sk);
      picked.push(r);
    };
    const planetary = list.filter((r) => r.group === "planetary").sort(rank);
    const stellar = list.filter((r) => r.group === "stellar").sort(rank);
    planetary.slice(0, 3).forEach(take);
    stellar.slice(0, 2).forEach(take);
    [...list].sort(rank).forEach(take);
    out.set(rk, picked);
  }
  return out;
}

/**
 * Whether the sets built for the completions of then are the ones of now. A plant done in a region counts as found there
 * (shared/achievements.ts), so a completion changes the sets only when its region's set did not hold it yet.
 */
function setsHold(m: Catalogue, done: ReadonlyMap<string, string>): boolean {
  if (done.size < m.doneThen.size) return false;
  for (const k of m.doneThen) if (!done.has(k)) return false;
  if (done.size === m.doneThen.size) return true;
  for (const k of done.keys()) {
    if (m.doneThen.has(k)) continue;
    const bar = k.indexOf("|");
    const region = k.slice(0, bar);
    const entry = k.slice(bar + 1);
    if (bar > 0 && m.regionNames.has(region) && m.entries.has(entry) && !m.byId.get(`region:${region}`)?.entries.includes(entry)) return false;
    m.doneThen.add(k);
  }
  return true;
}

function catalogue(
  projectRoot: string,
  done: ReadonlyMap<string, string>,
  species: SpeciesList,
): Catalogue | null {
  const data = codexRegionsData(projectRoot);
  if (!data) return null;
  const poi = poiStateNow();
  // The POI file is in the key: the commander can download it at any time.
  const signature = `${projectRoot}|${matchCacheEpoch()}|${species.length}|${poi.have ? poi.fetchedAtMs : "-"}`;
  if (memo?.signature === signature && setsHold(memo, done)) return memo;

  const entries = new Map<string, PlantEntry>();
  const typeIndex: (string | null)[] = [];
  const bodyIndex: (string | null)[] = [];
  const otherIndex: ({ key: string; name: string } | null)[] = [];
  for (const [key, name, kind] of data.types) {
    const e = kind === "bio" ? plantEntry(key, name) : null;
    if (e) entries.set(e.key, e);
    typeIndex.push(e ? e.key : null);
    bodyIndex.push(kind === "bodies" ? key.toLowerCase() : null);
    // EDSM's "biological" that is not a plant: geology and space-borne phenomena.
    otherIndex.push(kind === "bio" && !e ? { key: key.toLowerCase(), name } : null);
  }

  // Entries newer than the EDSM dump the catalogue was built from, and the regions they are known in.
  const extraByRegion = new Map<string, string[]>();
  for (const x of EXTRA_PLANT_ENTRIES) {
    const e = plantEntry(x.key, x.name);
    if (!e || entries.has(e.key)) continue;
    entries.set(e.key, e);
    for (const r of x.regions) extraByRegion.set(regionJoinKey(r), [...(extraByRegion.get(regionJoinKey(r)) ?? []), e.key]);
  }
  /*
    Colour variants the codex counts name that EDSM's dump lacks (1.4.8: 36, Cactoida pullulanta Green in 1,329
    systems, Aleoida arcus Amethyst in 7), with the regions they were logged in: every set that holds colour
    variants gains them, as the [RARE] mark and the Encyclopedia's colour list already do.
  */
  for (const x of namedColourVariants(projectRoot)) {
    const e = plantEntry(x.key, x.name);
    if (!e || entries.has(e.key)) continue;
    entries.set(e.key, e);
    for (const r of x.regions) extraByRegion.set(regionJoinKey(r), [...(extraByRegion.get(regionJoinKey(r)) ?? []), e.key]);
  }

  const byName = new Map(species.map((s) => [codexSpeciesKey(s.displayName), s.id]));
  const speciesOf = new Map<string, string | null>();
  const bySpecies = new Map<string, PlantEntry[]>();
  for (const e of entries.values()) {
    const id = speciesIdForCodexKey(codexSpeciesKey(e.name), byName);
    speciesOf.set(e.key, id);
    if (!id) continue;
    const list = bySpecies.get(id) ?? [];
    list.push(e);
    bySpecies.set(id, list);
  }

  const regionNames = new Map<string, string>();
  const regionBodies = new Map<string, Set<string>>();
  const regionOther = new Map<string, { key: string; name: string }[]>();
  const regions = Object.keys(data.regions)
    .sort()
    .map((name) => {
      const key = regionJoinKey(name);
      regionNames.set(key, name);
      const found = new Set<string>();
      const other = new Map<string, { key: string; name: string }>();
      for (const row of data.regions[name]?.bio ?? []) {
        for (const i of row[4]) {
          const k = typeIndex[i];
          if (k) found.add(k);
          const o = otherIndex[i];
          if (o) other.set(o.key, o);
        }
      }
      regionOther.set(key, [...other.values()]);
      for (const k of extraByRegion.get(key) ?? []) found.add(k);
      const bodies = new Set<string>();
      for (const row of data.regions[name]?.bodies ?? []) {
        for (const i of row[4]) {
          const k = bodyIndex[i];
          if (k) bodies.add(k);
        }
      }
      regionBodies.set(key, bodies);
      return { name, key, entries: found };
    });

  const poiCoords = new Map<string, { x: number; y: number; z: number }>();
  let regionPois: Map<string, { key: string; label: string; hint: string }[]> | null = null;
  if (poi.have) {
    const chosen = chooseRegionSights(poiRecords(), (r) =>
      regionJoinKey(regionForSystem(projectRoot, r.x, r.y, r.z) ?? r.region),
    );
    regionPois = new Map();
    for (const [rk, list] of chosen) {
      regionPois.set(
        rk,
        list.map((r) => {
          const key = systemNameKey(r.system);
          poiCoords.set(key, { x: r.x, y: r.y, z: r.z });
          return { key, label: r.name || r.system, hint: `${r.system} · ${r.typeLabel}` };
        }),
      );
    }
  }

  // Colour sets (1.4.8): each variant's colour, and its helix galaxy-wide and per region (shared/rareColour.ts).
  const displayOf = new Map(species.map((s) => [s.id, s.displayName]));
  const colourOf = (k: string): string | null => {
    const n = entries.get(k)?.name ?? "";
    const dash = n.indexOf(" - ");
    return dash >= 0 ? n.slice(dash + 3).trim() || null : null;
  };
  const tierIn = (list: readonly { colour: string; tier: RarityTier }[], colour: string) =>
    list.find((c) => c.colour.toLowerCase() === colour.toLowerCase())?.tier ?? null;
  const galaxyColours = new Map<string, { colour: string; tier: RarityTier }[]>();
  const regionColours = new Map<string, { colour: string; tier: RarityTier }[]>();
  const colourTier = (k: string): RarityTier | null => {
    const id = speciesOf.get(k);
    const colour = colourOf(k);
    if (!id || !colour) return null;
    let list = galaxyColours.get(id);
    if (!list) {
      list = speciesColourCountsFor(projectRoot, displayOf.get(id) ?? "", speciesRarity(projectRoot, id)?.share ?? null);
      galaxyColours.set(id, list);
    }
    return tierIn(list, colour);
  };
  const regionColourTier = (region: string, k: string): RarityTier | null => {
    const id = speciesOf.get(k);
    const colour = colourOf(k);
    if (!id || !colour) return null;
    const ck = `${region}|${id}`;
    let list = regionColours.get(ck);
    if (!list) {
      // Only where the species counts as found there with a body share, as its own regional tier.
      const r = regionalRarity(projectRoot, region, id);
      list =
        r?.found && typeof r.share === "number"
          ? speciesColourCountsInRegion(projectRoot, displayOf.get(id) ?? "", region, r.share)
          : [];
      regionColours.set(ck, list);
    }
    return tierIn(list, colour);
  };

  const sets = buildAchievementSets({
    entries,
    regions,
    done,
    names: loadNames(projectRoot),
    regionBodies,
    regionOther,
    regionPois,
    galaxyTier: (k) => {
      const id = speciesOf.get(k);
      return id ? (speciesRarity(projectRoot, id)?.tier ?? null) : null;
    },
    regionTier: (region, k) => {
      const id = speciesOf.get(k);
      const r = id ? regionalRarity(projectRoot, region, id) : null;
      return r ? { found: r.found, ...(r.tier ? { tier: r.tier } : {}) } : null;
    },
    colourOf,
    colourTier,
    regionColourTier,
  });
  memo = {
    signature,
    doneThen: new Set(done.keys()),
    source: data.source.note,
    entries,
    sets,
    byId: new Map(sets.map((s) => [s.id, s])),
    bySpecies,
    regionNames,
    poiCoords,
    poiData: poi.have,
  };
  return memo;
}

/** The names of the systems visited, as they came, and as the sets compare them. */
let visitedMemo: { names: string[]; keys: Set<string> } = { names: [], keys: new Set() };

/** A jump adds one name to thousands; after another start (a re-read, another commander) all are taken anew. */
function visitedKeys(systems: ReadonlyMap<number, string>): Set<string> {
  let i = 0;
  for (const name of systems.values()) {
    if (i < visitedMemo.names.length && visitedMemo.names[i] !== name) break;
    if (i === visitedMemo.names.length) {
      visitedMemo.names.push(name);
      visitedMemo.keys.add(systemNameKey(name));
    }
    i++;
  }
  if (i < systems.size || i < visitedMemo.names.length) {
    const names = [...systems.values()];
    visitedMemo = { names, keys: new Set(names.map(systemNameKey)) };
  }
  return visitedMemo.keys;
}

/** Everything the sets read progress from, off the store. */
export function progressOf(store: AchievementStoreView): AchievementProgress {
  const visited = store.visitedSystems ? visitedKeys(store.visitedSystems) : new Set<string>();
  return achievementProgress(store.achievementDone, store.codexMapLogged ?? new Set(), visited);
}

function currentRegionKey(projectRoot: string, store: AchievementStoreView): string | null {
  const p = store.commanderPos;
  if (!p) return null;
  const k = regionJoinKey(regionForSystem(projectRoot, p.x, p.y, p.z));
  return k || null;
}

export function achievementsList(
  projectRoot: string,
  store: AchievementStoreView,
  species: SpeciesList,
): AchievementsDTO {
  const c = catalogue(projectRoot, store.achievementDone, species);
  if (!c) {
    return {
      available: false,
      achievements: [],
      trackedId: null,
      currentRegion: null,
      poiData: false,
      source: "",
    };
  }
  const p = progressOf(store);
  return {
    available: true,
    achievements: c.sets.map((s) => achievementDto(s, p)),
    trackedId:
      store.trackedAchievementId && c.byId.has(store.trackedAchievementId)
        ? store.trackedAchievementId
        : null,
    currentRegion: currentRegionKey(projectRoot, store),
    poiData: c.poiData,
    source: c.source,
  };
}

export function achievementDetail(
  projectRoot: string,
  store: AchievementStoreView,
  species: SpeciesList,
  id: string,
): AchievementDetailDTO | null {
  const c = catalogue(projectRoot, store.achievementDone, species);
  const set = c?.byId.get(id);
  if (!c || !set) return null;
  const p = progressOf(store);
  return {
    achievement: achievementDto(set, p),
    entries: achievementEntries(set, c.entries, p, (k) => c.regionNames.get(k) ?? k),
  };
}

/** Is this a real achievement id (for the track endpoint)? */
export function achievementExists(
  projectRoot: string,
  store: AchievementStoreView,
  species: SpeciesList,
  id: string,
): boolean {
  return !!catalogue(projectRoot, store.achievementDone, species)?.byId.has(id);
}

/**
 * The colours in a row's label that pick out one of a species' entries. A sampled variant is "Genus
 * Species - Colour"; a legacy one is its own species name ("Luteolum Anemone"), matched on its first
 * word. No usable label means every entry of the species could be the one growing here.
 */
function entriesForLabel(list: readonly PlantEntry[], colourLabel: string | null | undefined): PlantEntry[] {
  const label = (colourLabel ?? "").trim();
  if (!label || label.startsWith("(") || list.length === 1) return [...list];
  const words = new Set(
    label
      .split(/\s+or\s+|,/)
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean),
  );
  const pick = list.filter((e) => {
    const dash = e.name.indexOf(" - ");
    const colour = dash >= 0 ? e.name.slice(dash + 3) : (e.name.split(/\s+/)[0] ?? "");
    return words.has(colour.trim().toLowerCase());
  });
  return pick.length ? pick : [...list];
}

/**
 * The tracked set, when there is one and it still exists, with the plant variants that would still
 * advance it: its own undone variants, or for the Sampler every variant of a tier not yet had.
 */
export function trackedSet(
  projectRoot: string,
  store: AchievementStoreView,
  species: SpeciesList,
): { set: AchievementSet; open: Set<string>; progress: AchievementProgress } | null {
  const id = store.trackedAchievementId;
  if (!id) return null;
  const c = catalogue(projectRoot, store.achievementDone, species);
  const set = c?.byId.get(id);
  if (!c || !set) return null;
  const progress = progressOf(store);
  const open = new Set<string>();
  if ((set.source ?? "plant") === "plant") {
    for (const slot of set.entries) {
      if (isEntryDone(set, slot, progress)) continue;
      const g = set.groups?.find((x) => x.key === slot);
      for (const k of g ? g.anyOf : [slot]) open.add(k);
    }
  }
  return { set, open, progress };
}

/**
 * Would this plant, on a body in `regionName`, advance the tracked achievement? The variants that
 * would, or null. A region set only counts plants in its region.
 */
export function achievementAdvanceFor(
  projectRoot: string,
  store: AchievementStoreView,
  species: SpeciesList,
  tracked: NonNullable<ReturnType<typeof trackedSet>>,
  speciesId: string,
  regionName: string | null | undefined,
  colourLabel: string | null | undefined,
): AchievementAdvanceDTO | null {
  const { set, open } = tracked;
  if (!open.size) return null;
  const rk = regionJoinKey(regionName ?? "");
  if (set.region && set.region.key !== rk) return null;
  const c = catalogue(projectRoot, store.achievementDone, species);
  const list = c?.bySpecies.get(speciesId);
  if (!list?.length) return null;
  const variants = entriesForLabel(list, colourLabel)
    .filter((e) => open.has(e.key))
    .map((e) => e.name);
  return variants.length ? { id: set.id, name: set.name, variants } : null;
}

/** How many open slots the HUD lists for a star, world or sight set. */
const TODO_SHOWN = 5;

/** The tracked achievement's progress, for the snapshot (the caller fills in `here`). */
export function trackedAchievementSummary(
  projectRoot: string,
  store: AchievementStoreView,
  species: SpeciesList,
): Omit<TrackedAchievementDTO, "here"> | null {
  const t = trackedSet(projectRoot, store, species);
  if (!t) return null;
  const dto = achievementDto(t.set, t.progress);
  if (!t.set.groups || (t.set.source ?? "plant") === "plant") return dto;
  const c = catalogue(projectRoot, store.achievementDone, species);
  const pos = store.commanderPos;
  const todo = t.set.groups
    .filter((g) => !isEntryDone(t.set, g.key, t.progress))
    .map((g) => {
      const at = c?.poiCoords.get(g.key);
      const distanceLy =
        at && pos ? Math.round(Math.hypot(at.x - pos.x, at.y - pos.y, at.z - pos.z)) : undefined;
      return {
        label: g.label,
        ...(g.hint ? { hint: g.hint } : {}),
        ...(distanceLy !== undefined ? { distanceLy } : {}),
      };
    })
    .sort((a, b) => (a.distanceLy ?? Infinity) - (b.distanceLy ?? Infinity))
    .slice(0, TODO_SHOWN);
  return { ...dto, todo };
}
