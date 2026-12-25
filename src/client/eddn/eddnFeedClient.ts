/**
 * What the EDDN watch has seen (server/eddn/watchFeed.ts, `GET /api/eddn/feed`), for the EDDN watch tab and its
 * alerts (plan-01122026-eddn-watch §4b). Small on purpose: the alerts live in the header, the tab is loaded
 * when opened.
 */

/** One row as the server sends it (server/eddn/watchFeed.ts `WatchFeedRowDTO`). */
export interface EddnFeedRow {
  seq: number;
  at: string;
  kind: "scan" | "signals" | "organic" | "codex";
  system: string | null;
  body: string | null;
  text: string;
  software: string | null;
  /** When the row was asked for; `pos` tells it from where the commander is now. */
  distanceLy: number | null;
  pos?: { x: number; y: number; z: number } | null;
}

export interface EddnFeedPage {
  rows: EddnFeedRow[];
  last: number;
  held: number;
  matched: number;
  since: string | null;
}

export async function fetchEddnFeed(q: string, after = 0, limit = 500): Promise<EddnFeedPage | null> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (after) params.set("after", String(after));
  if (q.trim()) params.set("q", q.trim());
  try {
    const r = await fetch(`/api/eddn/feed?${params.toString()}`);
    return r.ok ? ((await r.json()) as EddnFeedPage) : null;
  } catch {
    return null;
  }
}

