/**
 * Known places to farm a material (owner 2026-12-13: the shopping list needs "a nearby system/body where you can get
 * the required materials"): data/engineering/material-sites.json, the fixed sites community guides send commanders to
 * (crash sites, abandoned settlements, crystalline shards, brain trees, Guardian and Thargoid sites; built by
 * docs/perf/1.4.7/material-sites/build_material_sites.py from docs/research-13122026/material-sites.md). For each
 * material asked about, the nearest sites that give it, nearest first; a site only one weak source names is marked.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { getProjectRoot } from "./paths.js";

export interface MaterialSite {
  site: string;
  type: string;
  system: string;
  body: string | null;
  coords: [number, number, number];
  materials: string[];
  unconfirmed: string[];
  how: string;
}

export interface NearSite {
  site: string;
  type: string;
  system: string;
  body: string | null;
  distanceLy: number;
  how: string;
  /** Only one weak or possibly outdated source names this material here. */
  unconfirmed: boolean;
}

let loaded: MaterialSite[] | null = null;

export function loadMaterialSites(file = path.join(getProjectRoot(), "data", "engineering", "material-sites.json")): MaterialSite[] {
  if (loaded && file === path.join(getProjectRoot(), "data", "engineering", "material-sites.json")) return loaded;
  const j = JSON.parse(readFileSync(file, "utf8")) as { sites?: MaterialSite[] };
  const sites = (j.sites ?? []).filter((s) => Array.isArray(s.coords) && s.coords.length === 3);
  if (file === path.join(getProjectRoot(), "data", "engineering", "material-sites.json")) loaded = sites;
  return sites;
}

/** Per material, the `per` nearest sites that give it (confirmed ones before unconfirmed at about the same distance). */
export function nearestMaterialSites(
  sites: readonly MaterialSite[],
  syms: readonly string[],
  from: { x: number; y: number; z: number },
  per = 2,
): Record<string, NearSite[]> {
  const out: Record<string, NearSite[]> = {};
  for (const sym of syms) {
    const rows: NearSite[] = [];
    for (const s of sites) {
      const confirmed = s.materials.includes(sym);
      if (!confirmed && !s.unconfirmed.includes(sym)) continue;
      const [x, y, z] = s.coords;
      rows.push({
        site: s.site,
        type: s.type,
        system: s.system,
        body: s.body,
        distanceLy: Math.hypot(x - from.x, y - from.y, z - from.z),
        how: s.how,
        unconfirmed: !confirmed,
      });
    }
    // An unconfirmed site counts as 25 % farther: a confirmed one nearly as near comes first.
    rows.sort((a, b) => a.distanceLy * (a.unconfirmed ? 1.25 : 1) - b.distanceLy * (b.unconfirmed ? 1.25 : 1));
    if (rows.length) out[sym] = rows.slice(0, per);
  }
  return out;
}
