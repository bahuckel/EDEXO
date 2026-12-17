/**
 * The stations index's file (split out of server/stationsIndex.ts, docs/plan-1.4.5.md §3): where it is, loading it
 * once, its status for the Options panel, and the release download.
 */
import {
  closeSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { getProjectRoot, resolveUserSettingsJsonPath } from "./paths.js";
import { GALAXY_INDEX_BASE_URL } from "./galaxyIndexFiles.js";
import { stallGuard } from "./stallGuard.js";
import { errorText } from "./errorText.js";
import {
  MAGIC,
  STATIONS_FILE,
  STATIONS_META_REMOTE,
  STATIONS_REMOTE,
  StationsIndex,
  StationsMeta,
} from "./stationsIndex.js";
import { replaceOpenFile } from "./atomicWrite.js";

export function userGalaxyDir(): string {
  return path.join(path.dirname(resolveUserSettingsJsonPath()), "galaxy");
}

/** The downloaded index, else a developer tree's `data/galaxy/stations.bin`. */
export function stationsFilePath(projectRoot = getProjectRoot()): string {
  const own = path.join(userGalaxyDir(), STATIONS_FILE);
  if (existsSync(own)) return own;
  return path.join(projectRoot, "data", "galaxy", STATIONS_FILE);
}

export let cached: StationsIndex | null = null;

/*
  Held as read, without looking for the file again (audit 2026-10-22): Colonize asks once per seller row, and that
  was one or two existence checks on disk each time. A download clears it before the new file goes in, and the
  map's idle release lets it go, so the next call finds the file again.
*/
export function loadStationsIndex(): StationsIndex | null {
  if (cached) return cached;
  const file = stationsFilePath();
  if (!existsSync(file)) return null;
  cached = new StationsIndex(readFileSync(file));
  return cached;
}

export function clearStationsIndex(): void {
  cached = null;
}

export interface StationsStatus {
  present: boolean;
  stations: number | null;
  builtAt: string | null;
  dump: string | null;
  bytes: number | null;
  downloading: { done: number; total: number | null } | null;
  error: string | null;
  /** From the release's stations.meta.json: what a download would bring (its services since §4d). Null until asked. */
  release: { stations: number; dump: string | null; bytes: number; services?: string[] } | null;
  /** The services the file on disk can filter by (its bits); null without a file. */
  services: string[] | null;
}

export let downloading: StationsStatus["downloading"] = null;
export let lastError: string | null = null;
export let release: StationsStatus["release"] = null;
export let releaseAskedAt = 0;

/** The header only: the meta JSON, without reading 35 MB. */
export function readHeaderMeta(file: string): StationsMeta | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const head = Buffer.alloc(64 * 1024);
    readSync(fd, head, 0, head.length, 0);
    if (head.toString("latin1", 0, 8) !== MAGIC) return null;
    const len = head.readUInt32LE(12);
    return JSON.parse(head.toString("utf8", 16, 16 + len)) as StationsMeta;
  } catch {
    return null;
  } finally {
    if (fd != null) closeSync(fd);
  }
}

export function stationsStatus(): StationsStatus {
  const file = stationsFilePath();
  const present = existsSync(file);
  const meta = present ? (cached?.meta ?? readHeaderMeta(file)) : null;
  return {
    present,
    stations: meta?.stations ?? null,
    builtAt: meta?.builtAt ?? null,
    dump: meta?.dump ?? null,
    bytes: present ? statSync(file).size : null,
    downloading,
    error: lastError,
    release,
    services: meta?.services ?? null,
  };
}

/**
 * Ask the release what it holds (a few hundred bytes), at most every ten minutes unless `force` (the auto refresh
 * asks on its own schedule). Quiet on failure.
 */
export async function probeStationsRelease(fetchImpl: typeof fetch = fetch, force = false): Promise<void> {
  if (!force && Date.now() - releaseAskedAt < 600_000) return;
  releaseAskedAt = Date.now();
  try {
    const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${STATIONS_META_REMOTE}`, {
      redirect: "follow",
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) return;
    const j = (await r.json()) as { stations?: number; dump?: string; bytes?: number; services?: unknown };
    if (typeof j.stations === "number" && typeof j.bytes === "number")
      release = {
        stations: j.stations,
        dump: j.dump ?? null,
        bytes: j.bytes,
        ...(Array.isArray(j.services) ? { services: j.services.filter((x): x is string => typeof x === "string") } : {}),
      };
  } catch {
    /* the button shows no size */
  }
}

/**
 * The release holds other data than the file here (another dump, another count, or a service the file here cannot
 * filter by: the Redemption Office, §4d, came with a rebuild of the same dump): a download would bring it.
 */
export function stationsReleaseIsNewer(s: StationsStatus = stationsStatus()): boolean {
  if (!s.present || !s.release) return false;
  const moreServices = !!s.release.services?.some((x) => !(s.services ?? []).includes(x));
  return (s.release.dump != null && s.release.dump !== s.dump) || s.release.stations !== s.stations || moreServices;
}

/** Download and unpack the index beside the settings; a `.part` until whole, so a cut download is never read. */
export async function downloadStations(onDone: () => void, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (downloading) return;
  lastError = null;
  const dir = userGalaxyDir();
  const part = path.join(dir, `${STATIONS_FILE}.part`);
  try {
    mkdirSync(dir, { recursive: true });
    downloading = { done: 0, total: null };
    const guard = stallGuard(STATIONS_REMOTE);
    const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${STATIONS_REMOTE}`, { redirect: "follow", signal: guard.signal });
    if (!r.ok || !r.body) throw new Error(`${STATIONS_REMOTE}: HTTP ${r.status}`);
    const total = Number(r.headers.get("content-length"));
    downloading = { done: 0, total: Number.isFinite(total) && total > 0 ? total : null };
    const body = Readable.fromWeb(r.body as import("node:stream/web").ReadableStream<Uint8Array>);
    body.on("data", (chunk: Buffer) => {
      guard.touch();
      if (downloading) downloading = { ...downloading, done: downloading.done + chunk.length };
    });
    await pipeline(body, createGunzip(), createWriteStream(part), { signal: guard.signal }).finally(guard.done);
    new StationsIndex(readFileSync(part)); // refuse a file that is not one before it replaces the old
    clearStationsIndex();
    replaceOpenFile(part, path.join(dir, STATIONS_FILE));
    downloading = null;
    onDone();
  } catch (e) {
    downloading = null;
    lastError = errorText(e);
    rmSync(part, { force: true });
  }
}
