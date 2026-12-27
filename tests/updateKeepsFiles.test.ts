/**
 * What the user keeps in the program folder outlives an update (electron/updater.cjs): the folder moved aside is deleted
 * at the next start, and their files are carried into the new one first. With the list a release ships
 * (scripts/programFiles.mjs) every other file is theirs; an older release has none and is judged by known names.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const updater = require("../electron/updater.cjs") as {
  removeOldCopy: (form: string, env?: Record<string, string>, execPath?: string) => void;
  usersFiles: (folder: string) => string[];
  FILE_LIST: string;
  MOVED_MARK: string;
};
const { PROGRAM_FILES, writeProgramFiles } = (await import(new URL("../scripts/programFiles.mjs", import.meta.url).href)) as {
  PROGRAM_FILES: string;
  writeProgramFiles: (dir: string) => number;
};

let dir = "";
let program = "";
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-update-keeps-"));
  program = path.join(dir, "EDEXO");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function put(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
}
const read = (rel: string, root = program) => readFileSync(path.join(root, rel), "utf8");
const SHIPPED = { "EDExoCompare.exe": "exe", "ffmpeg.dll": "dll", "LICENSE.txt": "l", "locales/en-US.pak": "p", "resources/app.asar": "a", "resources/data/list.json": "[]" };
const clean = () => updater.removeOldCopy("zip", {}, path.join(program, "EDExoCompare.exe"));

/** The folder an update left aside, with `theirs` in it, beside the new version. */
function updated(theirs: Record<string, string>, o: { listed: boolean; now?: Record<string, string> }): void {
  put(program + ".old", { ...SHIPPED, ...(o.listed ? { "gone-since.txt": "shipped once" } : {}) });
  if (o.listed) writeProgramFiles(program + ".old");
  put(program + ".old", { ...theirs, [updater.MOVED_MARK]: "moved" });
  put(program, { ...SHIPPED, "EDExoCompare.exe": "new exe", ...o.now });
}

describe("an update and the user's own files", () => {
  const theirs = { "notes.txt": "routes", "Screenshots/2026/a.png": "png", "backups/EDExoCompare-backup-X-2026-01-01_1000.zip": "zip" };

  it("the updater and the build name the same list", () => {
    expect(updater.FILE_LIST).toBe(PROGRAM_FILES);
  });

  it("brings them along by the release's own list, and drops what that release shipped", () => {
    updated({ ...theirs, "resources/data/mine.json": "{}", "edexo-compare-startup-error.log": "EDEXO's own" }, { listed: true });
    clean();
    expect(existsSync(program + ".old")).toBe(false);
    for (const [rel, text] of Object.entries(theirs)) expect(read(rel)).toBe(text);
    expect(read("resources/data/mine.json")).toBe("{}");
    expect(read("EDExoCompare.exe")).toBe("new exe");
    expect(["gone-since.txt", "edexo-compare-startup-error.log", updater.MOVED_MARK].map((f) => existsSync(path.join(program, f)))).toEqual([false, false, false]);
  });

  it("does so for a release without a list too, by the names every release has", () => {
    updated({ ...theirs, "libEGL.dll": "an older Electron's", "README.txt": "the zip's" }, { listed: false });
    expect(updater.usersFiles(program + ".old").sort()).toEqual(Object.keys(theirs).sort());
    clean();
    expect(existsSync(program + ".old")).toBe(false);
    for (const [rel, text] of Object.entries(theirs)) expect(read(rel)).toBe(text);
    expect(existsSync(path.join(program, "libEGL.dll"))).toBe(false);
  });

  it("never writes over a file of the new version, and leaves one that is there already", () => {
    updated({ "notes.txt": "mine", "same.txt": "same" }, { listed: true, now: { "notes.txt": "the new version's", "same.txt": "same" } });
    clean();
    expect([read("notes.txt"), read("notes.txt.old"), read("same.txt")]).toEqual(["the new version's", "mine", "same"]);
    expect(existsSync(path.join(program, "same.txt.old"))).toBe(false);
  });

  it("keeps the old folder when one of them cannot be moved", () => {
    updated({ "Screenshots/a.png": "png" }, { listed: true, now: { Screenshots: "a file where the folder should go" } });
    clean();
    expect(read("Screenshots/a.png", program + ".old")).toBe("png");
  });

  it("an AppImage's update leaves no copy: a file of that name is the user's", () => {
    put(dir, { "EDEXO.AppImage": "new", "EDEXO.AppImage.old": "theirs" });
    updater.removeOldCopy("appimage", { APPIMAGE: path.join(dir, "EDEXO.AppImage") });
    expect(read("EDEXO.AppImage.old", dir)).toBe("theirs");
  });
});
