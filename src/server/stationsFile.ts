/**
 * The stations index's file (split out of server/stationsIndex.ts, docs/plan-1.4.5.md §3): where it is, loading it
 * once, its status for the Options panel, and the release download.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { getProjectRoot } from "./paths.js";
import { ReleaseFile, userGalaxyDir, type DownloadProgress } from "./releaseFile.js";
import { MAGIC, STATIONS_FILE, STATIONS_META_REMOTE, STATIONS_REMOTE, StationsIndex, StationsMeta } from "./stationsIndex.js";

/** The downloaded index, else a developer tree's `data/galaxy/stations.bin`. */
export function stationsFilePath(projectRoot = getProjectRoot()): string {
  const own = path.join(userGalaxyDir(), STATIONS_FILE);
  if (existsSync(own)) return own;
  return path.join(projectRoot, "data", "galaxy", STATIONS_FILE);
}

let cached: StationsIndex | null = null;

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
  downloading: DownloadProgress | null;
  error: string | null;
  /** From the release's stations.meta.json: what a download would bring (its services since §4d). Null until asked. */
  release: { stations: number; dump: string | null; bytes: number; services?: string[] } | null;
  /** The services the file on disk can filter by (its bits); null without a file. */
  services: string[] | null;
}

const remote = new ReleaseFile<NonNullable<StationsStatus["release"]>>();

/** The header only: the meta JSON, without reading 35 MB. */
function readHeaderMeta(file: string): StationsMeta | null {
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
    downloading: remote.downloading,
    error: remote.error,
    release: remote.offer,
    services: meta?.services ?? null,
  };
}

/** Ask the release what it holds (`force`: the auto refresh asks on its own schedule). */
export async function probeStationsRelease(fetchImpl: typeof fetch = fetch, force = false): Promise<void> {
  await remote.ask(
    STATIONS_META_REMOTE,
    (j) => {
      if (typeof j.stations !== "number" || typeof j.bytes !== "number") return undefined;
      const services = Array.isArray(j.services) ? { services: j.services.filter((x): x is string => typeof x === "string") } : {};
      return { stations: j.stations, dump: (j.dump as string | undefined) ?? null, bytes: j.bytes, ...services };
    },
    { fetchImpl, force },
  );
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

export async function downloadStations(onDone: () => void, fetchImpl: typeof fetch = fetch): Promise<void> {
  await remote.download(
    {
      remote: STATIONS_REMOTE,
      file: STATIONS_FILE,
      gunzip: true,
      check: (part) => void new StationsIndex(readFileSync(part)),
      letGo: clearStationsIndex,
    },
    onDone,
    fetchImpl,
  );
}
