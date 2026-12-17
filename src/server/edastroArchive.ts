/**
 * EDAstro's files, as an archive on EDEXO's own galaxy-index release (owner 2026-12-17: "check if our EDAstro archives
 * are up to date ... download everything we use and make a new downloadable archive for them. Also, if a newer archive
 * is available than what the user has, it should show a download icon on top near the API service pill").
 *
 * Three EDAstro downloads never refresh on their own (dataAutoRefresh.ts keeps the carriers and stations only): the
 * points of interest, the stellar phenomena (built from EDAstro's 855 MB codex file) and the galactic records. On the
 * owner's PC the first two were 2.5 months old. The archive holds each as the app itself writes it (the same parsers,
 * run by scripts/build-edastro-archive.ts), so one ~10 MB download from GitHub replaces three asks of EDAstro, one of
 * them 855 MB.
 *
 * `edastro-archive.meta.json` says when each file was fetched; `edastro-archive.json.gz` carries them. Installing
 * writes a file only where the archive's copy is newer than the one here (a fresher fetch of one's own is kept), each
 * checked by the module's own parser first. "Due" (the header's icon) = a file that is here is older than the
 * archive's by more than an hour; a file never downloaded is not due (Options offers it).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { writeFileAtomic } from "./atomicWrite.js";
import { errorText } from "./errorText.js";
import { GALAXY_INDEX_BASE_URL } from "./galaxyIndexFiles.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { stallGuard } from "./stallGuard.js";
import { parsePoiJson, readPoiStatus, resetPoiMemo, resolvePoiCachePath, resolvePoiMetaPath } from "./edastroPoi.js";
import { readNspStatus, resetNspMemo, resolveNspCachePath } from "./edastroNsp.js";
import { readGalacticRecordsStatus, resolveGalacticRecordsPath } from "./galacticRecords.js";

export const EDASTRO_ARCHIVE_REMOTE = "edastro-archive.json.gz";
export const EDASTRO_ARCHIVE_META_REMOTE = "edastro-archive.meta.json";
export const EDASTRO_ARCHIVE_KEYS = ["poi", "nsp", "records"] as const;
export type EdastroArchiveKey = (typeof EDASTRO_ARCHIVE_KEYS)[number];

/** One file in the archive: the text the app's own module writes, and when EDAstro was asked for it. */
export interface EdastroArchiveFile {
  fetchedAtMs: number;
  rows: number;
  text: string;
}
export interface EdastroArchive {
  formatVersion: 1;
  /** ISO time the archive was built. */
  builtAt: string;
  files: Partial<Record<EdastroArchiveKey, EdastroArchiveFile>>;
}
export interface EdastroArchiveMeta {
  formatVersion: 1;
  builtAt: string;
  /** Size of the .gz and its SHA-256. */
  bytes: number;
  sha256: string;
  files: Partial<Record<EdastroArchiveKey, { fetchedAtMs: number; rows: number }>>;
}

/** A file older than the archive's by less than this is not called out of date. */
export const ARCHIVE_DUE_MARGIN_MS = 3_600_000;
const PROBE_EVERY_MS = 3_600_000;

let release: EdastroArchiveMeta | null = null;
let releaseAskedAt = 0;
let downloading: { done: number; total: number | null } | null = null;
let lastError: string | null = null;

function installedPath(): string {
  return join(dirname(resolveUserSettingsJsonPath()), "edexo-compare-edastro-archive.json");
}

/** When each of the archive's files here was fetched (null: not here). */
export function localFetchTimes(): Record<EdastroArchiveKey, number | null> {
  const poi = readPoiStatus();
  const nsp = readNspStatus();
  const rc = readGalacticRecordsStatus();
  return {
    poi: poi.haveData ? poi.fetchedAtMs : null,
    nsp: nsp.haveData ? nsp.fetchedAtMs : null,
    records: rc.haveData ? rc.fetchedAtMs : null,
  };
}

/** The keys whose copy here is older than the release's (by more than the margin); files not here are left out. */
export function newerInRelease(meta: EdastroArchiveMeta | null, here: Record<EdastroArchiveKey, number | null>): EdastroArchiveKey[] {
  if (!meta) return [];
  return EDASTRO_ARCHIVE_KEYS.filter((k) => {
    const r = meta.files[k];
    const h = here[k];
    return r != null && h != null && r.fetchedAtMs - h > ARCHIVE_DUE_MARGIN_MS;
  });
}

export function parseArchiveMeta(j: unknown): EdastroArchiveMeta | null {
  const m = j as Partial<EdastroArchiveMeta> | null;
  if (!m || m.formatVersion !== 1 || typeof m.builtAt !== "string" || typeof m.bytes !== "number") return null;
  if (typeof m.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(m.sha256) || !m.files || typeof m.files !== "object") return null;
  const files: EdastroArchiveMeta["files"] = {};
  for (const k of EDASTRO_ARCHIVE_KEYS) {
    const f = (m.files as Record<string, { fetchedAtMs?: unknown; rows?: unknown }>)[k];
    if (f && typeof f.fetchedAtMs === "number" && typeof f.rows === "number") files[k] = { fetchedAtMs: f.fetchedAtMs, rows: f.rows };
  }
  return { formatVersion: 1, builtAt: m.builtAt, bytes: m.bytes, sha256: m.sha256.toLowerCase(), files };
}

export interface EdastroArchiveStatus {
  /** What the release offers; null until asked, or when it has no archive. */
  release: EdastroArchiveMeta | null;
  /** The archive last installed here (its build time), if any. */
  installedBuiltAt: string | null;
  here: Record<EdastroArchiveKey, number | null>;
  /** Files here that the release has newer: the header's icon shows while there is one. */
  newer: EdastroArchiveKey[];
  due: boolean;
  downloading: { done: number; total: number | null } | null;
  error: string | null;
}

function readInstalled(): string | null {
  try {
    const j = JSON.parse(readFileSync(installedPath(), "utf8")) as { builtAt?: unknown };
    return typeof j.builtAt === "string" ? j.builtAt : null;
  } catch {
    return null;
  }
}

export function edastroArchiveStatus(): EdastroArchiveStatus {
  const here = localFetchTimes();
  const newer = newerInRelease(release, here);
  return { release, installedBuiltAt: readInstalled(), here, newer, due: newer.length > 0, downloading, error: lastError };
}

let inflight: Promise<void> | null = null;

/**
 * Ask the release for the archive's meta (hourly at most; `force` asks now). A caller arriving while an ask is out
 * waits for it (the window's first check and the downloads panel come together). Quiet on failure: no icon then, and
 * asked again after ten minutes rather than an hour.
 */
export async function probeEdastroArchive(fetchImpl: typeof fetch = fetch, now = Date.now(), force = false): Promise<void> {
  if (inflight) return inflight;
  if (!force && now - releaseAskedAt < PROBE_EVERY_MS) return;
  releaseAskedAt = now;
  inflight = (async () => {
    try {
      const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${EDASTRO_ARCHIVE_META_REMOTE}`, { redirect: "follow", signal: AbortSignal.timeout(10_000) });
      const m = r.ok ? parseArchiveMeta(await r.json()) : null;
      if (m) release = m;
      else releaseAskedAt = now - PROBE_EVERY_MS + 600_000;
    } catch {
      releaseAskedAt = now - PROBE_EVERY_MS + 600_000;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Forget what the release said (tests). */
export function resetEdastroArchive(): void {
  release = null;
  releaseAskedAt = 0;
  inflight = null;
  downloading = null;
  lastError = null;
}

/** Each file checked by its own module's reader before it may replace anything. */
function checkFile(key: EdastroArchiveKey, text: string): number {
  if (key === "poi") return parsePoiJson(text).length;
  const j = JSON.parse(text) as { formatVersion?: unknown; rows?: unknown; records?: unknown; fetchedAtMs?: unknown };
  if (j.formatVersion !== 1 || typeof j.fetchedAtMs !== "number") return 0;
  if (key === "nsp") return Array.isArray(j.rows) ? j.rows.length : 0;
  return Array.isArray(j.records) ? j.records.length : 0;
}

/**
 * Write the archive's files that are newer than the ones here. Returns the keys written. Exported for the builder's
 * round trip and the tests.
 */
export function installEdastroArchive(a: EdastroArchive): EdastroArchiveKey[] {
  if (a?.formatVersion !== 1 || !a.files) throw new Error("Not an EDAstro archive");
  const here = localFetchTimes();
  const wrote: EdastroArchiveKey[] = [];
  for (const k of EDASTRO_ARCHIVE_KEYS) {
    const f = a.files[k];
    if (!f || typeof f.text !== "string" || typeof f.fetchedAtMs !== "number") continue;
    const h = here[k];
    if (h != null && h >= f.fetchedAtMs) continue;
    const rows = checkFile(k, f.text);
    if (rows === 0) throw new Error(`The archive's ${k} file could not be read`);
    if (k === "poi") {
      writeFileAtomic(resolvePoiCachePath(), f.text, "utf8");
      writeFileAtomic(resolvePoiMetaPath(), JSON.stringify({ fetchedAtMs: f.fetchedAtMs, rowCount: rows }, null, 2), "utf8");
      resetPoiMemo();
    } else if (k === "nsp") {
      writeFileAtomic(resolveNspCachePath(), f.text, "utf8");
      resetNspMemo();
    } else {
      // The records module re-reads its file when its time on disk changes.
      writeFileAtomic(resolveGalacticRecordsPath(), f.text, "utf8");
    }
    wrote.push(k);
  }
  writeFileAtomic(installedPath(), JSON.stringify({ builtAt: a.builtAt, installedAtMs: Date.now() }), "utf8");
  return wrote;
}

/** The release swapping its two files (the daily build replaces the .gz, then the meta): worth one more try. */
class ReleaseMidSwap extends Error {}

async function fetchArchiveOnce(fetchImpl: typeof fetch): Promise<EdastroArchive> {
  await probeEdastroArchive(fetchImpl, Date.now(), true);
  const want = release;
  if (!want) throw new Error("The release does not offer the EDAstro archive yet");
  const guard = stallGuard(EDASTRO_ARCHIVE_REMOTE);
  const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${EDASTRO_ARCHIVE_REMOTE}`, { redirect: "follow", signal: guard.signal });
  if (r.status === 404) {
    guard.done();
    throw new ReleaseMidSwap(`${EDASTRO_ARCHIVE_REMOTE}: HTTP 404`);
  }
  if (!r.ok || !r.body) {
    guard.done();
    throw new Error(`${EDASTRO_ARCHIVE_REMOTE}: HTTP ${r.status}`);
  }
  downloading = { done: 0, total: want.bytes };
  const chunks: Buffer[] = [];
  const reader = (r.body as ReadableStream<Uint8Array>).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      guard.touch();
      chunks.push(Buffer.from(value));
      downloading = { done: downloading.done + value.length, total: want.bytes };
    }
  } finally {
    guard.done();
  }
  const gz = Buffer.concat(chunks);
  if (createHash("sha256").update(gz).digest("hex") !== want.sha256) {
    throw new ReleaseMidSwap("The EDAstro archive does not match the release's checksum");
  }
  return JSON.parse(gunzipSync(gz).toString("utf8")) as EdastroArchive;
}

/**
 * Download, check (size and SHA-256 against the meta) and install the archive. `onDone` lets the screens re-read. A
 * missing file or a checksum that does not match is tried once more after `retryAfterMs`: the daily build may be
 * between replacing the archive and replacing its meta.
 */
export async function downloadEdastroArchive(
  onDone: () => void,
  fetchImpl: typeof fetch = fetch,
  retryAfterMs = 20_000,
): Promise<void> {
  if (downloading) return;
  downloading = { done: 0, total: null };
  lastError = null;
  try {
    let archive: EdastroArchive;
    try {
      archive = await fetchArchiveOnce(fetchImpl);
    } catch (e) {
      if (!(e instanceof ReleaseMidSwap)) throw e;
      downloading = { done: 0, total: null };
      await new Promise((r) => setTimeout(r, retryAfterMs));
      archive = await fetchArchiveOnce(fetchImpl);
    }
    installEdastroArchive(archive);
    downloading = null;
    onDone();
  } catch (e) {
    downloading = null;
    lastError = errorText(e);
  }
}

/**
 * The same data, fetched at another time? The phenomena and records files carry their fetch time (and the codex file's
 * etag and size) inside; those are left out of the comparison. The points of interest file is EDAstro's own text.
 */
export function sameEdastroContent(key: EdastroArchiveKey, a: string, b: string): boolean {
  if (key === "poi") return a === b;
  try {
    const strip = (t: string) => {
      const j = JSON.parse(t) as Record<string, unknown>;
      delete j.fetchedAtMs;
      delete j.etag;
      delete j.sourceBytes;
      return JSON.stringify(j);
    };
    return strip(a) === strip(b);
  } catch {
    return false;
  }
}

/**
 * Build an archive (and its meta) from the files in this profile — the builder's half. A file whose content matches
 * `previous` (the release's current archive) keeps the previous entry and its fetch time, so the daily build (owner
 * 2026-12-17: "it gets a daily update") calls a file newer only when EDAstro changed it, and the header icon shows only
 * then. `changed` lists the files that differ; empty means there is nothing to upload.
 */
export function packEdastroArchive(
  builtAt: string,
  gzip: (b: Buffer) => Buffer,
  previous?: EdastroArchive | null,
): { gz: Buffer; meta: EdastroArchiveMeta; changed: EdastroArchiveKey[] } {
  const files: EdastroArchive["files"] = {};
  const metaFiles: EdastroArchiveMeta["files"] = {};
  const changed: EdastroArchiveKey[] = [];
  const here = localFetchTimes();
  const paths: Record<EdastroArchiveKey, string> = {
    poi: resolvePoiCachePath(),
    nsp: resolveNspCachePath(),
    records: resolveGalacticRecordsPath(),
  };
  for (const k of EDASTRO_ARCHIVE_KEYS) {
    const at = here[k];
    if (at == null || !existsSync(paths[k])) throw new Error(`No ${k} file to pack`);
    const text = readFileSync(paths[k], "utf8");
    const rows = checkFile(k, text);
    if (!rows) throw new Error(`The ${k} file could not be read`);
    const prev = previous?.files?.[k];
    const keep = prev && typeof prev.text === "string" && sameEdastroContent(k, prev.text, text);
    files[k] = keep ? prev : { fetchedAtMs: at, rows, text };
    metaFiles[k] = { fetchedAtMs: files[k]!.fetchedAtMs, rows: files[k]!.rows };
    if (!keep) changed.push(k);
  }
  const gz = gzip(Buffer.from(JSON.stringify({ formatVersion: 1, builtAt, files } satisfies EdastroArchive), "utf8"));
  return {
    gz,
    meta: { formatVersion: 1, builtAt, bytes: gz.length, sha256: createHash("sha256").update(gz).digest("hex"), files: metaFiles },
    changed,
  };
}
