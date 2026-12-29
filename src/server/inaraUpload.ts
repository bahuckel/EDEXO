/**
 * Sending to Inara (inara.cz), if the commander asks for it with their own API key: what happened and how things are,
 * as inaraEvents.ts makes it from the live journal. Inara's API takes data in and gives no markets, stations or systems
 * out, so EDEXO only sends.
 *
 * Its rules, and how they are kept:
 *
 * - **The app's name has to be accepted by Inara first** ({@link INARA_APP_ACCEPTED}).
 * - **The live galaxy only**: nothing of a Legacy or beta client, nothing older than 30 days.
 * - **Batched, on the moments it names**: the start and end of a session, a docking, a jump; a minute apart at least.
 *   EDEXO closing sends what is left ({@link InaraUploader.close}).
 * - **Nothing twice**: how things are goes only when it differs from what Inara took last.
 * - **No hammering**: when it cannot be reached the gap grows from 1 to 30 minutes and what happened waits; a key it
 *   refuses is not tried again until it is changed or Send is ticked anew.
 *
 * Live lines only, like the other senders: switching it on tells Inara how things are now, never old flights.
 */
import { createHash } from "node:crypto";
import type { InaraUploadDTO } from "../shared/dto/inara.js";
import type { JournalLine } from "../shared/types.js";
import { APP_VERSION } from "./appVersion.js";
import { nextBackoff } from "./edexoApiInstall.js";
import { eddnGameIsLive } from "./eddnUpload.js";
import { inaraCargo, inaraLine, inaraMaterials, newInaraSession, type InaraEvent, type InaraSession } from "./inaraEvents.js";
import type { InaraCredentials } from "./inaraCredentials.js";

export const INARA_API_URL = "https://inara.cz/inapi/v1/";
/** The name Inara knows the app by; it has to be the one it accepted, letter for letter. */
export const INARA_APP_NAME = "EDEXO";
/** Until Inara has accepted the name, only the owner's build offers this, and says it is in development. */
export const INARA_APP_ACCEPTED = false;

/** After a jump or a docking: the lines that belong to it come in the next seconds. */
const SETTLE_MS = 10_000;
const GAP_MS = 60_000;
/** Too much asked, or Inara has a problem of its own. */
const PAUSE_MS = 60 * 60_000;
const MAX_AGE_MS = 30 * 24 * 60 * 60_000;
const QUEUE_MAX = 1_000;
const BATCH_MAX = 200;

const SENDS_ON = new Set(["Location", "FSDJump", "CarrierJump", "Docked"]);

export interface InaraPostResult {
  /** 0: no answer. */
  status: number;
  body: string;
}

export interface InaraUploadDeps {
  /** Whether this build offers it at all, and whether Send is ticked. */
  isAvailable: () => boolean;
  isEnabled: () => boolean;
  credentials: () => InaraCredentials | null;
  /** `Cargo.json`, parsed. */
  readCargo: () => unknown;
  /** Every material aboard by the game's name; null while not known. */
  materials: () => Record<string, number> | null;
  /** What the page shows has changed. */
  onChange?: () => void;
  post?: (url: string, body: string) => Promise<InaraPostResult>;
  now?: () => number;
  /** Tests drive the clock: no timers. */
  noTimers?: boolean;
}

async function defaultPost(url: string, body: string): Promise<InaraPostResult> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(30_000) });
    return { status: res.status, body: await res.text().catch(() => "") };
  } catch {
    return { status: 0, body: "" };
  }
}

interface StateBatch {
  kind: string;
  print: string;
  events: InaraEvent[];
}

interface InaraAnswer {
  header?: { eventStatus?: unknown; eventStatusText?: unknown };
  events?: { eventStatus?: unknown; eventStatusText?: unknown }[];
}

const textOf = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);
const printOf = (events: InaraEvent[]): string => createHash("sha1").update(JSON.stringify(events.map((e) => [e.eventName, e.eventData]))).digest("base64");

export class InaraUploader {
  readonly session: InaraSession = newInaraSession();
  readonly stats = { sent: 0, failed: 0 };
  /** When the next batch goes; null: nothing to send. Tests read it. */
  dueAt: number | null = null;
  private happened: InaraEvent[] = [];
  /** What Inara took last, by kind of state, and with which key: another one is another profile, which has nothing yet. */
  private readonly taken = new Map<string, string>();
  private takenBy: string | null = null;
  private lastLineAt = "";
  private lastSendAt = -Infinity;
  private notBefore = -Infinity;
  private backoff = 0;
  private sending: Promise<void> | null = null;
  /** It came due while a batch was under way. */
  private again = false;
  private refusedKey: string | null = null;
  private error: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: InaraUploadDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** The key to send with; null when something of it is missing or this is not its commander's live game. */
  private key(): string | null {
    if (!this.deps.isAvailable() || !this.deps.isEnabled()) return null;
    const c = this.deps.credentials();
    if (!c || c.apiKey === this.refusedKey || c.fid !== this.session.fid || !this.session.commander) return null;
    return eddnGameIsLive(this.session) ? c.apiKey : null;
  }

  /** Learn from a line without sending: the journal read again at the start and after every rebuild. */
  observe(line: JournalLine): void {
    inaraLine(this.session, line);
    if (typeof line.timestamp === "string") this.lastLineAt = line.timestamp;
  }

  resetSession(): void {
    Object.assign(this.session, newInaraSession());
  }

  /** The newest journal has been read: a session under way tells how things are without waiting for the next jump. */
  primed(): void {
    if (this.key() && this.now() - Date.parse(this.lastLineAt) < 10 * 60_000) this.arm(Math.max(this.now() + SETTLE_MS, this.lastSendAt + GAP_MS));
  }

  /** One live journal line. */
  offer(line: JournalLine): void {
    const events = inaraLine(this.session, line);
    if (typeof line.timestamp === "string") this.lastLineAt = line.timestamp;
    if (!this.key()) return;
    // The flight log moves the commander on Inara by itself.
    if (events.some((e) => e.eventName.startsWith("addCommanderTravel"))) this.session.state.delete("place");
    this.happened.push(...events);
    if (this.happened.length > QUEUE_MAX) this.happened.splice(0, this.happened.length - QUEUE_MAX);
    if (line.event === "Shutdown") this.arm(this.now());
    else if (SENDS_ON.has(line.event ?? "")) this.arm(Math.max(this.now() + SETTLE_MS, this.lastSendAt + GAP_MS));
  }

  /** Send was ticked, or there is a new key: what was refused before counts no more, and how things are goes now. */
  start(): void {
    this.refusedKey = null;
    this.error = null;
    this.backoff = 0;
    this.notBefore = -Infinity;
    if (this.key()) this.arm(this.now());
  }

  /** Send was unticked, or the key is gone: what waits is not sent later. */
  stop(): void {
    this.happened = [];
    this.error = null;
    this.disarm();
  }

  status(): InaraUploadDTO {
    const c = this.deps.credentials();
    return {
      available: this.deps.isAvailable(),
      enabled: this.deps.isEnabled(),
      hasKey: c !== null,
      keyHint: c ? c.apiKey.slice(-4) : null,
      commanderName: c?.commanderName ?? null,
      sent: this.stats.sent,
      failed: this.stats.failed,
      pending: this.happened.length,
      error: this.error,
    };
  }

  private disarm(): void {
    this.dueAt = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private arm(at: number): void {
    const due = Math.max(at, this.notBefore);
    if (this.dueAt !== null && this.dueAt <= due) return;
    this.disarm();
    this.dueAt = due;
    if (this.deps.noTimers) return;
    this.timer = setTimeout(() => void this.flush(), Math.max(0, due - this.now()));
    this.timer.unref?.();
  }

  /** How things are, by kind, where it differs from what Inara took last; what is too old waits for a newer line. */
  private changed(oldest: number): StateBatch[] {
    const kinds: [string, InaraEvent[]][] = [...this.session.state];
    const materials = inaraMaterials(this.deps.materials(), this.lastLineAt);
    const cargo = inaraCargo(this.deps.readCargo(), this.session.cargoAt);
    if (materials) kinds.push(["materials", [materials]]);
    if (cargo) kinds.push(["cargo", [cargo]]);
    return kinds
      .map(([kind, all]) => {
        const events = all.filter((e) => Date.parse(e.eventTimestamp) >= oldest);
        return { kind, events, print: printOf(events) };
      })
      .filter((s) => s.events.length > 0 && this.taken.get(s.kind) !== s.print);
  }

  /** Send what is due: how things are, then what happened, each in the order of the journal. */
  async flush(): Promise<void> {
    this.disarm();
    if (this.sending) {
      this.again = true;
      return;
    }
    // A timer set before Inara asked to wait.
    if (this.now() < this.notBefore) return this.arm(this.notBefore);
    this.sending = this.sendDue();
    try {
      await this.sending;
    } finally {
      this.sending = null;
      if (this.again) this.arm(this.now());
      this.again = false;
    }
  }

  /** EDEXO is closing: what happened since the last batch goes now or never. Inara's answer is waited for this long. */
  async close(waitMs = 3_000): Promise<void> {
    const rest = async (): Promise<void> => {
      await this.sending;
      if (this.happened.length) await this.flush();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([rest().catch(() => undefined), new Promise<void>((done) => (timer = setTimeout(done, waitMs)))]);
    clearTimeout(timer);
    this.disarm();
  }

  private async sendDue(): Promise<void> {
    const apiKey = this.key();
    if (!apiKey) return;
    if (apiKey !== this.takenBy) this.taken.clear();
    this.takenBy = apiKey;
    const oldest = this.now() - MAX_AGE_MS;
    const states = this.changed(oldest);
    const happened = this.happened.slice(0, BATCH_MAX);
    const events = [...states.flatMap((s) => s.events), ...happened.filter((e) => Date.parse(e.eventTimestamp) >= oldest)].sort((a, b) => Date.parse(a.eventTimestamp) - Date.parse(b.eventTimestamp));
    const done = (): void => {
      for (const s of states) this.taken.set(s.kind, s.print);
      const gone = new Set(happened);
      this.happened = this.happened.filter((e) => !gone.has(e));
    };
    if (!events.length) return done();

    this.lastSendAt = this.now();
    try {
      const res = await (this.deps.post ?? defaultPost)(
        INARA_API_URL,
        JSON.stringify({
          header: {
            appName: INARA_APP_NAME,
            appVersion: APP_VERSION,
            isBeingDeveloped: !INARA_APP_ACCEPTED,
            APIkey: apiKey,
            commanderName: this.session.commander,
            commanderFrontierID: this.session.fid,
          },
          events,
        }),
      );
      const answer = res.status === 200 ? answerOf(res.body) : null;
      const verdict = answer?.header?.eventStatus;
      if (typeof verdict !== "number") {
        this.backoff = nextBackoff(this.backoff);
        this.later(this.backoff, res.status ? `Inara answered with an error (HTTP ${res.status}).` : "Inara cannot be reached.");
      } else if (verdict >= 300) {
        const why = textOf(answer?.header?.eventStatusText) ?? "no reason given";
        // Asked too much, or a fault there: later. The key or the app's name: not until something is changed.
        if (/too (much|many)|later|maintenance|unavailable/i.test(why)) this.later(PAUSE_MS, `Inara asks to wait: ${why}`);
        else {
          this.refusedKey = apiKey;
          this.happened = [];
          this.error = `Inara did not accept this: ${why}`;
        }
      } else {
        done();
        this.backoff = 0;
        this.notBefore = -Infinity;
        this.error = null;
        const refused = (answer?.events ?? []).slice(0, events.length).filter((e) => typeof e.eventStatus === "number" && e.eventStatus >= 300);
        this.stats.failed += refused.length;
        this.stats.sent += events.length - refused.length;
        if (this.happened.length >= BATCH_MAX) this.arm(this.lastSendAt + GAP_MS);
      }
    } finally {
      this.deps.onChange?.();
    }
  }

  /** Not now: what happened waits, and is tried again. */
  private later(ms: number, why: string): void {
    this.error = why;
    this.notBefore = this.now() + ms;
    this.arm(this.notBefore);
  }
}

function answerOf(body: string): InaraAnswer | null {
  try {
    const j = JSON.parse(body) as unknown;
    return typeof j === "object" && j !== null ? (j as InaraAnswer) : null;
  } catch {
    return null;
  }
}
