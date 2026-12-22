/**
 * The full boxel metallicity file as a separate download (owner 2026-12-05: "Big factor file > Separate download";
 * docs/plan-1.4.5.md §1d 1b). The installer ships data/boxel/boxel-metal.bin, the EDDN year's arrival stars (5.84
 * million boxels, 20 MB). The full file adds every main star in Spansh's dump: 38.5 million boxels, 125 MB, 78 MB
 * gzipped. Too big for every installer, so it comes from the `galaxy-index` release beside the neutron stars and lands
 * beside the user's settings, where an update leaves it alone. Once it is here, server/boxelMetal.ts reads it instead
 * of the shipped one: it holds every boxel of the shipped file, so nothing is lost.
 *
 * Release: `boxel-metal.bin.gz` and `boxel-metal.meta.json` ({ boxels, bytes, sha256 } of the unpacked file), made by
 * docs/perf/1.4.5/metal_full_release.py.
 *
 * A newer upload (owner 2026-12-15, "update check + upload": the 12-15 rebuild covers the 11,758 boxels of the 12-13
 * refresh the 12-05 file lacks): the file is out of date when the release's boxel count differs, or its SHA-256 does
 * (kept beside the file at download; a file from before 1.4.7 has none, so only the count tells there). The chip and
 * Options then offer the update; the download replaces the file whole.
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ReleaseFile, userGalaxyDir, type DownloadProgress } from "./releaseFile.js";

export const METAL_FULL_FILE = "boxel-metal-full.bin";
export const METAL_FULL_REMOTE = "boxel-metal.bin.gz";
export const METAL_FULL_META_REMOTE = "boxel-metal.meta.json";
const MAGIC = "EDEXOMET";

/** Where the downloaded file lives (beside the galaxy index the map downloads). */
export function metalFullFilePath(): string {
  return path.join(userGalaxyDir(), METAL_FULL_FILE);
}

/** The SHA-256 the download was checked against, kept beside the file (`.sha256`); null when not known. */
export function metalFileSha(file = metalFullFilePath()): string | null {
  try {
    const s = readFileSync(`${file}.sha256`, "utf8").trim().toLowerCase();
    return /^[0-9a-f]{64}$/.test(s) ? s : null;
  } catch {
    return null;
  }
}

/** The boxel count in a boxel-metal file's header meta, or null when the file is missing or not one. */
export function metalFileBoxels(file: string): number | null {
  if (!existsSync(file)) return null;
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const head = Buffer.alloc(16);
    if (readSync(fd, head, 0, 16, 0) < 16 || head.toString("latin1", 0, 8) !== MAGIC) return null;
    const metaLen = head.readUInt32LE(12);
    if (metaLen > 65_536) return null;
    const meta = Buffer.alloc(metaLen);
    readSync(fd, meta, 0, metaLen, 16);
    const n = (JSON.parse(meta.toString("utf8")) as { boxels?: unknown }).boxels;
    return typeof n === "number" ? n : null;
  } catch {
    return null;
  } finally {
    if (fd != null) closeSync(fd);
  }
}

export interface MetalFileStatus {
  present: boolean;
  /** Boxels in the downloaded file (null: not here). */
  boxels: number | null;
  downloading: DownloadProgress | null;
  error: string | null;
  /** What the release offers; null until asked (or the release has no such file yet). */
  release: { boxels: number; bytes: number; sha256: string } | null;
  /** The file is here and the release holds another one (its boxel count or SHA-256 differs). */
  update: boolean;
}

const remote = new ReleaseFile<NonNullable<MetalFileStatus["release"]>>();

export function metalFileStatus(): MetalFileStatus {
  const file = metalFullFilePath();
  const boxels = metalFileBoxels(file);
  const sha = boxels != null ? metalFileSha(file) : null;
  const release = remote.offer;
  const update = boxels != null && release != null && (release.boxels !== boxels || (sha != null && sha !== release.sha256));
  return { present: boxels != null, boxels, downloading: remote.downloading, error: remote.error, release, update };
}

/** Ask the release what it holds (`force`: a download asks now, so it checks against the newest upload). */
export async function probeMetalFileRelease(fetchImpl: typeof fetch = fetch, now = Date.now(), force = false): Promise<void> {
  await remote.ask(
    METAL_FULL_META_REMOTE,
    (j) =>
      typeof j.boxels === "number" && typeof j.bytes === "number" && typeof j.sha256 === "string" && /^[0-9a-f]{64}$/i.test(j.sha256)
        ? { boxels: j.boxels, bytes: j.bytes, sha256: j.sha256.toLowerCase() }
        : undefined,
    { fetchImpl, now, force },
  );
}

/** Forget what the release said (tests). */
export function resetMetalFileRelease(): void {
  remote.reset();
}

/** Checked against the release's own SHA-256. `onDone` lets go of the tables that read the old file. */
export async function downloadMetalFile(onDone: () => void, fetchImpl: typeof fetch = fetch): Promise<void> {
  await remote.download(
    {
      remote: METAL_FULL_REMOTE,
      file: METAL_FULL_FILE,
      gunzip: true,
      wantSha: async () => {
        await probeMetalFileRelease(fetchImpl, Date.now(), true);
        if (!remote.offer) throw new Error("The release does not offer the metallicity file yet");
        return { sha256: remote.offer.sha256, mismatch: "The metallicity file does not match the release's checksum" };
      },
      check: (part) => {
        if (metalFileBoxels(part) == null) throw new Error("The download is not a metallicity file");
      },
      placed: (target, sha256) => {
        try {
          writeFileSync(`${target}.sha256`, `${sha256}\n`);
        } catch {
          /* only the update check reads it; the count still tells */
        }
      },
    },
    onDone,
    fetchImpl,
  );
}
