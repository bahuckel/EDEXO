/**
 * The self-update swap (electron/update-apply.ps1 via electron/updater.cjs), run for real on fake
 * programs in a temp folder: it waits for the app's process to end, puts the new exe or the new
 * folder in place, keeps the old one as `.old`, and puts the old one back when the new one is bad.
 * Windows only — the swap is PowerShell; the AppImage path is a rename in updater.cjs.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const updater = require("../electron/updater.cjs") as {
  selfUpdateForm: (o: { isPackaged: boolean; platform?: string; env?: Record<string, string>; execPath?: string }) => string | null;
  removeOldCopy: (form: string, env?: Record<string, string>, execPath?: string) => void;
  installOnQuit: (
    staged: { form: string; file: string; version: string; sha256?: string },
    o: { form: string; scriptPath: string; logPath: string; pids: number[]; env?: Record<string, string>; execPath?: string; start?: boolean },
  ) => { how: string; execPath?: string; refused?: string };
  sha256File: (file: string) => string;
  MOVED_MARK: string;
};
const SCRIPT = path.resolve(__dirname, "..", "electron", "update-apply.ps1");
const win = process.platform === "win32";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-apply-"));
});
// The swap's PowerShell may still be closing in there. Tried again by hand: Node 24's rmSync gives up at once on a file in
// use, whatever its maxRetries says.
afterEach(() =>
  waitFor(() => {
    try {
      rmSync(dir, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  }),
);

/** Stand-in for the app: a process that is still running when the swap starts, and then ends. */
function fakeApp(ms: number) {
  return spawn(process.execPath, ["-e", `setTimeout(() => {}, ${ms})`], { stdio: "ignore", windowsHide: true });
}
async function waitFor(check: () => boolean, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`timed out; the update log: ${logOf().trim() || "empty"}`);
}
/** The program folder zipped as the release zip holds it (one folder inside), with .NET's ZipFile. */
function zipFolder(src: string, zip: string) {
  const r = spawnSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${src}', '${zip}', 'Optimal', $true)`,
  ], { windowsHide: true });
  if (r.status !== 0) throw new Error(`zipping failed: ${String(r.stderr)}`);
}
const logOf = () => (existsSync(path.join(dir, "update.log")) ? readFileSync(path.join(dir, "update.log"), "utf8") : "");

describe("which copies can update themselves", () => {
  it("packaged portable, packaged folder, AppImage; not a source run", () => {
    expect(updater.selfUpdateForm({ isPackaged: false, platform: "win32", env: { PORTABLE_EXECUTABLE_FILE: "x" } })).toBeNull();
    expect(updater.selfUpdateForm({ isPackaged: true, platform: "win32", env: { PORTABLE_EXECUTABLE_FILE: "C:\\a\\EDExoCompare.exe" } })).toBe("portable");
    expect(updater.selfUpdateForm({ isPackaged: true, platform: "win32", env: {}, execPath: "D:\\Games\\ED Exo Compare 1.2.9\\EDExoCompare.exe" })).toBe("zip");
    expect(updater.selfUpdateForm({ isPackaged: true, platform: "win32", env: {}, execPath: "C:\\x\\electron.exe" })).toBeNull();
    // 1.3.0 knows the name a later release may give the exe.
    expect(updater.selfUpdateForm({ isPackaged: true, platform: "win32", env: {}, execPath: "D:\\Games\\EDEXO 1.4.0\\EDEXO.exe" })).toBe("zip");
    expect(updater.selfUpdateForm({ isPackaged: true, platform: "linux", env: { APPIMAGE: "/home/a/EDExo.AppImage" } })).toBe("appimage");
    expect(updater.selfUpdateForm({ isPackaged: true, platform: "darwin", env: {} })).toBeNull();
  });
});

/*
  The real swap starts PowerShell the way the app does on quit, without a window (updater.cjs). In every test pass
  (owner, 2026-12-23): a window that flashes up during one means that the start shows it again.
*/
describe.runIf(win)("the swap on Windows", () => {
  it("its log keeps every line while something reads it", async () => {
    const log = path.join(dir, "update.log");
    const say = /^function Say[\s\S]*?^}/m.exec(readFileSync(SCRIPT, "utf8"))![0];
    const script = path.join(dir, "say.ps1");
    writeFileSync(script, `$Log = "${log}"\n${say}\nforeach ($i in 1..100) { Say "line $i" }\n`);
    const p = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script], { stdio: "ignore", windowsHide: true });
    let done = false;
    p.once("exit", () => (done = true));
    while (!done) {
      for (let i = 0; i < 20; i++) logOf();
      await new Promise((r) => setImmediate(r));
    }
    expect(logOf().match(/line \d+/g)).toHaveLength(100);
  }, 30_000);

  it("portable: waits for the app, replaces the exe, keeps the old one as .old, and the next start removes it", async () => {
    const target = path.join(dir, "EDExoCompare.exe");
    const staged = path.join(dir, "staged.exe");
    writeFileSync(target, "old exe");
    writeFileSync(staged, "new exe");
    const app = fakeApp(1500);
    updater.installOnQuit(
      { form: "portable", file: staged, version: "9.9.9", sha256: updater.sha256File(staged) },
      { form: "portable", scriptPath: SCRIPT, logPath: path.join(dir, "update.log"), pids: [app.pid!], env: { PORTABLE_EXECUTABLE_FILE: target }, start: false },
    );
    // Still the old one while the app runs.
    await new Promise((r) => setTimeout(r, 600));
    expect(readFileSync(target, "utf8")).toBe("old exe");
    await waitFor(() => logOf().includes("update: installed") || logOf().includes("update: FAILED"));
    expect(logOf()).toContain("update: installed");
    expect(readFileSync(target, "utf8")).toBe("new exe");
    expect(readFileSync(target + ".old", "utf8")).toBe("old exe");
    updater.removeOldCopy("portable", { PORTABLE_EXECUTABLE_FILE: target });
    expect(existsSync(target + ".old")).toBe(false);
  }, 40_000);

  it("folder: unpacks the zip's one folder in place of the program folder", async () => {
    const program = path.join(dir, "ED Exo Compare 1.2.9");
    mkdirSync(program);
    writeFileSync(path.join(program, "EDExoCompare.exe"), "old exe");
    writeFileSync(path.join(program, "only-in-old.txt"), "x");
    const src = path.join(dir, "src", "ED Exo Compare 9.9.9");
    mkdirSync(path.join(src, "resources"), { recursive: true });
    writeFileSync(path.join(src, "EDExoCompare.exe"), "new exe");
    writeFileSync(path.join(src, "resources", "app.txt"), "new");
    const zip = path.join(dir, "EDExoCompare-9.9.9-win-x64.zip");
    zipFolder(src, zip);
    updater.installOnQuit(
      { form: "zip", file: zip, version: "9.9.9", sha256: updater.sha256File(zip) },
      { form: "zip", scriptPath: SCRIPT, logPath: path.join(dir, "update.log"), pids: [], execPath: path.join(program, "EDExoCompare.exe"), env: {}, start: false },
    );
    await waitFor(() => logOf().includes("update: installed") || logOf().includes("update: FAILED"));
    expect(logOf()).toContain("update: installed");
    expect(readFileSync(path.join(program, "EDExoCompare.exe"), "utf8")).toBe("new exe");
    expect(readFileSync(path.join(program, "resources", "app.txt"), "utf8")).toBe("new");
    expect(existsSync(path.join(program, "only-in-old.txt"))).toBe(false);
    expect(existsSync(path.join(program + ".old", "only-in-old.txt"))).toBe(true);
    // A file no release has: the user's, and the clean-up brings it along.
    updater.removeOldCopy("zip", {}, path.join(program, "EDExoCompare.exe"));
    expect(existsSync(program + ".old")).toBe(false);
    expect(readFileSync(path.join(program, "only-in-old.txt"), "utf8")).toBe("x");
  }, 60_000);

  /** The program folder as the release zip holds it, zipped, beside a 1.2.9-style folder to update. */
  function folderAndZip() {
    const program = path.join(dir, "ED Exo Compare 1.2.9");
    mkdirSync(program);
    writeFileSync(path.join(program, "EDExoCompare.exe"), "old exe");
    writeFileSync(path.join(program, "only-in-old.txt"), "x");
    const src = path.join(dir, "src", "ED Exo Compare 9.9.9");
    mkdirSync(path.join(src, "resources"), { recursive: true });
    writeFileSync(path.join(src, "EDExoCompare.exe"), "new exe");
    writeFileSync(path.join(src, "resources", "app.txt"), "new");
    const zip = path.join(dir, "EDExoCompare-9.9.9-win-x64.zip");
    zipFolder(src, zip);
    return { program, zip };
  }

  it("folder: the app quitting from inside its own folder does not block the swap (the owner's failed test)", async () => {
    // The app's working folder is its program folder, and the helper it starts used to inherit it.
    const { program, zip } = folderAndZip();
    const run = `
      const u = require(${JSON.stringify(path.resolve(__dirname, "..", "electron", "updater.cjs"))});
      u.installOnQuit({ form: "zip", file: ${JSON.stringify(zip)}, version: "9.9.9", sha256: u.sha256File(${JSON.stringify(zip)}) }, { form: "zip",
        scriptPath: ${JSON.stringify(SCRIPT)}, logPath: ${JSON.stringify(path.join(dir, "update.log"))},
        pids: [process.pid], execPath: ${JSON.stringify(path.join(program, "EDExoCompare.exe"))}, env: {}, start: false });
      setTimeout(() => process.exit(0), 300);`;
    spawnSync(process.execPath, ["-e", run], { cwd: program, stdio: "ignore", windowsHide: true });
    await waitFor(() => logOf().includes("update: installed") || logOf().includes("update: FAILED"));
    expect(logOf()).toContain("update: installed");
    expect(logOf()).not.toContain("in use");
    expect(readFileSync(path.join(program, "EDExoCompare.exe"), "utf8")).toBe("new exe");
    expect(existsSync(path.join(program, "only-in-old.txt"))).toBe(false);
  }, 60_000);

  it("folder: another program working in the folder gets the files replaced in place, with a backup", async () => {
    const { program, zip } = folderAndZip();
    // A terminal opened in the program folder, say: it keeps the folder from being renamed.
    const holder = spawn("powershell.exe", ["-NoProfile", "-Command", "Start-Sleep 60"], { cwd: program, stdio: "ignore", windowsHide: true });
    try {
      await new Promise((r) => setTimeout(r, 800));
      updater.installOnQuit(
        { form: "zip", file: zip, version: "9.9.9", sha256: updater.sha256File(zip) },
        { form: "zip", scriptPath: SCRIPT, logPath: path.join(dir, "update.log"), pids: [], execPath: path.join(program, "EDExoCompare.exe"), env: {}, start: false },
      );
      await waitFor(() => logOf().includes("update: installed") || logOf().includes("update: FAILED"), 60_000);
      expect(logOf()).toContain("in use by another program");
      expect(logOf()).toContain("update: installed");
      expect(readFileSync(path.join(program, "EDExoCompare.exe"), "utf8")).toBe("new exe");
      expect(readFileSync(path.join(program, "resources", "app.txt"), "utf8")).toBe("new");
      expect(readFileSync(path.join(program + ".old", "EDExoCompare.exe"), "utf8")).toBe("old exe");
      expect(existsSync(program + ".new")).toBe(false);
    } finally {
      const gone = new Promise((r) => holder.once("exit", r));
      holder.kill();
      await gone;
      await new Promise((r) => setTimeout(r, 300));
    }
  }, 90_000);

  it("folder: takes a zip whose exe has the later name, EDEXO.exe, and the next start clears the old folder", async () => {
    const program = path.join(dir, "ED Exo Compare 1.3.0");
    mkdirSync(program);
    writeFileSync(path.join(program, "EDExoCompare.exe"), "old exe");
    const src = path.join(dir, "src", "EDEXO 9.9.9");
    mkdirSync(src, { recursive: true });
    writeFileSync(path.join(src, "EDEXO.exe"), "renamed exe");
    const zip = path.join(dir, "EDEXO-9.9.9-win-x64.zip");
    zipFolder(src, zip);
    updater.installOnQuit(
      { form: "zip", file: zip, version: "9.9.9", sha256: updater.sha256File(zip) },
      { form: "zip", scriptPath: SCRIPT, logPath: path.join(dir, "update.log"), pids: [], execPath: path.join(program, "EDExoCompare.exe"), env: {}, start: false },
    );
    await waitFor(() => logOf().includes("update: installed") || logOf().includes("update: FAILED"));
    expect(logOf()).toContain("update: installed");
    expect(readFileSync(path.join(program, "EDEXO.exe"), "utf8")).toBe("renamed exe");
    expect(existsSync(path.join(program, "EDExoCompare.exe"))).toBe(false);
    // The renamed copy, started next, removes the folder the swap moved aside.
    updater.removeOldCopy("zip", {}, path.join(program, "EDEXO.exe"));
    expect(existsSync(program + ".old")).toBe(false);
  }, 60_000);

  /*
    The update chain across the EDEXO rename (1.3.0): a 1.2.x copy installs 1.3.0 with ITS OWN swap script, the one it
    shipped with. So the 1.2.20 script, taken from git, must take a 1.3.0 zip: one folder inside, now "EDEXO <v>",
    holding EDExoCompare.exe (the exe keeps its name in 1.3.0 for exactly this reason).
  */
  it("folder: the 1.2.20 swap script installs a 1.3.0-shaped zip (the update chain across the rename)", async () => {
    const old = spawnSync("git", ["show", "6e536f3:electron/update-apply.ps1"] /* "Release 1.2.20" */, { encoding: "utf8", windowsHide: true });
    expect(old.status, String(old.stderr)).toBe(0);
    const oldScript = path.join(dir, "update-apply-1.2.20.ps1");
    writeFileSync(oldScript, old.stdout);
    const program = path.join(dir, "ED Exo Compare 1.2.20");
    mkdirSync(program);
    writeFileSync(path.join(program, "EDExoCompare.exe"), "1.2.20 exe");
    const src = path.join(dir, "src", "EDEXO 1.3.0");
    mkdirSync(path.join(src, "resources"), { recursive: true });
    writeFileSync(path.join(src, "EDExoCompare.exe"), "1.3.0 exe");
    writeFileSync(path.join(src, "resources", "app.txt"), "1.3.0");
    const zip = path.join(dir, "EDExoCompare-1.3.0-win-x64.zip");
    zipFolder(src, zip);
    updater.installOnQuit(
      { form: "zip", file: zip, version: "1.3.0", sha256: updater.sha256File(zip) },
      { form: "zip", scriptPath: oldScript, logPath: path.join(dir, "update.log"), pids: [], execPath: path.join(program, "EDExoCompare.exe"), env: {}, start: false },
    );
    // Not by the log: that script loses the line it writes while the log is being read.
    await waitFor(() => existsSync(path.join(program, "resources", "app.txt")));
    expect(readFileSync(path.join(program, "EDExoCompare.exe"), "utf8")).toBe("1.3.0 exe");
    expect(readFileSync(path.join(program, "resources", "app.txt"), "utf8")).toBe("1.3.0");
  }, 60_000);

  it("folder: a zip without the program leaves the old folder exactly as it was", async () => {
    const program = path.join(dir, "ED Exo Compare 1.2.9");
    mkdirSync(program);
    writeFileSync(path.join(program, "EDExoCompare.exe"), "old exe");
    const src = path.join(dir, "src", "something else");
    mkdirSync(src, { recursive: true });
    writeFileSync(path.join(src, "readme.txt"), "no exe here");
    const zip = path.join(dir, "bad.zip");
    zipFolder(src, zip);
    updater.installOnQuit(
      { form: "zip", file: zip, version: "9.9.9", sha256: updater.sha256File(zip) },
      { form: "zip", scriptPath: SCRIPT, logPath: path.join(dir, "update.log"), pids: [], execPath: path.join(program, "EDExoCompare.exe"), env: {}, start: false },
    );
    await waitFor(() => logOf().includes("update: installed") || logOf().includes("update: FAILED"));
    expect(logOf()).toContain("FAILED");
    expect(readFileSync(path.join(program, "EDExoCompare.exe"), "utf8")).toBe("old exe");
    expect(existsSync(program + ".old")).toBe(false);
    // Nothing half-unpacked left beside it, a moment after it said so.
    await waitFor(() => !readdirSync(dir).some((f) => f.startsWith("edexo-update-")));
    expect(readdirSync(dir).sort()).toEqual(["ED Exo Compare 1.2.9", "bad.zip", "src", "update.log"]);
  }, 60_000);
});
