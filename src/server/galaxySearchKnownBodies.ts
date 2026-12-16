/**
 * "Known bodies, first footfall open" (plan-galaxy-search-11122026, owner's pick 2026-12-11 "plan it now, build after
 * 1.4.6"; built 2026-12-13): the bodies somebody has scanned that nobody has walked on yet, near the ship, for the
 * Expedition drawer beside the boxel hunt (which stays EDEXO's answer for systems nobody has visited at all).
 *
 * 1. EDEXO-API's galaxy search (POST /v1/galaxy/bodies): landable, biology signals 1+, first footfall open, near the
 *    ship, the nearest 200. With "unknown" bodies included (the default, owner's call open: shown and marked, never as
 *    open) it is asked twice: the open ones, then open-or-unknown, so the nearest unknowns cannot crowd the open ones
 *    out of the 200.
 * 2. One POST /v1/route with bodies for those systems (edexoApiSystemDumps): each system whole, for the predictor's
 *    star, sibling and logged-species gates.
 * 3. The app's own species predictor on them (computeBodyUncached, as the route's system values run it): the service
 *    never predicts, EDEXO's model stays in the app.
 * 4. Ranked by expected value per jump, as the Expedition hunt ranks boxels: a system's value over the jumps to it.
 *
 * Not offered when Options' Look-ups is "Spansh and EDSM only" (Spansh has no footfall flags), nor while EDEXO-API is
 * not online. EDEXO-API's "no record" is an answer: nothing is asked of Spansh or EDSM on a miss.
 */
import type { GameStateStore } from "./gameState.js";
import type { RemoteSystemRecord } from "../shared/types.js";
import { bodyKey } from "../shared/bodyKey.js";
import type { KnownBodiesDTO, KnownBodiesStatusDTO, KnownBodyDTO, KnownSystemDTO } from "../shared/dto/expedition.js";
import { sharedEdexoApi, type EdexoApiClient } from "./edexoApiClient.js";
import { edexoApiAvailable } from "./edexoApiUploader.js";
import { galaxyFootfallSearch } from "./edexoApiFronts.js";
import { edexoApiSystemDumps } from "./edexoApiRemoteSystem.js";
import { lookupMode } from "./lookupPolicy.js";
import { remoteBodyStates, remoteFromEdexoApiDump } from "./remoteSystems.js";
import { computeBodyUncached } from "./bodyCompute.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "./speciesDb.js";
import { triageInputsFromBodies, triageRow } from "../shared/systemTriage.js";

type Xyz = { x: number; y: number; z: number };
type Obj = Record<string, unknown>;

/** Bodies asked of the service per search (plan §4: "limit 200"). */
export const KNOWN_BODIES_LIMIT = 200;
/**
 * How long a galaxy search may take: EDEXO-API stops one at 20 s (DuckDB interrupt, a 503 with its words), plus the
 * way there and back. The look-ups' 8 s cut the owner's first 1,000 ly search on the NAS (2026-12-13): "EDEXO-API was
 * not reached" while the service went on to answer it, and the time-out counted against the whole service (breaker).
 */
export const GALAXY_SEARCH_TIMEOUT_MS = 25_000;
/**
 * Asked first when the radius is bigger: the answer is the nearest KNOWN_BODIES_LIMIT bodies, so when this sphere
 * already holds more ("more"), the bigger one would bring the same ones, slower (2026-12-13 at the owner's position:
 * the nearest 200 open bodies within 684 ly; 5,000 ly on the NAS 11.9 s from a sparse spot, past the old 8 s).
 * Up to 1,360 ly the service narrows by its 160 ly cells; past that it reads the whole file.
 */
export const KNOWN_BODIES_FIRST_LY = 1000;
/** The service's near search reaches this far (EDEXO-API NEAR_MAX_LY). */
export const KNOWN_BODIES_MAX_RADIUS_LY = 5000;
export const KNOWN_BODIES_RADII = [250, 500, 1000, 2000, 5000] as const;
/** First footfall pays five times list price (expedition.ts FIRST_FOOTFALL_FACTOR). */
const FOOTFALL_FACTOR = 5;
/**
 * The share of "unknown" bodies (no Scan carried the flag) still unwalked, for their ranking only: landable bodies
 * with biology signals that somebody had already discovered, scanned by a commander on one day of EDDN (Scan joined
 * with FSSBodySignals, flag present): 2026-10-30 1,520 of 3,234 still unwalked (47 %), 2026-03-15 2,338 of 4,116
 * (57 %). Ranked at ×(1 + 4 × 0.5) = ×3, between the ×1 they may pay and the ×5 they may; their rows say "unknown".
 */
export const UNKNOWN_OPEN_SHARE = 0.5;
const SPECIES_SHOWN = 3;
const CACHE_MS = 10 * 60_000;
const DEFAULT_JUMP_RANGE_LY = 50;

export type UnknownMode = "include" | "exclude";

export interface KnownBodiesQuery {
  from: Xyz;
  radiusLy: number;
  jumpRangeLy: number | null;
  unknown: UnknownMode;
}

/**
 * Whether the mode is offered: EDEXO-API online and asked (Options), since only it has the footfall flags, and its
 * health saying its galaxy search has them.
 */
export function knownBodiesStatus(): KnownBodiesStatusDTO {
  if (lookupMode() === "others-only")
    return { offered: false, why: "Look-ups is set to Spansh and EDSM only (Options): only EDEXO-API knows who walked on a body." };
  if (!edexoApiAvailable()) return { offered: false, why: "EDEXO-API is not online right now: only it knows who walked on a body." };
  // The service says so on /v1/health (`galaxy.flags`): without a galaxy file with the flags every search would fail.
  if (!galaxyFootfallSearch()) return { offered: false, why: "EDEXO-API's galaxy search with first-footfall flags is not switched on yet." };
  return { offered: true, why: null };
}

/** The galaxy search's filters, in the order asked: the open bodies first, then (unknown included) open-or-unknown. */
export function knownBodiesFilters(q: KnownBodiesQuery): Obj[] {
  const r = Math.max(1, Math.min(KNOWN_BODIES_MAX_RADIUS_LY, Math.round(q.radiusLy)));
  const near = { x: q.from.x, y: q.from.y, z: q.from.z, r };
  const base = { landable: true, bioMin: 1, near, sort: "distance", limit: KNOWN_BODIES_LIMIT };
  const open = { ...base, footfall: "open" };
  return q.unknown === "include" ? [open, { ...base, footfall: "open-or-unknown" }] : [open];
}

/** One body of the service's answer, as the ranking reads it. */
export interface KnownBodyHit {
  id64: string;
  system: string;
  x: number;
  y: number;
  z: number;
  distanceLy: number;
  bodyId: number;
  /** The body's whole name. */
  name: string;
  footfall: "open" | "unknown";
  footfallAt: string | null;
  bioSignals: number | null;
  type: string | null;
  distLs: number | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);

/**
 * The service's bodies -> hits: placed, with a body id, never one walked on (the filter's own promise, checked again),
 * the open ones as open only when the answer says false. One per body, the first answer's (the open search's) first.
 */
export function knownBodyHits(answers: readonly unknown[], from: Xyz): KnownBodyHit[] {
  const out = new Map<string, KnownBodyHit>();
  for (const a of answers) {
    const bodies = a && typeof a === "object" && Array.isArray((a as Obj).bodies) ? ((a as Obj).bodies as Obj[]) : [];
    for (const b of bodies) {
      const id64 = str(b.id64);
      const system = str(b.system);
      const bodyId = num(b.bodyId);
      const [x, y, z] = [num(b.x), num(b.y), num(b.z)];
      if (!id64 || !/^\d{1,20}$/.test(id64) || !system || bodyId == null || x == null || y == null || z == null) continue;
      if (b.footfalled === true) continue;
      const key = `${id64}:${bodyId}`;
      if (out.has(key)) continue;
      const rel = str(b.name);
      out.set(key, {
        id64,
        system,
        x,
        y,
        z,
        distanceLy: num(b.distanceLy) ?? Math.hypot(x - from.x, y - from.y, z - from.z),
        bodyId,
        name: rel ? `${system} ${rel}` : system,
        footfall: b.footfalled === false ? "open" : "unknown",
        footfallAt: b.footfalled === false ? (str(b.footfallAt) ?? str(b.flagsAt)) : null,
        bioSignals: num(b.bio),
        type: str(b.type),
        distLs: num(b.distLs),
      });
    }
  }
  return [...out.values()];
}

/** The predictor's answer for one body: expected credits at list price and the likeliest species. */
export interface BodyPrediction {
  baseCr: number;
  species: KnownBodyDTO["species"];
  /** The genera of every shown species (the drawer's Genus filter). */
  genera: string[];
  loggedByOthers: boolean;
}

/**
 * The app's species predictor over one looked-up system's bodies with biology, as routeSystemValues runs it: the
 * record put on the store for the call and taken out after (synchronous), never through computeBody's cache.
 */
export function predictSystemBodies(store: GameStateStore, sys: RemoteSystemRecord): Map<number, BodyPrediction> {
  const out = new Map<number, BodyPrediction>();
  const had = store.remoteSystems.get(sys.systemAddress);
  store.remoteSystems.set(sys.systemAddress, sys);
  try {
    const db = getCachedSpeciesDatabase();
    const prices = getCachedPrices();
    for (const state of remoteBodyStates(sys)) {
      const computed = computeBodyUncached(state, db, prices, store);
      const input = triageInputsFromBodies([computed])[0];
      const row = input?.candidates.length ? triageRow({ ...input, multiplier: 1 }) : null;
      const shown = computed.matches.filter((m) => !m.unlikely);
      out.set(state.bodyId, {
        baseCr: row ? row.expectedCredits : 0,
        species: shown
          .map((m) => ({
            name: m.entry.displayName,
            chancePct: typeof m.presenceProbabilityPercent === "number" ? Math.round(m.presenceProbabilityPercent) : null,
            cr: m.priceCredits ?? null,
          }))
          .sort((a, b) => (b.chancePct ?? -1) - (a.chancePct ?? -1) || (b.cr ?? 0) - (a.cr ?? 0))
          .slice(0, SPECIES_SHOWN),
        genera: [...new Set(shown.map((m) => m.entry.genus?.trim()).filter((g): g is string => !!g))].sort(),
        loggedByOthers: computed.matches.some((m) => m.loggedBy === "others"),
      });
    }
  } finally {
    if (had) store.remoteSystems.set(sys.systemAddress, had);
    else store.remoteSystems.delete(sys.systemAddress);
  }
  return out;
}

/** What a body is ranked by: ×5 open; "unknown" at the measured share still open (UNKNOWN_OPEN_SHARE). */
export function rankedValue(baseCr: number, footfall: "open" | "unknown"): number {
  return Math.round(baseCr * (footfall === "open" ? FOOTFALL_FACTOR : 1 + (FOOTFALL_FACTOR - 1) * UNKNOWN_OPEN_SHARE));
}

/**
 * Hits and their predictions -> systems ranked by value per jump (as the Expedition hunt ranks boxels: jumps at the
 * ship's range, one at least), nearest first among equals; each system's bodies by value.
 */
export function rankKnownSystems(
  hits: readonly KnownBodyHit[],
  predictionOf: (h: KnownBodyHit) => BodyPrediction | null,
  jumpRangeLy: number,
): KnownSystemDTO[] {
  const range = Math.max(1, jumpRangeLy);
  const bySystem = new Map<string, KnownSystemDTO>();
  for (const h of hits) {
    let s = bySystem.get(h.id64);
    if (!s) {
      s = {
        id64: h.id64,
        name: h.system,
        x: h.x,
        y: h.y,
        z: h.z,
        distanceLy: Math.round(h.distanceLy * 100) / 100,
        jumps: Math.max(1, Math.ceil(h.distanceLy / range)),
        valueCr: 0,
        valuePerJump: 0,
        bodies: [],
      };
      bySystem.set(h.id64, s);
    }
    const p = predictionOf(h);
    const baseCr = p?.baseCr ?? 0;
    const body: KnownBodyDTO = {
      bodyId: h.bodyId,
      name: h.name,
      footfall: h.footfall,
      footfallAt: h.footfallAt,
      bioSignals: h.bioSignals,
      type: h.type,
      distLs: h.distLs,
      baseCr,
      valueCr: rankedValue(baseCr, h.footfall),
      species: p?.species ?? [],
      ...(p?.genera.length ? { genera: p.genera } : {}),
      ...(p?.loggedByOthers ? { loggedByOthers: true } : {}),
    };
    s.bodies.push(body);
    s.valueCr += body.valueCr;
  }
  const out = [...bySystem.values()];
  for (const s of out) {
    s.bodies.sort((a, b) => b.valueCr - a.valueCr || a.bodyId - b.bodyId);
    s.valuePerJump = Math.round(s.valueCr / s.jumps);
  }
  out.sort((a, b) => b.valuePerJump - a.valuePerJump || a.distanceLy - b.distanceLy);
  return out;
}

export interface KnownBodiesDeps {
  api?: EdexoApiClient;
  /** The systems whole (POST /v1/route with bodies): id64 -> a Spansh-shaped dump, null = no record, undefined = not asked. */
  fetchSystems?: (ids: number[]) => Promise<Map<number, Obj | null> | undefined>;
  /** The predictor over one system (default: predictSystemBodies on the journals' store). */
  predict?: (sys: RemoteSystemRecord) => Map<number, BodyPrediction>;
  /** Whether the mode is offered (default: knownBodiesStatus, Options and the service's health). */
  status?: () => KnownBodiesStatusDTO;
  now?: () => number;
}

export type KnownBodiesResult = { ok: true; dto: KnownBodiesDTO } | { ok: false; status: number; error: string };

const cache = new Map<string, { at: number; dto: KnownBodiesDTO }>();

/** Tests: forget the answers kept. */
export function resetKnownBodiesCache(): void {
  cache.clear();
}

/** The whole question: the service's bodies, their systems, the predictor, the ranking. Kept ten minutes per place. */
export async function knownBodies(q: KnownBodiesQuery, store: GameStateStore | null, deps: KnownBodiesDeps = {}): Promise<KnownBodiesResult> {
  const now = deps.now ?? Date.now;
  const status = (deps.status ?? knownBodiesStatus)();
  if (!status.offered) return { ok: false, status: 503, error: status.why ?? "Not offered." };
  if (!store && !deps.predict) return { ok: false, status: 503, error: "The journals are not loaded yet." };
  const jumpRangeLy = q.jumpRangeLy && q.jumpRangeLy > 0 ? q.jumpRangeLy : DEFAULT_JUMP_RANGE_LY;
  const radiusLy = Math.max(1, Math.min(KNOWN_BODIES_MAX_RADIUS_LY, Math.round(q.radiusLy)));
  const key = `${Math.round(q.from.x / 10)},${Math.round(q.from.y / 10)},${Math.round(q.from.z / 10)}|${radiusLy}|${q.unknown}|${Math.round(jumpRangeLy)}`;
  const hit = cache.get(key);
  if (hit && now() - hit.at < CACHE_MS) return { ok: true, dto: hit.dto };

  const api = deps.api ?? sharedEdexoApi();
  const answers: Obj[] = [];
  let narrowedToLy: number | undefined;
  for (const filter of knownBodiesFilters({ ...q, radiusLy })) {
    // The smaller sphere first: full there ("more"), it already holds the nearest ones.
    const radii = radiusLy > KNOWN_BODIES_FIRST_LY ? [KNOWN_BODIES_FIRST_LY, radiusLy] : [radiusLy];
    let smaller: Obj | null = null;
    for (const [i, r] of radii.entries()) {
      const near = filter.near as Obj;
      const ans = await api.postJsonAnswer<Obj>("/v1/galaxy/bodies", { filter: { ...filter, near: { ...near, r } } }, GALAXY_SEARCH_TIMEOUT_MS);
      // A 404: a service older than the galaxy search.
      if (ans.value === null) return { ok: false, status: 503, error: "EDEXO-API does not offer the galaxy search yet." };
      if (!ans.value) {
        // The wider search failed after the smaller one answered: that answer stands, said so (review 2026-12-15 L2).
        if (smaller) {
          answers.push(smaller);
          narrowedToLy = radii[i - 1];
          break;
        }
        return { ok: false, status: 503, error: `EDEXO-API: ${ans.error ?? "no answer"}` };
      }
      if (ans.value.more === true || i === radii.length - 1) {
        answers.push(ans.value);
        break;
      }
      smaller = ans.value;
    }
  }
  // A body his journals show walked on is not open, whatever the service's flag says: that flag is the newest Scan's,
  // and Scans come before landings, so a walk seldom reaches it. Of the 82 bodies he walked on first that carry a
  // flag, 79 still read "open" (docs/perf/1.4.8/galaxy_search_measures.py, 2026-12-16). A walk is for good (sticky).
  const allHits = knownBodyHits(answers, q.from);
  const hits = store ? allHits.filter((h) => store.bodyFootfallFlag.get(bodyKey(Number(h.id64), h.bodyId))?.value !== true) : allHits;
  const walkedByYou = allHits.length - hits.length;
  const ids = [...new Set(hits.map((h) => Number(h.id64)))].filter((n) => Number.isSafeInteger(n) && n > 0);
  const dumps = ids.length ? await (deps.fetchSystems ?? ((list: number[]) => edexoApiSystemDumps(list, api)))(ids) : new Map<number, Obj | null>();
  if (!dumps) return { ok: false, status: 503, error: "EDEXO-API could not be asked for the systems' bodies." };
  const predict = deps.predict ?? ((sys: RemoteSystemRecord) => predictSystemBodies(store!, sys));
  const predictions = new Map<string, Map<number, BodyPrediction>>();
  let missing = 0;
  for (const id of ids) {
    const d = dumps.get(id);
    const name = hits.find((h) => Number(h.id64) === id)?.system ?? "";
    const r = d ? remoteFromEdexoApiDump(d, id, name) : null;
    if (r?.ok) predictions.set(String(id), predict(r.system));
    else missing++;
  }
  // A system it no longer knows bodies of (or an id64 past what a number holds) is left out, not guessed at.
  const kept = hits.filter((h) => predictions.has(String(Number(h.id64))));
  const systems = rankKnownSystems(kept, (h) => predictions.get(String(Number(h.id64)))?.get(h.bodyId) ?? null, jumpRangeLy);
  const first = answers[0] ?? {};
  const dto: KnownBodiesDTO = {
    source: "edexo-api",
    store: str(first.store),
    asOf: str(first.asOf),
    from: q.from,
    radiusLy,
    jumpRangeLy,
    unknown: q.unknown,
    unknownShare: UNKNOWN_OPEN_SHARE,
    bodiesAsked: hits.length,
    more: answers.some((a) => a.more === true),
    missing,
    ...(walkedByYou ? { walkedByYou } : {}),
    ...(narrowedToLy ? { narrowedToLy } : {}),
    systems,
  };
  // A narrowed answer is not kept: the next ask tries the whole radius again.
  if (!narrowedToLy) cache.set(key, { at: now(), dto });
  if (cache.size > 50) cache.delete(cache.keys().next().value!);
  return { ok: true, dto };
}
