/**
 * The galaxy map's index files, as a separate download (owner, 2026-10-04, plan 4.2: "separate download
 * button marked as EDAstro again, with size").
 *
 * `bio-index.bin` (every system with recorded biology, from EDAstro's codex export) and
 * `system-traits.bin.gz` (their stars and planets, from Spansh's dump) were a quarter of a gigabyte of
 * every download, for a map not everyone opens. Builds leave them out (scripts/packagedData.mjs); the
 * map offers them from a fixed GitHub release and they land beside the user's settings, where an
 * update leaves them alone. A developer tree keeps reading its own `data/galaxy/` copies.
 */
import { closeSync, existsSync, mkdirSync, openSync, readSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { replaceOpenFilesTogether } from "./atomicWrite.js";
import { errorText } from "./errorText.js";
import { getProjectRoot } from "./paths.js";
import { fetchReleaseFile, GALAXY_INDEX_BASE_URL, PROBE_TIMEOUT_MS, releaseAssets, userGalaxyDir } from "./releaseFile.js";

export const GALAXY_INDEX_FILES = ["bio-index.bin", "system-traits.bin.gz"] as const;
export type GalaxyIndexFile = (typeof GALAXY_INDEX_FILES)[number];

/** The file to read: the downloaded copy when there is one, else the project's `data/galaxy/`. */
export function galaxyIndexFilePath(name: GalaxyIndexFile, projectRoot = getProjectRoot()): string {
  const own = path.join(userGalaxyDir(), name);
  if (existsSync(own)) return own;
  return path.join(projectRoot, "data", "galaxy", name);
}

export interface GalaxyIndexStatus {
  /** The bio index is readable, so the map can draw. */
  present: boolean;
  files: { name: GalaxyIndexFile; bytes: number | null }[];
  /** A download in progress: bytes so far and the total, when the server said it. */
  downloading: { name: GalaxyIndexFile; done: number; total: number | null } | null;
  error: string | null;
  /** What the download would weigh (from the release), for the button; null until asked. */
  downloadBytes: number | null;
  /**
   * The release holds other files than these (a size differs; owner, 2026-10-07: "I still don't see a
   * way to download the index" once one was there). Null until the release has been asked.
   */
  updateAvailable: boolean | null;
  /**
   * Systems in the bio index here and on the release (its header, `EDEXOBIO` … u32 at byte 12), so the
   * button says "+10.3k systems" rather than a size (owner, 2026-10-12: "a megabyte can be thousands of
   * systems"). Null when unknown.
   */
  systemsHere: number | null;
  systemsOnRelease: number | null;
}

const BIO_MAGIC = "EDEXOBIO";
/** The system count from a bio index header (20 bytes or more), or null when it is not one. */
export function bioIndexSystemCount(head: Uint8Array): number | null {
  if (head.length < 16) return null;
  const b = Buffer.from(head.buffer, head.byteOffset, head.byteLength);
  if (b.toString("ascii", 0, 8) !== BIO_MAGIC) return null;
  return b.readUInt32LE(12);
}

function localSystemCount(): number | null {
  const p = galaxyIndexFilePath("bio-index.bin");
  if (!existsSync(p)) return null;
  let fd: number | null = null;
  try {
    fd = openSync(p, "r");
    const head = Buffer.alloc(20);
    readSync(fd, head, 0, 20, 0);
    return bioIndexSystemCount(head);
  } catch {
    return null;
  } finally {
    if (fd != null) closeSync(fd);
  }
}

/** The release's count: its first 20 bytes (a range request; a server that sends it all is cut off there). */
async function remoteSystemCount(fetchImpl: typeof fetch): Promise<number | null> {
  try {
    const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/bio-index.bin`, {
      headers: { Range: "bytes=0-19" },
      redirect: "follow",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    if (!r.ok || !r.body) return null;
    const reader = r.body.getReader();
    const parts: Uint8Array[] = [];
    let got = 0;
    while (got < 20) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      parts.push(value);
      got += value.length;
    }
    await reader.cancel().catch(() => undefined);
    const head = new Uint8Array(got);
    let at = 0;
    for (const p of parts) {
      head.set(p, at);
      at += p.length;
    }
    return bioIndexSystemCount(head);
  } catch {
    return null;
  }
}

let downloading: GalaxyIndexStatus["downloading"] = null;
let lastError: string | null = null;
let downloadBytes: number | null = null;
/** Each file's size on the release, from the last probe. */
let remoteSizes: Map<string, number> | null = null;
let systemsOnRelease: number | null = null;

export function galaxyIndexStatus(): GalaxyIndexStatus {
  const files = GALAXY_INDEX_FILES.map((name) => {
    const p = galaxyIndexFilePath(name);
    let bytes: number | null = null;
    try {
      bytes = existsSync(p) ? statSync(p).size : null;
    } catch {
      bytes = null;
    }
    return { name, bytes };
  });
  const updateAvailable = remoteSizes
    ? files.some((f) => f.bytes != null && f.bytes !== remoteSizes!.get(f.name))
    : null;
  return {
    present: files[0]!.bytes != null,
    files,
    downloading,
    error: lastError,
    downloadBytes,
    updateAvailable,
    systemsHere: localSystemCount(),
    systemsOnRelease,
  };
}

/** Ask the release how big the files are (HEAD requests), for the button's label. Quiet on failure. */
export async function probeGalaxyIndexSize(fetchImpl: typeof fetch = fetch): Promise<number | null> {
  try {
    let total = 0;
    const sizes = new Map<string, number>();
    for (const name of GALAXY_INDEX_FILES) {
      const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${name}`, {
        method: "HEAD",
        redirect: "follow",
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      const n = Number(r.headers.get("content-length"));
      if (!r.ok || !Number.isFinite(n) || n <= 0) return null;
      sizes.set(name, n);
      total += n;
    }
    downloadBytes = total;
    remoteSizes = sizes;
    systemsOnRelease = await remoteSystemCount(fetchImpl);
    return total;
  } catch {
    return null;
  }
}

/** How long the galaxy index download waits for an answer, and for the next bytes once it streams. */
const INDEX_CONNECT_TIMEOUT_MS = 30_000;
const INDEX_IDLE_TIMEOUT_MS = 60_000;

/**
 * Download both files into the user's folder, each to a `.part` file checked against GitHub's SHA-256 (no checksum, no
 * download), then put in place together: never one beside the other's old copy. `onDone` clears the caches that read
 * them. A second call while one runs is ignored.
 */
export async function downloadGalaxyIndex(
  onDone: () => void,
  fetchImpl: typeof fetch = fetch,
  timeouts: { connectMs: number; idleMs: number } = {
    connectMs: INDEX_CONNECT_TIMEOUT_MS,
    idleMs: INDEX_IDLE_TIMEOUT_MS,
  },
): Promise<void> {
  if (downloading) return;
  lastError = null;
  const dir = userGalaxyDir();
  mkdirSync(dir, { recursive: true });
  const files = GALAXY_INDEX_FILES.map((name) => ({ name, target: path.join(dir, name), part: path.join(dir, `${name}.part`) }));
  // Before GitHub has answered: the button shows it at once, and a second press starts nothing beside it.
  downloading = { name: GALAXY_INDEX_FILES[0], done: 0, total: null };
  try {
    const assets = await releaseAssets(fetchImpl, AbortSignal.timeout(timeouts.connectMs));
    const digests = files.map(({ name }) => {
      const sha = assets.find((a) => a.name === name)?.sha256;
      if (!sha) throw new Error(`GitHub lists no checksum for ${name}`);
      return sha;
    });
    for (const [i, { name, part }] of files.entries()) {
      downloading = { name, done: 0, total: null };
      const sha = await fetchReleaseFile({
        remote: name,
        part,
        gunzip: false,
        hash: true,
        onProgress: (p) => (downloading = { name, ...p }),
        fetchImpl,
        timeouts,
      });
      if (sha !== digests[i]) throw new Error(`${name} does not match GitHub's checksum`);
    }
    replaceOpenFilesTogether(files);
    downloading = null;
    remoteSizes = null; // asked again next time: the files here are now the release's
    onDone();
  } catch (e) {
    downloading = null;
    lastError = errorText(e);
    for (const { part } of files) rmSync(part, { force: true });
  }
}
