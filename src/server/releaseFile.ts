/**
 * The files the app downloads from its fixed `galaxy-index` GitHub release (the galaxy index, stations, neutron stars,
 * the Laboratory's table, boxel facts, boxel metallicities, the finder's systems, the species tables): asking what the
 * release holds, and one download that puts a file beside the settings whole or not at all.
 */
import { createHash } from "node:crypto";
import { closeSync, createWriteStream, mkdirSync, openSync, readSync, rmSync } from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { APP_USER_AGENT } from "./appVersion.js";
import { replaceOpenFile } from "./atomicWrite.js";
import { errorText } from "./errorText.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { stallGuard } from "./stallGuard.js";

/** Where the release keeps them: one release, updated when a file is rebuilt. */
export const GALAXY_INDEX_BASE_URL = "https://github.com/bahuckel/EDEXO/releases/download/galaxy-index";

/** The release's own listing: each file with its size, date and GitHub's SHA-256 of it (`digest`). */
export const GALAXY_INDEX_RELEASE_API = "https://api.github.com/repos/bahuckel/EDEXO/releases/tags/galaxy-index";

/** A probe gives up after this: a stalled network must not hold a status request for minutes. */
export const PROBE_TIMEOUT_MS = 10_000;
/** What a release holds is asked again after this. */
const ASK_AGAIN_MS = 600_000;

/** Beside the settings, where an update of the app leaves the downloads alone. */
export function userGalaxyDir(): string {
  return path.join(path.dirname(resolveUserSettingsJsonPath()), "galaxy");
}

export type ReleaseAsset = { name: string; size: number | null; updatedAt: string | null; sha256: string | null };

/** The release's files as GitHub lists them. */
export async function releaseAssets(fetchImpl: typeof fetch, signal: AbortSignal): Promise<ReleaseAsset[]> {
  const r = await fetchImpl(GALAXY_INDEX_RELEASE_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": APP_USER_AGENT },
    signal,
  });
  if (!r.ok) throw new Error(`The release's checksums: HTTP ${r.status}`);
  const j = (await r.json()) as { assets?: Record<string, unknown>[] };
  const out: ReleaseAsset[] = [];
  for (const a of j.assets ?? []) {
    if (typeof a.name !== "string") continue;
    const digest = typeof a.digest === "string" ? /^sha256:([0-9a-f]{64})$/i.exec(a.digest) : null;
    out.push({
      name: a.name,
      size: typeof a.size === "number" ? a.size : null,
      updatedAt: typeof a.updated_at === "string" ? a.updated_at : null,
      sha256: digest ? digest[1]!.toLowerCase() : null,
    });
  }
  return out;
}

export type DownloadProgress = { done: number; total: number | null };

/**
 * One file of the release written to `part`, unpacked on the way when `gunzip`. A connection that stops answering ends
 * it with that as the reason. Returns the SHA-256 of what was written when `hash` asks for it.
 */
export async function fetchReleaseFile(args: {
  remote: string;
  part: string;
  gunzip: boolean;
  hash?: boolean;
  onProgress: (p: DownloadProgress) => void;
  fetchImpl: typeof fetch;
  timeouts?: { connectMs: number; idleMs: number };
}): Promise<string | null> {
  const guard = stallGuard(args.remote, args.timeouts?.connectMs, args.timeouts?.idleMs);
  try {
    const r = await args.fetchImpl(`${GALAXY_INDEX_BASE_URL}/${args.remote}`, { redirect: "follow", signal: guard.signal });
    if (!r.ok || !r.body) throw new Error(`${args.remote}: HTTP ${r.status}`);
    guard.touch();
    const length = Number(r.headers.get("content-length"));
    const total = Number.isFinite(length) && length > 0 ? length : null;
    let done = 0;
    args.onProgress({ done, total });
    const body = Readable.fromWeb(r.body as import("node:stream/web").ReadableStream<Uint8Array>);
    body.on("data", (chunk: Buffer) => {
      guard.touch();
      done += chunk.length;
      args.onProgress({ done, total });
    });
    const hash = args.hash ? createHash("sha256") : null;
    const steps: NodeJS.ReadWriteStream[] = [];
    if (args.gunzip) steps.push(createGunzip());
    if (hash)
      steps.push(
        new Transform({
          transform(chunk: Buffer, _enc, cb) {
            hash.update(chunk);
            cb(null, chunk);
          },
        }),
      );
    await pipeline([body, ...steps, createWriteStream(args.part)], { signal: guard.signal });
    return hash ? hash.digest("hex") : null;
  } catch (e) {
    throw guard.signal.aborted && guard.signal.reason instanceof Error ? guard.signal.reason : e;
  } finally {
    guard.done();
  }
}

/** Throws `message` unless the file starts with these eight letters. */
export function checkMagic(file: string, magic: string, message: string): void {
  const head = Buffer.alloc(8);
  const fd = openSync(file, "r");
  try {
    readSync(fd, head, 0, 8, 0);
  } finally {
    closeSync(fd);
  }
  if (head.toString("latin1") !== magic) throw new Error(message);
}

/** One downloaded file: what the release offers of it, the download under way, and what went wrong last. */
export class ReleaseFile<Offer = never> {
  downloading: DownloadProgress | null = null;
  error: string | null = null;
  /** Null until asked. */
  offer: Offer | null = null;
  private askedAt = 0;

  /**
   * Ask the release what it holds of this file (its `.meta.json`, a few hundred bytes), at most every ten minutes
   * unless `force`. Quiet on failure: the button then shows no size. `read` answers undefined for a meta it cannot use.
   */
  async ask(
    metaRemote: string,
    read: (meta: Record<string, unknown>) => Offer | null | undefined,
    opts: { fetchImpl: typeof fetch; force?: boolean; now?: number },
  ): Promise<void> {
    const now = opts.now ?? Date.now();
    if (!opts.force && now - this.askedAt < ASK_AGAIN_MS) return;
    this.askedAt = now;
    try {
      const r = await opts.fetchImpl(`${GALAXY_INDEX_BASE_URL}/${metaRemote}`, {
        redirect: "follow",
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (!r.ok) return;
      const offer = read((await r.json()) as Record<string, unknown>);
      if (offer !== undefined) this.offer = offer;
    } catch {
      /* what was known stays */
    }
  }

  /**
   * Download the file into `galaxy/` beside the settings: a `.part` until it is whole and `check` has passed it, so a cut
   * download is never read and the old file stays until then. A second call while one runs is ignored.
   */
  async download(
    spec: {
      remote: string;
      file: string;
      gunzip: boolean;
      /** Asked first; the unpacked file must have this SHA-256. */
      wantSha?: () => Promise<{ sha256: string; mismatch: string }>;
      /** Throws when the finished `.part` is not the file it should be. */
      check: (part: string) => void | Promise<void>;
      /** Lets go of the old file, just before the new one takes its place. */
      letGo?: () => void | Promise<void>;
      /** Runs once the new file is in place. */
      placed?: (target: string, sha256: string | null) => void;
    },
    onDone: () => void,
    fetchImpl: typeof fetch,
  ): Promise<void> {
    if (this.downloading) return;
    // Taken before the first await: a second press must not start a second download into the same .part.
    this.downloading = { done: 0, total: null };
    this.error = null;
    const target = path.join(userGalaxyDir(), spec.file);
    const part = `${target}.part`;
    try {
      const want = await spec.wantSha?.();
      mkdirSync(path.dirname(target), { recursive: true });
      const sha = await fetchReleaseFile({
        remote: spec.remote,
        part,
        gunzip: spec.gunzip,
        hash: want != null,
        onProgress: (p) => (this.downloading = p),
        fetchImpl,
      });
      if (want && sha !== want.sha256) throw new Error(want.mismatch);
      await spec.check(part);
      await spec.letGo?.();
      replaceOpenFile(part, target);
      spec.placed?.(target, sha);
      this.downloading = null;
      onDone();
    } catch (e) {
      this.downloading = null;
      this.error = errorText(e);
      rmSync(part, { force: true });
    }
  }

  /** Forget what the release said (tests). */
  reset(): void {
    this.offer = null;
    this.askedAt = 0;
    this.error = null;
    this.downloading = null;
  }
}
