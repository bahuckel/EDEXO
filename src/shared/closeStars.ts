/**
 * Two star finds for My discoveries' Stars tab (owner 2026-12-02: "stars in the same system who are extremely close to
 * each other ... almost touching", and "systems that are less than 1000 Ls from each other").
 *
 * Almost touching: two stars orbiting the same barycentre (their first parent the same Null, nothing else on it); at
 * their closest (the sum of both semi-major axes × (1 − eccentricity)) the gap between their surfaces (less both
 * radii). Measured on every such pair the EDDN year scanned (5.4 million; docs/perf/boxel-props-02122026/
 * close_stars.py): the game keeps about one light second between them — under 1 ls 18 pairs, under 1.2 ls 0.1 %,
 * under {@link ALMOST_TOUCHING_LS} 1 %, under 2 ls 2.4 %, under 5 ls 6.8 %.
 *
 * Shared position: positions are whole 1/32 ly (about 16,400 ls), so systems under 1,000 ls apart sit at the
 * identical position: 46 such places in Spansh's 207.5 million systems (twinSystems.gen.ts), and any two of his own
 * visited systems whose journal positions are the same.
 */
import { LIGHT_SECOND_METERS } from "./journalPhysics.js";
import { TWIN_SYSTEM_SETS } from "./twinSystems.gen.js";

/** Surface gap at closest approach under this many light seconds: the closest 1 % of binary pairs. */
export const ALMOST_TOUCHING_LS = 1.5;

export interface StarOrbit {
  /** Anything the caller keys its rows by. */
  key: string;
  name: string;
  /** The barycentre it orbits, when its first parent is one (journal Parents: `Null`). */
  barycentre: number | null;
  semiMajorAxisM?: number | null;
  eccentricity?: number | null;
  radiusM?: number | null;
}

/** For each star of one system that almost touches its partner: the surface gap at closest approach and the partner. */
export function almostTouching(stars: readonly StarOrbit[], belowLs = ALMOST_TOUCHING_LS): Map<string, { gapLs: number; with: string }> {
  const out = new Map<string, { gapLs: number; with: string }>();
  const byBary = new Map<number, StarOrbit[]>();
  for (const s of stars) {
    if (s.barycentre == null) continue;
    const list = byBary.get(s.barycentre);
    if (list) list.push(s);
    else byBary.set(s.barycentre, [s]);
  }
  for (const pair of byBary.values()) {
    if (pair.length !== 2) continue;
    const [a, b] = pair as [StarOrbit, StarOrbit];
    const nums = [a.semiMajorAxisM, b.semiMajorAxisM, a.radiusM, b.radiusM];
    if (!nums.every((x) => typeof x === "number" && Number.isFinite(x))) continue;
    const e = Math.max(a.eccentricity ?? 0, b.eccentricity ?? 0);
    const gapLs = ((a.semiMajorAxisM! + b.semiMajorAxisM!) * (1 - e) - a.radiusM! - b.radiusM!) / LIGHT_SECOND_METERS;
    if (!(gapLs < belowLs)) continue;
    const round = Math.round(gapLs * 100) / 100;
    out.set(a.key, { gapLs: round, with: b.name });
    out.set(b.key, { gapLs: round, with: a.name });
  }
  return out;
}

let twins: Map<number, string[]> | null = null;
/** The other systems known at the same position as `systemAddress` (twinSystems.gen.ts); empty when none. */
export function knownTwinsOf(systemAddress: number): readonly string[] {
  if (!twins) {
    twins = new Map();
    for (const set of TWIN_SYSTEM_SETS)
      for (const [id] of set) twins.set(id, set.filter(([other]) => other !== id).map(([, name]) => name));
  }
  return twins.get(systemAddress) ?? [];
}

/** Systems at the same journal position among `positions` (address → name and position): address → the others' names. */
export function sharedPositions(
  positions: Iterable<[address: number, name: string, pos: { x: number; y: number; z: number }]>,
): Map<number, string[]> {
  const byPos = new Map<string, [number, string][]>();
  for (const [addr, name, p] of positions) {
    const k = `${Math.round(p.x * 32)},${Math.round(p.y * 32)},${Math.round(p.z * 32)}`;
    const list = byPos.get(k);
    if (list) list.push([addr, name]);
    else byPos.set(k, [[addr, name]]);
  }
  const out = new Map<number, string[]>();
  for (const list of byPos.values()) {
    if (list.length < 2) continue;
    for (const [addr] of list) out.set(addr, list.filter(([a]) => a !== addr).map(([, n]) => n));
  }
  return out;
}
