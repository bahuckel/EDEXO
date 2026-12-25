/** What a system holds, counted from its scanned bodies: its stars by type, its planets by class, and their features. */
import type { SystemContentsDTO } from "../shared/dto/routeSystem.js";
import type { ExplorationScanRecord } from "../shared/types.js";
import { isTerraformableState } from "../shared/terraformState.js";
import { explorationRecordIsStellar } from "./explorationStellar.js";

/** An asteroid cluster of a belt: scanned like a body, but no body of its own. */
export const isBelt = (r: ExplorationScanRecord) =>
  /asteroidcluster/i.test((r.bodyType ?? "").replace(/\s+/g, "")) || /belt cluster/i.test(r.bodyName ?? "");

const has = (v: string | undefined) => !!v?.trim() && !/^(none|no )/i.test(v.trim());

/** Null when no body of it has a scan. */
export function systemContents(records: readonly ExplorationScanRecord[]): SystemContentsDTO | null {
  const stars = new Map<string, number>();
  const planets = new Map<string, number>();
  const out = { landable: 0, landableAtmosphere: 0, terraformable: 0, ringed: 0, volcanic: 0 };
  let farthestLs = 0;
  let clusters = 0;
  // The arrival star first, then the rest as the scans list them.
  for (const r of [...records].sort((a, b) => (a.distanceFromArrivalLs ?? Infinity) - (b.distanceFromArrivalLs ?? Infinity))) {
    if (r.isSynthetic) continue;
    if (isBelt(r)) {
      clusters++;
      continue;
    }
    const star = explorationRecordIsStellar(r);
    const type = star ? r.starType : r.planetClass;
    if (!type) continue;
    const into = star ? stars : planets;
    into.set(type, (into.get(type) ?? 0) + 1);
    farthestLs = Math.max(farthestLs, r.distanceFromArrivalLs ?? 0);
    if ((r.ringCount ?? 0) > 0) out.ringed++;
    if (star) continue;
    if (r.landable) {
      out.landable++;
      if (has(r.atmosphereType) || (!r.atmosphereType && has(r.atmosphere))) out.landableAtmosphere++;
    }
    if (isTerraformableState(r.terraformState)) out.terraformable++;
    if (has(r.volcanism)) out.volcanic++;
  }
  if (!stars.size && !planets.size) return null;
  return {
    stars: [...stars].map(([type, n]) => ({ type, n })),
    planets: [...planets].map(([type, n]) => ({ type, n })).sort((a, b) => b.n - a.n || a.type.localeCompare(b.type)),
    ...out,
    clusters,
    farthestLs: Math.round(farthestLs),
  };
}
