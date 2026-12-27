/**
 * EDEXO-API's answers for the fronts EDEXO asked Spansh for: system names as they are
 * typed, Find Tritium's rings and sellers, and a system's facts for the next-jump grid (main star age, honk body
 * count). Each returns `undefined` when the service can't be asked (down, breaker open): the caller
 * goes on as before.
 *
 * Order per front:
 * - names and system facts: EDEXO-API first, Spansh behind it (the names are the Spansh dump's, kept current by EDDN);
 * - Tritium: EDEXO-API and Spansh, as Options allows (tritiumSearch.ts, lookupPolicy.ts).
 */
import { sharedEdexoApi, type EdexoApiClient } from "./edexoApiClient.js";
import { edexoApiSystemAnswer, resetEdexoApiSystemAnswers } from "./edexoApiRemoteSystem.js";
import type { SpanshSystemHit } from "./spanshSystemHydration.js";
import type { TritiumRing, TritiumSeller } from "./tritiumSearch.js";

type Obj = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** System names starting with `q` (EDEXO-API /v1/names/prefix: 3 characters at least). */
export async function edexoApiNameHits(q: string, max = 25, api: EdexoApiClient = sharedEdexoApi()): Promise<SpanshSystemHit[] | undefined> {
  const t = q.trim();
  if (t.length < 3 || t.length > 80 || !api.usable) return undefined;
  const r = await api.getJson<{ names?: Obj[] }>(`/v1/names/prefix?q=${encodeURIComponent(t)}&limit=${Math.min(25, Math.max(1, max))}`);
  if (!r || !Array.isArray(r.names)) return undefined;
  const out: SpanshSystemHit[] = [];
  for (const n of r.names) {
    const id = Number(n.id64);
    const name = str(n.name);
    const [x, y, z] = [num(n.x), num(n.y), num(n.z)];
    if (!name || !Number.isFinite(id) || id <= 0) continue;
    // The id64 as a number, as Spansh's JSON gives it (the app's system addresses are numbers).
    out.push({ systemAddress: Math.trunc(id), starSystem: name, ...(x != null && y != null && z != null ? { x, y, z } : {}) });
  }
  return out;
}

/**
 * Somebody has been there: bodies scanned or an FSS count reported, both only possible in the system. A system
 * EDEXO-API knows only from a plotted route is not (EDDN navroute/1 puts every system of anybody's route in, and
 * Spansh's dump has those too): the HUD said "Discovered" for a system with 0 bodies, there
 * only from the commander's own plotted route, who then arrived first.
 */
const visited = (s: unknown): boolean => {
  const o = s && typeof s === "object" ? (s as Obj) : null;
  return !!o && ((Number(o.bodies) || 0) > 0 || (o.fssBodies != null && Number.isFinite(Number(o.fssBodies))));
};

/**
 * Which of these system names somebody has been to, by EDEXO-API (POST /v1/names, then POST /v1/systems for the ones
 * it knows; 1,000 a request): name as asked -> visited (see `visited`). The route ahead's "would I be first?" and the
 * planned route's check. `undefined` when it can't be asked.
 */
export async function edexoApiKnownNames(names: string[], api: EdexoApiClient = sharedEdexoApi()): Promise<Map<string, boolean> | undefined> {
  const want = [...new Set(names.map((n) => n.trim()).filter((n) => n && n.length <= 80))];
  const out = new Map<string, boolean>();
  for (let i = 0; i < want.length; i += 1000) {
    if (!api.usable) return undefined;
    const chunk = want.slice(i, i + 1000);
    // One request on a service with /v1/route (2b.2); an older one answers 404 (null): names, then systems.
    const one = await api.postJson<{ ids?: Record<string, string | null>; systems?: Record<string, unknown> }>("/v1/route", { names: chunk });
    if (one === undefined) return undefined;
    if (one && one.ids && typeof one.ids === "object" && one.systems && typeof one.systems === "object") {
      for (const n of chunk) {
        const id = one.ids[n];
        out.set(n, typeof id === "string" ? visited(one.systems[id]) : false);
      }
      continue;
    }
    const r = await api.postJson<{ ids?: Record<string, string | null> }>("/v1/names", { names: chunk });
    if (!r || !r.ids || typeof r.ids !== "object") return undefined;
    const idOf = new Map<string, string>();
    for (const n of chunk) {
      const id = r.ids[n];
      if (typeof id === "string") idOf.set(n, id);
      else out.set(n, false);
    }
    if (!idOf.size) continue;
    const sys = await api.postJson<{ systems?: Record<string, unknown> }>("/v1/systems", { ids: [...new Set(idOf.values())] });
    if (!sys || !sys.systems || typeof sys.systems !== "object") return undefined;
    for (const [n, id] of idOf) out.set(n, visited(sys.systems[id]));
  }
  return out;
}

const tritiumQuery = (from: { x: number; y: number; z: number }) =>
  `x=${from.x}&y=${from.y}&z=${from.z}`;

/** The nearest rings with Tritium hotspots (EDEXO-API /v1/hotspots), as Find Tritium lists them. */
export async function edexoApiTritiumRings(
  from: { x: number; y: number; z: number },
  limit = 10,
  api: EdexoApiClient = sharedEdexoApi(),
): Promise<TritiumRing[] | undefined> {
  if (!api.usable) return undefined;
  const r = await api.getJson<{ rings?: Obj[] }>(`/v1/hotspots?type=Tritium&${tritiumQuery(from)}&r=1000&limit=${limit}`);
  if (!r || !Array.isArray(r.rings)) return undefined;
  return r.rings.map((g) => {
    const system = str(g.system);
    // The ring's name without its system ("5 A Ring"); the body is the ring's name without " A Ring".
    const ring = str(g.ring);
    const full = ring ? `${system} ${ring}` : system;
    return {
      system,
      body: full.replace(/ [A-Z] Ring$/i, ""),
      ring: full,
      ringType: "",
      hotspots: num(g.count) ?? 0,
      distanceLy: num(g.distanceLy) ?? 0,
      distanceLs: null,
      x: num(g.x),
      y: num(g.y),
      z: num(g.z),
    };
  });
}

/** The nearest stations and carriers with Tritium in stock, markets seen in the last `maxAgeDays`. */
export const edexoApiTritiumSellers = (
  from: { x: number; y: number; z: number },
  maxAgeDays: number,
  limit = 10,
  api: EdexoApiClient = sharedEdexoApi(),
): Promise<TritiumSeller[] | undefined> => edexoApiSellers("tritium", from, { limit, carriers: true, maxAgeDays }, api);

/** As far as EDEXO-API looks for a market. */
export const MARKETS_WITHIN_LY = 500;
/** Its own limit when none is sent is 30 days: "any age" has to be said. */
const ANY_AGE_DAYS = 3650;

/** A station with a good in stock; asked for several, what it has of the others, in the order asked. */
export type GoodsSeller = TritiumSeller & { also?: { supply: number; price: number }[] };

/**
 * The nearest stations with a good in stock, by the game's symbol for it (EDEXO-API /v1/commodity), up to
 * MARKETS_WITHIN_LY away. `maxAgeDays` 0 or left out: a market of any age. With `also` only those that have these too;
 * an EDEXO-API that does not know the question yet gives the first good's sellers, without their `also`.
 */
export async function edexoApiSellers(
  symbol: string,
  from: { x: number; y: number; z: number },
  want: { limit: number; carriers: boolean; maxAgeDays?: number; minStock?: number; also?: readonly string[] },
  api: EdexoApiClient = sharedEdexoApi(),
): Promise<GoodsSeller[] | undefined> {
  if (!api.usable) return undefined;
  const r = await api.getJson<{ stations?: Obj[] }>(
    `/v1/commodity/${encodeURIComponent(symbol)}?mode=buy&${tritiumQuery(from)}&r=${MARKETS_WITHIN_LY}&limit=${want.limit}${want.carriers ? "&carriers=1" : ""}&maxAgeDays=${
      want.maxAgeDays || ANY_AGE_DAYS
    }${want.minStock ? `&minQty=${want.minStock}` : ""}&sort=distance${want.also?.length ? `&also=${want.also.map(encodeURIComponent).join(",")}` : ""}`,
  );
  // 404: the service knows no market with it at all; an empty list, not a failure.
  if (r === null) return [];
  if (!r || !Array.isArray(r.stations)) return undefined;
  return r.stations.map((s) => {
    const pads = Array.isArray(s.pads) ? (s.pads as unknown[]).map((p) => num(p) ?? 0) : [];
    const type = str(s.type);
    return {
      system: str(s.system),
      station: str(s.name),
      type,
      carrier: s.carrier === true || /carrier/i.test(type),
      pad: (pads[2] ?? 0) > 0 ? "L" : (pads[1] ?? 0) > 0 ? "M" : (pads[0] ?? 0) > 0 ? "S" : "",
      distanceLy: num(s.distanceLy) ?? 0,
      distanceLs: num(s.distLs),
      supply: num(s.stock) ?? 0,
      price: num(s.buy) ?? 0,
      updatedAt: str(s.updated) || null,
      x: num(s.x),
      y: num(s.y),
      z: num(s.z),
      ...(Array.isArray(s.goods) ? { also: (s.goods as Obj[]).slice(1).map((g) => ({ supply: num(g.stock) ?? 0, price: num(g.buy) ?? 0 })) } : {}),
    };
  });
}

export interface EdexoApiSystemFacts {
  /** The main star's age (My), when a scan of it reached EDEXO-API. */
  age: number | null;
  /** The honk's body count. */
  bodies: number | null;
  /** The main star's type in EDEXO-API's words ("Neutron Star"), with its age for the planetary nebula chance. */
  mainStar?: string | null;
}

const factsCache = new Map<number, { at: number; facts: EdexoApiSystemFacts | null }>();
const FACTS_TTL_MS = 30 * 60_000;

/**
 * Other commanders' facts of a system from EDEXO-API /v1/system (the next-jump grid's middle step, between his own
 * scans and the dice). Kept 30 minutes per system; null when the service does not know the system.
 */
export async function edexoApiSystemFacts(address: number, api: EdexoApiClient = sharedEdexoApi(), now = Date.now()): Promise<EdexoApiSystemFacts | null | undefined> {
  if (!Number.isSafeInteger(address) || address <= 0) return undefined;
  const hit = factsCache.get(address);
  if (hit && now - hit.at < FACTS_TTL_MS) return hit.facts;
  if (!api.usable) return undefined;
  // The same answer the jump's look-up asked for (edexoApiSystemAnswer): no second request.
  const r = (await edexoApiSystemAnswer(address, api, now)) as { system?: Obj; bodies?: Obj[] } | null | undefined;
  if (r === undefined) return undefined;
  let facts: EdexoApiSystemFacts | null = null;
  if (r?.system) {
    const bodies = Array.isArray(r.bodies) ? r.bodies : [];
    const stars = bodies.filter((b) => b.kind === 1);
    const main = stars.find((b) => b.main === true) ?? stars.find((b) => b.bodyId === 0);
    const age = num(main?.age);
    // The honk's count (fssBodies), not `bodies` (how many it holds scanned: an arrival star alone reads 1).
    const count = num(r.system.fssBodies);
    const mainStar = typeof main?.type === "string" ? main.type : typeof r.system.mainStar === "string" ? r.system.mainStar : null;
    facts = { age: age != null && age >= 0 ? age : null, bodies: count != null && count > 0 ? count : null, mainStar };
    if (facts.age == null && facts.bodies == null) facts = null;
  }
  factsCache.set(address, { at: now, facts });
  if (factsCache.size > 500) factsCache.delete(factsCache.keys().next().value!);
  return facts;
}

/** Tests: forget the facts kept per system. */
export function resetEdexoApiFactsCache(): void {
  factsCache.clear();
  resetEdexoApiSystemAnswers();
}

/** EDEXO Trader's search as sent to EDEXO-API /v1/trade/routes (its trade.ts): empty limits are no limit. */
export interface TradeSearch {
  x: number;
  y: number;
  z: number;
  cargo: number;
  pad: "S" | "M" | "L";
  r?: number | null;
  hop?: number | null;
  maxLs?: number | null;
  maxAgeDays?: number | null;
  carriers?: boolean;
  surface?: boolean;
  prohibited?: boolean;
  permit?: boolean;
  anarchy?: boolean;
  unusual?: boolean;
  round?: boolean;
  limit?: number;
}

/** The query string of a trade search (only the limits that are set; switches as 1 / 0). */
export function tradeSearchQuery(q: TradeSearch): string {
  const p = new URLSearchParams();
  const put = (k: string, v: number | null | undefined) => {
    if (typeof v === "number" && Number.isFinite(v)) p.set(k, String(v));
  };
  put("x", q.x);
  put("y", q.y);
  put("z", q.z);
  put("cargo", Math.max(1, Math.round(q.cargo)));
  p.set("pad", q.pad);
  put("r", q.r);
  put("hop", q.hop);
  put("maxLs", q.maxLs);
  put("maxAgeDays", q.maxAgeDays);
  if (q.carriers) p.set("carriers", "1");
  if (q.surface === false) p.set("surface", "0");
  if (q.prohibited === false) p.set("prohibited", "0");
  if (q.permit === false) p.set("permit", "0");
  if (q.anarchy === false) p.set("anarchy", "0");
  if (q.unusual === false) p.set("unusual", "0");
  if (q.round) p.set("round", "1");
  put("limit", q.limit);
  return p.toString();
}

/** A trade search may take seconds on a cold service: its own limit, and no breaker (getJsonAnswer). */
export const TRADE_SEARCH_TIMEOUT_MS = 25_000;

/**
 * EDEXO Trader's search. `routes`: the answer; `none`: the service has no trade search (a 404, or its 503 "not
 * available here"); `error`: what went wrong, in the service's words when it said any (status 0: not asked / reached).
 */
export async function edexoApiTradeRoutes(
  q: TradeSearch,
  api: EdexoApiClient = sharedEdexoApi(),
): Promise<{ routes: Obj } | { none: true; said?: string } | { error: string; status: number }> {
  const a = await api.getJsonAnswer<Obj>(`/v1/trade/routes?${tradeSearchQuery(q)}`, TRADE_SEARCH_TIMEOUT_MS);
  if (a.value && typeof a.value === "object" && Array.isArray(a.value.routes)) return { routes: a.value };
  if (a.status === 404 || (a.status === 200 && a.value === null)) return { none: true };
  if (a.status === 503) return { none: true, said: a.error };
  return { error: a.error ?? "EDEXO-API gave no routes.", status: a.status };
}
