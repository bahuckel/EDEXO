/**
 * Backups (owner, 2026-09-28; galaxy-plan-28092026 section B): the journals, the app's own
 * data folder and the two exomastery exports, in one zip per backup, into a folder of the
 * commander's choosing.
 *
 * - **Every backup is complete** (owner, 2026-09-29: "if I choose to make 5 backups, it should make 5
 *   backups of all data"). Each zip holds every journal, so keeping N means N whole copies and the
 *   oldest can go without taking anything with it. What keeps that quick: a file unchanged since an
 *   earlier backup (same name, size and time — a journal never changes once the next one starts) is
 *   *copied* from that backup's zip, compressed bytes as they are, after its CRC is checked; only new
 *   or changed files are compressed. The first backup of his journals took 6.7 s; the ones after are
 *   mostly a file copy.
 * - Backups made before that (2026-09-29, the first test build) could be *incremental* — only the
 *   journals new since the backup before, which they name in `previous`. They are still read: a
 *   restore walks back through `previous`, and pruning never removes one a kept backup still needs.
 * - **App data** is small and goes in whole every time, minus what rebuilds itself (caches, the
 *   downloaded EDAstro lists, the 0.5 GB bio-bodies file unless asked) and minus the two keys unless
 *   asked — a backup gets copied around, a key in it travels with it.
 * - **Exports**: "Download my exomastery" and "Download my codex", as the launcher's Exomastery
 *   button writes them.
 *
 * Every zip carries a `manifest.json` saying all of this, so the folder explains itself and the next
 * backup, the pruning and a restore work from the zips alone — no index file to lose.
 *
 * A restore never overwrites in place. App data is staged into `restore-pending/` and moved in by
 * {@link applyPendingRestore} at the next start, before anything reads it, with every file it
 * replaces moved into `before-restore-<time>/`. Journals are written into a folder the commander
 * picks; the game's own folder only on a second confirmation, and even then no existing file is
 * touched.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileCrc32, listZip, MAX_ENTRIES, readZipEntry, ZipWriter, type ZipEntry } from "./backupZip.js";
import { writeFileAtomic } from "./atomicWrite.js";
import { COMMANDER_MOVE_FILE, foldersWith, NO_COMMANDER_PREFIX, topCommanderEntry, writePendingMoves } from "./commanderFiles.js";
import { errorText } from "./errorText.js";

export const BACKUP_SETTINGS_FILE = "edexo-backup-settings.json";
export const RESTORE_PENDING_DIR = "restore-pending";
/** This PC's id in the backups it makes: a random one, so two PCs with one backup folder leave each other's alone. */
export const BACKUP_PC_FILE = "edexo-backup-pc.json";
const BEFORE_RESTORE_PREFIX = "before-restore-";
const NAME_RE = /^EDExoCompare-backup-.+-\d{4}-\d{2}-\d{2}_\d{4}(?:\d{2})?\.zip$/;

export interface BackupSettings {
  /** Back up a minute after the game shuts down. */
  onLeaveGame: boolean;
  /** Every N hours while the app runs; 0 = off. */
  everyHours: 0 | 6 | 12 | 24;
  /** Null = {@link defaultBackupFolder}. */
  folder: string | null;
  /** Backups to keep (at least; a chain is only ever removed whole). */
  keep: number;
  includeKeys: boolean;
  includeBioBodies: boolean;
}

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
  onLeaveGame: true,
  everyHours: 0,
  folder: null,
  keep: 10,
  includeKeys: false,
  includeBioBodies: false,
};

/** `Documents\ED Exo Compare backups` on Windows, `~/ED Exo Compare backups` elsewhere. */
export function defaultBackupFolder(home = homedir(), platform = process.platform): string {
  return platform === "win32" ? path.join(home, "Documents", "ED Exo Compare backups") : path.join(home, "ED Exo Compare backups");
}

export function readBackupSettings(appDataDir: string): BackupSettings {
  try {
    return normaliseBackupSettings(JSON.parse(readFileSync(path.join(appDataDir, BACKUP_SETTINGS_FILE), "utf8")));
  } catch {
    return { ...DEFAULT_BACKUP_SETTINGS };
  }
}

/** Whatever arrives (the file, a request body), made into valid settings. */
export function normaliseBackupSettings(raw: unknown, base: BackupSettings = DEFAULT_BACKUP_SETTINGS): BackupSettings {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const hours = Number(o.everyHours);
  const keep = Math.round(Number(o.keep));
  const folder = typeof o.folder === "string" && o.folder.trim() ? o.folder.trim() : o.folder === null ? null : base.folder;
  return {
    onLeaveGame: typeof o.onLeaveGame === "boolean" ? o.onLeaveGame : base.onLeaveGame,
    everyHours: hours === 0 || hours === 6 || hours === 12 || hours === 24 ? hours : base.everyHours,
    folder,
    keep: Number.isFinite(keep) && keep >= 1 ? Math.min(100, keep) : base.keep,
    includeKeys: typeof o.includeKeys === "boolean" ? o.includeKeys : base.includeKeys,
    includeBioBodies: typeof o.includeBioBodies === "boolean" ? o.includeBioBodies : base.includeBioBodies,
  };
}

export function writeBackupSettings(appDataDir: string, s: BackupSettings): void {
  writeFileAtomic(path.join(appDataDir, BACKUP_SETTINGS_FILE), JSON.stringify(s, null, 2), "utf8");
}

/* ------------------------------------------------------------------------------ what goes in */

const NAMED_AS_AT_THE_TOP = new RegExp(`^(commanders/[^/]+|${NO_COMMANDER_PREFIX}[^/]+)/`);

/** The commander's keys: in a backup only when asked for. */
const KEY_FILES: ReadonlySet<string> = new Set(["edexo-compare-edsm-key.json", "edexo-compare-inara-key.json", "edexo-compare-lan-key.txt"]);

/**
 * Why an app-data path stays out of a backup, or null when it goes in. Anything not named here goes
 * in — a file added in a later version is backed up until someone decides it is a cache.
 */
export function appDataExclusion(rel: string, s: Pick<BackupSettings, "includeKeys" | "includeBioBodies">): string | null {
  // A commander's folder (1.3.1) holds what the app data folder held before: judged by the same names. So does what a run
  // without a commander left (commanderMigration.ts).
  const inner = rel.replace(NAMED_AS_AT_THE_TOP, "");
  const top = inner.split("/")[0]!;
  const base = path.posix.basename(rel);
  if (top === ".edexo-cache") return "cache (rebuilt from the journals)";
  if (top === "diag") return "diagnostics";
  if (top === RESTORE_PENDING_DIR || top.startsWith(BEFORE_RESTORE_PREFIX)) return "an earlier restore";
  // The DLL's settings and the scanner's list go in. What it records beside them (pictures, frame logs) can be tens of
  // thousands of files, more than a zip holds.
  if (top === "hud-dll" && !/^hud-dll\/[^/]+\.(ini|tsv|json)$/i.test(inner)) return "the cockpit HUD's recordings and logs (this PC only)";
  if (top === "update") return "a downloaded update (fetched again)";
  // The galaxy map's opening data and the Boxels index (1.4.4): built again from the galaxy index when missing.
  if (inner.startsWith("galaxy/map-cache/")) return "cache (rebuilt from the galaxy index)";
  if (base === "edexo-bio-bodies.bin" && !s.includeBioBodies) return "large cache (rebuilt by re-importing the Spansh dump)";
  if (
    [
      "edexo-compare-carriers.csv",
      "edexo-compare-carriers.meta.json",
      "edexo-compare-dssa.csv",
      "edexo-compare-poi.json",
      "edexo-compare-poi.meta.json",
      "edexo-compare-statistics.json",
      "edexo-remote-systems.json",
    ].includes(base)
  ) {
    return "download or cache (fetched again)";
  }
  // Colonize (1.3.0): its sites, saved settings, seller index and system positions go in (positions since R5: up to
  // ~1 MB, and each one is a look-up saved); the last Spansh answer (up to ~10 MB, kept for debugging) is fetched again.
  if (top === "colonize" && base === "spansh-debug-last.json") return "cache (fetched again)";
  if (KEY_FILES.has(base) && !s.includeKeys) return "key (off by default)";
  // Saved browser passwords are encrypted with this Windows account's key, which lives outside the app data
  // folder: a restored copy could not be read, and a zip should not list the sites with saved logins.
  if (rel === "browser/passwords.json") return "saved passwords (readable on this PC only)";
  // This installation's own at EDEXO-API; another PC, or this one set up again, is given a new one when it asks.
  if (base === "edexo-api-token.json") return "this installation's EDEXO-API token (given again)";
  if (base === "edexo-api-waiting.json") return "on its way to EDEXO-API (a restore would send it again)";
  if (rel === BACKUP_PC_FILE) return "which PC the backups are from (this PC only)";
  if (rel === COMMANDER_MOVE_FILE) return "a move for the next start (this PC only)";
  // Where the windows were belongs to this PC's screens, not to the data.
  if (base === "window-state.json" || base === "app-window.json") return "window positions (this PC only)";
  if (/\.(bak|tmp|partial|rar|zip|7z)$/i.test(base) || /\.bak-/i.test(base)) return "old copy or archive";
  return null;
}

/** The journal folder's files a backup wants: the journals and the game's JSON status files. */
export function isJournalFolderFile(name: string): boolean {
  return /^Journal\..+\.log$/i.test(name) || /^[A-Za-z]+\.json$/.test(name);
}

interface FileStat {
  rel: string;
  abs: string;
  size: number;
  mtimeMs: number;
}

const errText = (e: unknown) => (errorText(e));
const vanished = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";

/**
 * Every file under `dir`. A folder or file it cannot read goes to `problem` (code review, 2026-10-14):
 * they were skipped without a word, so a journal folder that went away gave backups with no journals
 * and no errors, which then pruned the good ones. A file or subfolder deleted between the listing and
 * the look at it is not a problem; the folder itself missing is.
 */
function walk(dir: string, problem: (msg: string, rel: string) => void, relBase = "", recurse = true): FileStat[] {
  const out: FileStat[] = [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (e) {
    if (!(relBase && vanished(e))) problem(`cannot read ${relBase || "the folder"}: ${errText(e)}`, relBase);
    return out;
  }
  for (const n of names) {
    const abs = path.join(dir, n);
    const rel = relBase ? `${relBase}/${n}` : n;
    let st;
    try {
      st = statSync(abs);
    } catch (e) {
      if (!vanished(e)) problem(`cannot read ${rel}: ${errText(e)}`, rel);
      continue;
    }
    if (st.isDirectory()) {
      if (recurse) out.push(...walk(abs, problem, rel));
    } else if (st.isFile()) out.push({ rel, abs, size: st.size, mtimeMs: Math.round(st.mtimeMs) });
  }
  return out;
}

/* --------------------------------------------------------------------------------- manifest */

export interface JournalRecord {
  name: string;
  size: number;
  mtimeMs: number;
}

export interface BackupManifest {
  format: "edexo-backup/1";
  app: string;
  created: string;
  commander: string | null;
  /** The PC that made it ({@link backupPcId}); none in the backups from before there was an id. */
  pc?: string;
  /** Every backup is "full" now; "incremental" ones came from the first test build (see the top). */
  kind: "full" | "incremental";
  /** Legacy chains: the full backup an incremental one belongs to (a full one names itself). */
  chain: string;
  /** Legacy chains: the backup an incremental one builds on; null for a full one. */
  previous: string | null;
  /** Files copied from an earlier backup rather than compressed again (for the log; 0 on the first). */
  reused?: number;
  journals: {
    dir: string;
    /** Every journal-folder file at the time, whether in this zip or an earlier one of the chain. */
    all: JournalRecord[];
    /** The ones in this zip. */
    included: string[];
  };
  appData: { dir: string; files: { path: string; size: number }[]; excluded: { path: string; reason: string }[] };
  exports: string[];
  errors: string[];
}

export interface BackupInfo {
  file: string;
  path: string;
  bytes: number;
  manifest: BackupManifest;
}

/** This PC's id, made by its first backup; null before that, or when it cannot be kept. */
export function backupPcId(appDataDir: string, make = false): string | null {
  const file = path.join(appDataDir, BACKUP_PC_FILE);
  try {
    const { id } = JSON.parse(readFileSync(file, "utf8")) as { id?: unknown };
    if (typeof id === "string" && id) return id;
  } catch {
    /* none yet */
  }
  if (!make) return null;
  const id = randomUUID();
  try {
    writeFileAtomic(file, JSON.stringify({ id }));
    return id;
  } catch {
    return null;
  }
}

/** Made by this PC, or before backups said which PC they are from. */
export function isOwnBackup(b: Pick<BackupInfo, "manifest">, pc: string | null): boolean {
  return !b.manifest.pc || b.manifest.pc === pc;
}

/** The backups in a folder, oldest first, read from their manifests; unreadable zips are left out. */
export async function listBackups(folder: string): Promise<BackupInfo[]> {
  let names: string[];
  try {
    names = (await readdir(folder)).filter((n) => NAME_RE.test(n));
  } catch {
    return [];
  }
  const out: BackupInfo[] = [];
  for (const file of names) {
    const p = path.join(folder, file);
    try {
      const entries = await listZip(p);
      const m = entries.find((e) => e.name === "manifest.json");
      if (!m) continue;
      const manifest = JSON.parse((await readZipEntry(p, m)).toString("utf8")) as BackupManifest;
      if (manifest.format !== "edexo-backup/1") continue;
      out.push({ file, path: p, bytes: (await stat(p)).size, manifest });
    } catch {
      /* a damaged or foreign zip is not one of ours */
    }
  }
  return out.sort((a, b) => a.manifest.created.localeCompare(b.manifest.created) || a.file.localeCompare(b.file));
}

/* ------------------------------------------------------------------------------------ backup */

export interface BackupSources {
  appDataDir: string;
  journalDir: string | null;
  commander: string | null;
  appVersion: string;
  /** The two exports, built in-process. */
  exports?: () => { fileName: string; body: unknown }[];
}

export interface BackupResult {
  file: string;
  path: string;
  bytes: number;
  kind: "full" | "incremental";
  journals: number;
  appDataFiles: number;
  /** Of those, copied from an earlier backup rather than compressed again. */
  reused: number;
  pruned: string[];
  errors: string[];
}

const sameDir = (a: string, b: string) =>
  process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);

function stamp(d: Date, seconds: boolean): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${seconds ? p(d.getSeconds()) : ""}`;
}

export function backupFileName(commander: string | null, d: Date, seconds = false): string {
  const who = (commander ?? "").replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "_") || "CMDR";
  return `EDExoCompare-backup-${who}-${stamp(d, seconds)}.zip`;
}

/** Back up now: write a complete zip, then prune the folder down to `keep`. */
export async function runBackup(src: BackupSources, settings: BackupSettings, now = new Date()): Promise<BackupResult> {
  const folder = settings.folder ?? defaultBackupFolder();
  await mkdir(folder, { recursive: true });
  const pc = backupPcId(src.appDataDir, true);
  const errors: string[] = [];

  // Journals: every one in the folder, every time.
  const journalAll: (JournalRecord & { abs: string })[] = [];
  if (src.journalDir) {
    // Its own files only: nothing below it goes in, so nothing below it can make a backup incomplete.
    const journalProblem = (m: string, rel: string) => {
      // The folder itself, or a file a backup would take; another program's file there is not ours.
      if (!rel || isJournalFolderFile(rel)) errors.push(`journal folder: ${m}`);
    };
    for (const f of walk(src.journalDir, journalProblem, "", false)) {
      if (!isJournalFolderFile(f.rel)) continue;
      journalAll.push({ name: f.rel, size: f.size, mtimeMs: f.mtimeMs, abs: f.abs });
    }
  }

  // App data, minus the exclusions.
  const appFiles: FileStat[] = [];
  const excluded: { path: string; reason: string }[] = [];
  for (const f of walk(src.appDataDir, (m) => errors.push(`app data folder: ${m}`))) {
    const why = appDataExclusion(f.rel, settings);
    if (why) excluded.push({ path: f.rel, reason: why });
    else appFiles.push(f);
  }

  const files = journalAll.length + appFiles.length;
  // Known before anything is written: the whole run would be for nothing. The exports and the manifest go in too.
  if (files + 10 > MAX_ENTRIES) {
    const per = new Map<string, number>();
    for (const f of appFiles) per.set(f.rel.split("/")[0]!, (per.get(f.rel.split("/")[0]!) ?? 0) + 1);
    const most = [...per].sort((a, b) => b[1] - a[1])[0];
    throw new Error(`${files} files are more than one backup holds (${MAX_ENTRIES})${most ? `; ${most[1]} of them are in ${most[0]}` : ""}.`);
  }

  // What earlier backups already hold, newest first: an unchanged file is copied from there.
  const reusable = new Map<string, { zip: string; entry: ZipEntry }>();
  for (const b of (await listBackups(folder)).reverse()) {
    try {
      for (const e of await listZip(b.path)) if (!reusable.has(e.name)) reusable.set(e.name, { zip: b.path, entry: e });
    } catch {
      /* an unreadable backup offers nothing */
    }
  }
  let reused = 0;
  /*
    Size and a time to 2 s say a file is unchanged only for one that is only ever appended to: a journal
    (every write makes it longer). A settings file or Status.json rewritten at the same length inside one
    2 s slot was copied from the old backup, stale, and carried forward (code review, 2026-10-14). Those
    are compared by their CRC, read from the file itself.
  */
  const appendOnly = (name: string) => /^journals\/Journal\..+\.log$/i.test(name);
  const sameAsSource = async (name: string, f: { abs: string; size: number }, e: ZipEntry) => {
    if (appendOnly(name)) return true;
    try {
      const now = await fileCrc32(f.abs);
      return now.crc === e.crc && now.size === e.size;
    } catch {
      return false; // unreadable now: compressed fresh, where its error is reported
    }
  };
  /** Copy from an earlier backup when that entry is this very file and still sound; else compress. */
  const add = async (name: string, f: { abs: string; size: number; mtimeMs: number }) => {
    const r = reusable.get(name);
    // Zip times are local and to 2 s, so "the same time" is within 2 s.
    if (
      r &&
      r.entry.size === f.size &&
      Math.abs(r.entry.mtime.getTime() - f.mtimeMs) < 2000 &&
      (await sameAsSource(name, f, r.entry)) &&
      (await zip.addCopy(name, r.zip, r.entry))
    ) {
      reused++;
      return;
    }
    await zip.addFile(name, f.abs);
  };

  let file = backupFileName(src.commander, now);
  if (existsSync(path.join(folder, file))) file = backupFileName(src.commander, now, true);
  const finalPath = path.join(folder, file);
  const partial = `${finalPath}.partial`;
  const zip = new ZipWriter(partial);
  const exportNames: string[] = [];
  try {
    for (const j of journalAll) {
      try {
        await add(`journals/${j.name}`, j);
      } catch (e) {
        if (zip.failed) throw zip.failed; // the archive itself, not this file: nothing more can go in
        errors.push(`journal ${j.name}: ${errorText(e)}`);
      }
    }
    for (const f of appFiles) {
      try {
        await add(`app-data/${f.rel}`, f);
      } catch (e) {
        if (zip.failed) throw zip.failed; // the archive itself, not this file: nothing more can go in
        errors.push(`app data ${f.rel}: ${errorText(e)}`);
      }
    }
    try {
      for (const x of src.exports?.() ?? []) {
        await zip.addBuffer(`exports/${x.fileName}`, JSON.stringify(x.body, null, 2));
        exportNames.push(x.fileName);
      }
    } catch (e) {
      if (zip.failed) throw zip.failed;
      errors.push(`exports: ${errorText(e)}`);
    }
    const manifest: BackupManifest = {
      format: "edexo-backup/1",
      app: `ED Exo Compare ${src.appVersion}`,
      created: now.toISOString(),
      commander: src.commander,
      ...(pc ? { pc } : {}),
      kind: "full",
      chain: file,
      previous: null,
      reused,
      journals: {
        dir: src.journalDir ?? "",
        all: journalAll.map(({ name, size, mtimeMs }) => ({ name, size, mtimeMs })),
        included: journalAll.map((j) => j.name).filter((n) => !errors.some((e) => e.startsWith(`journal ${n}:`))),
      },
      appData: {
        dir: src.appDataDir,
        files: appFiles.filter((f) => !errors.some((e) => e.startsWith(`app data ${f.rel}:`))).map((f) => ({ path: f.rel, size: f.size })),
        excluded,
      },
      exports: exportNames,
      errors,
    };
    await zip.addBuffer("manifest.json", JSON.stringify(manifest, null, 2), now);
    await zip.finish();
  } catch (e) {
    await zip.abort();
    await rm(partial, { force: true });
    throw e;
  }
  await rename(partial, finalPath);
  const bytes = (await stat(finalPath)).size;
  const pruned = await pruneBackups(folder, settings.keep, pc);
  return {
    file,
    path: finalPath,
    bytes,
    kind: "full",
    journals: journalAll.length,
    appDataFiles: appFiles.length,
    reused,
    pruned,
    errors,
  };
}

/** The half-written file of a backup that was cut off: ours by its name, whatever else is in the folder. */
export function isBackupPartial(name: string): boolean {
  return name.endsWith(".partial") && NAME_RE.test(name.slice(0, -".partial".length));
}

/** A backup that saved everything it set out to (no errors in its manifest). */
export function backupComplete(b: Pick<BackupInfo, "manifest">): boolean {
  return !b.manifest.errors?.length;
}

function logsIn(b: Pick<BackupInfo, "manifest">): number {
  const { all = [], included = [] } = b.manifest.journals ?? {};
  return (all.length ? all.map((j) => j.name) : included).filter((n) => /^Journal\..*\.log$/i.test(n)).length;
}

/**
 * The backup with the most journal logs, the newest of those: normally the newest one. After the journal folder was
 * emptied, changed for another or set up again it is the last one from before that.
 */
export function fullestBackup(backups: readonly BackupInfo[]): BackupInfo | null {
  let best: BackupInfo | null = null;
  for (const b of backups) if (!best || logsIn(b) >= logsIn(best)) best = b;
  return best;
}

/**
 * Keep the newest `keep` complete backups and remove the rest — except a backup that a kept one still
 * builds on (the incremental backups of the first test build name theirs in `previous`), so pruning
 * can never leave a kept backup incomplete.
 *
 * The complete one with the most journal logs ({@link fullestBackup}) stays as well: a journal folder that is empty,
 * or new after a reinstall, still makes complete backups, and those would push out the last one with the old logs.
 *
 * A backup with errors (a journal it could not read, a folder that went away) does not count towards
 * `keep` and never pushes a complete one out (code review, 2026-10-14: with keep 1 one bad run deleted
 * the only good backup; a journal folder gone made every timed backup "complete" with no journals).
 * Those are kept only while newer than the newest complete one, at most `keep` of them, for whatever
 * they did save; the next complete backup lets them go.
 *
 * Another PC's backups in the same folder are neither counted nor removed: each PC keeps its own `keep`.
 */
export async function pruneBackups(folder: string, keep: number, pc: string | null): Promise<string[]> {
  const all = (await listBackups(folder)).filter((b) => isOwnBackup(b, pc));
  const byFile = new Map(all.map((b) => [b.file, b]));
  const n = Math.max(1, keep);
  const complete = all.filter(backupComplete);
  const newestComplete = complete.at(-1)?.manifest.created ?? "";
  const partial = all.filter((b) => !backupComplete(b) && b.manifest.created > newestComplete);
  const needed = new Set<string>();
  const fullest = fullestBackup(complete);
  for (const b of [...complete.slice(-n), ...(fullest ? [fullest] : []), ...partial.slice(-n)]) {
    for (let cur: BackupInfo | undefined = b; cur && !needed.has(cur.file); ) {
      needed.add(cur.file);
      cur = cur.manifest.previous ? byFile.get(cur.manifest.previous) : undefined;
    }
  }
  const removed: string[] = [];
  for (const b of all) {
    if (needed.has(b.file)) continue;
    await rm(b.path, { force: true });
    removed.push(b.file);
  }
  return removed;
}

/* ----------------------------------------------------------------------------------- restore */

/**
 * The part of a zip entry's name under `prefix`, or null when it could land outside the folder it is
 * written into (combined plan 1.5, 2026-10-01). Windows takes `\` as a separator too, so an entry
 * named `app-data/..\..\Startup\x.bat` passed the old `/`-only check and `path.join` wrote it outside
 * the staging folder: a crafted zip in a shared backup folder could put a file anywhere. Backslashes
 * count as separators here, and a `:` anywhere (drive letters, alternate data streams) is refused.
 */
export function safeZipRel(name: string, prefix: string): string | null {
  if (!name.startsWith(prefix)) return null;
  const rel = name.slice(prefix.length).replace(/\\/g, "/");
  if (!rel || rel.includes(":") || rel.startsWith("/")) return null;
  if (rel.split("/").some((p) => !p || p === "." || p === "..")) return null;
  return rel;
}

/** `to` resolves inside `root`: the last check before a restored file is written. */
function insideFolder(root: string, to: string): boolean {
  const r = path.relative(path.resolve(root), path.resolve(to));
  return !!r && !r.startsWith("..") && !path.isAbsolute(r);
}

/**
 * Why a backup's app-data file is not restored, or null when it is (review 2026-11-10 C4). A zip in a shared backup
 * folder may be one the commander did not make: its `update/ready.json` named any executable as the update to install,
 * and its LAN key and launcher prefs switched LAN access on with a key someone else knew. Never restored: anything a
 * backup leaves out whatever the options (caches, an earlier restore, window positions, an update), and the LAN key;
 * the launcher prefs come back with this PC's own `lanAccess` (see {@link keepLanAccess}).
 */
export function restoreExclusion(rel: string): string | null {
  // Judged in lower case: Windows writes `Update/ready.json` where the rules name `update/ready.json` (review 2026-12-11).
  rel = rel.toLowerCase();
  const never = appDataExclusion(rel, { includeKeys: true, includeBioBodies: true });
  if (never) return never;
  if (path.posix.basename(rel) === "edexo-compare-lan-key.txt") return "the LAN key (pair the devices again)";
  return null;
}

/**
 * Give restored launcher prefs the LAN access this PC has now, which is switched on here only. Written out even when it
 * is off: prefs that say nothing about it turn it on at the next start of an install that has run before.
 */
function keepLanAccess(restored: string, current: string): void {
  const read = (file: string): Record<string, unknown> | null => {
    try {
      const j = JSON.parse(readFileSync(file, "utf8")) as unknown;
      return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const prefs = read(restored);
  // Prefs that do not read keep it off by themselves (launcherPrefs.ts).
  if (prefs) writeFileSync(restored, JSON.stringify({ ...prefs, lanAccess: read(current)?.lanAccess === true }, null, 2), "utf8");
}

/** What waits in {@link RESTORE_PENDING_DIR}, in the file beside it. */
interface RestoreMarker {
  from?: string;
  /** The commander the backup was made with. */
  commander?: string | null;
  /** From a whole restore: the per-commander names at the top that go over the commander's own ({@link topNames}). */
  top?: string[];
  /** From "Restore logs from backup": applied only where the place is still empty. */
  missingOnly?: string[];
}

/**
 * The per-commander names a whole restore brings to the top of the app data folder, as a backup from before the
 * commander folders has them. None when it has commander folders too: then the ones at the top are from a run without a
 * commander, and the commander's own, in the same backup, are the ones to go by.
 */
function topNames(rels: readonly string[]): string[] {
  if (rels.some((r) => r.startsWith("commanders/"))) return [];
  return [...new Set(rels.map(topCommanderEntry).filter((n): n is string => !!n))];
}

/**
 * Stage a backup's app data for the next start. Returns how many files were staged. Anything staged
 * earlier and not yet applied is replaced. What {@link restoreExclusion} names is left out.
 */
export async function stageAppDataRestore(backupPath: string, appDataDir: string): Promise<number> {
  const staging = path.join(appDataDir, RESTORE_PENDING_DIR);
  // The marker first: a staging that fails half way must not be applied at the next start under an
  // earlier staging's marker (combined plan 1.5). It is written again once every file is in.
  await rm(path.join(appDataDir, `${RESTORE_PENDING_DIR}.json`), { force: true });
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { recursive: true });
  const rels: string[] = [];
  let commander: string | null = null;
  for (const e of await listZip(backupPath)) {
    if (e.name === "manifest.json") commander = (JSON.parse((await readZipEntry(backupPath, e)).toString("utf8")) as BackupManifest).commander ?? null;
    const rel = safeZipRel(e.name, "app-data/");
    if (!rel || restoreExclusion(rel)) continue;
    const to = path.join(staging, ...rel.split("/"));
    if (!insideFolder(staging, to)) continue;
    await mkdir(path.dirname(to), { recursive: true });
    await writeFile(to, await readZipEntry(backupPath, e));
    rels.push(rel);
  }
  const m: RestoreMarker = { from: path.basename(backupPath), commander, top: topNames(rels) };
  await writeFile(path.join(appDataDir, `${RESTORE_PENDING_DIR}.json`), JSON.stringify({ ...m, staged: new Date().toISOString(), files: rels.length }), "utf8");
  return rels.length;
}

/**
 * At start, before anything reads the app data: move a staged restore in. Every file it replaces is
 * moved into `before-restore-<time>/`, never deleted. Returns lines for the log (empty: nothing to do).
 */
export function applyPendingRestore(appDataDir: string, now = new Date()): string[] {
  const staging = path.join(appDataDir, RESTORE_PENDING_DIR);
  const marker = path.join(appDataDir, `${RESTORE_PENDING_DIR}.json`);
  if (!existsSync(staging) || !existsSync(marker)) return [];
  const aside = path.join(appDataDir, `${BEFORE_RESTORE_PREFIX}${stamp(now, true)}`);
  let m: RestoreMarker = {};
  try {
    m = (JSON.parse(readFileSync(marker, "utf8")) as RestoreMarker | null) ?? {};
  } catch {
    /* applied as a whole restore of a backup nothing is known about */
  }
  const from = m.from ?? "a backup";
  const missingOnly = new Set(Array.isArray(m.missingOnly) ? m.missingOnly : []);
  let moved = 0;
  let asideCount = 0;
  let keptNewer = 0;
  const unread: string[] = [];
  const files = walk(staging, (p) => unread.push(p));
  const whole = files.map((f) => f.rel).filter((rel) => !missingOnly.has(rel));
  if (whole.length) {
    // Before the files: cut short, the next start still knows which ones the commander asked back. The journals may
    // also be away at this start, and the commander known only at a later one.
    const top = Array.isArray(m.top) ? m.top : topNames(whole);
    writePendingMoves(appDataDir, Object.fromEntries(top.map((name) => [name, m.commander ? { commander: m.commander } : {}])));
  }
  for (const f of files) {
    const dest = path.join(appDataDir, ...f.rel.split("/"));
    /*
      A file "Restore logs from backup" staged because it was missing, and the app wrote it since (the settings file
      on any change): the newer one stays and the backup's copy is dropped (review 2026-12-11 B1: it went over it,
      while the button says nothing already there is replaced).
    */
    if (missingOnly.has(f.rel) && alreadyThere(appDataDir, f.rel)) {
      rmSync(f.abs, { force: true });
      keptNewer++;
      continue;
    }
    if (path.posix.basename(f.rel).toLowerCase() === "edexo-launcher-prefs.json") keepLanAccess(f.abs, dest);
    if (existsSync(dest)) {
      const keep = path.join(aside, ...f.rel.split("/"));
      mkdirSync(path.dirname(keep), { recursive: true });
      renameSync(dest, keep);
      asideCount++;
    }
    mkdirSync(path.dirname(dest), { recursive: true });
    renameSync(f.abs, dest);
    moved++;
  }
  rmSync(staging, { recursive: true, force: true });
  rmSync(marker, { force: true });
  return [
    `restore: ${moved} files from ${from}` +
      (asideCount ? `; the ${asideCount} they replaced are in ${path.basename(aside)}` : "") +
      (keptNewer ? `; ${keptNewer} written by the app since the restore was asked kept as they are` : ""),
    ...unread.map((m) => `restore: staged copy, ${m}`),
  ];
}

/**
 * The newest copy of every entry under `prefix` in a backup and the chain it builds on (`previous`, the incremental
 * backups of the first test build): later backups hold the newer copy of a file.
 */
async function chainEntries(folder: string, file: string, prefix: string): Promise<Map<string, { zip: string; entry: ZipEntry }>> {
  const all = await listBackups(folder);
  const chosen = all.find((b) => b.file === file);
  if (!chosen) throw new Error(`No backup named ${file} in ${folder}`);
  const chain: BackupInfo[] = [];
  // A `previous` naming itself or an earlier link (a damaged manifest) ends the walk (review 2026-12-11 B4: it hung).
  const seen = new Set<string>();
  for (let b: BackupInfo | undefined = chosen; b && !seen.has(b.file); ) {
    seen.add(b.file);
    chain.unshift(b);
    const prev: string | null = b.manifest.previous;
    b = prev ? all.find((x) => x.file === prev) : undefined;
    if (prev && !b) throw new Error(`${prev}, which ${chain[0]!.file} builds on, is missing`);
  }
  const newest = new Map<string, { zip: string; entry: ZipEntry }>();
  for (const b of chain) {
    for (const e of await listZip(b.path)) {
      const rel = safeZipRel(e.name, prefix);
      if (rel) newest.set(rel, { zip: b.path, entry: e });
    }
  }
  return newest;
}

/**
 * A backup's app-data file has its place filled. One at the top that is a commander's own now is there when any
 * commander's folder has it: put back at the top it could only compete with that one.
 */
function alreadyThere(appDataDir: string, rel: string): boolean {
  const top = topCommanderEntry(rel);
  return existsSync(path.join(appDataDir, ...rel.split("/"))) || (!!top && foldersWith(appDataDir, top).length > 0);
}

/**
 * The app-data files of a backup that are missing from the app data folder, staged for the next start
 * ({@link applyPendingRestore}) — "Restore logs from backup" brings back every missing file, EDEXO's own as well as
 * the journals (owner 2026-12-10: "should copy all missing files. Not just journals, thats why we have the option to
 * save edexo files as well"). Staged, not written live: the app keeps much of its data in memory and would write its
 * own copy over a file put back under it. Nothing there is replaced; what {@link restoreExclusion} names is left out;
 * a file an earlier restore already staged keeps that copy. `dryRun` only counts.
 */
export async function stageMissingAppData(
  folder: string,
  file: string,
  appDataDir: string,
  opts: { dryRun?: boolean } = {},
): Promise<{ written: number; skippedExisting: number; damaged: number }> {
  const staging = path.join(appDataDir, RESTORE_PENDING_DIR);
  const marker = path.join(appDataDir, `${RESTORE_PENDING_DIR}.json`);
  /*
    A staging folder with no marker is what a failed "App data" restore leaves (stageAppDataRestore removes the marker
    first): cleared before anything is staged here, or the marker written below would have the next start apply those
    files over live ones that were never missing (review 2026-12-11 B2). A dry run only looks past it.
  */
  const stale = existsSync(staging) && !existsSync(marker);
  if (stale && !opts.dryRun) await rm(staging, { recursive: true, force: true });
  let written = 0;
  let skippedExisting = 0;
  let damaged = 0;
  const staged: string[] = [];
  for (const [rel, { zip, entry }] of await chainEntries(folder, file, "app-data/")) {
    if (restoreExclusion(rel)) continue;
    /*
      A key's absence is a choice (forgetting the EDSM or Inara key deletes its file): "missing" does not bring it back (review
      2026-12-11 B6). A whole "App data" restore still does.
    */
    const base = path.posix.basename(rel).toLowerCase();
    if (KEY_FILES.has(base)) continue;
    const dest = path.join(appDataDir, ...rel.split("/"));
    const to = path.join(staging, ...rel.split("/"));
    if (!insideFolder(appDataDir, dest) || !insideFolder(staging, to)) continue;
    if (alreadyThere(appDataDir, rel)) {
      skippedExisting++;
      continue;
    }
    if (!stale && existsSync(to)) continue;
    if (!opts.dryRun) {
      // One damaged entry is skipped and counted, not the end of the button (review 2026-12-11 B3).
      let data: Buffer;
      try {
        data = await readZipEntry(zip, entry);
      } catch {
        damaged++;
        continue;
      }
      await mkdir(path.dirname(to), { recursive: true });
      await writeFile(to, data);
      staged.push(rel);
    }
    written++;
  }
  if (!opts.dryRun && written) {
    // Written after the files: a staging cut short is applied only under a marker that was already there.
    let from = path.basename(file);
    let was: RestoreMarker = {};
    try {
      was = (JSON.parse(readFileSync(marker, "utf8")) as RestoreMarker | null) ?? {};
      if (was.from && was.from !== from) from = `${was.from} and ${from}`;
    } catch {
      /* no earlier staging */
    }
    // The files staged here are applied only where their place is still empty at the next start (B1).
    const missingOnly = [...new Set([...(Array.isArray(was.missingOnly) ? was.missingOnly : []), ...staged])];
    await writeFile(marker, JSON.stringify({ ...was, from, staged: new Date().toISOString(), files: written, missingOnly }), "utf8");
  }
  return { written, skippedExisting, damaged };
}

export interface JournalRestoreResult {
  written: number;
  skippedExisting: number;
  target: string;
  /** Entries that could not be read (a checksum mismatch): skipped and counted (review 2026-12-11 B3). */
  damaged?: number;
}

/**
 * Write the journals of a backup (walking its chain back to the full one) into `target`. A file that
 * already exists there is left alone — a journal never changes once closed, so the one there is at
 * least as complete. The game's own folder is refused unless `allowGameFolder` says the commander
 * confirmed it twice. `dryRun` counts what would be written and writes nothing (the launcher's "Restore
 * logs from backup" asks with the count first, plan-1.4.6 §59).
 */
export async function restoreJournals(
  folder: string,
  file: string,
  target: string,
  opts: { gameJournalDir?: string | null; allowGameFolder?: boolean; dryRun?: boolean } = {},
): Promise<JournalRestoreResult> {
  if (opts.gameJournalDir && sameDir(target, opts.gameJournalDir) && !opts.allowGameFolder) {
    throw new Error("That is the game's journal folder; restoring there needs a second confirmation.");
  }
  const newest = new Map<string, { zip: string; entry: ZipEntry }>();
  for (const [rel, src] of await chainEntries(folder, file, "journals/")) if (!rel.includes("/")) newest.set(rel, src);
  if (!opts.dryRun) await mkdir(target, { recursive: true });
  let written = 0;
  let skippedExisting = 0;
  let damaged = 0;
  for (const [name, { zip, entry }] of newest) {
    const to = path.join(target, name);
    if (!insideFolder(target, to)) continue;
    if (existsSync(to)) {
      skippedExisting++;
      continue;
    }
    if (!opts.dryRun) {
      let data: Buffer;
      try {
        data = await readZipEntry(zip, entry);
      } catch {
        damaged++;
        continue;
      }
      /*
        Written beside it, then moved in, with the backup's file date (review 2026-12-11: a restore cut short left a
        short log under its final name, counted as there next time; and today's date put old journals in EDSM
        catch-up's "day" scope). An existing file is never replaced: the move only goes where nothing is.
      */
      const part = `${to}.restoring`;
      await writeFile(part, data);
      if (Number.isFinite(entry.mtime.getTime())) await utimes(part, entry.mtime, entry.mtime).catch(() => {});
      if (existsSync(to)) {
        await rm(part, { force: true });
        skippedExisting++;
        continue;
      }
      await rename(part, to);
    }
    written++;
  }
  return { written, skippedExisting, target, ...(damaged ? { damaged } : {}) };
}
