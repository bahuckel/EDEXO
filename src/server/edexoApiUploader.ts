/**
 * Sending live events to EDEXO-API, EDEXO's own galaxy service (owner 2026-12-06: users choose where their data
 * goes; EDEXO-API receives from EDEXO users who opt in, with EDDN as its backup source).
 *
 * The messages are the ones the EDDN sender builds (buildEddnForLine), limited to what EDEXO-API keeps (jumps,
 * body scans, signals, discovery scans, plotted routes), and sent without the commander's name: the header carries
 * the game version only. Batched (up to 200 messages, or every 15 s), gzipped, under this EDEXO's install token
 * (edexoApiInstall.ts). Live events only, like EDDN: turning this on never uploads old journals.
 *
 * When the service can't be reached the batch waits and the gap grows (1 min, doubling to 30 min); at most 2,000
 * messages wait, the oldest go first.
 */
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
import { nextBackoff, type EdexoApiInstall } from "./edexoApiInstall.js";

const SCHEMA_BASE = "https://eddn.edcd.io/schemas/";
const BATCH_MAX = 200;
const BATCH_MS = 15_000;
const QUEUE_MAX = 2_000;

/** What EDEXO-API keeps (its ingest.ts); the rest is not sent there. Biology since 2026-12-10 (owner: keep it). */
export function edexoApiWants(schema: string, event: string): boolean {
  if (schema.startsWith("journal/")) return ["FSDJump", "Location", "CarrierJump", "Scan", "SAASignalsFound"].includes(event);
  return ["fssbodysignals/", "fssdiscoveryscan/", "fssallbodiesfound/", "navroute/", "codexentry/", "scanorganic/", "commodity/"].some((p) =>
    schema.startsWith(p),
  );
}

export interface EdexoApiUploadDeps {
  isEnabled: () => boolean;
  readStatus?: () => EddnStatusView | null;
  readNavRoute?: () => unknown;
  /** `Market.json`, parsed: the commander's markets go to EDEXO-API too (owner 2026-12-11). */
  readMarket?: () => unknown;
  onResult?: (ok: boolean, count: number) => void;
  /** The install token everything goes under. */
  install: Pick<EdexoApiInstall, "send">;
  now?: () => number;
  /** Tests drive the clock: no timers. */
  noTimers?: boolean;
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

  constructor(private readonly deps: EdexoApiUploadDeps) {}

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
    try {
      const batch = this.queue.slice(0, BATCH_MAX);
      const r = await this.deps.install.send("/v1/upload", { messages: batch });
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
    this.backoff = nextBackoff(this.backoff);
    this.notBefore = now + this.backoff;
    this.arm(this.backoff);
  }
}
