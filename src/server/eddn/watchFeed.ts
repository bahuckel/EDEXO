/**
 * EDDN watch tab (docs/plan-01122026-eddn-watch.md §4b; owner, 2026-12-01: "openable in a new tab in EDEXO, displaying
 * what we saw until now ... with an option to scan for specific entries"): what the watch has seen since the app
 * started, each kept event in words, newest first, searchable. Memory only, bounded (the last 20,000 events: about
 * 40 minutes of the relay), gone on restart.
 */
import { STAR_CLASSES, starClassIndex } from "../../shared/galaxyTraits.js";
import { genusNameForCodexToken } from "../../shared/codexGenusNames.js";
import { isGiantStarType, starTypeLabel } from "../../shared/starTypeNames.js";
import type { StarPos, WatchEvent } from "./watchEvents.js";
import { EARTH_G_MS2 } from "../../shared/journalPhysics.js";

export const WATCH_FEED_MAX = 20_000;

export interface WatchFeedRow {
  /** Rises by one per event: the client asks for what came after the last it has. */
  seq: number;
  at: string;
  kind: WatchEvent["kind"];
  system: string | null;
  body: string | null;
  /** The event in words: "Helium gas giant, landable", "Wolf-Rayet (WO) star", "3 biological signals: Bacterium". */
  text: string;
  software: string | null;
  pos: StarPos | null;
}

export interface WatchFeedRowDTO extends Omit<WatchFeedRow, "pos"> {
  /** Light years from him; null when either place is not known. */
  distanceLy: number | null;
}

export interface WatchFeedQuery {
  /** Only events after this sequence number. */
  after?: number;
  /** Comma-separated texts: an event matches when any is in its words (case, spaces and punctuation ignored). */
  q?: string;
  /** At most this many, newest first (default 500, at most 2,000). */
  limit?: number;
}

export interface WatchFeedPage {
  rows: WatchFeedRowDTO[];
  /** The newest sequence number held (0: none yet). */
  last: number;
  /** Events held, and how many match the search. */
  held: number;
  matched: number;
  /** When the first held event came in (ISO); null while none has. */
  since: string | null;
}

/** Lower case, letters and digits only: "Earth-like" and "Earthlike body" meet, "Helium gas giant" never "Helium rich …". */
export const feedKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** A search's texts, normalised; empty texts dropped. */
export function feedTerms(q: string | undefined): string[] {
  return (q ?? "")
    .split(",")
    .map(feedKey)
    .filter((t) => t.length > 0);
}

const g = (ms2: number) => ms2 / EARTH_G_MS2;

/** One event in words, for the list and the search (the codex name is looked up by the caller). */
export function feedText(e: WatchEvent, codexName: (token: string) => string | null = () => null): string {
  switch (e.kind) {
    case "scan": {
      const s = e.scan;
      const parts: string[] = [];
      if (s.starType) {
        // A giant in the game's words ("M4 red giant (III)"): its letter's label would call an M giant a red dwarf.
        if (isGiantStarType(s.starType)) parts.push(`${starTypeLabel(s.starType, s.subclass)}${s.luminosity ? ` (${s.luminosity})` : ""}`);
        else {
          const label = STAR_CLASSES[starClassIndex(s.starType)]?.label;
          const code = `${s.starType}${s.subclass ?? ""}${s.luminosity ? ` ${s.luminosity}` : ""}`;
          parts.push(label ? `${label} star (${code})` : `Star ${code}`);
        }
      } else {
        parts.push(s.planetClass ?? "Body");
        if (s.landable) parts.push("landable");
        if (/terraformable/i.test(s.terraformState ?? "")) parts.push("terraformable");
        if (s.atmosphere) parts.push(s.atmosphere);
        if (s.volcanism) parts.push(s.volcanism);
        if (s.landable && typeof s.surfaceGravity === "number") parts.push(`${g(s.surfaceGravity).toFixed(2)} g`);
        if (typeof s.surfaceTemperature === "number") parts.push(`${Math.round(s.surfaceTemperature)} K`);
      }
      if (e.discovered === false) parts.push("undiscovered");
      else if (e.mapped === false && !s.starType) parts.push("not mapped");
      return parts.join(", ");
    }
    case "signals": {
      const counts = [e.bio != null ? `${e.bio} biological` : "", e.geo != null ? `${e.geo} geological` : ""].filter(Boolean);
      const genera = e.genuses.map((t) => genusNameForCodexToken(t) ?? t);
      return `${counts.length ? `${counts.join(", ")} signal${(e.bio ?? 0) + (e.geo ?? 0) === 1 ? "" : "s"}` : "Signals"}${genera.length ? `: ${genera.join(", ")}` : ""}`;
    }
    case "organic":
      return `${codexName(e.variant ?? "") ?? codexName(e.species) ?? e.species} (organic scan)`;
    case "codex":
      return `Codex: ${codexName(e.token) ?? e.name}`;
  }
}

export class WatchFeed {
  private rows: WatchFeedRow[] = [];
  /** Each row's search key (text, system and body through feedKey), made once on arrival: the search only compares. */
  private keys: string[] = [];
  private seq = 0;

  constructor(private readonly max = WATCH_FEED_MAX) {}

  add(e: WatchEvent, codexName?: (token: string) => string | null): WatchFeedRow {
    const row: WatchFeedRow = {
      seq: ++this.seq,
      at: e.at,
      kind: e.kind,
      system: e.system,
      body: e.body,
      text: feedText(e, codexName),
      software: e.software,
      pos: e.pos,
    };
    this.rows.push(row);
    this.keys.push(feedKey(`${row.text} ${row.system ?? ""} ${row.body ?? ""}`));
    // Dropped in a block, so the array is not shifted on every event once full.
    if (this.rows.length > this.max + 1000) {
      this.rows = this.rows.slice(this.rows.length - this.max);
      this.keys = this.keys.slice(this.keys.length - this.max);
    }
    return row;
  }

  query(q: WatchFeedQuery, here: StarPos | null): WatchFeedPage {
    const terms = feedTerms(q.q);
    const after = q.after ?? 0;
    const limit = Math.min(2000, Math.max(1, Math.round(q.limit ?? 500)));
    const held = Math.min(this.rows.length, this.max);
    const start = this.rows.length - held;
    const out: WatchFeedRowDTO[] = [];
    let matched = 0;
    for (let i = this.rows.length - 1; i >= start; i--) {
      const r = this.rows[i]!;
      if (r.seq <= after) break;
      if (terms.length) {
        const hay = this.keys[i]!;
        if (!terms.some((t) => hay.includes(t))) continue;
      }
      matched++;
      if (out.length < limit) {
        const { pos, ...rest } = r;
        out.push({
          ...rest,
          distanceLy: pos && here ? Math.round(Math.hypot(pos.x - here.x, pos.y - here.y, pos.z - here.z) * 10) / 10 : null,
        });
      }
    }
    return { rows: out, last: this.seq, held, matched, since: held ? this.rows[start]!.at : null };
  }
}
