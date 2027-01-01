import { compareBuyStationHits } from "./buyStationSort";
import { resourceNeedId } from "./commodityKey";
import { bestGalaxyLyFromSites, constructionHopLy, isKnownLy, type Ly } from "./systemDistanceLy";
import type { MaterialBuyListing } from "./materialBuyIndexTypes";
import type { BasketCheckoutBundle, DepotSnapshot } from "./types";
import type { ShopHistoryEntry } from "./shopHistory";

const GALAXY_DISTANCE_TARGET_CAP = 400;

/** Systems that need Milky Way Ly from construction refs (shops + indexed buy stations). */
export function collectGalaxyDistanceTargets(args: {
  shopHistory: ShopHistoryEntry[];
  checkoutBundle?: BasketCheckoutBundle | null;
  cap?: number;
  /** Extra seller systems (e.g. Search tab material hits). */
  extraSellerSystems?: string[];
}): string[] {
  const cap = args.cap ?? GALAXY_DISTANCE_TARGET_CAP;
  const sellers = new Set<string>();
  const shops = new Set<string>();

  for (const plan of args.checkoutBundle?.plans ?? []) {
    for (const mat of plan.materialListings ?? []) {
      for (const hit of mat.stations) {
        const s = hit.systemName.trim();
        if (s) sellers.add(s);
      }
    }
    for (const e of plan.catalogStations ?? []) {
      const s = e.systemName.trim();
      if (s) sellers.add(s);
    }
  }
  for (const h of args.shopHistory) {
    const s = h.systemName.trim();
    if (s) shops.add(s);
  }
  for (const raw of args.extraSellerSystems ?? []) {
    const s = raw.trim();
    if (s) sellers.add(s);
  }

  const out: string[] = [];
  for (const s of sellers) {
    if (out.length >= cap) return out;
    out.push(s);
  }
  for (const s of shops) {
    if (out.length >= cap) return out;
    if (!sellers.has(s)) out.push(s);
  }
  return out;
}

/**
 * Seller systems that still lack their Ly from one of the sites. From every site, not from any: with a second site, a
 * seller measured only from the first had no distance at all as soon as the second one came first.
 */
export function filterUnresolvedGalaxyDistanceTargets(
  constructionRefs: string[],
  targets: string[],
  distanceMap: Record<string, number>,
): string[] {
  const refs = constructionRefs.map((s) => s.trim()).filter(Boolean);
  if (!refs.length) return [];
  const out: string[] = [];
  for (const raw of targets) {
    const t = raw.trim();
    if (!t) continue;
    if (refs.some((ref) => !isKnownLy(constructionHopLy(ref, t, distanceMap)))) out.push(t);
  }
  return out;
}

/** The systems being built in: all of them, and for each commodity those that still need it. */
export type BuildSites = { all: string[]; needing: Map<string, string[]> };

export function buildSites(depots: DepotSnapshot[], all: string[]): BuildSites {
  const needing = new Map<string, string[]>();
  for (const d of depots) {
    const system = d.starSystem?.trim();
    if (!system) continue;
    for (const r of d.resources) {
      const id = r.required > r.provided ? resourceNeedId(r) : "";
      if (!id) continue;
      const systems = needing.get(id) ?? [];
      if (!systems.includes(system)) needing.set(id, [...systems, system]);
    }
  }
  return { all: all.map((s) => s.trim()).filter(Boolean), needing };
}

/**
 * How far a seller of this commodity is: from the nearest site that needs it, when that is measured, else from the
 * nearest site. Null while nobody has measured it from any.
 */
export function sellerLyForNeed(
  sellerSystem: string,
  commodityId: string,
  sites: BuildSites,
  distanceMap: Record<string, number>,
): Ly {
  return (
    bestGalaxyLyFromSites(sellerSystem, sites.needing.get(commodityId) ?? [], distanceMap) ??
    bestGalaxyLyFromSites(sellerSystem, sites.all, distanceMap)
  );
}

/**
 * Set distanceLy only from 3D galaxy coords (colonization site → seller).
 * Spansh/index Ly is never shown — unknown stays null until EDSM coords resolve.
 */
export function enrichMaterialListingsGalaxyLy(
  listings: MaterialBuyListing[],
  sites: BuildSites,
  distanceMap: Record<string, number>,
  shopHistory: ShopHistoryEntry[] = [],
): MaterialBuyListing[] {
  if (!sites.all.length || !Object.keys(distanceMap).length) return listings;
  return listings.map((mat) => ({
    ...mat,
    stations: [...mat.stations]
      .map((hit) => {
        const galaxy = sellerLyForNeed(hit.systemName, mat.id, sites, distanceMap);
        if (galaxy == null) return hit;
        return galaxy === hit.distanceLy ? hit : { ...hit, distanceLy: galaxy };
      })
      .sort((a, b) => compareBuyStationHits(a, b, shopHistory)),
  }));
}
