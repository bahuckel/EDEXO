/**
 * Planetary nebulae (owner 2026-12-11: "check the age of those systems and compare it to others, if above n% its
 * possible to have one we will think of a way to mark it"; docs/research-pn-11122026.md). Two marks:
 * - known: the system is on EDAstro's list of planetary nebulae (data/exomastery/spatial-catalogue.json `planetary`,
 *   server/planetaryNebulae.ts);
 * - possible: its arrival star's age is known (a scan: his, or other commanders') and it is the kind of star a PN
 *   forms around. Every PN system of EDAstro's list is mass code e with a neutron star or a black hole for its arrival
 *   star, and every one the EDDN year scanned (2,241) is 250-366 My old; of 96,586 such remnants 400 My or older,
 *   none has one. The chance by age below is the share of those remnants (mass code e, scanned in the EDDN year
 *   2025-10-08..2026-10-28) that are on the list (docs/perf/1.4.6/pn_allscan.py). Systems somebody visited: a PN is seen
 *   from afar and flown to, so for a system nobody visited the share is likely lower.
 */

export type RemnantKind = "N" | "H";

/** A neutron star ("N") or a black hole ("H") from a journal star type or Spansh's / EDEXO-API's words; else null. */
export function remnantKind(starType: string | null | undefined): RemnantKind | null {
  const t = (starType ?? "").trim();
  if (t === "N" || /^neutron/i.test(t)) return "N";
  if (t === "H" || t === "SupermassiveBlackHole" || /black hole/i.test(t)) return "H";
  return null;
}

/**
 * [from age My, percent for a neutron star, percent for a black hole]; an age from one row's start to the next row's.
 * 330-399: few systems (54 neutron stars, 19 black holes), the shares rough. From 400: none in 96,586.
 */
export const PN_CHANCE_BY_AGE: readonly (readonly [number, number, number])[] = [
  [250, 16.3, 68.7],
  [260, 11.6, 57.9],
  [270, 7.6, 37.2],
  [280, 4.4, 30.8],
  [290, 3.5, 18.3],
  [300, 3.4, 13.5],
  [310, 2.1, 7.9],
  [330, 11, 5],
];
export const PN_AGE_TO = 400;

/**
 * The chance (percent) that a system with this arrival star and age holds a planetary nebula; null when it cannot
 * (not mass code e, not a remnant, or an age outside 250-399 My).
 */
export function pnChanceFromAge(massCode: string | null | undefined, starType: string | null | undefined, ageMy: number | null | undefined): number | null {
  if (massCode !== "e" || ageMy == null || !Number.isFinite(ageMy)) return null;
  const kind = remnantKind(starType);
  if (!kind || ageMy < PN_CHANCE_BY_AGE[0]![0] || ageMy >= PN_AGE_TO) return null;
  let row = PN_CHANCE_BY_AGE[0]!;
  for (const r of PN_CHANCE_BY_AGE) if (ageMy >= r[0]) row = r;
  return kind === "N" ? row[1] : row[2];
}

/** "Eos Brai KR-W e1-4 (Osprey Stellar Remnant)" → the system and the nebula's own name, when it has one. */
export function splitNebulaName(n: string): { system: string; label: string | null } {
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(n);
  return m ? { system: m[1]!.trim(), label: m[2]!.trim() || null } : { system: n.trim(), label: null };
}
