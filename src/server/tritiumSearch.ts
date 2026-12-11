/**
 * Find Tritium (R4, owner 2026-10-23): the nearest rings with Tritium hotspots and the nearest stations and carriers
 * selling it, ten of each, from a point (the system picked on the map, else the ship).
 *
 * Two Spansh searches on a press, nothing downloaded: `bodies/search` with `ring_signals` Tritium (about 18 KB for
 * ten bodies) and `stations/search` with Tritium in the market and supply above zero, markets seen in the last 30
 * days (a carrier's market goes stale as soon as it jumps; without the date the nearest "seller" to Sol was a carrier
 * last seen in 2022). Spansh takes `reference_coords`, so the point needs no system name. Held ten minutes per point.
 * EDEXO-API first while it is online (owner 2026-12-10; lookupPolicy.ts), Spansh for a list it can't give as Options
 * allows; Spansh alone while it is "coming soon" (plan-1.4.6 §90a, §96).
 */
import { askBothFor, edexoApiFirst, otherLookupsAllowed } from "./lookupPolicy.js";
import { TtlCache } from "../shared/colonize/ttlCache.js";
import { fetchJson, spanshGate } from "./colonize/httpGate.js";
import { playerBuyPriceOf } from "../shared/colonize/marketPrice.js";
import { errorText } from "./errorText.js";
import { edexoApiTritiumRings, edexoApiTritiumSellers } from "./edexoApiReads.js";

const BODIES_SEARCH = "https://spansh.co.uk/api/bodies/search";
const STATIONS_SEARCH = "https://spansh.co.uk/api/stations/search";
const TIMEOUT_MS = 20_000;
const LIMIT = 10;
/** A seller's market older than this is not listed. */
export const TRITIUM_MARKET_MAX_AGE_DAYS = 30;

export interface TritiumRing {
  system: string;
  body: string;
  ring: string;
  ringType: string;
  hotspots: number;
  distanceLy: number;
  /** The body from the arrival star. */
  distanceLs: number | null;
  x: number | null;
  y: number | null;
  z: number | null;
}

export interface TritiumSeller {
  system: string;
  station: string;
  type: string;
  carrier: boolean;
  pad: "L" | "M" | "S" | "";
  distanceLy: number;
  distanceLs: number | null;
  supply: number;
  /** What the commander pays, per tonne. */
  price: number;
  updatedAt: string | null;
  x: number | null;
  y: number | null;
  z: number | null;
}

export interface TritiumResult {
  from: { x: number; y: number; z: number };
  rings: TritiumRing[];
  sellers: TritiumSeller[];
  /** Set when one of the two searches failed; the other list still stands. */
  errors: string[];
  /** The lists EDEXO-API gave rows to ("rings", "sellers"). */
  fromEdexoApi?: Array<"rings" | "sellers">;
  /** The lists Spansh gave rows to; a list in both is the two merged, nearest first. */
  fromSpansh?: Array<"rings" | "sellers">;
  /** EDEXO-API was asked first (it is online; lookupPolicy.ts). */
  askedFirst?: "edexo-api";
}

type Obj = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const results = (payload: unknown): Obj[] =>
  payload && typeof payload === "object" && Array.isArray((payload as Obj).results)
    ? ((payload as Obj).results as unknown[]).filter((r): r is Obj => !!r && typeof r === "object")
    : [];

/** Every ring with a Tritium hotspot, in the bodies' order (nearest first). */
export function tritiumRingsFrom(payload: unknown, limit = LIMIT): TritiumRing[] {
  const out: TritiumRing[] = [];
  for (const b of results(payload)) {
    const rings = Array.isArray(b.rings) ? (b.rings as Obj[]) : [];
    for (const r of rings) {
      const signals = Array.isArray(r.signals) ? (r.signals as Obj[]) : [];
      const hotspots = signals.filter((s) => str(s.name) === "Tritium").reduce((n, s) => n + (num(s.count) ?? 0), 0);
      if (hotspots <= 0) continue;
      out.push({
        system: str(b.system_name),
        body: str(b.name),
        ring: str(r.name),
        ringType: str(r.type),
        hotspots,
        distanceLy: num(b.distance) ?? 0,
        distanceLs: num(b.distance_to_arrival),
        x: num(b.system_x),
        y: num(b.system_y),
        z: num(b.system_z),
      });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

function padOf(s: Obj): TritiumSeller["pad"] {
  if ((num(s.large_pads) ?? 0) > 0 || s.has_large_pad === true) return "L";
  if ((num(s.medium_pads) ?? 0) > 0) return "M";
  if ((num(s.small_pads) ?? 0) > 0) return "S";
  return "";
}

/** Stations and carriers with Tritium in stock, in Spansh's order (nearest first). */
export function tritiumSellersFrom(payload: unknown, limit = LIMIT): TritiumSeller[] {
  const out: TritiumSeller[] = [];
  for (const s of results(payload)) {
    const market = Array.isArray(s.market) ? (s.market as Obj[]) : [];
    const row = market.find((m) => str(m.commodity) === "Tritium");
    const supply = num(row?.supply) ?? 0;
    if (!row || supply <= 0) continue;
    const type = str(s.type);
    out.push({
      system: str(s.system_name),
      station: str(s.name),
      type,
      carrier: /carrier/i.test(type),
      pad: padOf(s),
      distanceLy: num(s.distance) ?? 0,
      distanceLs: num(s.distance_to_arrival),
      supply,
      price: playerBuyPriceOf(row) ?? 0,
      updatedAt: str(s.market_updated_at) || null,
      x: num(s.system_x),
      y: num(s.system_y),
      z: num(s.system_z),
    });
    if (out.length >= limit) break;
  }
  return out;
}

const cache = new TtlCache<string, TritiumResult>({ max: 20, ttlMs: 10 * 60 * 1000 });

/**
 * Two lists as one, nearest first, `limit` long: a row in both (same `key`) is kept once, the one `better` picks.
 * Exported for the tests.
 */
export function mergeNearest<T extends { distanceLy: number }>(
  a: readonly T[],
  b: readonly T[],
  key: (r: T) => string,
  better: (x: T, y: T) => T,
  limit = LIMIT,
): T[] {
  const byKey = new Map<string, T>();
  for (const r of [...a, ...b]) {
    const k = key(r);
    const had = byKey.get(k);
    byKey.set(k, had ? better(had, r) : r);
  }
  return [...byKey.values()].sort((x, y) => x.distanceLy - y.distanceLy).slice(0, limit);
}
const ringKey = (r: TritiumRing) => `${r.system}|${r.body}|${r.ring}`.toLowerCase();
const sellerKey = (r: TritiumSeller) => `${r.system}|${r.station}`.toLowerCase();
// The higher hotspot count (a newer scan may have found more); the newer market.
const betterRing = (x: TritiumRing, y: TritiumRing) => (y.hotspots > x.hotspots ? y : x);
const betterSeller = (x: TritiumSeller, y: TritiumSeller) => ((y.updatedAt ?? "") > (x.updatedAt ?? "") ? y : x);

export async function findTritium(from: { x: number; y: number; z: number }, nowMs = Date.now()): Promise<TritiumResult> {
  const key = `${Math.round(from.x)},${Math.round(from.y)},${Math.round(from.z)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const reference_coords = { x: from.x, y: from.y, z: from.z };
  const since = new Date(nowMs - TRITIUM_MARKET_MAX_AGE_DAYS * 86_400_000).toISOString();
  /*
    EDEXO-API while it is online (owner 2026-12-10, lookupPolicy.ts), and Spansh beside it as Options allows: its
    rings and markets come from EDDN since it started listening, so its list is far from whole (review 2026-12-11 A1:
    nearest ring 450 ly from Colonia where Spansh has one at 4.5 ly). Both lists merged, nearest first, until its
    weekly Spansh fill carries hotspots and its markets cover the 30 days. Spansh alone while it is not online.
  */
  /*
    Per front (review 2026-12-11 §1.5, edexoApiFronts.ts): rings are "hotspots", sellers "markets". A thin front asks
    both at once and merges them; a whole one takes EDEXO-API's list as final and asks Spansh only when it could not be
    asked; "others-only" in Options, or a front the service has off, asks Spansh alone.
  */
  const errors: string[] = [];
  const say = (what: string) => (e: unknown) => {
    errors.push(`${what}: ${errorText(e)}`);
    return null;
  };
  const spanshRingsAsk = () =>
    fetchJson(spanshGate, BODIES_SEARCH, {
      timeoutMs: TIMEOUT_MS,
      body: {
        filters: { ring_signals: [{ name: "Tritium", value: [1, 9999], comparison: "<=>" }] },
        sort: [{ distance: { direction: "asc" } }],
        size: LIMIT,
        page: 0,
        reference_coords,
      },
    }).catch(say("Rings"));
  const spanshSellersAsk = () =>
    fetchJson(spanshGate, STATIONS_SEARCH, {
      timeoutMs: TIMEOUT_MS,
      body: {
        filters: {
          market: [{ name: "Tritium", supply: { value: ["1", "999999999"], comparison: "<=>" } }],
          market_updated_at: { value: [since, "2100-01-01T00:00:00Z"], comparison: "<=>" },
        },
        sort: [{ distance: { direction: "asc" } }],
        size: LIMIT,
        page: 0,
        reference_coords,
      },
    }).catch(say("Sellers"));
  async function both<A>(
    front: "hotspots" | "markets",
    api: () => Promise<A[] | null | undefined>,
    spansh: () => Promise<unknown>,
  ): Promise<{ api: A[] | undefined; spansh: unknown; refused: boolean }> {
    const first = edexoApiFirst(front);
    const allowed = otherLookupsAllowed(front);
    if (!first) return { api: undefined, spansh: await spansh(), refused: false };
    if (askBothFor(front)) {
      const [a, b] = await Promise.all([api().catch(() => undefined), spansh()]);
      return { api: a ?? undefined, spansh: b, refused: false };
    }
    const a = (await api().catch(() => undefined)) ?? undefined;
    if (a !== undefined) return { api: a, spansh: null, refused: false };
    return allowed ? { api: undefined, spansh: await spansh(), refused: false } : { api: undefined, spansh: null, refused: true };
  }
  const [ringAsk, sellerAsk] = await Promise.all([
    both("hotspots", () => edexoApiTritiumRings(reference_coords, LIMIT), spanshRingsAsk),
    both("markets", () => edexoApiTritiumSellers(reference_coords, TRITIUM_MARKET_MAX_AGE_DAYS, LIMIT), spanshSellersAsk),
  ]);
  const apiRings = ringAsk.api;
  const apiSellers = sellerAsk.api;
  const bodies = ringAsk.spansh;
  const stations = sellerAsk.spansh;
  // Backup off and EDEXO-API without an answer: say so (an empty EDEXO-API list stands as its answer on a whole front).
  if (ringAsk.refused) errors.push("Rings: EDEXO-API could not be asked; Spansh is off as its backup (Options).");
  if (sellerAsk.refused) errors.push("Sellers: EDEXO-API could not be asked; Spansh is off as its backup (Options).");
  const spanshRings = bodies ? tritiumRingsFrom(bodies) : [];
  const spanshSellers = stations ? tritiumSellersFrom(stations) : [];
  const rings = mergeNearest(apiRings ?? [], spanshRings, ringKey, betterRing);
  const sellers = mergeNearest(apiSellers ?? [], spanshSellers, sellerKey, betterSeller);
  const result: TritiumResult = { from: reference_coords, rings, sellers, errors };
  const api = new Set([...(apiRings ?? []).map(ringKey), ...(apiSellers ?? []).map(sellerKey)]);
  const sp = new Set([...spanshRings.map(ringKey), ...spanshSellers.map(sellerKey)]);
  const fromApi: Array<"rings" | "sellers"> = [];
  const fromSp: Array<"rings" | "sellers"> = [];
  if (rings.some((r) => api.has(ringKey(r)))) fromApi.push("rings");
  if (sellers.some((r) => api.has(sellerKey(r)))) fromApi.push("sellers");
  if (rings.some((r) => sp.has(ringKey(r)))) fromSp.push("rings");
  if (sellers.some((r) => sp.has(sellerKey(r)))) fromSp.push("sellers");
  if (fromApi.length) result.fromEdexoApi = fromApi;
  if (fromSp.length) result.fromSpansh = fromSp;
  if (edexoApiFirst("hotspots") || edexoApiFirst("markets")) result.askedFirst = "edexo-api";
  // Kept ten minutes when every list was answered.
  if (!errors.length) cache.set(key, result);
  return result;
}
