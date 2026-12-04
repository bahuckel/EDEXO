/**
 * The system numbers of a boxel that are nebulae (owner 2026-12-04: Dryi Aoc AA-A h60, Mynoaw AA-A h23 and Eor Aoc
 * AA-A h70 are nebulae, not systems): EDAstro's named nebulae in the shipped spatial catalogue, by boxel prefix
 * ("Dryi Aoc AA-A h"). Used by the boxel card's names (expeditionService.ts) and the galaxy-wide Wolf-Rayet list
 * (wolfRayetList.ts).
 */
import type { SpatialCatalogue } from "../shared/spatialGates.js";

const nebulaNumbers = new WeakMap<SpatialCatalogue, Map<string, Set<number>>>();

export function nebulaNumbersIn(catalogue: SpatialCatalogue | null, prefix: string): Set<number> {
  if (!catalogue) return new Set();
  let byPrefix = nebulaNumbers.get(catalogue);
  if (!byPrefix) {
    byPrefix = new Map();
    for (const p of catalogue.nebulae) {
      const m = /^(.*?)(\d+)$/.exec(p.n.trim());
      if (!m) continue;
      const k = m[1]!.toLowerCase();
      if (!byPrefix.has(k)) byPrefix.set(k, new Set());
      byPrefix.get(k)!.add(Number(m[2]));
    }
    nebulaNumbers.set(catalogue, byPrefix);
  }
  return byPrefix.get(prefix.toLowerCase()) ?? new Set();
}
