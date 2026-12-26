/**
 * Where to pick up a raw material (owner 2026-12-13: the shopping list needs "a nearby system/body where you can get
 * the required materials"): landable bodies near the ship whose surface carries the element, from Spansh's body
 * search, the nearest of the rich ones first.
 *
 * Shares differ by element (Polonium tops out near 2 %, Iron near 40 %), so no fixed floor fits: the 40 nearest
 * landable bodies with the element are asked for, and the nearest few holding at least RICH of the best share among
 * them are listed, with the nearest of all beside them when it is not one of those. Spansh's filter wants the share as
 * `share: [min, max]` (a `value` range is ignored, 2026-12-13) and the element's name as the game writes it.
 *
 * Spansh only: EDEXO-API keeps no body materials. Asked on a press, held ten minutes per element and point; Options'
 * "EDEXO-API only" turns it off (lookupPolicy.ts).
 */
import { TtlCache } from "../shared/colonize/ttlCache.js";
import { fetchJson, spanshGate } from "./colonize/httpGate.js";
import { edexoApiFirst, otherLookupsAllowed } from "./lookupPolicy.js";

const BODIES_SEARCH = "https://spansh.co.uk/api/bodies/search";
const TIMEOUT_MS = 20_000;
const ASK = 40;
/** A body at this share of the best among the nearest counts as rich. */
export const RICH = 0.75;
const LIST = 3;

export interface MaterialBody {
  system: string;
  body: string;
  /** Percent of the surface's materials. */
  share: number;
  distanceLy: number;
  distanceLs: number | null;
  x: number | null;
  y: number | null;
  z: number | null;
}

export interface MaterialBodiesResult {
  material: string;
  from: { x: number; y: number; z: number };
  /** The nearest rich bodies, nearest first; the nearest of all first when it is not rich. */
  bodies: MaterialBody[];
  /** The best share among the bodies asked about. */
  bestShare: number | null;
  error?: string;
}

type Obj = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Spansh's bodies with the element's share, in its order (nearest first). */
export function materialBodiesFrom(payload: unknown, material: string): MaterialBody[] {
  const rows = payload && typeof payload === "object" && Array.isArray((payload as Obj).results) ? ((payload as Obj).results as unknown[]) : [];
  const out: MaterialBody[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const b = r as Obj;
    const mats = Array.isArray(b.materials) ? (b.materials as Obj[]) : [];
    const share = num(mats.find((m) => str(m.name).toLowerCase() === material.toLowerCase())?.share);
    if (share == null || share <= 0) continue;
    out.push({
      system: str(b.system_name),
      body: str(b.name),
      share,
      distanceLy: num(b.distance) ?? 0,
      distanceLs: num(b.distance_to_arrival),
      x: num(b.system_x),
      y: num(b.system_y),
      z: num(b.system_z),
    });
  }
  return out;
}

/** The nearest `list` rich bodies (share at least RICH of the best), and the nearest of all first when it is not one. */
export function pickMaterialBodies(bodies: readonly MaterialBody[], list = LIST): { bodies: MaterialBody[]; bestShare: number | null } {
  if (!bodies.length) return { bodies: [], bestShare: null };
  const near = [...bodies].sort((a, b) => a.distanceLy - b.distanceLy);
  const best = Math.max(...near.map((b) => b.share));
  const rich = near.filter((b) => b.share >= RICH * best).slice(0, list);
  const out = rich[0] === near[0] ? rich : [near[0]!, ...rich];
  return { bodies: out, bestShare: best };
}

const cache = new TtlCache<string, MaterialBodiesResult>({ max: 60, ttlMs: 10 * 60 * 1000 });

export async function findMaterialBodies(material: string, from: { x: number; y: number; z: number }): Promise<MaterialBodiesResult> {
  const name = material.trim();
  const key = `${name.toLowerCase()}|${Math.round(from.x)},${Math.round(from.y)},${Math.round(from.z)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  if (edexoApiFirst("systems") && !otherLookupsAllowed("systems"))
    return { material: name, from, bodies: [], bestShare: null, error: "Look-ups are set to EDEXO-API only, which keeps no body materials (Options → Online data)." };
  const payload = await fetchJson(spanshGate, BODIES_SEARCH, {
    timeoutMs: TIMEOUT_MS,
    body: {
      filters: { materials: [{ name, share: [0.0001, 100], comparison: "<=>" }], is_landable: { value: true } },
      sort: [{ distance: { direction: "asc" } }],
      size: ASK,
      page: 0,
      reference_coords: { x: from.x, y: from.y, z: from.z },
    },
  });
  const picked = pickMaterialBodies(materialBodiesFrom(payload, name));
  const result: MaterialBodiesResult = { material: name, from, ...picked };
  cache.set(key, result);
  return result;
}
