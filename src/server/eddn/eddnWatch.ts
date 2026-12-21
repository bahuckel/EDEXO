/**
 * EDDN watch, step 1 (docs/plan-01122026-eddn-watch.md §3.1; owner, 2026-12-01: "integrate the EDDN listener as a
 * toggle-able option in settings for 1.4.3"): the connection behind a switch. Off, nothing is opened. On, one outbound
 * connection to the EDDN relay (server/eddn/zmtpSubscriber.ts, zero dependencies), every frame decoded
 * (eddnMessage.ts), kept only when it is one of the five events a rule could be about (watchEvents.ts), bodies joined
 * across messages (watchBodies.ts); then handed on: `onBody` for a body that changed, `onCodex` for a codex entry
 * (the rules are step 3).
 *
 * **It reads; nothing is sent.** The relay sees the connection (an IP address), as any website would.
 */
import { decodeEddnFrame, type EddnEnvelope } from "./eddnMessage.js";
import { EDDN_HOST, EDDN_PORT } from "./eddnConsumer.js";
import { ZmtpSubscriber, type ZmtpSubscriberOptions } from "./zmtpSubscriber.js";
import { decodeNspSignal, decodeWatchEvent, WATCH_SCHEMAS, type NspSignalEvent, type WatchEvent } from "./watchEvents.js";
import { WatchBodies, type WatchBody } from "./watchBodies.js";
import type { EddnWatchStatusDTO } from "../../shared/notices.js";

export type { EddnWatchStatusDTO };
type EddnWatchState = EddnWatchStatusDTO["state"];

/** The part of the subscriber the watch uses, so tests can stand one in. */
export interface WatchSubscriber {
  start(): void;
  stop(): void;
}

export interface EddnWatchOptions {
  subscriber?: (o: ZmtpSubscriberOptions) => WatchSubscriber;
  now?: () => number;
  onBody?: (body: WatchBody, event: WatchEvent) => void;
  onCodex?: (event: Extract<WatchEvent, { kind: "codex" }>) => void;
  /** An NSP signal heard on arrival (an FSSSignalDiscovered message). */
  onNsp?: (event: NspSignalEvent) => void;
  /** Every decoded envelope of the schemas read, before it is sorted (the collector's tallies and scoreboard). */
  onEnvelope?: (envelope: EddnEnvelope) => void;
  /** A change of state or counters worth showing (the Options panel's status line). */
  onStatus?: (status: EddnWatchStatusDTO) => void;
}

export interface EddnWatch {
  setOn(on: boolean): void;
  status(): EddnWatchStatusDTO;
  /** One raw frame, as the subscriber hands it over (exported so the pipeline is tested without a socket). */
  handleFrame(raw: Buffer): void;
}

const MINUTE = 60;

export function createEddnWatch(opts: EddnWatchOptions = {}): EddnWatch {
  const now = opts.now ?? Date.now;
  const make = opts.subscriber ?? ((o) => new ZmtpSubscriber(o));
  let sub: WatchSubscriber | null = null;
  let bodies = new WatchBodies(undefined, undefined, now);
  let state: EddnWatchState = "off";
  let since: number | null = null;
  let frames = 0;
  let kept = { scan: 0, signals: 0, organic: 0, codex: 0, nsp: 0 };
  let lastFrameAt: number | null = null;
  let lastError: string | null = null;
  let everConnected = false;
  // Frames per second over the last minute: a ring of sixty buckets, each stamped with its second.
  const ring = new Array<number>(MINUTE).fill(0);
  const ringSecond = new Array<number>(MINUTE).fill(-1);

  const status = (): EddnWatchStatusDTO => {
    const second = Math.floor(now() / 1000);
    let perMinute = 0;
    for (let i = 0; i < MINUTE; i++) if (second - ringSecond[i]! < MINUTE) perMinute += ring[i]!;
    return {
      on: sub != null,
      state,
      since: since != null ? new Date(since).toISOString() : null,
      frames,
      perMinute,
      kept: { ...kept },
      bodies: bodies.size,
      lastFrameAt: lastFrameAt != null ? new Date(lastFrameAt).toISOString() : null,
      lastError,
    };
  };
  const tell = () => opts.onStatus?.(status());

  const handleFrame = (raw: Buffer): void => {
    const t = now();
    frames++;
    lastFrameAt = t;
    const second = Math.floor(t / 1000);
    const slot = second % MINUTE;
    if (ringSecond[slot] !== second) {
      ringSecond[slot] = second;
      ring[slot] = 0;
    }
    ring[slot]!++;
    const envelope = decodeEddnFrame(raw, WATCH_SCHEMAS);
    if (envelope) opts.onEnvelope?.(envelope);
    if (!envelope) return;
    const nsp = decodeNspSignal(envelope);
    if (nsp) {
      kept.nsp++;
      opts.onNsp?.(nsp);
      return;
    }
    const e = decodeWatchEvent(envelope);
    if (!e) return;
    kept[e.kind]++;
    if (e.kind === "codex") {
      opts.onCodex?.(e);
      return;
    }
    const b = bodies.apply(e);
    if (b) opts.onBody?.(b, e);
  };

  const setOn = (on: boolean): void => {
    if (on === (sub != null)) return;
    if (!on) {
      const s = sub;
      sub = null;
      s?.stop();
      state = "off";
      since = null;
      bodies = new WatchBodies(undefined, undefined, now);
      tell();
      return;
    }
    since = now();
    frames = 0;
    kept = { scan: 0, signals: 0, organic: 0, codex: 0, nsp: 0 };
    lastError = null;
    everConnected = false;
    ring.fill(0);
    ringSecond.fill(-1);
    state = "connecting";
    sub = make({
      host: EDDN_HOST,
      port: EDDN_PORT,
      // 5 s, then doubling to 5 min while the relay or the network is down (a volunteer relay: do not hammer it).
      reconnectDelayMs: 5000,
      reconnectMaxDelayMs: 300_000,
      // The relay sends many messages a second: two silent minutes is a dead link (sleep, network change).
      idleTimeoutMs: 120_000,
      onMessage: handleFrame,
      onError: (err) => {
        lastError = err.message;
        tell();
      },
      onStateChange: (s) => {
        if (!sub) return;
        if (s === "connected") everConnected = true;
        state = s === "connected" ? "connected" : s === "connecting" ? (everConnected ? "reconnecting" : "connecting") : state;
        tell();
      },
    });
    sub.start();
    tell();
  };

  return { setOn, status, handleFrame };
}
