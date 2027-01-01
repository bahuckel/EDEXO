/**
 * Per-commander profiles (1.3.1, owner 2026-10-25; plan-25102026-commander-profiles): whose journal each
 * file is, the journal lists of one commander, the start's choice, and the move of the files from before 1.3.1.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chooseCommander, setActiveCommander } from "../src/server/activeCommander.js";
import { appDataExclusion, applyPendingRestore, backupFileName, stageAppDataRestore, stageMissingAppData } from "../src/server/backup.js";
import { ZipWriter } from "../src/server/backupZip.js";
import { listOldCopies } from "../src/server/oldCopies.js";
import { migrateIntoCommanderFolder, pickCommanderForRun, startAgainForFolder } from "../src/server/commanderMigration.js";
import { createCommanderWatch } from "../src/server/commanderWatch.js";
import { setHudBridge, type HudBridge } from "../src/server/hudBridge.js";
import {
  clearJournalHeads,
  filesOfCommander,
  gameCommander,
  isOtherCommandersJournal,
  journalOwners,
  listJournalCommanders,
} from "../src/server/journalCommanders.js";
import { listJournalFilesChronological } from "../src/server/journalWatcher.js";
import { commanderFolderName, PER_COMMANDER_ENTRIES, resolveCommanderDataDir, resolveFootScannedPath, resolveJournalPathsPath } from "../src/server/paths.js";

const dirs: string[] = [];
const tmp = (p: string) => {
  const d = mkdtempSync(path.join(tmpdir(), p));
  dirs.push(d);
  return d;
};
const line = (o: object) => JSON.stringify(o) + "\r\n";
const header = (part = 1) => line({ timestamp: "2026-10-01T00:00:00Z", event: "Fileheader", part, gameversion: "4.4" });
const cmdr = (fid: string, name: string) =>
  line({ timestamp: "2026-10-01T00:00:01Z", event: "Commander", FID: fid, Name: name }) +
  line({ timestamp: "2026-10-01T00:00:02Z", event: "LoadGame", FID: fid, Commander: name });
const shutdown = line({ timestamp: "2026-10-01T01:00:00Z", event: "Shutdown" });

/** A journal folder: A, an empty main-menu session, B, B's part 2, A again (still running). */
function journals(): { dir: string; files: string[] } {
  const dir = tmp("edexo-cmdrs-j-");
  const write = (stamp: string, text: string) => {
    const f = path.join(dir, `Journal.2026-10-0${stamp}.01.log`);
    writeFileSync(f, text);
    return f;
  };
  const files = [
    write("1T100000", header() + cmdr("F111", "Alpha") + shutdown),
    write("2T100000", header() + shutdown),
    write("3T100000", header() + cmdr("F222", "Bravo") + line({ timestamp: "x", event: "Continued", Part: 2 })),
    write("3T120000", header(2) + line({ timestamp: "x", event: "FSDJump", StarSystem: "Sol" })),
    write("4T100000", header() + cmdr("F111", "Alpha") + line({ timestamp: "x", event: "Music" })),
  ];
  return { dir, files };
}

beforeEach(() => clearJournalHeads());
afterEach(() => {
  setActiveCommander(null);
  setHudBridge(null);
  delete process.env.EDEXO_COMMANDER;
  delete process.env.EDEXO_USER_DATA_DIR;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("whose journal a file is", () => {
  it("its own commander; a later part the file before it's; an empty session nobody's", () => {
    const { files } = journals();
    expect(journalOwners(files).map((o) => o?.fid ?? null)).toEqual(["F111", null, "F222", "F222", "F111"]);
  });

  it("lists every commander, the one who played last first", () => {
    const { files } = journals();
    expect(listJournalCommanders(files)).toEqual([
      { fid: "F111", name: "Alpha", files: 2, lastFile: files[4] },
      { fid: "F222", name: "Bravo", files: 2, lastFile: files[3] },
    ]);
  });

  it("knows who the game is playing until the session shuts down", () => {
    const { files } = journals();
    expect(gameCommander(files)).toEqual({ fid: "F111", name: "Alpha" });
    writeFileSync(files[4]!, readFileSync(files[4]!, "utf8") + shutdown);
    expect(gameCommander(files)).toBeNull();
  });

  it("one commander's files keep the sessions that name nobody", () => {
    const { files } = journals();
    expect(filesOfCommander(files, "F222")).toEqual([files[1], files[2], files[3]]);
  });

  it("reads a journal another tool rewrote with spaces round the colons", () => {
    const dir = tmp("edexo-cmdrs-spaced-");
    const f = path.join(dir, "Journal.2026-10-06T100000.01.log");
    writeFileSync(f, '{ "event": "Fileheader", "part": 1 }\r\n{ "event": "Commander", "FID": "F333", "Name": "Charlie" }\r\n');
    expect(journalOwners([f])).toEqual([{ fid: "F333", name: "Charlie" }]);
    writeFileSync(f, readFileSync(f, "utf8") + '{ "event": "Shutdown" }\r\n');
    expect(gameCommander([f])).toBeNull();
  });

  it("spots another commander's session the live tail is following", () => {
    const dir = tmp("edexo-cmdrs-live-");
    const f = path.join(dir, "Journal.2026-10-05T100000.01.log");
    writeFileSync(f, header());
    expect(isOtherCommandersJournal(f, "F111")).toBe(false);
    writeFileSync(f, header() + cmdr("F222", "Bravo"));
    expect(isOtherCommandersJournal(f, "F111")).toBe(true);
    expect(isOtherCommandersJournal(f, "F222")).toBe(false);
  });
});

describe("one commander's journal list", () => {
  it("lists only the active commander's logs (and the empty sessions), in order", async () => {
    const { dir, files } = journals();
    setActiveCommander({ fid: "F111", name: "Alpha" });
    expect(await listJournalFilesChronological(dir)).toEqual([files[0], files[1], files[4]].map((f) => path.resolve(f!)));
    expect(await listJournalFilesChronological(dir, { minFileStartUtcMs: null, allCommanders: true })).toHaveLength(5);
    setActiveCommander(null);
    expect(await listJournalFilesChronological(dir)).toHaveLength(5);
  });
});

describe("the commander a start picks", () => {
  it("EDEXO_COMMANDER by FID or name, else the newest journal's", () => {
    const { files } = journals();
    expect(chooseCommander(files, undefined)?.fid).toBe("F111");
    expect(chooseCommander(files, "F222")?.fid).toBe("F222");
    expect(chooseCommander(files, "bravo")?.fid).toBe("F222");
    expect(chooseCommander(files, "nobody")?.fid).toBe("F111");
    expect(chooseCommander([], undefined)).toBeNull();
  });

  it("makes it active, and its files go into its own folder", async () => {
    const { dir } = journals();
    const appData = tmp("edexo-cmdrs-ud-");
    process.env.EDEXO_USER_DATA_DIR = appData;
    process.env.EDEXO_COMMANDER = "F222";
    writeFileSync(path.join(appData, "edexo-foot-scanned.json"), "{}");
    const c = await pickCommanderForRun(dir);
    expect(c?.name).toBe("Bravo");
    expect(resolveCommanderDataDir()).toBe(path.join(appData, "commanders", "F222"));
    expect(resolveFootScannedPath()).toBe(path.join(appData, "commanders", "F222", "edexo-foot-scanned.json"));
    expect(existsSync(resolveFootScannedPath())).toBe(true);
    expect(existsSync(path.join(appData, "edexo-foot-scanned.json"))).toBe(false);
  });
});

describe("another journal folder", () => {
  const bridge = () => {
    const switchCommander = vi.fn(() => ({ ok: true }));
    setHudBridge({ switchCommander } as unknown as HudBridge);
    return switchCommander;
  };
  const one = (fid: string, name: string) => {
    const dir = tmp("edexo-cmdrs-one-");
    writeFileSync(path.join(dir, "Journal.2026-10-05T100000.01.log"), header() + cmdr(fid, name));
    return dir;
  };
  beforeEach(() => void (process.env.EDEXO_USER_DATA_DIR = tmp("edexo-cmdrs-ud-")));
  const saved = () => (existsSync(resolveJournalPathsPath()) ? readFileSync(resolveJournalPathsPath(), "utf8") : "");

  it("is read by this run while it has this commander's journals, or nobody's", async () => {
    const switched = bridge();
    setActiveCommander({ fid: "F222", name: "Bravo" });
    expect(await startAgainForFolder(journals().dir)).toBeNull();
    expect(await startAgainForFolder(tmp("edexo-cmdrs-none-"))).toBeNull();
    expect(switched).not.toHaveBeenCalled();
  });

  it("starts the server again when it is another commander's, on that folder", async () => {
    const switched = bridge();
    setActiveCommander({ fid: "F222", name: "Bravo" });
    const dir = one("F333", "Charlie");
    expect(await startAgainForFolder(dir)).toEqual({ ok: true, commander: { fid: "F333", name: "Charlie" } });
    expect(switched).toHaveBeenCalledWith({ fid: "F333" });
    expect(JSON.parse(saved()).journalDir).toBe(path.normalize(dir));
  });

  it("starts it again for the one who played last when this run was for nobody", async () => {
    const switched = bridge();
    expect((await startAgainForFolder(journals().dir))?.commander?.name).toBe("Alpha");
    expect(switched).toHaveBeenCalledWith({ fid: "F111" });
  });

  it("says so where nothing can start it again, and mixes nobody", async () => {
    setActiveCommander({ fid: "F222", name: "Bravo" });
    const r = await startAgainForFolder(one("F333", "Charlie"));
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("Charlie") });
    expect(saved()).not.toBe("");
    // Nobody yet: one commander's folder is read as it is, two commanders' is not.
    setActiveCommander(null);
    expect(await startAgainForFolder(one("F333", "Charlie"))).toBeNull();
    expect((await startAgainForFolder(journals().dir))?.ok).toBe(false);
  });

  it("tells once when journals begin to name somebody in a run for nobody", async () => {
    const dir = tmp("edexo-cmdrs-later-");
    const first = vi.fn();
    const watch = createCommanderWatch({ getJournalDir: () => dir, onChange: () => {}, onFirstCommander: first });
    try {
      await watch.refresh();
      expect(first).not.toHaveBeenCalled();
      writeFileSync(path.join(dir, "Journal.2026-10-05T100000.01.log"), header() + cmdr("F333", "Charlie"));
      await watch.refresh();
      await watch.refresh();
      expect(first.mock.calls).toEqual([[{ fid: "F333", name: "Charlie" }]]);
    } finally {
      watch.stop();
    }
  });
});

describe("moving the files from before 1.3.1", () => {
  it("moves the per-commander files and folders, and leaves the shared ones", () => {
    const appData = tmp("edexo-cmdrs-mig-");
    writeFileSync(path.join(appData, "edexo-notices.json"), "n");
    writeFileSync(path.join(appData, "edexo-compare-user-settings.json"), "s");
    mkdirSync(path.join(appData, "colonize"));
    writeFileSync(path.join(appData, "colonize", "edexo-colonize-state.json"), "c");
    expect(migrateIntoCommanderFolder(appData, "F111").sort()).toEqual(["colonize", "edexo-notices.json"]);
    const into = path.join(appData, "commanders", "F111");
    expect(readFileSync(path.join(into, "colonize", "edexo-colonize-state.json"), "utf8")).toBe("c");
    expect(existsSync(path.join(appData, "edexo-compare-user-settings.json"))).toBe(true);
    expect(migrateIntoCommanderFolder(appData, "F111")).toEqual([]);
  });

  it("a file that could not be moved goes to that commander at the next start, whoever plays then", () => {
    const appData = tmp("edexo-cmdrs-locked-");
    const into = path.join(appData, "commanders", "F111");
    writeFileSync(path.join(appData, "edexo-notices.json"), "all of them");
    mkdirSync(path.join(appData, "commanders"));
    writeFileSync(into, "in the way");
    expect(migrateIntoCommanderFolder(appData, "F111")).toEqual([]);
    rmSync(into);
    mkdirSync(into);
    writeFileSync(path.join(into, "edexo-notices.json"), "the few since");
    expect(migrateIntoCommanderFolder(appData, "F222")).toEqual(["edexo-notices.json"]);
    expect(readFileSync(path.join(into, "edexo-notices.json"), "utf8")).toBe("all of them");
    expect(existsSync(path.join(appData, "commanders", "F222", "edexo-notices.json"))).toBe(false);
  });

  it("an FID never reaches outside the commanders folder", () => {
    expect(commanderFolderName("../../x")).toBe("______x");
    expect(commanderFolderName("F7654321")).toBe("F7654321");
  });
});

describe("a start that cannot see the journals, and restored backups", () => {
  const mark = (id: string, system: string) => ({ id, system, systemAddress: null, body: null, bodyKey: null, tags: [], note: "" });
  const list = (...items: object[]) => JSON.stringify({ formatVersion: 1, items });
  /** The app data folder with these files, and what a start with that journal folder does to it. */
  function pc(files: Record<string, string>) {
    const appData = tmp("edexo-cmdrs-pc-");
    process.env.EDEXO_USER_DATA_DIR = appData;
    const write = (rel: string, text: string) => {
      mkdirSync(path.dirname(path.join(appData, rel)), { recursive: true });
      writeFileSync(path.join(appData, rel), text);
    };
    for (const [rel, text] of Object.entries(files)) write(rel, text);
    const read = (rel: string) => readFileSync(path.join(appData, rel), "utf8");
    const start = (journalDir: string, commander = "") => {
      process.env.EDEXO_COMMANDER = commander;
      clearJournalHeads();
      applyPendingRestore(appData);
      return pickCommanderForRun(journalDir);
    };
    const aside = () => readdirSync(appData).filter((n) => n.startsWith("no-commander-"));
    return { appData, write, read, start, aside };
  }
  async function backup(commander: string | null, files: Record<string, string>) {
    const folder = tmp("edexo-cmdrs-b-");
    const when = new Date("2026-10-20T12:00:00Z");
    const file = backupFileName(commander, when);
    const z = new ZipWriter(path.join(folder, file));
    for (const [rel, text] of Object.entries(files)) await z.addBuffer(`app-data/${rel}`, text, when);
    await z.addBuffer("manifest.json", JSON.stringify({ format: "edexo-backup/1", created: when.toISOString(), commander, kind: "full", chain: file, previous: null, errors: [] }), when);
    await z.finish();
    return { folder, file, zip: path.join(folder, file) };
  }

  it("the commander's files are theirs again once the journals are back, with the bookmarks made meanwhile", async () => {
    const p = pc({
      "commanders/F111/edexo-bookmarks.json": list(mark("a", "Alpha Test"), mark("b", "Beta Test")),
      "commanders/F111/edexo-notices.json": "all of them",
      "commanders/F111/colonize/edexo-colonize-state.json": "my sites",
      "commanders/F111/.edexo-cache/merge": "big",
    });
    expect(await p.start(path.join(p.appData, "drive-not-there"))).toBeNull();
    expect(resolveCommanderDataDir()).toBe(p.appData);
    p.write("edexo-bookmarks.json", list(mark("c", "Gamma Test"), mark("d", "beta test")));
    p.write("edexo-notices.json", "one");
    p.write("colonize/edexo-colonize-state.json", "empty");
    p.write(".edexo-cache/merge", "small");
    expect((await p.start(journals().dir))?.fid).toBe("F111");
    const marks = JSON.parse(p.read("commanders/F111/edexo-bookmarks.json")) as { items: { id: string }[] };
    expect(marks.items.map((b) => b.id)).toEqual(["a", "b", "c"]);
    expect(p.read("commanders/F111/edexo-notices.json")).toBe("all of them");
    expect(p.read("commanders/F111/colonize/edexo-colonize-state.json")).toBe("my sites");
    expect(p.read("commanders/F111/.edexo-cache/merge")).toBe("big");
    // What was written meanwhile is kept, and "Old copies" does not offer it for removal.
    const [aside] = p.aside();
    expect(readdirSync(path.join(p.appData, aside!)).sort()).toEqual(["colonize", "edexo-bookmarks.json", "edexo-notices.json"]);
    expect(p.read(`${aside}/edexo-notices.json`)).toBe("one");
    expect(listOldCopies(p.appData).files).toEqual([]);
    expect(existsSync(path.join(p.appData, "edexo-notices.json"))).toBe(false);
  });

  it("a whole restore of a backup from before the commander folders wins, also when the journals come back later", async () => {
    for (const away of [false, true]) {
      const p = pc({ "commanders/F111/edexo-bookmarks.json": "mine", "commanders/F111/edexo-notices.json": "mine too" });
      await stageAppDataRestore((await backup("Alpha", { "edexo-bookmarks.json": "restored" })).zip, p.appData);
      if (away) {
        await p.start(path.join(p.appData, "drive-not-there"));
        p.write("edexo-notices.json", "one");
      }
      await p.start(journals().dir);
      expect(p.read("commanders/F111/edexo-bookmarks.json")).toBe("restored");
      expect(p.read("commanders/F111/edexo-notices.json")).toBe("mine too");
      const bak = readdirSync(path.join(p.appData, "commanders", "F111")).filter((n) => n.includes(".bak-"));
      expect(bak.map((n) => p.read(`commanders/F111/${n}`))).toEqual(["mine"]);
      // Only once: a later start without journals is one like any other.
      p.write("edexo-bookmarks.json", "meanwhile");
      await p.start(journals().dir);
      expect(p.read("commanders/F111/edexo-bookmarks.json")).toBe("restored");
    }
  });

  it("a backup that has the commander's folder restores that one, not what a run without a commander had beside it", async () => {
    const p = pc({ "commanders/F111/edexo-notices.json": "newer" });
    const b = await backup(null, { "commanders/F111/edexo-notices.json": "restored", "edexo-notices.json": "one" });
    await stageAppDataRestore(b.zip, p.appData);
    await p.start(journals().dir);
    expect(p.read("commanders/F111/edexo-notices.json")).toBe("restored");
  });

  it("with two commanders, nothing of one goes to the other", async () => {
    const p = pc({ "commanders/F111/edexo-bookmarks.json": "Alpha's", "commanders/F222/edexo-notices.json": "Bravo's" });
    // Alpha's old backup, put back while Bravo is the one picked.
    await stageAppDataRestore((await backup("Alpha", { "edexo-bookmarks.json": "Alpha's old", "edexo-notices.json": "Alpha's old" })).zip, p.appData);
    expect((await p.start(journals().dir, "F222"))?.name).toBe("Bravo");
    expect(p.read("commanders/F111/edexo-bookmarks.json")).toBe("Alpha's old");
    expect(p.read("commanders/F111/edexo-notices.json")).toBe("Alpha's old");
    expect(p.read("commanders/F222/edexo-notices.json")).toBe("Bravo's");
    // Written by nobody while only Alpha has such a file: not Bravo's either.
    p.write("edexo-bookmarks.json", list(mark("c", "Gamma Test")));
    await p.start(journals().dir, "F222");
    expect(existsSync(path.join(p.appData, "commanders", "F222", "edexo-bookmarks.json"))).toBe(false);
    expect(p.read("commanders/F111/edexo-bookmarks.json")).toBe("Alpha's old");
    expect(p.read(`${p.aside()[0]}/edexo-bookmarks.json`)).toContain("Gamma Test");
  });

  it("Restore logs from backup leaves the commander's own files alone, and still brings back what they lack", async () => {
    const p = pc({ "commanders/F111/edexo-bookmarks.json": "mine" });
    const b = await backup("Alpha", { "edexo-bookmarks.json": "old", "edexo-notices.json": "old", "edexo-boxels.json": "old" });
    expect(await stageMissingAppData(b.folder, b.file, p.appData)).toEqual({ written: 2, skippedExisting: 1, damaged: 0 });
    // Their own again before the restart.
    p.write("commanders/F111/edexo-boxels.json", "mine");
    await p.start(journals().dir);
    expect(["edexo-bookmarks.json", "edexo-notices.json", "edexo-boxels.json"].map((n) => p.read(`commanders/F111/${n}`))).toEqual(["mine", "old", "mine"]);
    expect(p.aside()).toEqual([]);
  });
});

describe("the list of a commander's files", () => {
  it("names every file the server keeps in the commander's folder", () => {
    const src = path.join(import.meta.dirname, "..", "src", "server");
    const code = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".ts"))
      .map((f) => readFileSync(path.join(src, f), "utf8"));
    const named = code.flatMap((text) =>
      [...text.matchAll(/resolveCommanderDataDir\(\), ("[^"]+"|[A-Z_]+)\)/g)].map(([, arg]) =>
        arg!.startsWith('"') ? arg!.slice(1, -1) : (new RegExp(`const ${arg} = "([^"]+)"`).exec(text)?.[1] ?? `${arg} (not found)`),
      ),
    );
    expect(named.length).toBeGreaterThan(20);
    expect(named.filter((n) => !(PER_COMMANDER_ENTRIES as readonly string[]).includes(n))).toEqual([]);
  });
});

describe("backups of a commander's folder", () => {
  it("judge its files by the same names as the app data folder's", () => {
    const s = { includeKeys: false, includeBioBodies: false };
    expect(appDataExclusion("commanders/F111/.edexo-cache/journal-merge.meta.json", s)).toMatch(/cache/);
    expect(appDataExclusion("commanders/F111/edexo-compare-edsm-key.json", s)).toMatch(/key/);
    expect(appDataExclusion("commanders/F111/colonize/spansh-debug-last.json", s)).toMatch(/cache/);
    expect(appDataExclusion("commanders/F111/edexo-foot-scanned.json", s)).toBeNull();
    expect(appDataExclusion("no-commander-2026-10-25T12-00-00-000Z/edexo-bookmarks.json", s)).toBeNull();
    expect(appDataExclusion("no-commander-2026-10-25T12-00-00-000Z/colonize/spansh-debug-last.json", s)).toMatch(/cache/);
  });
});
