/**
 * When backups run (src/server/backupService.ts): a minute after Shutdown, every N hours, after a
 * crash once the journal is quiet and the game is gone, and never two at once.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyPendingRestore, listBackups, RESTORE_PENDING_DIR } from "../src/server/backup.js";
import { AFTER_SHUTDOWN_MS, createBackupService, QUIET_MS, type BackupService } from "../src/server/backupService.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const f of cleanup.splice(0)) f();
});

function setup(opts: { gameRunning?: boolean | null; everyHours?: number } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "edexo-bsvc-"));
  const app = path.join(root, "app");
  const journals = path.join(root, "journals");
  const out = path.join(root, "backups");
  mkdirSync(app, { recursive: true });
  mkdirSync(journals, { recursive: true });
  writeFileSync(path.join(app, "edexo-foot-scanned.json"), "{}");
  writeFileSync(path.join(journals, "Journal.2026-09-29T100000.01.log"), "{}\n");
  writeFileSync(
    path.join(app, "edexo-backup-settings.json"),
    JSON.stringify({ folder: out, everyHours: opts.everyHours ?? 0, onLeaveGame: true, keep: 10 }),
  );
  let t = Date.UTC(2026, 8, 29, 10, 0, 0);
  const lines: string[] = [];
  const svc: BackupService = createBackupService({
    appDataDir: app,
    getJournalDir: () => journals,
    getCommander: () => "FALrenica",
    appVersion: "9.9.9",
    log: (l) => lines.push(l),
    isGameRunning: async () => (opts.gameRunning === undefined ? false : opts.gameRunning),
    now: () => t,
  });
  cleanup.push(() => {
    svc.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  return { svc, out, lines, journals, root, advance: (ms: number) => (t += ms), now: () => t };
}

async function settle(svc: BackupService) {
  for (let i = 0; i < 200 && (await svc.status()).running; i++) await new Promise((r) => setTimeout(r, 10));
}

describe("restore logs from backup (plan-1.4.6 §59)", () => {
  it("counts first, then writes only the journals missing from the folder the app reads, never replacing one", async () => {
    const { svc, journals } = setup();
    writeFileSync(path.join(journals, "Journal.2026-09-30T100000.01.log"), "kept\n");
    await svc.runNow("test");
    await settle(svc);
    rmSync(path.join(journals, "Journal.2026-09-29T100000.01.log")); // lost since
    writeFileSync(path.join(journals, "Journal.2026-09-30T100000.01.log"), "newer\n"); // changed since: stays
    const dry = await svc.restoreMissingLogs(true);
    expect(dry).toMatchObject({ written: 1, target: journals });
    expect(dry.backup).toMatch(/^EDExoCompare-backup-FALrenica-/);
    expect(existsSync(path.join(journals, "Journal.2026-09-29T100000.01.log"))).toBe(false);
    const r = await svc.restoreMissingLogs(false);
    expect(r.written).toBe(1);
    expect(readFileSync(path.join(journals, "Journal.2026-09-29T100000.01.log"), "utf8")).toBe("{}\n");
    expect(readFileSync(path.join(journals, "Journal.2026-09-30T100000.01.log"), "utf8")).toBe("newer\n");
    expect((await svc.restoreMissingLogs(true)).written).toBe(0);
  });

  it("brings back every missing file: the journal folder's all, EDEXO's own staged for the next start (owner 2026-12-10)", async () => {
    const { svc, journals, root } = setup();
    const app = path.join(root, "app");
    writeFileSync(path.join(journals, "NavRoute.json"), '{"Route":[]}');
    await svc.runNow("test");
    await settle(svc);
    rmSync(path.join(journals, "NavRoute.json"));
    rmSync(path.join(journals, "Journal.2026-09-29T100000.01.log"));
    rmSync(path.join(app, "edexo-foot-scanned.json"));
    const dry = await svc.restoreMissingLogs(true);
    expect(dry).toMatchObject({ written: 3, logs: { written: 2 }, appData: { written: 1 } });
    expect(existsSync(path.join(app, RESTORE_PENDING_DIR))).toBe(false);
    const r = await svc.restoreMissingLogs(false);
    expect(r).toMatchObject({ written: 3, logs: { written: 2 }, appData: { written: 1 } });
    expect(existsSync(path.join(journals, "Journal.2026-09-29T100000.01.log"))).toBe(true);
    expect(readFileSync(path.join(journals, "NavRoute.json"), "utf8")).toBe('{"Route":[]}');
    // EDEXO's file waits for the restart (the launcher's "Restart now" row), then comes back; nothing else moves.
    expect(existsSync(path.join(app, "edexo-foot-scanned.json"))).toBe(false);
    expect((await svc.status()).restorePending).toBe(true);
    applyPendingRestore(app);
    expect(readFileSync(path.join(app, "edexo-foot-scanned.json"), "utf8")).toBe("{}");
    expect((await svc.restoreMissingLogs(true)).written).toBe(0);
  });

  it("a missing file the app writes again before the restart keeps the app's copy (review 2026-12-11 B1)", async () => {
    const { svc, root } = setup();
    const app = path.join(root, "app");
    await svc.runNow("test");
    await settle(svc);
    rmSync(path.join(app, "edexo-foot-scanned.json"));
    expect((await svc.restoreMissingLogs(false)).appData.written).toBe(1);
    // The app writes its own copy between the click and the restart.
    writeFileSync(path.join(app, "edexo-foot-scanned.json"), '{"newer":true}');
    const log = applyPendingRestore(app);
    expect(readFileSync(path.join(app, "edexo-foot-scanned.json"), "utf8")).toBe('{"newer":true}');
    expect(log[0]).toMatch(/1 written by the app since the restore was asked kept as they are/);
    expect(existsSync(path.join(app, RESTORE_PENDING_DIR))).toBe(false);
  });

  it("a failed full restore's leftovers (no marker) are cleared, not applied by the missing-files button (B2)", async () => {
    const { svc, root } = setup();
    const app = path.join(root, "app");
    await svc.runNow("test");
    await settle(svc);
    // What a full restore that failed half way leaves: a staged copy of a live file, no marker.
    mkdirSync(path.join(app, RESTORE_PENDING_DIR), { recursive: true });
    writeFileSync(path.join(app, RESTORE_PENDING_DIR, "edexo-user-prefs.json"), '{"old":true}');
    writeFileSync(path.join(app, "edexo-user-prefs.json"), '{"live":true}');
    rmSync(path.join(app, "edexo-foot-scanned.json"));
    await svc.restoreMissingLogs(false);
    applyPendingRestore(app);
    expect(readFileSync(path.join(app, "edexo-user-prefs.json"), "utf8")).toBe('{"live":true}');
    expect(readFileSync(path.join(app, "edexo-foot-scanned.json"), "utf8")).toBe("{}");
  });

  it("after the journal folder was set up again, the logs come from the backup that still has the old ones", async () => {
    const { svc, journals, advance } = setup();
    const old = ["Journal.2026-09-27T100000.01.log", "Journal.2026-09-28T100000.01.log"];
    for (const n of old) writeFileSync(path.join(journals, n), "{}\n");
    const before = await svc.runNow("test");
    await settle(svc);
    // A new PC: the old logs are gone, the game writes new ones, and the backups go on.
    for (const n of [...old, "Journal.2026-09-29T100000.01.log"]) rmSync(path.join(journals, n));
    writeFileSync(path.join(journals, "Journal.2026-10-05T100000.01.log"), "{}\n");
    advance(3_600_000);
    await svc.runNow("test");
    await settle(svc);
    const r = await svc.restoreMissingLogs(false);
    expect(r).toMatchObject({ backup: before.file, logs: { written: 3 } });
    expect(old.every((n) => existsSync(path.join(journals, n)))).toBe(true);
  });

  it("in a folder shared with another PC, this PC's own backups come first, and the other's do not count as its last", async () => {
    const laptop = setup();
    const desk = setup();
    desk.svc.setSettings({ folder: laptop.out });
    const mine = await laptop.svc.runNow("test");
    for (const n of ["Journal.2026-09-20T100000.01.log", "Journal.2026-09-21T100000.01.log"]) writeFileSync(path.join(desk.journals, n), "{}\n");
    desk.advance(3_600_000);
    const theirs = await desk.svc.runNow("test");
    const lost = path.join(laptop.journals, "Journal.2026-09-29T100000.01.log");
    rmSync(lost);
    expect(await laptop.svc.restoreMissingLogs(false)).toMatchObject({ backup: mine.file, logs: { written: 1 } });
    expect(existsSync(lost)).toBe(true);
    // A start later: the newest in the folder is the other PC's, this one's last backup is its own.
    laptop.svc.setSettings({ folder: desk.out });
    laptop.svc.setSettings({ folder: laptop.out });
    expect((await laptop.svc.status()).last?.file).toBe(mine.file);
    // A PC set up again has a new id: the backups from before are still found.
    rmSync(path.join(laptop.root, "app", "edexo-backup-pc.json"));
    for (const n of readdirSync(laptop.journals)) rmSync(path.join(laptop.journals, n));
    expect(await laptop.svc.restoreMissingLogs(true)).toMatchObject({ backup: theirs.file, logs: { written: 3 } });
  });

  it("says so when there is no backup yet", async () => {
    const { svc } = setup();
    await expect(svc.restoreMissingLogs(true)).rejects.toThrow(/No complete backup/);
  });
});

describe("backup service", () => {
  it("backs up a minute after the game's Shutdown line, and says it is waiting", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { svc, out } = setup();
    svc.onJournalLine("Music");
    svc.onJournalLine("Shutdown");
    expect((await svc.status()).pendingAt).not.toBeNull();
    await vi.advanceTimersByTimeAsync(AFTER_SHUTDOWN_MS - 1000);
    expect(await listBackups(out)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    await settle(svc);
    const s = await svc.status();
    expect(s.last?.file).toMatch(/^EDExoCompare-backup-FALrenica-/);
    expect(s.pendingAt).toBeNull();
    expect(await listBackups(out)).toHaveLength(1);
  });

  it("does not wait for a Shutdown when leaving the game is switched off", async () => {
    const { svc } = setup();
    svc.setSettings({ onLeaveGame: false });
    svc.onJournalLine("Shutdown");
    expect((await svc.status()).pendingAt).toBeNull();
  });

  it("runs every N hours, counted from the newest backup", async () => {
    const { svc, out, advance } = setup({ everyHours: 6 });
    await svc.tick(); // nothing yet → due now
    await settle(svc);
    expect(await listBackups(out)).toHaveLength(1);
    advance(5 * 3_600_000);
    await svc.tick();
    await settle(svc);
    expect(await listBackups(out)).toHaveLength(1);
    advance(3_600_000 + 60_000);
    await svc.tick();
    await settle(svc);
    expect(await listBackups(out)).toHaveLength(2);
  });

  it("after a crash (no Shutdown), backs up once the journal is quiet and the game is gone", async () => {
    const running = setup({ gameRunning: true });
    running.svc.onJournalLine("FSDJump");
    running.advance(QUIET_MS + 1000);
    await running.svc.tick();
    expect(await listBackups(running.out)).toHaveLength(0); // still running: no backup

    const unknown = setup({ gameRunning: null });
    unknown.svc.onJournalLine("FSDJump");
    unknown.advance(QUIET_MS + 1000);
    await unknown.svc.tick();
    expect(await listBackups(unknown.out)).toHaveLength(0); // could not tell: no backup

    const gone = setup({ gameRunning: false });
    gone.svc.onJournalLine("FSDJump");
    gone.advance(QUIET_MS - 60_000);
    await gone.svc.tick();
    expect(await listBackups(gone.out)).toHaveLength(0); // not quiet long enough
    gone.advance(120_000);
    await gone.svc.tick();
    await settle(gone.svc);
    expect(await listBackups(gone.out)).toHaveLength(1);
    // Once backed up, the same quiet journal does not trigger again.
    gone.advance(QUIET_MS);
    await gone.svc.tick();
    await settle(gone.svc);
    expect(await listBackups(gone.out)).toHaveLength(1);
  });

  it("runs nothing on its own until a folder is chosen; Back up now still works", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { svc, out, advance } = setup({ everyHours: 6, gameRunning: false });
    svc.setSettings({ folder: null });
    expect((await svc.status()).folderChosen).toBe(false);
    svc.onJournalLine("Shutdown");
    expect((await svc.status()).pendingAt).toBeNull();
    await vi.advanceTimersByTimeAsync(AFTER_SHUTDOWN_MS * 2);
    vi.useRealTimers();
    advance(QUIET_MS + 7 * 3_600_000);
    await svc.tick(); // neither the timer nor the no-Shutdown fallback
    expect((await svc.status()).running).toBe(false);
    expect((await svc.status()).last).toBeNull();
    // Asked for, it runs — into the suggested folder (here: the one the settings file named before).
    svc.setSettings({ folder: out });
    await svc.runNow();
    expect((await svc.status()).last).not.toBeNull();
    svc.setSettings({ folder: null });
    // Chosen: the same Shutdown now schedules one.
    svc.setSettings({ folder: out });
    expect((await svc.status()).folderChosen).toBe(true);
    svc.onJournalLine("Shutdown");
    expect((await svc.status()).pendingAt).not.toBeNull();
  });

  it("on start, makes the backup missed while the app was closed — only with the game gone", async () => {
    // The journal was written after the newest backup, and nobody saw a Shutdown line.
    const gone = setup({ gameRunning: false });
    await gone.svc.catchUp();
    await settle(gone.svc);
    expect(await listBackups(gone.out)).toHaveLength(1);
    expect((await gone.svc.status()).last).not.toBeNull();
    // Nothing new since: the next start does nothing.
    const j = path.join(gone.journals, "Journal.2026-09-29T100000.01.log");
    // An hour before the backup, on the test's clock (the real one made this fail after 11:00 UTC).
    const past = new Date(gone.now() - 3_600_000);
    utimesSync(j, past, past);
    await gone.svc.catchUp();
    await settle(gone.svc);
    expect(await listBackups(gone.out)).toHaveLength(1);

    // The game is still running: its Shutdown line will come, so nothing now.
    const playing = setup({ gameRunning: true });
    await playing.svc.catchUp();
    expect(await listBackups(playing.out)).toHaveLength(0);
    // Could not tell: nothing.
    const unknown = setup({ gameRunning: null });
    await unknown.svc.catchUp();
    expect(await listBackups(unknown.out)).toHaveLength(0);
    // No folder chosen, or leaving the game switched off: nothing.
    const off = setup({ gameRunning: false });
    off.svc.setSettings({ onLeaveGame: false });
    await off.svc.catchUp();
    expect(await listBackups(off.out)).toHaveLength(0);
  });

  it("says a backup is running and resolves when it is done; clears a half-written one at start", async () => {
    const { svc, out, root, now } = setup();
    expect(svc.isRunning()).toBe(false);
    const job = svc.runNow();
    expect(svc.isRunning()).toBe(true);
    await svc.whenIdle();
    expect(svc.isRunning()).toBe(false);
    await job;
    // An exit mid-backup leaves a .partial; a new start of the service removes it.
    const partial = path.join(out, "EDExoCompare-backup-FALrenica-2026-09-29_1000.zip.partial");
    // One another PC is writing into the same folder now, and another program's download: neither is a leftover of ours.
    const written = path.join(out, "EDExoCompare-backup-FALrenica-2026-09-29_1100.zip.partial");
    const foreign = path.join(out, "photos.zip.partial");
    for (const p of [partial, written, foreign]) writeFileSync(p, "half");
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3_600_000);
    for (const p of [partial, foreign]) utimesSync(p, twoDaysAgo, twoDaysAgo);
    const again = createBackupService({
      appDataDir: path.join(root, "app"),
      getJournalDir: () => null,
      getCommander: () => null,
      appVersion: "9.9.9",
      log: () => {},
    });
    cleanup.push(() => again.dispose());
    await expect.poll(() => existsSync(partial)).toBe(false);
    expect([written, foreign].map((p) => existsSync(p))).toEqual([true, true]);
    // The one of today too, once it has stood still for some hours: after the next backup, without a start.
    const hoursAgo = new Date(now() - 4 * 3_600_000);
    utimesSync(written, hoursAgo, hoursAgo);
    await svc.runNow();
    await expect.poll(() => existsSync(written)).toBe(false);
    expect(existsSync(foreign)).toBe(true);
  });

  it("never runs two at once, and keeps a failure to show", async () => {
    const { svc } = setup();
    const a = svc.runNow();
    await expect(svc.runNow()).rejects.toThrow(/already running/);
    await a;
    svc.setSettings({ folder: path.join(tmpdir(), "edexo-bsvc-\0bad") });
    await expect(svc.runNow()).rejects.toThrow();
    const s = await svc.status();
    expect(s.lastError?.message).toBeTruthy();
    expect(s.running).toBe(false);
  });
});
