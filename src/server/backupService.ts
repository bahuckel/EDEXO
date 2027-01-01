/**
 * When backups happen (galaxy-plan-28092026 section B, "When"), and the one place that runs
 * them, so two can never overlap.
 *
 * - **On leaving the game** (default on): the journal's `Shutdown` line, then a minute's wait so the
 *   game has flushed its last files. A crash or a killed game writes no `Shutdown`, so there is a
 *   fallback: the journal has moved since the last backup, has been quiet for {@link QUIET_MS}, and
 *   the game's process is not running.
 * - **Every N hours** while the app runs, counted from the newest backup in the folder.
 * - **Now**, from the launcher.
 *
 * A failed backup is kept as `lastError` and shown in the launcher — never silently. The next try by itself waits
 * ({@link RETRY_MS}): what failed at once would fail again, and one that fails near its end has read everything.
 *
 * - **Missed while the app was closed** (owner, 2026-09-29): a minute after start, if the journals
 *   changed after the newest backup and the game is not running, the backup the app could not make
 *   then is made now. (With the game running, its Shutdown line will come.)
 *
 * Nothing runs on its own until the commander has **chosen a folder** (owner, 2026-09-29). The
 * default, Documents, sits on the same partition as the journals on nearly every PC — a copy there is
 * lost with the drive — so it is only ever used for a backup asked for with "Back up now".
 */
import { execFile } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import {
  backupComplete,
  backupPcId,
  defaultBackupFolder,
  fullestBackup,
  isBackupPartial,
  isOwnBackup,
  listBackups,
  normaliseBackupSettings,
  RESTORE_PENDING_DIR,
  readBackupSettings,
  restoreJournals,
  runBackup,
  stageAppDataRestore,
  stageMissingAppData,
  writeBackupSettings,
  type BackupInfo,
  type BackupResult,
  type BackupSettings,
  type BackupSources,
  type JournalRestoreResult,
} from "./backup.js";
import { assessBackupFolder, type DiskProbe, type FolderRisk } from "./backupFolderRisk.js";
import { errorText } from "./errorText.js";

/** What "Restore logs from backup" found (or wrote): the totals, then the journal folder's and EDEXO's own. */
export interface MissingRestoreResult extends JournalRestoreResult {
  logs: { written: number; skippedExisting: number };
  /** Staged for the next start (the launcher then offers "Restart now"). */
  appData: { written: number; skippedExisting: number };
  backup: string;
  created: string;
}

/** After `Shutdown`, before the backup starts. */
export const AFTER_SHUTDOWN_MS = 60_000;
/** Journal silence that, with the game not running, counts as having left it. */
export const QUIET_MS = 20 * 60_000;
const TICK_MS = 5 * 60_000;
/** After a failed backup the next one by itself waits this long, then twice as long each time, a day at most. */
export const RETRY_MS = 60 * 60_000;
/** A half-written backup untouched this long is one that was cut off: one being made is written to all the time. */
const PARTIAL_LEFT_MS = 3 * 60 * 60_000;
/** After start, before looking for a backup missed while the app was closed. */
export const STARTUP_CHECK_MS = 60_000;

/** When the newest journal was last written (ms since epoch), 0 when there is none. */
export function newestJournalWrite(dir: string | null): number {
  if (!dir) return 0;
  let newest = 0;
  try {
    for (const n of readdirSync(dir)) {
      if (!/^Journal\..+\.log$/i.test(n)) continue;
      try {
        newest = Math.max(newest, statSync(`${dir}/${n}`).mtimeMs);
      } catch {
        /* rotated away while listing */
      }
    }
  } catch {
    return 0;
  }
  return newest;
}

export interface BackupStatus {
  settings: BackupSettings;
  folder: string;
  running: boolean;
  /** Why the running one started. */
  reason: string | null;
  last: { file: string; at: string; bytes: number; kind: string } | null;
  lastError: { at: string; message: string } | null;
  /** A backup is due this long after the game shut down (ms since epoch), or null. */
  pendingAt: number | null;
  count: number;
  restorePending: boolean;
  /** A folder was chosen; until then nothing runs on its own. */
  folderChosen: boolean;
}

export interface BackupServiceOptions {
  appDataDir: string;
  getJournalDir: () => string | null;
  getCommander: () => string | null;
  appVersion: string;
  exports?: BackupSources["exports"];
  log?: (line: string) => void;
  /** Tests replace the process check, the disk probe and the clock. */
  isGameRunning?: () => Promise<boolean | null>;
  diskProbe?: DiskProbe;
  now?: () => number;
}

export interface BackupService {
  status(): Promise<BackupStatus>;
  runNow(reason?: string): Promise<BackupResult>;
  setSettings(patch: unknown): BackupSettings;
  list(): Promise<BackupInfo[]>;
  /** Where a backup folder sits against the journals and the app data (the saved one when omitted). */
  checkFolder(folder?: string): Promise<FolderRisk & { folder: string }>;
  restoreAppData(file: string): Promise<{ staged: number }>;
  restoreJournals(file: string, target: string, allowGameFolder: boolean): Promise<JournalRestoreResult>;
  /**
   * "Restore logs from backup" (plan-1.4.6 §59): every file of the newest complete backup that is missing — the
   * journal folder's into the folder the app reads, EDEXO's own (when the backup has them) staged for the next start.
   * Never replaces. `dryRun` only counts. `written` / `skippedExisting` are the totals.
   */
  restoreMissingLogs(dryRun: boolean): Promise<MissingRestoreResult>;
  /** Every live journal line (not the replay). */
  onJournalLine(event: string | undefined): void;
  /** For tests: run the periodic check now. */
  tick(): Promise<void>;
  /** The start-up check for a backup missed while the app was closed (runs by itself after a minute). */
  catchUp(): Promise<void>;
  /** A backup is being written now (the app's exit asks before throwing it away). */
  isRunning(): boolean;
  /** Resolves when no backup is running. */
  whenIdle(): Promise<void>;
  dispose(): void;
}

/** Is Elite running? Null when the check itself fails — then nothing is inferred. */
export function eliteIsRunning(): Promise<boolean | null> {
  return new Promise((resolve) => {
    const [cmd, args] =
      process.platform === "win32"
        ? ["tasklist", ["/FI", "IMAGENAME eq EliteDangerous64.exe", "/NH"]]
        : ["pgrep", ["-f", "EliteDangerous64"]];
    execFile(cmd, args, { timeout: 10_000, windowsHide: true }, (err, stdout) => {
      if (process.platform === "win32") {
        if (err) return resolve(null);
        return resolve(/EliteDangerous64\.exe/i.test(stdout));
      }
      // pgrep: exit 1 = no match, anything else = could not ask.
      if (err) return resolve((err as { code?: number }).code === 1 ? false : null);
      resolve(stdout.trim().length > 0);
    });
  });
}

export function createBackupService(o: BackupServiceOptions): BackupService {
  const now = o.now ?? Date.now;
  const log = o.log ?? ((l: string) => console.log(l));
  let settings = readBackupSettings(o.appDataDir);
  let running: Promise<BackupResult> | null = null;
  let reason: string | null = null;
  let last: BackupStatus["last"] = null;
  let lastError: BackupStatus["lastError"] = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingAt: number | null = null;
  let lastJournalLineAt = 0;
  let lastBackupAt = 0;
  let known = false;
  /** Failed in a row, and when the last of them did. */
  let failed = { times: 0, at: 0 };
  /** How many backups the folder has, and the look of the folder it was counted for. */
  let counted = { of: "", count: 0 };

  /** The launcher asks every few seconds, and each count reads every backup's own list of files. */
  async function countBackups(): Promise<number> {
    const dir = folder();
    try {
      const looks = await Promise.all((await readdir(dir)).sort().map(async (n) => (n.endsWith(".zip") ? `${n}|${(await stat(path.join(dir, n))).mtimeMs}` : "")));
      const of = [dir, ...looks].join("\n");
      if (of !== counted.of) counted = { of, count: (await listBackups(dir)).length };
      return counted.count;
    } catch {
      return 0;
    }
  }

  const folder = () => settings.folder ?? defaultBackupFolder();

  const ownOf = (all: BackupInfo[]) => {
    const pc = backupPcId(o.appDataDir);
    return all.filter((b) => isOwnBackup(b, pc));
  };

  /**
   * This PC's newest backup in the folder, read once (the folder can hold backups from an earlier run). Another PC's in
   * the same folder says nothing about when this one was last saved.
   */
  async function learnLast(): Promise<void> {
    if (known) return;
    known = true;
    const all = ownOf(await listBackups(folder()));
    const b = all[all.length - 1];
    if (b) {
      last = { file: b.file, at: b.manifest.created, bytes: b.bytes, kind: b.manifest.kind };
      lastBackupAt = Date.parse(b.manifest.created) || 0;
    }
  }

  function runNow(why = "now"): Promise<BackupResult> {
    if (running) return Promise.reject(new Error("A backup is already running."));
    reason = why;
    const job = runBackup(
      {
        appDataDir: o.appDataDir,
        journalDir: o.getJournalDir(),
        commander: o.getCommander(),
        appVersion: o.appVersion,
        exports: o.exports,
      },
      settings,
      new Date(now()),
    );
    running = job;
    job.then(
      (r) => {
        last = { file: r.file, at: new Date(now()).toISOString(), bytes: r.bytes, kind: r.kind };
        lastBackupAt = now();
        known = true;
        failed = { times: 0, at: 0 };
        void clearLeftovers();
        lastError = r.errors.length ? { at: new Date(now()).toISOString(), message: `Saved with ${r.errors.length} problem(s), kept beside the complete backups: ${r.errors[0]}` } : null;
        log(
          `backup (${why}): ${r.file}, ${r.journals} journal files, ${r.appDataFiles} app files ` +
            `(${r.reused} copied from an earlier backup), ` +
            `${(r.bytes / 1e6).toFixed(1)} MB${r.pruned.length ? `; removed ${r.pruned.length} old` : ""}`,
        );
      },
      (e: unknown) => {
        const message = errorText(e);
        lastError = { at: new Date(now()).toISOString(), message };
        failed = { times: failed.times + 1, at: now() };
        log(`backup (${why}) failed: ${message}`);
      },
    );
    void job.finally(() => {
      running = null;
      reason = null;
    }).catch(() => {});
    return job;
  }

  function scheduleAfterShutdown(): void {
    if (pendingTimer) clearTimeout(pendingTimer);
    pendingAt = now() + AFTER_SHUTDOWN_MS;
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      pendingAt = null;
      void runNow("left the game").catch(() => {});
    }, AFTER_SHUTDOWN_MS);
    pendingTimer.unref?.();
  }

  async function tick(): Promise<void> {
    if (running || pendingTimer || !settings.folder) return;
    await learnLast();
    const t = now();
    if (failed.times && t - failed.at < Math.min(24 * RETRY_MS, RETRY_MS * 2 ** (failed.times - 1))) return;
    if (settings.everyHours > 0 && t - lastBackupAt >= settings.everyHours * 3_600_000) {
      await runNow(`every ${settings.everyHours} h`).catch(() => {});
      return;
    }
    // The game went away without a Shutdown line (a crash, a kill): journal moved, then went quiet.
    if (settings.onLeaveGame && lastJournalLineAt > lastBackupAt && t - lastJournalLineAt >= QUIET_MS) {
      const alive = await (o.isGameRunning ?? eliteIsRunning)();
      if (alive === false) await runNow("left the game (no Shutdown line)").catch(() => {});
    }
  }

  const timer = setInterval(() => void tick(), TICK_MS);
  timer.unref?.();

  /**
   * The game closed while this app was not running (or the app was closed first): nobody saw a
   * Shutdown line, but the journals on disk are newer than the newest backup.
   */
  async function catchUp(): Promise<void> {
    if (running || pendingTimer || !settings.folder || !settings.onLeaveGame) return;
    await learnLast();
    const written = newestJournalWrite(o.getJournalDir());
    if (!written || written <= lastBackupAt) return;
    const alive = await (o.isGameRunning ?? eliteIsRunning)();
    if (alive === false) await runNow("the game closed while the app was not running").catch(() => {});
  }
  const startTimer = setTimeout(() => void catchUp(), STARTUP_CHECK_MS);
  startTimer.unref?.();

  /**
   * A backup cut off by an exit leaves its `.partial` file, as large as it had become: gone at the next start or after the
   * next backup. Only ours, and only an old one: the folder may be shared with other programs, or with another PC whose
   * backup is being written there now.
   */
  async function clearLeftovers(): Promise<void> {
    try {
      const dir = folder();
      for (const n of (await readdir(dir)).filter(isBackupPartial)) {
        const p = path.join(dir, n);
        if (now() - (await stat(p)).mtimeMs >= PARTIAL_LEFT_MS) await rm(p, { force: true });
      }
    } catch {
      /* no folder yet */
    }
  }
  void clearLeftovers();

  return {
    async status() {
      await learnLast();
      const count = await countBackups();
      return {
        settings,
        folder: folder(),
        running: !!running,
        reason,
        last,
        lastError,
        pendingAt,
        count,
        restorePending: existsSync(path.join(o.appDataDir, `${RESTORE_PENDING_DIR}.json`)),
        folderChosen: !!settings.folder,
      };
    },
    runNow,
    setSettings(patch) {
      const next = normaliseBackupSettings(patch, settings);
      if ((next.folder ?? "") !== (settings.folder ?? "")) {
        // A new folder has its own newest backup (or none): learn it again.
        known = false;
        last = null;
        lastBackupAt = 0;
        failed = { times: 0, at: 0 };
      }
      settings = next;
      writeBackupSettings(o.appDataDir, settings);
      if ((!settings.onLeaveGame || !settings.folder) && pendingTimer) {
        clearTimeout(pendingTimer);
        pendingTimer = null;
        pendingAt = null;
      }
      return settings;
    },
    list: () => listBackups(folder()),
    async checkFolder(f) {
      const target = f && f.trim() ? f.trim() : folder();
      const risk = await assessBackupFolder(target, { journals: o.getJournalDir(), appData: o.appDataDir }, o.diskProbe);
      return { ...risk, folder: target };
    },
    async restoreAppData(file) {
      const b = (await listBackups(folder())).find((x) => x.file === file);
      if (!b) throw new Error(`No backup named ${file}`);
      return { staged: await stageAppDataRestore(b.path, o.appDataDir) };
    },
    restoreJournals: (file, target, allowGameFolder) =>
      restoreJournals(folder(), file, target, { gameJournalDir: o.getJournalDir(), allowGameFolder }),
    async restoreMissingLogs(dryRun) {
      const target = o.getJournalDir();
      if (!target) throw new Error("The app has no journal folder yet: set it in Options first.");
      const complete = (await listBackups(folder())).filter(backupComplete);
      const own = ownOf(complete);
      const newest = own.at(-1) ?? complete.at(-1);
      // The journal folder the app reads is usually the game's own: missing files only, so it is allowed here.
      const logsOf = (b: BackupInfo, dry: boolean) =>
        restoreJournals(folder(), b.file, target, { gameJournalDir: target, allowGameFolder: true, dryRun: dry });
      // The logs from the backup that holds the most of them: after a reinstall the newest has only the few since. This
      // PC's own first; the others in the folder when those bring nothing back: a PC set up again has a new id.
      let source = fullestBackup(own);
      if (!source || !(await logsOf(source, true)).written) source = fullestBackup(complete);
      if (!newest || !source) throw new Error(`No complete backup in ${folder()} yet.`);
      const logs = await logsOf(source, dryRun);
      const appData = await stageMissingAppData(folder(), newest.file, o.appDataDir, { dryRun });
      return {
        written: logs.written + appData.written,
        skippedExisting: logs.skippedExisting + appData.skippedExisting,
        damaged: (logs.damaged ?? 0) + appData.damaged,
        target,
        logs: { written: logs.written, skippedExisting: logs.skippedExisting },
        appData,
        backup: source.file,
        created: source.manifest.created,
      };
    },
    onJournalLine(event) {
      lastJournalLineAt = now();
      if (event === "Shutdown" && settings.onLeaveGame && settings.folder) scheduleAfterShutdown();
    },
    tick,
    catchUp,
    isRunning: () => !!running,
    async whenIdle() {
      while (running) await running.then(() => undefined, () => undefined);
    },
    dispose() {
      clearInterval(timer);
      clearTimeout(startTimer);
      if (pendingTimer) clearTimeout(pendingTimer);
    },
  };
}
