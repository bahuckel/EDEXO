/** The fields EDDN messages share, read once for the consumer, the watch and the scoreboard. */

export const BIOLOGICAL_SIGNAL = "$SAA_SignalType_Biological;";
export const GEOLOGICAL_SIGNAL = "$SAA_SignalType_Geological;";

export const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
export const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);

/** `StarPos` as a point; null when it is not three numbers. */
export function readCoords(m: Record<string, unknown>): { x: number; y: number; z: number } | null {
  const p = m.StarPos;
  if (!Array.isArray(p) || p.length < 3) return null;
  const [x, y, z] = p.map(num);
  return x != null && y != null && z != null ? { x, y, z } : null;
}

/** How many biological and geological signals the message counts; null for a kind it does not mention. */
export function readSignals(m: Record<string, unknown>): { bio: number | null; geo: number | null } {
  let bio: number | null = null;
  let geo: number | null = null;
  if (Array.isArray(m.Signals))
    for (const s of m.Signals) {
      if (!s || typeof s !== "object") continue;
      const { Type, Count } = s as { Type?: unknown; Count?: unknown };
      if (typeof Count !== "number") continue;
      if (Type === BIOLOGICAL_SIGNAL) bio ??= Count;
      else if (Type === GEOLOGICAL_SIGNAL) geo ??= Count;
    }
  return { bio, geo };
}

/** The genera a surface scan names. */
export function readGenuses(m: Record<string, unknown>): string[] {
  if (!Array.isArray(m.Genuses)) return [];
  return m.Genuses.flatMap((g) => str(g && typeof g === "object" ? (g as { Genus?: unknown }).Genus : null) ?? []);
}
