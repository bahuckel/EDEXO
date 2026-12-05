/**
 * Systems whose main star is a giant or supergiant, by id64 (owner 2026-12-05: "do the galaxy index giant file"; VY
 * Canis Majoris is a red supergiant). The galaxy index keeps a giant main star under its letter and marks only that
 * some star of the system is a giant (shared/galaxyTraits.ts "SG"), so its cards called an M red giant "M (Red
 * dwarf)". data/boxel/main-giants.bin (docs/perf/1.4.5/main_giants_build.py, from Spansh's dump: 262,943 systems,
 * 2.4 MB) names the giant, by id64, so a new index release does not stale it.
 *
 * Format (little-endian): "EDXGNT01" | u32 count | count × u64 id64 ascending | count × u8 kind.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** The file's kinds as the journal's StarType (shared/starTypeNames.ts names them). */
const KIND_CODE = ["", "M_RedGiant", "K_OrangeGiant", "M_RedSuperGiant", "A_BlueWhiteSuperGiant", "B_BlueWhiteSuperGiant", "F_WhiteSuperGiant", "G_WhiteSuperGiant"];

const MAGIC = "EDXGNT01";

export interface MainGiants {
  ids: BigUint64Array;
  kinds: Uint8Array;
}

export function parseMainGiants(buf: Buffer): MainGiants | null {
  if (buf.length < 12 || buf.toString("ascii", 0, 8) !== MAGIC) return null;
  const n = buf.readUInt32LE(8);
  if (buf.length < 12 + n * 9) return null;
  // Copied into aligned arrays: the Buffer may sit at any offset of its pool.
  const ids = new BigUint64Array(n);
  for (let i = 0; i < n; i++) ids[i] = buf.readBigUInt64LE(12 + i * 8);
  const kinds = new Uint8Array(buf.subarray(12 + n * 8, 12 + n * 9));
  return { ids, kinds };
}

const cache = new Map<string, MainGiants | null>();

export function loadMainGiants(root: string): MainGiants | null {
  const file = path.join(root, "data", "boxel", "main-giants.bin");
  if (cache.has(file)) return cache.get(file)!;
  let g: MainGiants | null = null;
  try {
    g = existsSync(file) ? parseMainGiants(readFileSync(file)) : null;
  } catch {
    g = null;
  }
  cache.set(file, g);
  return g;
}

/** The main star's StarType when it is a giant ("M_RedGiant", "A_BlueWhiteSuperGiant" …), else null. */
export function mainGiantOf(g: MainGiants | null, id64: bigint | number | string | null | undefined): string | null {
  if (!g || id64 == null || id64 === "") return null;
  let key: bigint;
  try {
    key = BigInt(id64);
  } catch {
    return null;
  }
  let lo = 0;
  let hi = g.ids.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = g.ids[mid]!;
    if (v === key) return KIND_CODE[g.kinds[mid]!] || null;
    if (v < key) lo = mid + 1;
    else hi = mid - 1;
  }
  return null;
}
