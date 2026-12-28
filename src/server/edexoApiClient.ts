/**
 * Reading from EDEXO-API, EDEXO's own galaxy service (owner 2026-12-06: "to replace our API calls to Spansh and EDSM
 * to get system info"). Asked first where its data is whole; Spansh / EDSM stay the fallback, so a service that is
 * down, not live yet or slow costs one short timeout and then nothing for a while (the breaker).
 *
 * What it serves: systems (name, place, main star, body count), bodies with type / terraforming / signals / genera,
 * where a Scan reached it also orbits, gas shares and materials (edexoApiRemoteSystem.ts `deepFieldsOf`), and a
 * boxel's systems in one key range.
 */
import { gunzipSync } from "node:zlib";
import { APP_USER_AGENT } from "./appVersion.js";
import { edexoApiAvailable, edexoApiUrl } from "./edexoApiAddress.js";
import { lookupMode } from "./lookupPolicy.js";

export interface EdexoApiReply {
  status: number;
  body: string;
  /** The answer's ETag, when it carried one (a kept copy asks "anything new?" with it: If-None-Match, a 304 if not). */
  etag?: string;
  /** A 429's Retry-After, in seconds (EDEXO-API 0.1.7: its budget follows its load and says when to come back). */
  retryAfterS?: number;
}
export type EdexoApiGet = (url: string, headers: Record<string, string>, timeoutMs: number) => Promise<EdexoApiReply>;
export type EdexoApiPost = (url: string, body: string, headers: Record<string, string>, timeoutMs: number) => Promise<EdexoApiReply>;

/** status 0 = not reached (network, timeout). */
async function defaultGet(url: string, headers: Record<string, string>, timeoutMs: number): Promise<EdexoApiReply> {
  return send(url, { headers }, timeoutMs);
}

async function defaultPost(url: string, body: string, headers: Record<string, string>, timeoutMs: number): Promise<EdexoApiReply> {
  return send(url, { method: "POST", body, headers: { ...headers, "Content-Type": "application/json" } }, timeoutMs);
}

async function send(url: string, init: RequestInit, timeoutMs: number): Promise<EdexoApiReply> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    const buf = Buffer.from(await res.arrayBuffer());
    // fetch inflates gzip itself; a proxy that hands it on raw is read here.
    const text = buf.length && buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf).toString("utf8") : buf.toString("utf8");
    const etag = res.headers.get("etag");
    const retry = Number(res.headers.get("retry-after"));
    return { status: res.status, body: text, ...(etag ? { etag } : {}), ...(res.status === 429 && retry > 0 ? { retryAfterS: retry } : {}) };
  } catch {
    return { status: 0, body: "" };
  }
}

/*
  The breaker (review 2026-12-11 A7: one failed request of any kind shut every look-up out for 5 to 60 minutes): a
  first failure to reach the service (network, timeout, 5xx, a broken answer) opens it for half a minute; a second in
  a row for 5 minutes, doubling to an hour. A 4xx other than 404 and 429 is that one request's fault (the service is
  fine): it falls back alone and opens nothing. A 429 pauses that kind of request only (its path): for the seconds its
  Retry-After says (EDEXO-API 0.1.7's load-aware budget, owner 2026-12-14), at least 1 and at most a minute; a minute
  without one.
*/
const BREAK_SHORT_MS = 30_000;
const BREAK_FIRST_MS = 5 * 60_000;
const BREAK_MAX_MS = 60 * 60_000;
const RATE_PAUSE_MS = 60_000;
/** The kind of a request, for a 429's pause: its first two path parts ("/v1/boxel"). */
const kindOf = (path: string) => path.split("?")[0]!.split("/").slice(0, 3).join("/");

export class EdexoApiClient {
  /** Fixed by the caller (tests), else where EDEXO-API is right now (edexoApiUrl: the owner's local service moves it). */
  private readonly fixedBase: string | null;
  private readonly get: EdexoApiGet;
  private readonly post: EdexoApiPost;
  private readonly now: () => number;
  private readonly isEnabled: () => boolean;
  private readonly timeoutMs: number;
  private openUntil = 0;
  private breakMs = BREAK_FIRST_MS;
  /** Failures to reach the service in a row (the first opens it briefly). */
  private failsInRow = 0;
  /** A 429's pause per kind of request (kindOf). */
  private readonly pausedUntil = new Map<string, number>();

  constructor(
    opts: { base?: string; get?: EdexoApiGet; post?: EdexoApiPost; now?: () => number; isEnabled?: () => boolean; timeoutMs?: number } = {},
  ) {
    this.fixedBase = opts.base ? opts.base.replace(/\/+$/, "") : null;
    this.get = opts.get ?? defaultGet;
    this.post = opts.post ?? defaultPost;
    this.now = opts.now ?? Date.now;
    this.isEnabled = opts.isEnabled ?? (() => process.env.EDEXO_API_READ !== "0");
    this.timeoutMs = opts.timeoutMs ?? 8_000;
  }

  private base(): string {
    return this.fixedBase ?? edexoApiUrl();
  }

  /** Close the breaker: the service just came (back) up (the owner's local one, edexoApiLocal.ts). */
  resetBreaker(): void {
    this.openUntil = 0;
    this.breakMs = BREAK_FIRST_MS;
    this.failsInRow = 0;
    this.pausedUntil.clear();
  }

  /** False while the breaker is open (the service failed lately) or reading is switched off. */
  get usable(): boolean {
    return this.isEnabled() && this.now() >= this.openUntil;
  }

  /**
   * GET a path; the parsed JSON, `null` for a 404 (the service answered: it does not know it), `undefined` when it
   * could not be asked or answered badly (the caller falls back; the breaker opens).
   */
  async getJson<T>(path: string): Promise<T | null | undefined> {
    if (!this.usable || this.paused(path)) return undefined;
    return this.answer<T>(await this.get(`${this.base()}${path}`, this.headers(), this.timeoutMs), path);
  }

  /**
   * GET a path with its ETag kept (Fable review 2026-12-13 P4): with `ifNoneMatch`, an unchanged answer comes back as
   * `{ notModified: true }` for a few bytes (a 304). Otherwise as getJson (`value` null for a 404), with the new ETag;
   * `undefined` when it could not be asked.
   */
  async getJsonTagged<T>(path: string, ifNoneMatch?: string): Promise<{ notModified: true } | { notModified?: false; value: T | null; etag: string | null } | undefined> {
    if (!this.usable || this.paused(path)) return undefined;
    const headers = ifNoneMatch ? { ...this.headers(), "If-None-Match": ifNoneMatch } : this.headers();
    const r = await this.get(`${this.base()}${path}`, headers, this.timeoutMs);
    if (r.status === 304) return this.ok({ notModified: true as const });
    const value = this.answer<T>(r, path);
    return value === undefined ? undefined : { value, etag: r.etag ?? null };
  }

  /** POST JSON; the same answers as getJson. */
  async postJson<T>(path: string, body: unknown): Promise<T | null | undefined> {
    if (!this.usable || this.paused(path)) return undefined;
    return this.answer<T>(await this.post(`${this.base()}${path}`, JSON.stringify(body), this.headers(), this.timeoutMs), path);
  }

  /**
   * POST JSON to a part of the service it may not have switched on (the galaxy searches: no DuckDB file there, a file
   * without the footfall flags, or two searches already running): its 503 is the service's answer, not a failure, so
   * it opens no breaker and comes back with the service's words. The rest as postJson (`value` null for a 404);
   * status 0 = not asked or not reached. `timeoutMs`: a search may take longer than a look-up (the galaxy search's own
   * limit is 20 s; GALAXY_SEARCH_TIMEOUT_MS).
   */
  async postJsonAnswer<T>(path: string, body: unknown, timeoutMs = this.timeoutMs): Promise<{ status: number; value?: T | null; error?: string }> {
    if (!this.usable || this.paused(path)) return { status: 0, error: "EDEXO-API can't be asked right now." };
    return this.answerOf<T>(await this.post(`${this.base()}${path}`, JSON.stringify(body), this.headers(), timeoutMs), path);
  }

  /**
   * GET a part of the service it may not have switched on, as postJsonAnswer (review 2026-12-18: the Trader's search
   * read through getJson, so a 503 "not available here" or a slow first search opened the breaker every look-up shares).
   */
  async getJsonAnswer<T>(path: string, timeoutMs = this.timeoutMs): Promise<{ status: number; value?: T | null; error?: string }> {
    if (!this.usable || this.paused(path)) return { status: 0, error: "EDEXO-API can't be asked right now." };
    return this.answerOf<T>(await this.get(`${this.base()}${path}`, this.headers(), timeoutMs), path);
  }

  private answerOf<T>(r: EdexoApiReply, path: string): { status: number; value?: T | null; error?: string } {
    const said = (): string | undefined => {
      try {
        const e = (JSON.parse(r.body) as { error?: unknown }).error;
        return typeof e === "string" && e ? e.slice(0, 300) : undefined;
      } catch {
        return undefined;
      }
    };
    if (r.status === 503 && said()) return { status: 503, error: said() };
    const value = this.answer<T>(r, path);
    return value === undefined ? { status: r.status, error: said() ?? (r.status ? `EDEXO-API answered ${r.status}.` : "EDEXO-API was not reached.") } : { status: r.status, value };
  }

  private paused(path: string): boolean {
    const until = this.pausedUntil.get(kindOf(path));
    return until != null && this.now() < until;
  }

  private headers(): Record<string, string> {
    return { "User-Agent": APP_USER_AGENT, "Accept-Encoding": "gzip" };
  }

  private answer<T>(r: EdexoApiReply, path: string): T | null | undefined {
    if (r.status === 404) return this.ok(null);
    if (r.status >= 200 && r.status < 300) {
      try {
        return this.ok(JSON.parse(r.body) as T);
      } catch {
        /* a broken answer counts as a failure */
      }
    }
    if (r.status === 429) {
      const wait = r.retryAfterS != null ? Math.min(RATE_PAUSE_MS, Math.max(1_000, r.retryAfterS * 1000)) : RATE_PAUSE_MS;
      this.pausedUntil.set(kindOf(path), this.now() + wait);
      return undefined;
    }
    // This one request's fault (400, 413, …): it falls back, the service stays in use.
    if (r.status >= 400 && r.status < 500) return undefined;
    this.failsInRow++;
    if (this.failsInRow === 1) {
      this.openUntil = this.now() + BREAK_SHORT_MS;
    } else {
      this.openUntil = this.now() + this.breakMs;
      this.breakMs = Math.min(BREAK_MAX_MS, this.breakMs * 2);
    }
    return undefined;
  }

  private ok<T>(v: T): T {
    this.breakMs = BREAK_FIRST_MS;
    this.failsInRow = 0;
    return v;
  }
}

/** One body of a boxel page (EDEXO-API GET /v1/boxel, slim). kind: 1 star, 2 planet, 3 barycentre. */
export interface EdexoApiBoxelBody {
  bodyId: number;
  name: string | null;
  kind: number | null;
  type: string | null;
  terraform: number | null;
  main: boolean | null;
  bio: number | null;
  genera: string | null;
}
export interface EdexoApiBoxelSystem {
  n: number;
  id64: string;
  name: string | null;
  x: number;
  y: number;
  z: number;
  mainStar: string | null;
  /** Body rows the service holds, barycentres included. */
  bodies: number | null;
  /** The game's body count (an FSS scan's), when one was reported. */
  fssBodies?: number | null;
  bodyList: EdexoApiBoxelBody[];
}
export interface EdexoApiBoxelPage {
  prefix: string;
  count: number;
  top: number | null;
  systems: EdexoApiBoxelSystem[];
  next: number | null;
  /** Species seen per body, id64 → body id → species (review 2026-12-11 A5); absent from an older service. */
  bio?: Record<string, Record<string, { species: string; variant: string | null }[]>>;
}

const TERRAFORM = ["Not terraformable", "Candidate for terraforming", "Terraformed"];
const KIND = ["", "Star", "Planet"];

/**
 * An EDEXO-API boxel system in the shape of a Spansh search result, so the one reader (spanshSearchSystemFacts) makes
 * the facts for both. Body names come back without the system's name in front (null = the system's own star).
 */
export function edexoApiSystemAsSpansh(s: EdexoApiBoxelSystem): Record<string, unknown> {
  const id = Number(s.id64);
  // Spansh lists stars and planets only, and counts them with the FSS scan's number: barycentres are left out here.
  const real = s.bodyList.filter((b) => b.kind !== 3);
  return {
    name: s.name,
    ...(Number.isSafeInteger(id) ? { id64: id } : {}),
    x: s.x,
    y: s.y,
    z: s.z,
    body_count: Math.max(s.fssBodies ?? 0, real.length),
    // Not Spansh's: whether that number is the game's own (Spansh never says).
    ...(s.fssBodies != null && s.fssBodies > 0 ? { fss_count: s.fssBodies } : {}),
    bodies: real.map((b) => ({
      name: b.name ? `${s.name} ${b.name}` : s.name,
      type: KIND[b.kind ?? 0] || null,
      subtype: b.type,
      is_main_star: b.main === true,
      ...(b.terraform != null ? { terraforming_state: TERRAFORM[b.terraform] ?? null } : {}),
    })),
  };
}

let shared: EdexoApiClient | null = null;
/**
 * The app's one reader (one breaker for every caller). Off under the test runner unless a test points EDEXO_API_URL
 * somewhere itself, so no test asks the real service.
 */
export function sharedEdexoApi(): EdexoApiClient {
  shared ??= new EdexoApiClient({
    isEnabled: () =>
      process.env.EDEXO_API_READ !== "0" &&
      (!process.env.VITEST || !!process.env.EDEXO_API_URL) &&
      edexoApiAvailable() &&
      // Options' "Spansh and EDSM only" (review 2026-12-11 §1.5): nothing is asked of EDEXO-API.
      lookupMode() !== "others-only",
  });
  return shared;
}
