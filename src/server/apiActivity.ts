/**
 * What the header's APIs light shows (owner 2026-12-12): every call this server makes to an online service, counted
 * per service and direction (asked / sent) with the last answer and the last failure. One wrapper around the global
 * fetch, installed once at start (edexoBootstrap.ts), so no caller has to report anything and none is missed.
 * Calls to this PC and to hosts EDEXO does not list (apiServices.ts) pass through uncounted. Nothing is stored: the
 * counts start again with the app.
 */
import {
  API_SERVICES,
  apiCallSends,
  apiServiceOfHost,
  type ApiActivityDTO,
  type ApiDirectionStats,
  type ApiRecentCall,
  type ApiServiceId,
} from "../shared/apiServices.js";
import { OWNER_LOCAL_EDEXO_API, edexoApiUrl, ownerLocalEdexoApiUp } from "./edexoApiUploader.js";

const empty = (): ApiDirectionStats => ({ ok: 0, failed: 0, lastOkAt: null, lastErrAt: null, lastError: null });
const stats = new Map<ApiServiceId, { received: ApiDirectionStats; sent: ApiDirectionStats }>();
for (const s of API_SERVICES) stats.set(s.id, { received: empty(), sent: empty() });
const RECENT_MAX = 8;
const recent = new Map<ApiServiceId, ApiRecentCall[]>();

/** Keep a call in the service's short list, newest first. */
function remember(id: ApiServiceId, call: ApiRecentCall): void {
  const list = recent.get(id) ?? [];
  list.unshift(call);
  if (list.length > RECENT_MAX) list.length = RECENT_MAX;
  recent.set(id, list);
}

/**
 * The service a URL is for: the listed hosts, plus wherever EDEXO-API is asked right now. The owner's local one counts
 * only while it answers: his exe checks it every 30 s, and those checks failing while it is off are not EDEXO-API
 * failing (it showed red "refused" with the NAS answering fine, owner 2026-12-12).
 */
export function apiServiceOfUrl(url: URL): ApiServiceId | null {
  if (url.origin === OWNER_LOCAL_EDEXO_API) return ownerLocalEdexoApiUp() ? "edexo-api" : null;
  if (url.origin === new URL(edexoApiUrl()).origin) return "edexo-api";
  return apiServiceOfHost(url.host);
}

function failureText(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "AbortError" || name === "TimeoutError") return "timed out";
  const code = (e as { cause?: { code?: string } })?.cause?.code;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "not found (DNS)";
  if (code === "ECONNREFUSED") return "refused";
  if (code === "ECONNRESET") return "connection reset";
  return "unreachable";
}

/** Count one finished call (exported for tests). */
export function recordApiCall(id: ApiServiceId, sends: boolean, error: string | null, now = Date.now()): void {
  const s = stats.get(id);
  if (!s) return;
  const d = sends ? s.sent : s.received;
  if (error == null) {
    d.ok++;
    d.lastOkAt = now;
  } else {
    d.failed++;
    d.lastErrAt = now;
    d.lastError = error;
  }
}

let installed = false;
/** Wrap the global fetch once; later calls do nothing. */
export function installApiActivity(): void {
  if (installed) return;
  installed = true;
  const inner = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    let url: URL | null = null;
    try {
      url = new URL(input instanceof Request ? input.url : String(input));
    } catch {
      url = null;
    }
    const id = url ? apiServiceOfUrl(url) : null;
    if (!id || !url) return inner(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const sends = apiCallSends(id, method, url.pathname);
    const path = (url.pathname + url.search).slice(0, 120);
    const call = (status: number | null, error: string | null) => remember(id, { at: Date.now(), method, path, sends, status, error });
    try {
      const r = await inner(input, init);
      // 304 Not Modified and 404 Not Found are answers: EDEXO-API's 404 is its "no record" ("unknown system", "not a
      // known boxel" ...) for a system nobody logged (the HUD asks for the systems ahead), and it turned the light red
      // until a call that found something (owner 2026-12-12). Its 404 for a path it does not have says only "not
      // found": that one fails, so a missing endpoint still shows. Failing too: 5xx, 429 (rate limit), 401 / 403 (a
      // key refused), other 4xx, and no answer at all.
      if (r.status === 404 && id === "edexo-api") {
        void r
          .clone()
          .json()
          .then((j: unknown) => (j as { error?: unknown } | null)?.error === "not found")
          .catch(() => false)
          .then((noRoute) => {
            const err = noRoute ? "HTTP 404 (no such endpoint)" : null;
            recordApiCall(id, sends, err);
            call(404, err);
          });
        return r;
      }
      const err = r.ok || r.status === 304 || r.status === 404 ? null : `HTTP ${r.status}`;
      recordApiCall(id, sends, err);
      call(r.status, err);
      return r;
    } catch (e) {
      const err = failureText(e);
      recordApiCall(id, sends, err);
      call(null, err);
      throw e;
    }
  };
}

export function apiActivity(now = Date.now()): ApiActivityDTO {
  return {
    at: now,
    services: API_SERVICES.map((s) => {
      const st = stats.get(s.id)!;
      return {
        id: s.id,
        received: { ...st.received },
        sent: { ...st.sent },
        recent: [...(recent.get(s.id) ?? [])],
        ...(s.id === "edexo-api" && ownerLocalEdexoApiUp() ? { local: true } : {}),
      };
    }),
  };
}

/** Tests only: counts back to zero. */
export function resetApiActivityForTests(): void {
  for (const s of API_SERVICES) stats.set(s.id, { received: empty(), sent: empty() });
  recent.clear();
}
