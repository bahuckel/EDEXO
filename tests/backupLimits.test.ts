/**
 * More files than a zip holds: known before anything is written, and not tried again every few minutes. A folder of
 * 67,000 recordings made every backup fail at its very end, five minutes apart, for as long as EDEXO ran.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BACKUP_SETTINGS, listBackups, runBackup } from "../src/server/backup.js";
import { createBackupService, RETRY_MS } from "../src/server/backupService.js";
import { ZipWriter } from "../src/server/backupZip.js";

vi.mock("../src/server/backupZip.js", async (original) => ({ ...(await original<object>()), MAX_ENTRIES: 20 }));

let root: string;
const at = (...p: string[]) => path.join(root, ...p);
const fill = (dir: string, n: number) => {
  mkdirSync(at("app", dir), { recursive: true });
  for (let i = 0; i < n; i++) writeFileSync(at("app", dir, `r${i}.json`), "{}");
};
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "edexo-blim-"));
  mkdirSync(at("journals"));
  writeFileSync(at("journals", "Journal.2026-09-29T100000.01.log"), "{}\n");
  fill("notes", 3);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));
const src = () => ({ appDataDir: at("app"), journalDir: at("journals"), commander: "T", appVersion: "0" });

describe("more files than a zip holds", () => {
  it("is said before anything is written, with the folder that has them", async () => {
    fill("recordings", 9);
    const settings = { ...DEFAULT_BACKUP_SETTINGS, folder: at("out") };
    await expect(runBackup(src(), settings)).rejects.toThrow("13 files are more than one backup holds (20); 9 of them are in recordings.");
    expect(readdirSync(at("out"))).toEqual([]);
    rmSync(at("app", "recordings"), { recursive: true });
    expect((await runBackup(src(), settings)).errors).toEqual([]);
  });

  it("does not count what the cockpit HUD's DLL recorded, and keeps its settings", async () => {
    fill("hud-dll/recordings", 30);
    writeFileSync(at("app", "hud-dll", "edexo_hud.ini"), "overlay = 1\r\n");
    writeFileSync(at("app", "hud-dll", "edexo_hud.log"), "a line");
    await runBackup(src(), { ...DEFAULT_BACKUP_SETTINGS, folder: at("out") });
    const [b] = await listBackups(at("out"));
    expect(b!.manifest.appData.files.map((f) => f.path).filter((f) => f.startsWith("hud-dll"))).toEqual(["hud-dll/edexo_hud.ini"]);
  });

  it("the archive itself gives up at its limit, not at every file after it", async () => {
    const w = new ZipWriter(at("full.zip"));
    (w as unknown as { entries: { length: number } }).entries.length = 0xffff;
    await expect(w.addBuffer("one-more.txt", "x")).rejects.toThrow(/too many for one zip/);
    expect(w.failed?.message).toMatch(/too many/);
    await w.abort();
  });
});

describe("a timed backup that failed", () => {
  it("is tried again after an hour, then two, and at once in another folder or when asked for", async () => {
    writeFileSync(at("app", "edexo-backup-settings.json"), JSON.stringify({ folder: at("out"), everyHours: 6, onLeaveGame: true }));
    fill("recordings", 9);
    let t = Date.UTC(2026, 8, 29, 10);
    const lines: string[] = [];
    const svc = createBackupService({ ...src(), getJournalDir: () => at("journals"), getCommander: () => "T", log: (l) => lines.push(l), isGameRunning: async () => false, now: () => t });
    const minutes = async (n: number) => {
      for (let i = 0; i < n; i += 5) {
        await svc.tick();
        t += 5 * 60_000;
      }
    };
    try {
      await minutes(60);
      expect(lines).toHaveLength(1);
      expect((await svc.status()).lastError?.message).toMatch(/9 of them are in recordings/);
      await minutes(60);
      expect(lines).toHaveLength(2);
      await minutes(60);
      expect(lines).toHaveLength(2);
      await minutes(5);
      expect(lines).toHaveLength(3);
      await expect(svc.runNow()).rejects.toThrow();
      expect(lines).toHaveLength(4);
      svc.setSettings({ folder: at("other") });
      await svc.tick();
      expect(lines).toHaveLength(5);
      // Mended: the next try saves, and the hours count from there again.
      rmSync(at("app", "recordings"), { recursive: true });
      t += RETRY_MS;
      await svc.tick();
      expect(await svc.status()).toMatchObject({ lastError: null, count: 1 });
      await minutes(60);
      expect(lines).toHaveLength(6);
      t += 6 * 3_600_000;
      await svc.tick();
      expect((await svc.status()).count).toBe(2);
    } finally {
      svc.dispose();
    }
  });
});
