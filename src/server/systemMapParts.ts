/**
 * The system map's parts (split out of server/systemMap.ts): the star roles (fuel, neutron),
 * the short labels and empty details of a body, the header's primary stars, the body count and the records of a system.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  ExplorationScanRecord,
  PrimaryStarHeaderEntryDTO,
  PrimaryStarsHeaderDTO,
  StarRoleDTO,
  SystemMapBodyDetailDTO,
  SystemMapNodeDTO,
} from "../shared/types.js";
import { shortBodyLabel } from "../shared/systemMapLabels.js";
import { formatFullSpectralNotation } from "../shared/spectralNotation.js";
import type { GameStateStore } from "./gameState.js";
import { getProjectRoot } from "./paths.js";
import { isTerraformableState } from "../shared/terraformState.js";
import { isStarOnSystemMap, canonicalStarSystemNameForMap, starLetters } from "./systemMapOrbitGraph.js";
import { isGiantStarType, starTypeLabel } from "../shared/starTypeNames.js";
import { planetClassLabel } from "../shared/planetClassLabel.js";

export type StarRolesConfig = {
  fuelPrefixes: string[];
  neutronExact: string[];
  blackHoleExact: string[];
  whiteDwarfPrefix: string;
};

/** Kept for the session; the built-in ones when the file cannot be read. */
let keptStarRoles: StarRolesConfig | null = null;
export function starRoles(): StarRolesConfig {
  if (keptStarRoles) return keptStarRoles;
  try {
    keptStarRoles = loadStarRolesConfig(getProjectRoot());
  } catch {
    keptStarRoles = {
      fuelPrefixes: ["O", "B", "A", "F", "G", "K", "M"],
      neutronExact: ["N"],
      blackHoleExact: ["H"],
      whiteDwarfPrefix: "D",
    };
  }
  return keptStarRoles;
}

export function loadStarRolesConfig(projectRoot: string): StarRolesConfig {
  const p = join(projectRoot, "data", "system-map", "star-roles.json");
  const raw = JSON.parse(readFileSync(p, "utf8")) as Record<string, unknown>;
  return {
    fuelPrefixes: (raw.fuelPrefixes as string[]) ?? [],
    neutronExact: (raw.neutronExact as string[]) ?? [],
    blackHoleExact: (raw.blackHoleExact as string[]) ?? [],
    whiteDwarfPrefix: typeof raw.whiteDwarfPrefix === "string" ? raw.whiteDwarfPrefix : "D",
  };
}

export function roleForStarType(starType: string | undefined, cfg: StarRolesConfig): StarRoleDTO {
  const u = (starType ?? "").trim().toUpperCase();
  if (!u) return "useless";
  if (cfg.neutronExact.some((x) => x.toUpperCase() === u)) return "neutron_boost";
  if (cfg.blackHoleExact.some((x) => x.toUpperCase() === u)) return "useless";
  const wd = cfg.whiteDwarfPrefix.trim().toUpperCase().charAt(0);
  if (wd && u.charAt(0) === wd) return "wd_boost";
  /*
    The class letter alone, with a subclass, a giant's tail (`M_RedGiant`) or EDSM's long name (`K (Yellow-Orange)
    Star`) after it. A first-letter test called Herbig Ae/Be (`AeBe`) and MS-type stars scoopable (review 2026-11-10
    B5): neither is.
  */
  const c0 = u.charAt(0);
  const next = u.charAt(1);
  const classLetterOnly = next === "" || next === "_" || next === " " || (next >= "0" && next <= "9");
  if (classLetterOnly && cfg.fuelPrefixes.some((p) => p.trim().toUpperCase().charAt(0) === c0)) return "fuel";
  return "useless";
}

export const ELEMENT_SYMBOL: Record<string, string> = {
  iron: "Fe",
  silicates: "Si",
  silicate: "Si",
  carbon: "C",
  nickel: "Ni",
  chromium: "Cr",
  manganese: "Mn",
  selenium: "Se",
  zinc: "Zn",
  germanium: "Ge",
  cadmium: "Cd",
  tin: "Sn",
  antimony: "Sb",
  tellurium: "Te",
  mercury: "Hg",
  sulphur: "S",
  sulfur: "S",
  rock: "Si",
  ice: "H₂O",
  ammonia: "NH₃",
  water: "H₂O",
  oxygen: "O",
  hydrogen: "H",
  helium: "He",
};

export function formatCompositionList(raw: unknown): string {
  if (Array.isArray(raw)) {
    const parts: string[] = [];
    for (const x of raw) {
      if (!x || typeof x !== "object") continue;
      const o = x as Record<string, unknown>;
      const name = (o.Name ?? o.name) as string | undefined;
      const pct = o.Percent ?? o.percent;
      if (!name?.trim()) continue;
      const sym = ELEMENT_SYMBOL[name.trim().toLowerCase()] ?? name.trim();
      if (typeof pct === "number" && Number.isFinite(pct)) parts.push(`${sym} ${pct.toFixed(1)}%`);
      else parts.push(sym);
    }
    return parts.join(", ");
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const parts: string[] = [];
    // A solid composition: the journal's 0-1 fractions, and EDSM / Spansh's per cent stored as fractions too (A4).
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const sym = ELEMENT_SYMBOL[k.trim().toLowerCase()] ?? k.trim();
      if (typeof v === "number" && Number.isFinite(v)) parts.push(`${sym} ${(v * 100).toFixed(1)}%`);
    }
    return parts.join(", ");
  }
  return "";
}

export function terraformableFromRecord(r: ExplorationScanRecord): boolean {
  return isTerraformableState(r.terraformState);
}

export function acronymFromWords(text: string, maxLen: number): string {
  return text
    .replace(/\s+body$/i, "")
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase())
    .join("")
    .slice(0, maxLen);
}

export function shortLabel(r: ExplorationScanRecord, starSystemName: string): string {
  if (r.isSynthetic) return "?";
  if (isStarOnSystemMap(r, starSystemName)) {
    const st = (r.starType ?? "").trim();
    if (st) {
      const sub = r.subclass != null ? `${st}${r.subclass}` : st;
      return sub;
    }
    const pc = (r.planetClass ?? "").trim();
    if (pc) return acronymFromWords(pc, 5);
    return "?";
  }
  const pc = r.planetClass ?? "?";
  return planetClassLabel(pc) ?? acronymFromWords(pc, 5);
}

/**
 * A body the map draws without a scan of its own — a barycentre, an inferred parent — with every value
 * empty. The three places that make one add what they know after it (code review C3, 2026-10-14).
 */
export function emptyBodyDetail(bodyId: number, bodyName: string, bodyKey: string): SystemMapBodyDetailDTO {
  return {
    bodyId,
    bodyName,
    bodyKey,
    isStar: false,
    journalStellar: false,
    fssCredits: null,
    fssFirstDiscoverCredits: null,
    fssFirstDiscoverBonus: null,
    dssCredits: null,
    dssFirstDiscoverCredits: null,
    dssFirstDiscoverBonus: null,
    dssVersusFssUpliftCredits: null,
    dssProjectedCredits: null,
    dssProbeEfficientApplied: null,
    valuePlus: false,
    hasExobiology: false,
    bioBodyKey: null,
    estimatedSurfaceTempK: null,
    surfaceTemperatureRangeK: null,
    exoMatchSummaries: [],
    maxExoHeuristicCredits: 0,
    exoValueTier: 0,
    exoPayoutRange: null,
    parentBodyId: null,
  };
}

export function exoValueTierFromHeuristic(credits: number, plusMin: number, plusPlusMin: number): 0 | 1 | 2 {
  if (credits >= plusPlusMin) return 2;
  if (credits >= plusMin) return 1;
  return 0;
}

export function buildPrimaryStarsHeader(
  recs: ExplorationScanRecord[],
  cfg: StarRolesConfig,
): PrimaryStarsHeaderDTO | null {
  const starSystemName = canonicalStarSystemNameForMap(recs);
  const stars = recs.filter((r) => isStarOnSystemMap(r, starSystemName)).sort((a, b) => a.bodyId - b.bodyId);
  if (!stars.length) return null;
  const letters = stars.length > 1 ? starLetters(stars, starSystemName) : null;
  const out: PrimaryStarHeaderEntryDTO[] = stars.map((s) => {
    const starRole = roleForStarType(s.starType, cfg);
    const letter = letters?.get(s.bodyId) ?? null;
    let shortLabel =
      shortBodyLabel(s.bodyName, starSystemName).trim() ||
      (s.bodyName || "").replace(/\s+/g, " ").trim() ||
      "Star";
    const glyph = letter ?? "★";
    if (shortLabel === glyph) shortLabel = "";
    else if (letter && shortLabel.length <= 2 && shortLabel.toUpperCase() === letter.toUpperCase())
      shortLabel = "";
    else if (!letter && (shortLabel === "★" || shortLabel === "Star")) shortLabel = "";
    return {
      letter,
      shortLabel,
      starRole,
      bodyId: s.bodyId,
      fullSpectralNotation: formatFullSpectralNotation(s.starType, s.subclass, s.luminosity),
      ...(isGiantStarType(s.starType) ? { giantWords: starTypeLabel(s.starType ?? "", s.subclass) } : {}),
      // `H`, and Sagittarius A*'s `SupermassiveBlackHole`, which no list entry names.
      ...(cfg.blackHoleExact.some((x) => x.toUpperCase() === (s.starType ?? "").trim().toUpperCase()) ||
      /blackhole/i.test(s.starType ?? "")
        ? { blackHole: true as const }
        : {}),
    };
  });
  const systemName = starSystemName.trim() || stars[0]?.starSystem?.trim() || "—";
  return { systemName, stars: out };
}

/**
 * Count bodies the system map actually draws for D-scan parity: stars / planets / moons with merged journal data,
 * excluding mutual barycentre nodes and naming placeholders. Belt clusters are already omitted from the map tree.
 */
export function countPhysicalBodiesInSystemMapTree(nodes: SystemMapNodeDTO[]): number {
  const seen = new Set<number>();
  let n = 0;
  function walk(arr: SystemMapNodeDTO[]) {
    for (const node of arr) {
      if (node.isBarycentre === true) {
        walk(node.children);
        continue;
      }
      if (node.isInferredPlaceholder === true) {
        walk(node.children);
        continue;
      }
      if (!seen.has(node.bodyId)) {
        seen.add(node.bodyId);
        n += 1;
      }
      walk(node.children);
    }
  }
  walk(nodes);
  return n;
}

/**
 * Every exploration record we hold for a system — **including the ones already sold**.
 *
 * Selling exploration data pays the commander and moves nothing in space, but the store files those
 * rows under `soldExplorationScans`, and the system map and the star header read only
 * `explorationScans`. So a commander who cashed in their data lost the orbital view of their own
 * home system: the map button disappears with the star header it hangs off, and nothing says why.
 *
 * Measured on real logs: replaying up to one day leaves 42 records of the home system and a
 * working map. Adding the next file — which carries a `MultiSellExplorationData` for 38 of its
 * bodies — leaves **zero**, and `buildSystemMapSnapshot` returns null from then on.
 *
 * `systemExplorationScanIndex` already made this call for host-star resolution, in those words:
 * *"selling the data does not move the star"*. It is just as true of the map.
 *
 * Live rows win over sold ones where both exist, and EDSM fills in only when we hold nothing of our
 * own — the same order the map used before, with the sold archive added to the "our own" side.
 */
export function explorationRecordsForSystem(
  store: GameStateStore,
  systemAddress: number,
  /**
   * The System map and its star header (owner 2026-12-05: "I want systems from Spansh to get filled in with bodies on
   * the Scan route and System map"): his own scans first, then EDSM's and Spansh's bodies for the ones he has not
   * scanned (marked edsmHydrated: never counted as his). Without it, his own scans alone when he has any (the Scan
   * route merges the others itself, with their biology).
   */
  opts: { fill?: boolean } = {},
): ExplorationScanRecord[] {
  const prefix = `${systemAddress}:`;
  const byBodyId = new Map<number, ExplorationScanRecord>();
  for (const r of store.soldScansInSystem(systemAddress)) byBodyId.set(r.bodyId, r);
  for (const r of store.liveScansInSystem(systemAddress)) byBodyId.set(r.bodyId, r);
  if (opts.fill && byBodyId.size > 0) {
    for (const [key, r] of store.edsmExplorationByKey) if (key.startsWith(prefix) && !byBodyId.has(r.bodyId)) byBodyId.set(r.bodyId, r);
    for (const r of store.remoteSystems.get(systemAddress)?.records ?? []) if (!byBodyId.has(r.bodyId)) byBodyId.set(r.bodyId, r);
    return [...byBodyId.values()];
  }
  if (byBodyId.size > 0) return [...byBodyId.values()];
  for (const [key, r] of store.edsmExplorationByKey) if (key.startsWith(prefix)) byBodyId.set(r.bodyId, r);
  if (byBodyId.size > 0) return [...byBodyId.values()];
  // A system looked up from Spansh and never flown to (remoteSystems.ts).
  return [...(store.remoteSystems.get(systemAddress)?.records ?? [])];
}
