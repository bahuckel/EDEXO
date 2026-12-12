/**
 * Sending live events to EDEXO-API, EDEXO's own galaxy service (owner 2026-12-06: users choose where their data
 * goes; EDEXO-API receives from EDEXO users who opt in, with EDDN as its backup source).
 *
 * The messages are the ones the EDDN sender builds (buildEddnForLine), limited to what EDEXO-API keeps (jumps,
 * body scans, signals, discovery scans, plotted routes), and sent without the commander's name: the header carries
 * the game version only. Batched (up to 200 messages, or every 15 s), gzipped, with an install token the service
 * hands out once (a random string, not tied to a name), kept in its own file beside the settings, never in the
 * settings JSON. Live events only, like EDDN: turning this on never uploads old journals.
 *
 * When the service can't be reached the batch waits and the gap grows (1 min, doubling to 30 min); at most 2,000
 * messages wait, the oldest go first.
 */
import path from "node:path";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import type { JournalLine } from "../shared/types.js";
import {
  EDDN_SOFTWARE_VERSION,
  eddnGameIsLive,
  newEddnSessionState,
  observeEddnLine,
  type EddnEnvelope,
  type EddnSessionState,
  type EddnStatusView,
} from "./eddnUpload.js";
import { buildEddnForLine } from "./eddnUploader.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { writeFileAtomic } from "./atomicWrite.js";

export const EDEXO_API_URL = (process.env.EDEXO_API_URL ?? "https://api.bahuckel.com").replace(/\/+$/, "");

/**
 * The owner's own EDEXO-API on this PC (owner 2026-12-10: "When I ask, the API should be able to run on this PC so I
 * can test how things are being called before throwing it on the NAS (my PC only, others get the coming soon mark)").
 * Watched in his exe only (owner tools; edexoApiLocal.ts): while a service answers here, EDEXO-API is on and every
 * call goes to it; when it stops, back to "coming soon". EDEXO-API's own default address (its main.ts).
 */
export const OWNER_LOCAL_EDEXO_API = "http://127.0.0.1:8790";
let ownerLocalUp = false;
/** edexoApiLocal.ts: the owner's local service answered (true) or stopped answering (false). */
export function setOwnerLocalEdexoApi(up: boolean): void {
  ownerLocalUp = up;
}
export function ownerLocalEdexoApiUp(): boolean {
  return ownerLocalUp;
}

/** Where EDEXO-API is asked and sent to right now: EDEXO_API_URL when set, the owner's local service while it answers. */
export function edexoApiUrl(): string {
  const set = process.env.EDEXO_API_URL?.trim();
  if (set) return set.replace(/\/+$/, "");
  return ownerLocalUp ? OWNER_LOCAL_EDEXO_API : EDEXO_API_URL;
}

/**
 * EDEXO-API is live (owner 2026-12-12: "switch EDEXO to the NAS API"; the service runs on the NAS behind
 * https://api.bahuckel.com since that day). Before, it was "coming soon" (owner 2026-12-10: greyed out, nothing sent
 * or asked). Live does not mean always used: edexoApiAvailable() still needs its health to answer with a front on.
 * Setting EDEXO_API_URL (a local service, a test) turns it on, and so does the owner's local service while it answers.
 */
const EDEXO_API_LIVE: boolean = true;
export function edexoApiLive(): boolean {
  return EDEXO_API_LIVE;
}
/**
 * Once live, online only while the public service answers its health and has a front on (review 2026-12-11 §1.5: a
 * service that is down, or says nothing is ready, is "coming soon" without a new release). edexoApiLocal.ts asks.
 */
let publicUp = false;
/** Called when EDEXO-API answers again after an outage (the uploader sends what waited, at once). */
const backListeners = new Set<() => void>();
export function onEdexoApiBack(fn: () => void): () => void {
  backListeners.add(fn);
  return () => backListeners.delete(fn);
}
export function setPublicEdexoApiUp(up: boolean): void {
  const back = up && !publicUp;
  publicUp = up;
  if (back) for (const fn of backListeners) fn();
}
export function edexoApiAvailable(): boolean {
  return (EDEXO_API_LIVE && publicUp) || !!process.env.EDEXO_API_URL?.trim() || ownerLocalUp;
}
/**
 * Whether events may be queued for EDEXO-API (owner 2026-12-12: "Sending data - Everywhere ... if they are enabled"):
 * whenever it is released, answering right now or not. While it is not answering the queue waits and the uploader's
 * backoff tries again (1 to 30 min); before, an outage dropped every event meant for it.
 */
export function edexoApiCanSend(): boolean {
  return EDEXO_API_LIVE || !!process.env.EDEXO_API_URL?.trim() || ownerLocalUp;
}
const SCHEMA_BASE = "https://eddn.edcd.io/schemas/";
const BATCH_MAX = 200;
const BATCH_MS = 15_000;
const QUEUE_MAX = 2_000;
const BACKOFF_MIN_MS = 60_000;
const BACKOFF_MAX_MS = 30 * 60_000;

/** What EDEXO-API keeps (its ingest.ts); the rest is not sent there. Biology since 2026-12-10 (owner: keep it). */
export function edexoApiWants(schema: string, event: string): boolean {
  if (schema.startsWith("journal/")) return ["FSDJump", "Location", "CarrierJump", "Scan", "SAASignalsFound"].includes(event);
  return ["fssbodysignals/", "fssdiscoveryscan/", "fssallbodiesfound/", "navroute/", "codexentry/", "scanorganic/", "commodity/"].some((p) =>
    schema.startsWith(p),
  );
}

export interface EdexoApiPostResult {
  status: number;
  body: string;
}

export interface EdexoApiUploadDeps {
  isEnabled: () => boolean;
  readStatus?: () => EddnStatusView | null;
  readNavRoute?: () => unknown;
  /** `Market.json`, parsed: the commander's markets go to EDEXO-API too (owner 2026-12-11). */
  readMarket?: () => unknown;
  onResult?: (ok: boolean, count: number) => void;
  /** Injected in tests. */
  post?: (url: string, body: Buffer | string, headers: Record<string, string>) => Promise<EdexoApiPostResult>;
  now?: () => number;
  /** Where the install token is kept. Default: `edexo-api-token.json` beside the settings. */
  tokenFile?: string;
  /** Tests drive the clock: no timers. */
  noTimers?: boolean;
}

async function defaultPost(url: string, body: Buffer | string, headers: Record<string, string>): Promise<EdexoApiPostResult> {
  try {
    const payload = typeof body === "string" ? body : new Uint8Array(body);
    const res = await fetch(url, { method: "POST", headers, body: payload, signal: AbortSignal.timeout(20_000) });
    return { status: res.status, body: await res.text().catch(() => "") };
  } catch {
    return { status: 0, body: "" };
  }
}

export class EdexoApiUploader {
  readonly state: EddnSessionState = newEddnSessionState();
  readonly stats = { sent: 0, failed: 0, dropped: 0 };
  private queue: EddnEnvelope[] = [];
  private sending = false;
  private notBefore = 0;
  private backoff = 0;
  private firstQueuedAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private token: string | null | undefined = undefined;

  constructor(private readonly deps: EdexoApiUploadDeps) {}

  private tokenPath(): string {
    return this.deps.tokenFile ?? path.join(path.dirname(resolveUserSettingsJsonPath()), "edexo-api-token.json");
  }

  private readToken(): string | null {
    if (this.token !== undefined) return this.token;
    try {
      const t = (JSON.parse(readFileSync(this.tokenPath(), "utf8")) as { token?: unknown }).token;
      this.token = typeof t === "string" && t ? t : null;
    } catch {
      this.token = null;
    }
    return this.token;
  }

  private saveToken(t: string | null): void {
    this.token = t;
    try {
      writeFileAtomic(this.tokenPath(), `${JSON.stringify({ token: t })}\n`, "utf8");
    } catch {
      /* kept in memory for this session */
    }
  }

  observe(line: JournalLine): void {
    observeEddnLine(this.state, line);
  }

  resetSession(): void {
    Object.assign(this.state, newEddnSessionState());
    delete this.state.horizons;
    delete this.state.odyssey;
  }

  get pending(): number {
    return this.queue.length;
  }

  /** Offer one live journal line. */
  offer(line: JournalLine): void {
    observeEddnLine(this.state, line);
    if (!this.deps.isEnabled() || !eddnGameIsLive(this.state)) return;
    const built = buildEddnForLine(this.state, line, this.deps.readStatus, this.deps.readNavRoute, this.deps.readMarket);
    if (!built || !edexoApiWants(built.schema, String(built.message.event ?? (built.schema.startsWith("navroute/") ? "NavRoute" : "")))) return;
    if (this.queue.length >= QUEUE_MAX) {
      this.queue.shift();
      this.stats.dropped++;
    }
    const now = (this.deps.now ?? Date.now)();
    if (this.queue.length === 0) this.firstQueuedAt = now;
    this.queue.push({
      $schemaRef: `${SCHEMA_BASE}${built.schema}`,
      // No uploaderID: EDEXO-API never gets the commander's name.
      header: {
        softwareName: "EDEXO-Compare",
        softwareVersion: EDDN_SOFTWARE_VERSION,
        gameversion: this.state.gameversion ?? "",
        gamebuild: this.state.gamebuild ?? "",
      } as EddnEnvelope["header"],
      message: built.message,
    });
    if (this.queue.length >= BATCH_MAX) void this.flush();
    else this.arm(this.firstQueuedAt + BATCH_MS - now);
  }

  private arm(ms: number): void {
    if (this.deps.noTimers || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, Math.max(0, ms));
    this.timer.unref?.();
  }

  /** Send what is waiting (one batch). The timer calls this; tests call it directly. */
  async flush(): Promise<void> {
    if (this.sending || this.queue.length === 0) return;
    const now = this.deps.now ?? Date.now;
    if (!this.deps.isEnabled()) {
      this.queue = [];
      return;
    }
    if (now() < this.notBefore) return this.arm(this.notBefore - now());
    this.sending = true;
    const post = this.deps.post ?? defaultPost;
    try {
      let token = this.readToken();
      if (!token) {
        const r = await post(`${edexoApiUrl()}/v1/install`, "{}", { "content-type": "application/json" });
        try {
          token = r.status === 200 ? ((JSON.parse(r.body) as { token?: string }).token ?? null) : null;
        } catch {
          token = null;
        }
        if (!token) return this.fail();
        this.saveToken(token);
      }
      const batch = this.queue.slice(0, BATCH_MAX);
      const body = gzipSync(JSON.stringify({ messages: batch }));
      const r = await post(`${edexoApiUrl()}/v1/upload`, body, {
        "content-type": "application/json",
        "content-encoding": "gzip",
        authorization: `Bearer ${token}`,
      });
      if (r.status === 401) {
        // The service forgot the install (a rebuilt state file): ask for a new token next time.
        this.saveToken(null);
        return this.fail();
      }
      if (r.status === 400 || r.status === 413) {
        // Not retried: the batch itself is wrong; drop it rather than send it again forever.
        this.queue.splice(0, batch.length);
        this.stats.failed += batch.length;
        this.deps.onResult?.(false, batch.length);
        return;
      }
      if (r.status !== 200) return this.fail();
      this.queue.splice(0, batch.length);
      this.stats.sent += batch.length;
      this.backoff = 0;
      this.deps.onResult?.(true, batch.length);
      if (this.queue.length) {
        this.firstQueuedAt = now();
        this.arm(this.queue.length >= BATCH_MAX ? 0 : BATCH_MS);
      }
    } finally {
      this.sending = false;
    }
  }

  /** EDEXO-API answers again: what waited goes now, not after the rest of its backoff (owner 2026-12-12). */
  retryNow(): void {
    this.backoff = 0;
    this.notBefore = 0;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    void this.flush();
  }

  private fail(): void {
    const now = (this.deps.now ?? Date.now)();
    this.backoff = this.backoff ? Math.min(BACKOFF_MAX_MS, this.backoff * 2) : BACKOFF_MIN_MS;
    this.notBefore = now + this.backoff;
    this.arm(this.backoff);
  }
}
