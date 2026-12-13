/**
 * Species tables rebuilt weekly from EDEXO-API's data (docs/plan-ratio-tables-11122026.md §4.3; owner 2026-12-13:
 * the job builds, checks and reports, and a new set goes up only after his look). The app ships its tables in
 * data/exomastery; a newer set comes from the `galaxy-index` release (Options → Download / update data) and lands
 * beside the user's settings in `species-tables/`, where an update of the app leaves it alone.
 *
 * A set is used only while its manifest says it was built for this very app version (`forApp`): an app update brings
 * its own, newer tables, and a set built against the old ones must not shadow them. Every file is checked against the
 * manifest's SHA-256 (and GitHub's own digest) before it replaces anything; the whole folder is swapped at once.
 *
 * The weekly job's judge reads the same folder: candidate tables in a scratch profile's `species-tables/`
 * (EDEXO_USER_DATA_DIR) are judged by the app's own path without touching the tree.
 *
 * Release assets: `species-tables-manifest.json` ({ format 1, built, forApp, files: { name: { sha256, bytes } } }) and
 * one `species-tables-<name>` per table (docs/perf/ratio-job/weekly.py writes them).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { APP_USER_AGENT, APP_VERSION } from "./appVersion.js";
import { GALAXY_INDEX_BASE_URL, GALAXY_INDEX_RELEASE_API } from "./galaxyIndexFiles.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import { errorText } from "./errorText.js";
import { writeFileAtomic } from "./atomicWrite.js";

/** The tables a set may replace: the six ratio tables and the which-of-the-genus split (2026-12-13). */
export const SPECIES_TABLE_FILES = [
  "species-prevalence.json",
  "genus-cooccurrence.json",
  "observed-temperature.json",
  "eddn-temperature-range.json",
  "species-bands.json",
  "host-star-seen.json",
  "species-split.json",
] as const;
export type SpeciesTableFile = (typeof SPECIES_TABLE_FILES)[number];

export const SPECIES_TABLES_MANIFEST_REMOTE = "species-tables-manifest.json";
export const speciesTableRemote = (name: SpeciesTableFile) => `species-tables-${name}`;

export interface SpeciesTablesManifest {
  format: 1;
  /** When the set was built (ISO day). */
  built: string;
  /** The app version whose shipped tables it replaces. */
  forApp: string;
  files: Partial<Record<SpeciesTableFile, { sha256: string; bytes: number }>>;
  /** What changed, one line (the job's report). */
  note?: string;
}

export function speciesTablesDir(): string {
  return path.join(path.dirname(resolveUserSettingsJsonPath()), "species-tables");
}

/** A manifest as read from disk or the release, or why it is not one. */
export function parseSpeciesTablesManifest(raw: unknown): SpeciesTablesManifest | string {
  if (!raw || typeof raw !== "object") return "not a manifest";
  const m = raw as Partial<SpeciesTablesManifest>;
  if (m.format !== 1) return "an unknown manifest format";
  if (typeof m.built !== "string" || typeof m.forApp !== "string" || !m.files || typeof m.files !== "object") return "an incomplete manifest";
  const files: SpeciesTablesManifest["files"] = {};
  for (const [name, f] of Object.entries(m.files)) {
    if (!(SPECIES_TABLE_FILES as readonly string[]).includes(name)) return `an unknown table: ${name}`;
    const v = f as { sha256?: unknown; bytes?: unknown };
    if (typeof v.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(v.sha256) || typeof v.bytes !== "number") return `no checksum for ${name}`;
    files[name as SpeciesTableFile] = { sha256: v.sha256.toLowerCase(), bytes: v.bytes };
  }
  if (!Object.keys(files).length) return "no tables";
  return { format: 1, built: m.built, forApp: m.forApp, files, ...(typeof m.note === "string" ? { note: m.note } : {}) };
}

export interface SpeciesTablesHere {
  manifest: SpeciesTablesManifest | null;
  /** The set is read instead of the shipped tables. */
  used: boolean;
  /** Why a set on disk is not used (built for another version, a file missing). */
  why: string | null;
}

let here: { dir: string; v: SpeciesTablesHere } | null = null;

/** Read the folder again on the next ask (a download, "Refresh exomastery", tests). */
export function clearSpeciesTablesCache(): void {
  here = null;
}

export function speciesTablesHere(): SpeciesTablesHere {
  const dir = speciesTablesDir();
  if (here?.dir === dir) return here.v;
  let v: SpeciesTablesHere = { manifest: null, used: false, why: null };
  const file = path.join(dir, "manifest.json");
  if (existsSync(file)) {
    try {
      const m = parseSpeciesTablesManifest(JSON.parse(readFileSync(file, "utf8")));
      if (typeof m === "string") v = { manifest: null, used: false, why: `The downloaded species tables have ${m}` };
      else if (m.forApp !== APP_VERSION) v = { manifest: m, used: false, why: `The downloaded species tables were built for ${m.forApp}; this app is ${APP_VERSION}, so its own are used` };
      else {
        const lost = Object.entries(m.files).find(([name, f]) => {
          const p = path.join(dir, name);
          return !existsSync(p) || statSync(p).size !== f.bytes;
        });
        v = lost ? { manifest: m, used: false, why: `The downloaded ${lost[0]} is missing or cut short` } : { manifest: m, used: true, why: null };
      }
    } catch (e) {
      v = { manifest: null, used: false, why: `The downloaded species tables' manifest could not be read: ${errorText(e)}` };
    }
  }
  here = { dir, v };
  return v;
}

/** The file to read for a table: the downloaded set's when it is used and has it, else the shipped one. */
export function speciesTablePath(root: string, name: SpeciesTableFile): string {
  const h = speciesTablesHere();
  if (h.used && h.manifest?.files[name]) return path.join(speciesTablesDir(), name);
  return path.join(root, "data", "exomastery", name);
}

export interface SpeciesTablesStatus extends SpeciesTablesHere {
  downloading: { done: number; total: number | null } | null;
  error: string | null;
  /** What the release offers; null until asked or when it has no set. */
  release: SpeciesTablesManifest | null;
}

let downloading: SpeciesTablesStatus["downloading"] = null;
let lastError: string | null = null;
let release: SpeciesTablesManifest | null = null;
let releaseAskedAt = 0;

export function speciesTablesStatus(): SpeciesTablesStatus {
  return { ...speciesTablesHere(), downloading, error: lastError, release };
}

/** Forget what the release said (tests). */
export function resetSpeciesTablesRelease(): void {
  release = null;
  releaseAskedAt = 0;
  lastError = null;
  downloading = null;
}

/** Ask the release for its manifest (every ten minutes at most; `force` now). Quiet on failure. */
export async function probeSpeciesTablesRelease(fetchImpl: typeof fetch = fetch, now = Date.now(), force = false): Promise<void> {
  if (!force && now - releaseAskedAt < 600_000) return;
  releaseAskedAt = now;
  try {
    const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${SPECIES_TABLES_MANIFEST_REMOTE}`, { redirect: "follow", signal: AbortSignal.timeout(10_000) });
    if (!r.ok) return;
    const m = parseSpeciesTablesManifest(await r.json());
    release = typeof m === "string" ? null : m;
  } catch {
    /* no button */
  }
}

/** GitHub's SHA-256 of each release asset (as galaxyIndexFiles.ts checks its files). */
async function githubDigests(fetchImpl: typeof fetch): Promise<Map<string, string>> {
  const r = await fetchImpl(GALAXY_INDEX_RELEASE_API, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": APP_USER_AGENT },
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) throw new Error(`The release's checksums: HTTP ${r.status}`);
  const j = (await r.json()) as { assets?: { name?: unknown; digest?: unknown }[] };
  const out = new Map<string, string>();
  for (const a of j.assets ?? []) {
    const m = typeof a.digest === "string" ? /^sha256:([0-9a-f]{64})$/i.exec(a.digest) : null;
    if (typeof a.name === "string" && m) out.set(a.name, m[1]!.toLowerCase());
  }
  return out;
}

/**
 * Download the release's set: only one built for this app version, every file checked against the manifest and
 * GitHub, written to a new folder that replaces the old one whole. `onDone` lets go of the caches that read them.
 */
export async function downloadSpeciesTables(onDone: () => void, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (downloading) return;
  downloading = { done: 0, total: null };
  lastError = null;
  const dir = speciesTablesDir();
  const next = `${dir}.new`;
  try {
    await probeSpeciesTablesRelease(fetchImpl, Date.now(), true);
    const m = release;
    if (!m) throw new Error("The release does not offer species tables yet");
    if (m.forApp !== APP_VERSION) throw new Error(`The newest species tables are for ${m.forApp}; this app is ${APP_VERSION}`);
    const names = Object.keys(m.files) as SpeciesTableFile[];
    const digests = await githubDigests(fetchImpl);
    downloading = { done: 0, total: names.reduce((a, n) => a + m.files[n]!.bytes, 0) };
    rmSync(next, { recursive: true, force: true });
    mkdirSync(next, { recursive: true });
    for (const name of names) {
      const want = m.files[name]!;
      const gh = digests.get(speciesTableRemote(name));
      if (gh && gh !== want.sha256) throw new Error(`${name}: GitHub's checksum and the manifest disagree`);
      const r = await fetchImpl(`${GALAXY_INDEX_BASE_URL}/${speciesTableRemote(name)}`, { redirect: "follow", signal: AbortSignal.timeout(120_000) });
      if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (createHash("sha256").update(buf).digest("hex") !== want.sha256) throw new Error(`${name} does not match its checksum`);
      JSON.parse(buf.toString("utf8"));
      writeFileAtomic(path.join(next, name), buf);
      downloading = { ...downloading, done: downloading.done + buf.length };
    }
    writeFileAtomic(path.join(next, "manifest.json"), `${JSON.stringify(m, null, 1)}\n`);
    const old = `${dir}.old`;
    rmSync(old, { recursive: true, force: true });
    if (existsSync(dir)) renameSync(dir, old);
    renameSync(next, dir);
    rmSync(old, { recursive: true, force: true });
    downloading = null;
    clearSpeciesTablesCache();
    onDone();
  } catch (e) {
    downloading = null;
    lastError = errorText(e);
    rmSync(next, { recursive: true, force: true });
  }
}
