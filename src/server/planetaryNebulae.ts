/**
 * EDAstro's planetary nebulae by system (shared/planetaryNebula.ts): the spatial catalogue's `planetary` points
 * (scripts/add-planetary-nebulae.ts), keyed by lower-case system name, built once per process from the catalogue
 * already loaded for the biology gates.
 */
import { loadSpatialCatalogue } from "./spatialCatalogue.js";
import { splitNebulaName } from "../shared/planetaryNebula.js";

export interface KnownNebula {
  /** The nebula's own name ("Lazurite Nebula"), when EDAstro gives one. */
  label: string | null;
}

let byName: Map<string, KnownNebula> | null = null;
let builtFrom: unknown = null;

/** The known planetary nebula of this system, or null (none on the list, or no catalogue). */
export function knownPlanetaryNebula(root: string, systemName: string | null | undefined): KnownNebula | null {
  if (!systemName) return null;
  const cat = loadSpatialCatalogue(root);
  if (!cat?.planetary?.length) return null;
  if (!byName || builtFrom !== cat) {
    byName = new Map();
    for (const p of cat.planetary) {
      const { system, label } = splitNebulaName(p.n);
      if (system) byName.set(system.toLowerCase(), { label });
    }
    builtFrom = cat;
  }
  return byName.get(systemName.trim().toLowerCase()) ?? null;
}
