/**
 * EDDN watch, step 2 (docs/plan-01122026-eddn-watch.md §3.3): one body's news, joined across messages. A Scan, its
 * signals and its organic scans arrive as separate messages, often minutes apart and from different tools, so a rule
 * like "High metal content, 3+ biological signals" can only match once both are in. The window is keyed by
 * `(SystemAddress, BodyID)`, bounded in size and in time: the least recently heard body goes first, and a body not
 * heard of for `ttlMs` is forgotten. Memory stays a few MB whatever the relay does.
 *
 * Codex entries do not enter it: an entry is complete in its own message.
 */
import type { StarPos, WatchEvent, WatchScan } from "./watchEvents.js";

export interface WatchBody {
  key: string;
  systemId64: string;
  bodyId: number;
  system: string | null;
  body: string | null;
  pos: StarPos | null;
  scan: WatchScan | null;
  discovered: boolean | null;
  mapped: boolean | null;
  footfall: boolean | null;
  bio: number | null;
  geo: number | null;
  genuses: string[];
  /** Species logged on it (ScanOrganic), as tokens, each once. */
  species: string[];
  firstAt: string;
  lastAt: string;
  /** The tool that sent the latest news of it. */
  software: string | null;
  /** Milliseconds (the window's clock) it was last heard of. */
  heardAt: number;
  /** The journal times of its Scan lines (the last few): a green codex entry is joined to the giant scanned with it. */
  scanAts?: string[];
}

export const WATCH_WINDOW_MAX = 50_000;
export const WATCH_WINDOW_TTL_MS = 2 * 60 * 60 * 1000;

export class WatchBodies {
  private readonly bodies = new Map<string, WatchBody>();

  constructor(
    private readonly max = WATCH_WINDOW_MAX,
    private readonly ttlMs = WATCH_WINDOW_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.bodies.size;
  }

  /** Fold one body event in; the body as it now stands. Codex events are not bodies: null. */
  apply(e: WatchEvent): WatchBody | null {
    if (e.kind === "codex") return null;
    const t = this.now();
    this.expire(t);
    const key = `${e.systemId64}:${e.bodyId}`;
    const had = this.bodies.get(key);
    const b: WatchBody = had ?? {
      key,
      systemId64: e.systemId64,
      bodyId: e.bodyId,
      system: null,
      body: null,
      pos: null,
      scan: null,
      discovered: null,
      mapped: null,
      footfall: null,
      bio: null,
      geo: null,
      genuses: [],
      species: [],
      firstAt: e.at,
      lastAt: e.at,
      software: null,
      heardAt: t,
    };
    b.system ??= e.system;
    b.body ??= e.body;
    b.pos ??= e.pos;
    if (e.at > b.lastAt) b.lastAt = e.at;
    if (e.at < b.firstAt) b.firstAt = e.at;
    b.heardAt = t;
    b.software = e.software ?? b.software;
    switch (e.kind) {
      case "scan":
        // A later scan of the same body (a detailed one after an auto scan) adds what the first lacked.
        b.scan = { ...(b.scan ?? {}), ...e.scan };
        // Once any upload said nobody had discovered it, it stays a new discovery for the window: a later commander's
        // scan says "discovered" because the first one just did (review 2026-12-05 night).
        b.discovered = b.discovered === false ? false : (e.discovered ?? b.discovered);
        b.mapped = e.mapped ?? b.mapped;
        b.footfall = e.footfall ?? b.footfall;
        if (!b.scanAts?.includes(e.at)) b.scanAts = [...(b.scanAts ?? []), e.at].slice(-4);
        break;
      case "signals":
        b.bio = e.bio ?? b.bio;
        b.geo = e.geo ?? b.geo;
        for (const g of e.genuses) if (!b.genuses.includes(g)) b.genuses.push(g);
        // Genera are proof of a DSS.
        if (e.genuses.length) b.mapped = true;
        break;
      case "organic":
        if (!b.species.includes(e.species)) b.species.push(e.species);
        break;
    }
    // Most recently heard last: delete and set again keeps the Map in that order.
    this.bodies.delete(key);
    this.bodies.set(key, b);
    while (this.bodies.size > this.max) this.bodies.delete(this.bodies.keys().next().value!);
    return b;
  }

  /** Forget the bodies not heard of within the time limit (the oldest are first in the Map). */
  private expire(t: number): void {
    for (const [key, b] of this.bodies) {
      if (t - b.heardAt <= this.ttlMs) break;
      this.bodies.delete(key);
    }
  }
}
