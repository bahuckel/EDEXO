/**
 * What EDAstro has now, for Download / update data (plan-1.4.8 item 16, owner 2026-12-17: "when entered it scans if all
 * the files are up to date (also done automatically at every app launch)"). The files the app fetches from EDAstro
 * directly that carry validators get one HEAD each: `fleetcarriers.csv` and `codex-data.csv` answer with
 * `Last-Modified` and an `ETag`, so "update" means EDAstro's file is not the one here, not "fetched a day ago".
 * The points of interest feed (`gec/json/combined`) and the records pages send neither: those rows stay on their age.
 *
 * A HEAD costs EDAstro a few hundred bytes; each file is asked at most every 30 minutes, whatever opens the panel.
 * Kept in memory only: a restart asks again.
 */
import { APP_USER_AGENT } from "./appVersion.js";

export const EDASTRO_HEAD_URLS = {
  carriers: "https://edastro.com/mapcharts/files/fleetcarriers.csv",
  nsp: "https://edastro.com/mapcharts/files/codex-data.csv",
} as const;
export type EdastroHeadKey = keyof typeof EDASTRO_HEAD_URLS;

/** How long one answer stands. */
export const EDASTRO_HEAD_EVERY_MS = 30 * 60_000;

export interface EdastroSourceFile {
  /** EDAstro's `Last-Modified` (HTTP date) and `ETag`, as sent. */
  lastModified: string | null;
  etag: string | null;
  bytes: number | null;
  askedAtMs: number;
}

const seen = new Map<EdastroHeadKey, EdastroSourceFile>();
const askedAt = new Map<EdastroHeadKey, number>();

/** Tests: forget every answer. */
export function resetEdastroFreshness(): void {
  seen.clear();
  askedAt.clear();
}

/** The last answer for a file; null before the first (or when EDAstro could not be reached). */
export function edastroSourceFile(key: EdastroHeadKey): EdastroSourceFile | null {
  return seen.get(key) ?? null;
}

/** One HEAD per file whose answer is older than {@link EDASTRO_HEAD_EVERY_MS}; failures keep the last answer. */
export async function probeEdastroFiles(fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<void> {
  await Promise.all(
    (Object.keys(EDASTRO_HEAD_URLS) as EdastroHeadKey[]).map(async (key) => {
      if (now - (askedAt.get(key) ?? -Infinity) < EDASTRO_HEAD_EVERY_MS) return;
      askedAt.set(key, now);
      try {
        const r = await fetchImpl(EDASTRO_HEAD_URLS[key], {
          method: "HEAD",
          headers: { "User-Agent": APP_USER_AGENT },
          signal: AbortSignal.timeout(10_000),
        });
        if (!r.ok) return;
        const len = Number(r.headers.get("content-length"));
        seen.set(key, {
          lastModified: r.headers.get("last-modified"),
          etag: r.headers.get("etag"),
          bytes: Number.isFinite(len) && len > 0 ? len : null,
          askedAtMs: now,
        });
      } catch {
        /* the next check; the row falls back to its age */
      }
    }),
  );
}

/** Strong and weak forms of one ETag compare equal (a proxy may add W/). */
const bareTag = (t: string) => t.replace(/^W\//, "").trim();

/**
 * Whether EDAstro's file differs from the one here: by ETag when both have one, else EDAstro's Last-Modified against
 * the Last-Modified kept with the file (or, failing that, the time it was fetched). Null: cannot tell.
 */
export function edastroFileIsNewer(
  key: EdastroHeadKey,
  here: { etag?: string | null; lastModified?: string | null; fetchedAtMs?: number | null },
): boolean | null {
  const src = seen.get(key);
  if (!src) return null;
  if (src.etag && here.etag) return bareTag(src.etag) !== bareTag(here.etag);
  const theirs = src.lastModified ? Date.parse(src.lastModified) : NaN;
  if (Number.isNaN(theirs)) return null;
  const ours = here.lastModified ? Date.parse(here.lastModified) : NaN;
  if (!Number.isNaN(ours)) return theirs > ours;
  if (here.fetchedAtMs != null) return theirs > here.fetchedAtMs;
  return null;
}
