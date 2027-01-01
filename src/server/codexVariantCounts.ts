/**
 * How many systems each biological colour variant has been logged in, galaxy-wide and per region (1.2.19, plan F2,
 * owner 2026-10-17): the [RARE] mark and the rare-colour notice.
 *
 * Built from EDAstro's codex list (`docs/perf/calibration/build_variant_region_counts.py`, distinct systems per codex
 * id): 930 colour variants, 128 of them logged in 10 systems or fewer, 55 in exactly one. The colour is the row's own
 * label, turned into a codex id through EDSM's table ({@link codexVariantId}).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { speciesColourCounts as countsOf, type ColourRarity, type SpeciesColourCount } from "../shared/rareColour.js";
import type { CodexGapsDTO, CodexNearestDTO } from "../shared/types.js";
import { codexSpeciesKey, colourLabelOptions, gameOrderSpeciesName } from "../shared/codexLog.js";
import { distanceLy } from "../shared/spatialGates.js";
import { regionJoinKey } from "../shared/regionMap.js";
import { codexVariantId } from "./codexFirst.js";
import { colourVariantRuleFor } from "./eddsnColourVariants.js";
import { gameEnglishNames } from "./journalEnglish.js";

interface Table {
  ids: string[];
  index: Map<string, number>;
  galaxy: number[];
  /** regionJoinKey → variant index → systems */
  regions: Map<string, Map<number, number>>;
  /**
   * From the file's own names (formatVersion 2, 1.4.8): `speciesKey|colour` → variant index, and per species key its
   * colours. Covers the ids EDSM's table lacks (Aleoida arcus Amethyst); empty for an older file.
   */
  byName: Map<string, number>;
  bySpecies: Map<string, { colour: string; i: number }[]>;
  /** The file's own name per variant index (formatVersion 2), null where it has none. */
  names: (string | null)[];
  /** regionJoinKey → the region's display name, as the file spells it. */
  regionNames: Map<string, string>;
  asOf: string | null;
  source: string | null;
}

/** The species key both the file's names and the app's display names reduce to ("aleoida arcus"). */
function speciesKeyOf(displayName: string): string {
  return codexSpeciesKey(gameOrderSpeciesName(displayName));
}

let cache: { root: string; table: Table | null } | null = null;

function load(root: string): Table | null {
  if (cache?.root === root) return cache.table;
  let table: Table | null = null;
  try {
    const p = path.join(root, "data", "codex", "variant-region-systems.json");
    if (existsSync(p)) {
      const j = JSON.parse(readFileSync(p, "utf8")) as {
        ids?: string[];
        names?: (string | null)[];
        galaxy?: number[];
        regions?: Record<string, [number, number][]>;
        asOf?: string;
        builtAt?: string;
        source?: string;
      };
      if (Array.isArray(j.ids) && Array.isArray(j.galaxy)) {
        const regions = new Map<string, Map<number, number>>();
        const regionNames = new Map<string, string>();
        for (const [name, cells] of Object.entries(j.regions ?? {})) {
          regions.set(regionJoinKey(name), new Map(cells));
          regionNames.set(regionJoinKey(name), name);
        }
        const byName = new Map<string, number>();
        const bySpecies = new Map<string, { colour: string; i: number }[]>();
        (Array.isArray(j.names) ? j.names : []).forEach((name, i) => {
          const dash = typeof name === "string" ? name.indexOf(" - ") : -1;
          if (dash < 0) return;
          const key = codexSpeciesKey(name!);
          const colour = name!.slice(dash + 3).trim();
          if (!colour) return;
          if (!byName.has(`${key}|${colour.toLowerCase()}`)) byName.set(`${key}|${colour.toLowerCase()}`, i);
          const list = bySpecies.get(key) ?? [];
          list.push({ colour, i });
          bySpecies.set(key, list);
        });
        table = {
          ids: j.ids,
          index: new Map(j.ids.map((id, i) => [id, i])),
          galaxy: j.galaxy,
          regions,
          byName,
          bySpecies,
          names: Array.isArray(j.names) ? j.names.map((n) => (typeof n === "string" ? n : null)) : [],
          regionNames,
          asOf: typeof j.asOf === "string" ? j.asOf : typeof j.builtAt === "string" ? j.builtAt : null,
          source: typeof j.source === "string" ? j.source : null,
        };
      }
    }
  } catch {
    table = null;
  }
  cache = { root, table };
  return table;
}

/**
 * Each possible colour of this row, with the systems it has been logged in. `colourLabel` is the row's label ("Teal",
 * or "Cyan or Orange"); nothing for an unknown colour ("(…)" or empty) or a colour the tables do not know.
 */
export function colourRarity(
  root: string,
  displayName: string,
  colourLabel: string | null | undefined,
  region: string | null,
): ColourRarity[] {
  const colours = colourLabelOptions(colourLabel);
  if (!colours.length) return [];
  const table = load(root);
  if (!table) return [];
  const regionCells = region ? table.regions.get(regionJoinKey(region)) : undefined;
  const out: ColourRarity[] = [];
  const species = speciesKeyOf(displayName);
  for (const colour of colours) {
    // The file's own names first (they hold the ids EDSM's table lacks), EDSM's table for an older file.
    let i = table.byName.get(`${species}|${colour.toLowerCase()}`);
    if (i == null) {
      const id = codexVariantId(root, displayName, colour);
      i = id ? table.index.get(id) : undefined;
    }
    if (i == null) continue;
    out.push({
      colour,
      galaxySystems: table.galaxy[i]!,
      regionSystems: region ? (regionCells?.get(i) ?? 0) : null,
      region,
    });
  }
  return out;
}

/**
 * Every colour of a species with the systems it was logged in, its share of the species' finds and its helix on the
 * species' rarity scale (1.4.8, owner 2026-12-16/17), commonest first. Empty for a species the file names no colour of (or an older file).
 */
export function speciesColourCountsFor(
  root: string,
  displayName: string,
  /** The species' share of the bio bodies of its planet types (`SpeciesRarity.share`): the colours' helix scale. */
  speciesBodyShare: number | null = null,
): SpeciesColourCount[] {
  const table = load(root);
  const list = table?.bySpecies.get(speciesKeyOf(displayName));
  if (!table || !list) return [];
  return countsOf(
    list.map(({ colour, i }) => ({ colour, systems: table.galaxy[i] ?? 0 })),
    speciesBodyShare,
  );
}

/**
 * A species' colours in one region: the systems each was logged in there, with its helix by the species' body share in
 * that region (Achievements' regional colour sets, 1.4.8). Empty when the region or the species has none.
 */
export function speciesColourCountsInRegion(
  root: string,
  displayName: string,
  region: string,
  regionalBodyShare: number | null,
): SpeciesColourCount[] {
  const table = load(root);
  const list = table?.bySpecies.get(speciesKeyOf(displayName));
  const cells = table?.regions.get(regionJoinKey(region));
  if (!table || !list || !cells) return [];
  return countsOf(
    list.map(({ colour, i }) => ({ colour, systems: cells.get(i) ?? 0 })),
    regionalBodyShare,
  );
}

/**
 * Every colour variant the file names ("Aleoida Arcus - Amethyst"), by codex id, with the regions it was logged in:
 * Achievements adds the ones EDSM's codex dump lacks (1.4.8).
 */
export function namedColourVariants(root: string): { key: string; name: string; regions: string[] }[] {
  const table = load(root);
  if (!table) return [];
  const regionsOf = new Map<number, string[]>();
  for (const [rk, cells] of table.regions) {
    const name = table.regionNames.get(rk) ?? rk;
    for (const [i, n] of cells) if (n > 0) regionsOf.set(i, [...(regionsOf.get(i) ?? []), name]);
  }
  const out: { key: string; name: string; regions: string[] }[] = [];
  table.names.forEach((name, i) => {
    if (name && name.includes(" - ")) out.push({ key: table.ids[i]!, name, regions: (regionsOf.get(i) ?? []).sort() });
  });
  return out;
}

/** How fresh the colour counts are and where they come from (the Encyclopedia's footnote). */
export function colourCountsSource(root: string): { asOf: string | null; source: string | null } | null {
  const table = load(root);
  return table ? { asOf: table.asOf, source: table.source } : null;
}

type CodexGapEntry = CodexGapsDTO["gaps"][number];

/**
 * A colour's name from the app's own tables: the species by its symbol, the colour by the star class or the material the
 * id ends in ("codex_ent_recepta_01_d": Recepta Umbrux round a white dwarf). Null where they do not say; nothing is guessed.
 */
function ownVariantName(root: string, key: string): string | null {
  const [, symbol, grownBy] = /^(codex_ent_[a-z]+_\d+)_([a-z]+)$/.exec(key) ?? [];
  const names = gameEnglishNames(root);
  const species = symbol && (names?.game.get(`${symbol}_name`) ?? names?.edsm.get(`${symbol}_name`));
  if (!species || !grownBy) return null;
  const colours = colourVariantRuleFor(root, species.split(" ")[0]!, species)?.map;
  const colour = colours?.[grownBy] ?? colours?.[grownBy === "ae" ? "AEBE" : grownBy.toUpperCase()];
  return colour ? `${species} - ${colour}` : null;
}

/**
 * The colours logged in this region (by anyone, EDAstro's codex) that are not in the commander's codex here, rarest
 * here first (1.2.19, plan F2: "codex gaps by region"). `logged` holds `regionJoinKey|codex id`, the Codex map's set.
 * An entry nobody has a name for is neither listed nor counted. Null when the region is unknown to the table.
 */
export function codexRegionGaps(
  root: string,
  logged: ReadonlySet<string>,
  regionName: string,
  names: ReadonlyMap<string, string>,
): CodexGapsDTO | null {
  const table = load(root);
  if (!table) return null;
  const rk = regionJoinKey(regionName);
  const cells = table.regions.get(rk);
  if (!cells) return null;
  const gaps: CodexGapEntry[] = [];
  let have = 0;
  for (const [i, n] of cells) {
    const key = table.ids[i]!;
    const name = names.get(key) ?? table.names[i] ?? ownVariantName(root, key);
    if (!name) continue;
    if (logged.has(`${rk}|${key}`)) {
      have++;
      continue;
    }
    gaps.push({ key, name, regionSystems: n, galaxySystems: table.galaxy[i]! });
  }
  gaps.sort((a, b) => a.regionSystems - b.regionSystems || a.galaxySystems - b.galaxySystems || a.name.localeCompare(b.name));
  return { region: regionName, logged: have, known: have + gaps.length, gaps };
}

/** One region's sites file (`docs/perf/calibration/build_variant_region_sites.py`): data/codex/variant-sites/<key>.json.gz. */
interface RegionSites {
  small: number;
  systems: [string, string, number, number, number][];
  /** codex id → indices into `systems` */
  cells: Record<string, number[]>;
}

/** Read per region on the first click there: a few regions a session, each ~100-180 KB. */
const sitesCache = new Map<string, RegionSites | null>();

/** Refresh exomastery (speciesCacheReload.ts): the colour counts and region sites are read again. */
export function clearCodexVariantCountsCache(): void {
  cache = null;
  sitesCache.clear();
}

function loadSites(root: string, regionName: string): RegionSites | null {
  const region = regionJoinKey(regionName);
  const cacheKey = `${root}|${region}`;
  if (sitesCache.has(cacheKey)) return sitesCache.get(cacheKey)!;
  let file: RegionSites | null = null;
  try {
    const p = path.join(root, "data", "codex", "variant-sites", `${region}.json.gz`);
    if (existsSync(p)) {
      const j = JSON.parse(gunzipSync(readFileSync(p)).toString("utf8")) as Partial<RegionSites>;
      if (Array.isArray(j.systems) && j.cells) file = { small: j.small ?? 25, systems: j.systems, cells: j.cells };
    }
  } catch {
    file = null;
  }
  sitesCache.set(cacheKey, file);
  return file;
}

/**
 * The nearest system IN THIS REGION known to have this codex entry (owner, 2026-10-17: codex entries are per region,
 * so a system in another region is no use). Null when none is known there.
 */
export function nearestInRegion(
  root: string,
  regionName: string,
  key: string,
  from: { x: number; y: number; z: number },
): CodexNearestDTO | null {
  const f = loadSites(root, regionName);
  const list = f?.cells[key];
  if (!f || !list?.length) return null;
  let best: CodexNearestDTO | null = null;
  for (const i of list) {
    const [systemAddress, name, x, y, z] = f.systems[i]!;
    const d = distanceLy({ x, y, z }, from);
    if (!best || d < best.distanceLy) best = { systemAddress, name, x, y, z, distanceLy: d, known: list.length, complete: false };
  }
  // Every system it is logged in there when the region holds no more than the file keeps in full.
  const table = load(root);
  const idx = table?.index.get(key);
  const total = idx == null ? undefined : table!.regions.get(regionJoinKey(regionName))?.get(idx);
  if (best) best.complete = total != null && total <= f.small;
  return best;
}
