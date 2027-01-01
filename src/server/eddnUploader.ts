/**
 * The EDDN upload queue (split out of server/eddnUpload.ts): one message at a time, the
 * relay's gap kept between them, a retry on the relay's own refusals, and the counts the Options line shows.
 */
import type { JournalLine } from "../shared/types.js";
import {
  buildEddnMarket,
  buildEddnMessage,
  buildEddnNavRoute,
  EDDN_MAX_ATTEMPTS,
  EDDN_MIN_GAP_MS,
  EDDN_RETRY_DELAY_MS,
  EDDN_SOFTWARE_NAME,
  EDDN_SOFTWARE_VERSION,
  EDDN_UPLOAD_URL,
  eddnGameIsLive,
  newEddnSessionState,
  observeEddnLine,
  type EddnEnvelope,
  type EddnSessionState,
  type EddnStatusView,
} from "./eddnUpload.js";

/** Queue depth before the oldest are dropped. */
const MAX_QUEUE = 1_000;

const SCHEMA_BASE = "https://eddn.edcd.io/schemas/";

export interface EddnPostResult {
  /** HTTP status, or 0 when the request never got an answer (offline, refused, timed out). */
  status: number;
  body: string;
}

export interface EddnUploadDeps {
  /** Is the toggle on? Checked again before each request, so turning it off stops a draining queue. */
  isEnabled: () => boolean;
  /** The commander's name — EDDN's `uploaderID`. Null means the journal has not said; nothing is sent. */
  cmdrName: () => string | null;
  /** `Status.json`, as it is now. Null when it cannot be read. */
  readStatus?: () => EddnStatusView | null;
  /** `NavRoute.json`, parsed. Null when it cannot be read. */
  readNavRoute?: () => unknown;
  /** `Market.json`, parsed. Null when it cannot be read. */
  readMarket?: () => unknown;
  /** Send to EDDN's `/test` schemas (EDDN asks senders to while testing). */
  testMode?: boolean;
  /** Injected so tests neither sleep nor talk to EDDN. */
  post?: (url: string, body: string) => Promise<EddnPostResult>;
  onResult?: (ok: boolean) => void;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Where a rejection is reported. Defaults to one console line per distinct reason. */
  log?: (msg: string) => void;
}

export interface EddnUploadStats {
  sent: number;
  failed: number;
  retried: number;
  skipped: number;
  dropped: number;
}

export const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export async function defaultPost(url: string, body: string): Promise<EddnPostResult> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(20_000),
    });
    return { status: res.status, body: await res.text().catch(() => "") };
  } catch {
    return { status: 0, body: "" };
  }
}

/** EDDN: 400 and 426 must never be retried; 413 is not worth it. Everything else may be, later. */
export function eddnStatusIsRetryable(status: number): boolean {
  return status !== 400 && status !== 426 && status !== 413;
}

/**
 * The EDDN message a live journal line makes, or null (shared with the EDEXO-API sender, edexoApiUploader.ts, which
 * sends the same messages to EDEXO's own service).
 */
export function buildEddnForLine(
  state: EddnSessionState,
  line: JournalLine,
  readStatus?: () => EddnStatusView | null,
  readNavRoute?: () => unknown,
  readMarket?: () => unknown,
): { schema: string; message: Record<string, unknown> } | null {
  if (line.event === "NavRoute") return buildEddnNavRoute(state, line, readNavRoute?.() ?? null);
  if (line.event === "Market") return buildEddnMarket(state, line, readMarket?.() ?? null);
  const status = line.event === "ScanOrganic" || line.event === "CodexEntry" ? (readStatus?.() ?? null) : null;
  return buildEddnMessage(state, line, status);
}

export interface Queued {
  envelope: EddnEnvelope;
  attempts: number;
  notBefore: number;
}

export class EddnUploader {
  readonly state: EddnSessionState = newEddnSessionState();
  readonly stats: EddnUploadStats = { sent: 0, failed: 0, retried: 0, skipped: 0, dropped: 0 };
  private queue: Queued[] = [];
  private running = false;
  private closing = false;
  private lastRequestAt = -Infinity;
  private wakeTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly reported = new Set<string>();

  constructor(private readonly deps: EddnUploadDeps) {}

  /** Learn from a line without sending anything — the boot-time priming path. */
  observe(line: JournalLine): void {
    observeEddnLine(this.state, line);
  }

  /** Forget the session, before priming again from a fresh replay. */
  resetSession(): void {
    Object.assign(this.state, newEddnSessionState());
    delete this.state.horizons;
    delete this.state.odyssey;
  }

  /**
   * Offer one **live** journal line. Returns immediately; the sending happens on its own.
   *
   * The line is observed first, so a jump updates the location before anything after it is checked
   * against it. The historical replay must never reach this — see the header.
   */
  offer(line: JournalLine): void {
    observeEddnLine(this.state, line);
    if (!this.deps.isEnabled()) return;
    if (!eddnGameIsLive(this.state)) return;
    const built = buildEddnForLine(this.state, line, this.deps.readStatus, this.deps.readNavRoute, this.deps.readMarket);
    if (!built) return;
    const cmdr = this.deps.cmdrName();
    if (!cmdr) {
      this.stats.skipped++;
      return;
    }
    this.enqueue(this.envelope(built.schema, built.message, cmdr));
  }

  envelope(schema: string, message: Record<string, unknown>, cmdr: string): EddnEnvelope {
    return {
      $schemaRef: `${SCHEMA_BASE}${schema}${this.deps.testMode ? "/test" : ""}`,
      header: {
        uploaderID: cmdr,
        softwareName: EDDN_SOFTWARE_NAME,
        softwareVersion: EDDN_SOFTWARE_VERSION,
        gameversion: this.state.gameversion ?? "",
        gamebuild: this.state.gamebuild ?? "",
      },
      message,
    };
  }

  /**
   * Resolves when nothing is in flight and nothing is due — tests await this; nothing in the app
   * does. Retries still waiting out their minute do not count.
   */
  async idle(): Promise<void> {
    const now = this.deps.now ?? Date.now;
    while (this.running || this.queue.some((q) => q.notBefore <= now())) {
      await (this.deps.sleep ?? defaultSleep)(1);
    }
  }

  /** Send whatever has come due. The app relies on its own timer; tests call this after moving the clock. */
  kick(): void {
    void this.drain();
  }

  /**
   * EDEXO is closing: what is due goes now, one right after the other, for this long at most. What EDDN turned away a
   * moment ago is left: it asks for a minute before the next try.
   */
  async close(waitMs = 1_500): Promise<void> {
    this.closing = true;
    const end = Date.now() + waitMs;
    while (this.running && Date.now() < end) await defaultSleep(10);
  }

  /** How many messages are waiting, retries included. */
  get pending(): number {
    return this.queue.length;
  }

  private enqueue(envelope: EddnEnvelope): void {
    if (this.queue.length >= MAX_QUEUE) {
      this.queue.shift();
      this.stats.dropped++;
    }
    this.queue.push({ envelope, attempts: 0, notBefore: -Infinity });
    void this.drain();
  }

  private report(msg: string): void {
    if (this.reported.has(msg)) return;
    this.reported.add(msg);
    (this.deps.log ?? ((m: string) => console.warn(m)))(msg);
  }

  private scheduleWake(at: number): void {
    if (this.wakeTimer) return;
    const now = (this.deps.now ?? Date.now)();
    this.wakeTimer = setTimeout(
      () => {
        this.wakeTimer = null;
        void this.drain();
      },
      Math.max(0, at - now),
    );
    this.wakeTimer.unref?.();
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const now = this.deps.now ?? Date.now;
    const sleep = this.deps.sleep ?? defaultSleep;
    const post = this.deps.post ?? defaultPost;
    try {
      while (this.queue.length > 0) {
        if (!this.deps.isEnabled()) {
          this.stats.skipped += this.queue.length;
          this.queue = [];
          break;
        }
        // The first message that is due; a waiting retry never holds up a fresh one.
        const t = now();
        const idx = this.queue.findIndex((q) => q.notBefore <= t);
        if (idx < 0) {
          this.scheduleWake(Math.min(...this.queue.map((q) => q.notBefore)));
          break;
        }
        const next = this.queue.splice(idx, 1)[0]!;
        const wait = this.lastRequestAt + EDDN_MIN_GAP_MS - now();
        if (wait > 0 && !this.closing) await sleep(wait);
        // Switched off during the wait: this one goes no more than the rest.
        if (!this.deps.isEnabled()) {
          this.queue.unshift(next);
          continue;
        }
        this.lastRequestAt = now();
        next.attempts++;
        const res = await post(EDDN_UPLOAD_URL, JSON.stringify(next.envelope));
        if (res.status === 200) {
          this.stats.sent++;
          this.deps.onResult?.(true);
          continue;
        }
        const schema = next.envelope.$schemaRef.replace(SCHEMA_BASE, "");
        if (eddnStatusIsRetryable(res.status) && next.attempts < EDDN_MAX_ATTEMPTS) {
          this.stats.retried++;
          next.notBefore = now() + EDDN_RETRY_DELAY_MS;
          this.queue.push(next);
          continue;
        }
        this.stats.failed++;
        this.deps.onResult?.(false);
        if (!eddnStatusIsRetryable(res.status)) {
          this.report(
            `EDDN refused a ${schema} message (HTTP ${res.status}): ${res.body.trim().slice(0, 300)}`,
          );
        }
      }
    } finally {
      this.running = false;
    }
  }
}
