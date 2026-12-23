/**
 * The way out (electron/quitFlow.cjs): a backup being written holds the exit until the commander has chosen, and
 * "Restart now" and an update wait for the quit that really goes ahead.
 */
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { createQuitFlow } = createRequire(import.meta.url)("../electron/quitFlow.cjs") as {
  createQuitFlow: (o: Record<string, unknown>) => {
    holdExitForBackup(e: { preventDefault: () => void }): boolean;
    allowExit(): void;
    armRelaunch(): void;
    armInstall(staged: Record<string, unknown>): void;
    setSelfUpdateForm(form: string | null): void;
  };
};
const WAIT = 0;
const KEEP_OPEN = 1;
const EXIT_NOW = 2;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "edexo-quit-"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function rig(answer: number, backup = true) {
  let willQuit = () => {};
  let done = () => {};
  let failed = (_e: Error) => {};
  const waiting = new Promise<void>((yes, no) => ((done = yes), (failed = no)));
  const r = {
    backup,
    quits: 0,
    relaunches: [] as { execPath?: string; args: string[] }[],
    asked: [] as { buttons: string[]; cancelId: number }[],
    done: () => done(),
    fail: () => failed(new Error("the server stopped")),
  };
  const flow = createQuitFlow({
    app: {
      on: (_ev: string, fn: () => void) => (willQuit = fn),
      quit: () => ++r.quits,
      relaunch: (o: { args: string[] }) => r.relaunches.push(o),
    },
    dialog: { showMessageBox: async (o: { buttons: string[]; cancelId: number }) => (r.asked.push(o), { response: answer }) },
    getRuntime: () => ({ backupRunning: () => r.backup, whenBackupDone: () => waiting }),
    getMainWindow: () => null,
  });
  /** One way out: whether it went ahead. */
  const exit = async () => {
    let held = false;
    flow.holdExitForBackup({ preventDefault: () => (held = true) });
    await new Promise((x) => setTimeout(x, 0));
    if (!held) willQuit();
    return !held;
  };
  return { r, flow, exit };
}
const soon = () => new Promise((x) => setTimeout(x, 0));

it("without a backup under way nothing is asked", async () => {
  const { r, exit } = rig(WAIT, false);
  expect(await exit()).toBe(true);
  expect(r.asked).toEqual([]);
});

it("'Wait, then close' closes once the backup is written, and asks once however often he tries", async () => {
  const { r, exit } = rig(WAIT);
  expect(await exit()).toBe(false);
  expect(await exit()).toBe(false);
  expect(r.asked).toHaveLength(1);
  expect(r.asked[0]!.buttons[WAIT]).toContain("Wait");
  expect(r.asked[0]!.cancelId).toBe(KEEP_OPEN); // Esc loses nothing
  expect(r.quits).toBe(0);
  r.done();
  await soon();
  expect(r.quits).toBe(1);
  expect(await exit()).toBe(true);
});

it("a server that stopped meanwhile leaves nothing to wait for", async () => {
  const { r, exit } = rig(WAIT);
  await exit();
  r.fail();
  await soon();
  expect(r.quits).toBe(1);
});

it("'Exit now' goes at once; 'Keep the app open' stays, and the next try asks again", async () => {
  const now = rig(EXIT_NOW);
  expect(await now.exit()).toBe(false);
  expect(now.r.quits).toBe(1);
  expect(await now.exit()).toBe(true);

  const stay = rig(KEEP_OPEN);
  await stay.exit();
  await stay.exit();
  expect(stay.r.asked).toHaveLength(2);
  expect(stay.r.quits).toBe(0);
});

it("'Restart now' restarts on the quit that goes ahead, not on one called off", async () => {
  const go = rig(WAIT, false);
  go.flow.armRelaunch();
  expect(go.r.relaunches).toEqual([]);
  await go.exit();
  expect(go.r.relaunches).toHaveLength(1);

  const off = rig(KEEP_OPEN);
  off.flow.armRelaunch();
  await off.exit();
  off.r.backup = false;
  await off.exit(); // a plain exit later
  expect(off.r.relaunches).toEqual([]);
});

it("an update that cannot go in starts the copy there is, and an update called off is not installed later", async () => {
  const staged = { form: "zip", file: path.join(dir, "gone.zip"), version: "9.9.9", sha256: "0".repeat(64), dir };
  const { r, flow, exit } = rig(WAIT, false);
  flow.setSelfUpdateForm("zip");
  flow.armInstall(staged);
  await exit();
  expect(r.relaunches).toHaveLength(1);

  const off = rig(KEEP_OPEN);
  off.flow.setSelfUpdateForm("zip");
  off.flow.armInstall(staged);
  await off.exit();
  off.r.backup = false;
  await off.exit();
  expect(off.r.relaunches).toEqual([]);
});

it("the server gone: the next quit asks nothing", async () => {
  const { r, flow, exit } = rig(WAIT);
  flow.allowExit();
  expect(await exit()).toBe(true);
  expect(r.asked).toEqual([]);
});

it("main.cjs asks it on every way out", () => {
  const main = readFileSync(path.resolve(__dirname, "../electron/main.cjs"), "utf8");
  expect(main).toMatch(/before-quit[\s\S]{0,400}holdExitForBackup\(e\)/);
});
