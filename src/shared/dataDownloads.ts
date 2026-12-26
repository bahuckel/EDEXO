/**
 * Options → Download / update data (owner 2026-12-05: "a new 'Download/update data' button that opens a panel, shows
 * the downloaded one and the most recent one, with buttons to update one individually or all together. (everywhere we
 * have additional downloads)"). One row per optional download: what is on this PC, what the source has now, and
 * whether an update is due. server/dataDownloads.ts fills them; Colonize's markets join when they ship.
 */

export const DATA_DOWNLOAD_KEYS = [
  "galaxyIndex",
  "stations",
  "neutrons",
  "jumponium",
  "finder",
  "boxelFacts",
  "metal",
  "speciesTables",
  "carriers",
  "poi",
  "nsp",
  "records",
] as const;
export type DataDownloadKey = (typeof DATA_DOWNLOAD_KEYS)[number];

/** missing: never downloaded; current: the newest is here; update: the source has newer; unknown: could not ask. */
export type DataDownloadState = "missing" | "current" | "update" | "unknown";

export interface DataDownloadDTO {
  key: DataDownloadKey;
  label: string;
  /** Where it comes from: the app's own galaxy-index release, or EDAstro. */
  source: "release" | "edastro";
  /** What it is for, one line. */
  what: string;
  present: boolean;
  /** What is on this PC ("5.41 million systems · Spansh dump 2026-11-29"); null when missing. */
  here: string | null;
  /** What the source has now; null until asked or when it cannot say. */
  latest: string | null;
  /** The download's size in bytes, when known. */
  bytes: number | null;
  state: DataDownloadState;
  downloading: { done: number; total: number | null } | null;
  error: string | null;
  /** False: the source does not offer it yet (the button is off). */
  offered?: boolean;
  /** EDAstro asks to be fetched seldom: how long until it may be asked again (ms); 0 or absent: now. */
  waitMs?: number;
}

export interface DataDownloadsDTO {
  ok: true;
  rows: DataDownloadDTO[];
  /** An "Update all" run is going (it takes the due rows one after the other). */
  allRunning: boolean;
}

/** The rows "Update all" takes: downloaded, newer at the source, not waiting out a cooldown, not running. */
export function rowsToUpdate(rows: readonly DataDownloadDTO[]): DataDownloadDTO[] {
  return rows.filter((r) => r.state === "update" && r.offered !== false && !r.downloading && !(r.waitMs && r.waitMs > 0));
}

/** The rows never downloaded that can be now. */
export function rowsToFetch(rows: readonly DataDownloadDTO[]): DataDownloadDTO[] {
  return rows.filter((r) => r.state === "missing" && r.offered !== false && !r.downloading && !(r.waitMs && r.waitMs > 0));
}

/** "2026-11-29" from an ISO time or ms; null when there is none. */
export function dayOf(t: string | number | null | undefined): string | null {
  if (t == null || t === "") return null;
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

/** 5.4 million, 92.2k, 870. */
export function fmtCount(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)} million`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k`;
  return String(n);
}
