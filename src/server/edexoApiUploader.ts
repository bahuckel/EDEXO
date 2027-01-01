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
 * messages wait, the oldest go first. A batch is as big as the service takes: after a long outage 200 markets are 10 MB,
 * which it refuses.
 *
 * EDEXO closing (or starting again for another commander) sends one batch more if it can; what still waits is kept in
 * the commander's folder ({@link EdexoApiUploadDeps.keepFile}) and sent by the next start.
 */
import { readFileSync, rmSync } from "node:fs";
import type { JournalLine } from "../shared/types.js";
import { writeFileAtomic } from "./atomicWrite.js";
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
/**
 * A batch's messages as JSON. The service takes 4 MB unpacked and 256 KB as sent: jumps and scans pack to an eighth or
 * less, markets full of different numbers to a fifth, so a megabyte stays under both.
 */
const BATCH_BYTES = 1_000_000;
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
  /** Where what waits is kept while EDEXO is closed; without one it is not. */
  keepFile?: string;
  now?: () => number;
  /** Tests drive the clock: no timers. */
  noTimers?: boolean;
}

/** A message that waits, and its size as JSON. */
interface Waiting {
  envelope: EddnEnvelope;
  bytes: number;
}

/** The messages an earlier run kept; empty when there is no file, or none that can be read. */
function readKept(file: string): Waiting[] {
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as { messages?: unknown };
    const list = (Array.isArray(raw.messages) ? raw.messages : []) as (Partial<EddnEnvelope> | null)[];
    return list
      .filter((e): e is EddnEnvelope => !!e && typeof e.$schemaRef === "string" && !!e.header && typeof e.message === "object" && e.message !== null)
      .slice(-QUEUE_MAX)
      .map((envelope) => ({ envelope, bytes: Buffer.byteLength(JSON.stringify(envelope)) }));
  } catch {
    return [];
  }
}

export class EdexoApiUploader {
  readonly state: EddnSessionState = newEddnSessionState();
  readonly stats = { sent: 0, failed: 0, dropped: 0 };
  private queue: Waiting[] = [];
  /** What of the queue the file holds: it goes when the last of them has gone. */
  private onDisk = new Set<Waiting>();
  /** How many messages the file holds, those sent since with them. */
  private filed = 0;
  private sending: Promise<void> | null = null;
  private notBefore = 0;
  private backoff = 0;
  private firstQueuedAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: EdexoApiUploadDeps) {
    if (!deps.keepFile) return;
    this.queue = readKept(deps.keepFile);
    if (!this.queue.length) return;
    this.onDisk = new Set(this.queue);
    this.filed = this.queue.length;
    this.firstQueuedAt = (deps.now ?? Date.now)();
    this.arm(BATCH_MS);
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
      this.take([this.queue[0]!]);
      this.stats.dropped++;
    }
    const now = (this.deps.now ?? Date.now)();
    if (this.queue.length === 0) this.firstQueuedAt = now;
    const envelope: EddnEnvelope = {
      $schemaRef: `${SCHEMA_BASE}${built.schema}`,
      // No uploaderID: EDEXO-API never gets the commander's name.
      header: {
        softwareName: "EDEXO-Compare",
        softwareVersion: EDDN_SOFTWARE_VERSION,
        gameversion: this.state.gameversion ?? "",
        gamebuild: this.state.gamebuild ?? "",
      } as EddnEnvelope["header"],
      message: built.message,
    };
    this.queue.push({ envelope, bytes: Buffer.byteLength(JSON.stringify(envelope)) });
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

  /** The oldest messages that fit one batch: one at least, however big. */
  private nextBatch(): Waiting[] {
    let bytes = 0;
    let n = 0;
    while (n < this.queue.length && n < BATCH_MAX) {
      bytes += this.queue[n]!.bytes;
      if (n > 0 && bytes > BATCH_BYTES) break;
      n++;
    }
    return this.queue.slice(0, n);
  }

  /** Out of the queue: sent, refused or dropped. By message: the oldest may have been dropped for a new one meanwhile. */
  private take(batch: Waiting[]): void {
    const gone = new Set(batch);
    this.queue = this.queue.filter((w) => !gone.has(w));
    if (!this.onDisk.size) return;
    for (const w of batch) this.onDisk.delete(w);
    if (!this.onDisk.size) this.forget();
  }

  private forget(): void {
    this.onDisk.clear();
    this.filed = 0;
    try {
      rmSync(this.deps.keepFile!, { force: true });
    } catch {
      /* held by another program: those go a second time at the next start */
    }
  }

  /**
   * What waits, written to the commander's folder; nothing when the file holds just that already. With some of it sent
   * since, the file holds more than what waits: left so, those went again at the next start.
   */
  keep(): void {
    const { keepFile } = this.deps;
    if (!keepFile || !this.queue.length || !this.deps.isEnabled()) return;
    if (this.filed === this.queue.length && this.queue.every((w) => this.onDisk.has(w))) return;
    try {
      writeFileAtomic(keepFile, JSON.stringify({ messages: this.queue.map((w) => w.envelope) }));
      this.onDisk = new Set(this.queue);
      this.filed = this.queue.length;
    } catch (e) {
      console.warn("[edexo-api] what still waits could not be kept:", e);
    }
  }

  /** EDEXO is closing: one batch more, its answer waited for this long; what then still waits is kept for the next start. */
  async close(waitMs = 1_500): Promise<void> {
    // Before the answer: EDEXO can be ended while it waits.
    this.keep();
    const rest = async (): Promise<void> => {
      await this.sending;
      await this.flush();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([rest().catch(() => undefined), new Promise<void>((done) => (timer = setTimeout(done, waitMs)))]);
    clearTimeout(timer);
    this.keep();
  }

  /** Send what is waiting (one batch). The timer calls this; tests call it directly. */
  async flush(): Promise<void> {
    if (this.sending || this.queue.length === 0) return;
    const now = this.deps.now ?? Date.now;
    if (!this.deps.isEnabled()) return this.take(this.queue);
    if (now() < this.notBefore) return this.arm(this.notBefore - now());
    this.sending = this.sendBatch();
    try {
      await this.sending;
    } finally {
      this.sending = null;
    }
  }

  private async sendBatch(): Promise<void> {
    const now = this.deps.now ?? Date.now;
    let batch = this.nextBatch();
    let r = await this.send(batch);
    // Too big all the same: its first half, down to one message.
    while (r.status === 413 && batch.length > 1) {
      // Switched off while the answer was on its way: nothing more goes.
      if (!this.deps.isEnabled()) return this.take(this.queue);
      batch = batch.slice(0, Math.ceil(batch.length / 2));
      r = await this.send(batch);
    }
    const refused = r.status === 400 || r.status === 413;
    if (r.status !== 200 && !refused) return this.fail();
    this.take(batch);
    if (refused) {
      // Not retried: the batch itself is wrong; dropped rather than sent again forever.
      this.stats.failed += batch.length;
    } else {
      this.stats.sent += batch.length;
      this.backoff = 0;
    }
    this.deps.onResult?.(!refused, batch.length);
    if (this.queue.length) {
      this.firstQueuedAt = now();
      // More than a batch still waits: the next goes at once, unless this one was refused.
      const full = this.queue.length >= BATCH_MAX || this.nextBatch().length < this.queue.length;
      this.arm(full && !refused ? 0 : BATCH_MS);
    }
  }

  private send(batch: Waiting[]): ReturnType<EdexoApiInstall["send"]> {
    return this.deps.install.send("/v1/upload", { messages: batch.map((w) => w.envelope) });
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
