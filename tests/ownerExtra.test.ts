/**
 * The owner's extra module (src/server/ownerExtra.ts): looked for only where the owner's tools are on, given its few
 * calls, stopped with the app, and never able to stop the app itself.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emitLiveJournalLine } from "../src/server/journalTap.js";
import { createNoticesService } from "../src/server/notices.js";
import { OWNER_EXTRA_FILE, startOwnerExtra } from "../src/server/ownerExtra.js";
import { OWNER_TOOLS_FLAG, resetOwnerToolsGate } from "../src/server/ownerTools.js";
import { chimeOccasionOf } from "../src/shared/noticeSounds.js";

let root = "";
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "edexo-extra-"));
  vi.stubEnv("EDEXO_OWNER_TOOLS", "");
  resetOwnerToolsGate();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetOwnerToolsGate();
  rmSync(root, { recursive: true, force: true });
});

function setup() {
  const notices = createNoticesService({ filePath: null });
  const push = vi.fn();
  const add = vi.fn();
  const start = () => startOwnerExtra({ projectRoot: root, settingsDir: root, notices, giantScans: { add }, push });
  return { notices, push, add, start };
}
const MODULE = `export function start(api) {
  api.onLine((line) => {
    api.notify({ id: "ggg-test:" + line.event, title: "heard " + line.event, text: "", system: "", systemAddress: null, body: null, bodyKey: null }, "2026-12-22T00:00:00Z");
  });
  return () => { globalThis.ownerExtraStopped = true; };
}`;
const line = (event: string) => emitLiveJournalLine({ event } as never, {} as never);

describe("the owner's extra module", () => {
  it("is never loaded without the owner's flag, and its absence is no error", async () => {
    const { notices, start } = setup();
    writeFileSync(path.join(root, OWNER_EXTRA_FILE), MODULE);
    await start();
    line("Scan");
    expect(notices.list()).toEqual([]);
    rmSync(path.join(root, OWNER_EXTRA_FILE));
    writeFileSync(path.join(root, OWNER_TOOLS_FLAG), "");
    resetOwnerToolsGate();
    expect(() => void start()).not.toThrow();
  });

  it("with the flag: gets the live lines, its notice comes once, and it stops with the app", async () => {
    const { notices, push, start } = setup();
    writeFileSync(path.join(root, OWNER_EXTRA_FILE), MODULE);
    writeFileSync(path.join(root, OWNER_TOOLS_FLAG), "");
    const stop = await start();
    line("Scan");
    line("Scan");
    expect(notices.list().map((n) => n.title)).toEqual(["heard Scan"]);
    expect(push).toHaveBeenCalledTimes(1);
    stop();
    expect((globalThis as { ownerExtraStopped?: boolean }).ownerExtraStopped).toBe(true);
    line("Screenshot");
    expect(notices.list()).toHaveLength(1);
  });

  it("hands gas giant pictures over to the scanner's", async () => {
    const { add, start } = setup();
    writeFileSync(path.join(root, OWNER_EXTRA_FILE), `export const start = (api) => api.addGiantPictures([{ at: 1, number: 2, colours: [], green: false }]);`);
    writeFileSync(path.join(root, OWNER_TOOLS_FLAG), "");
    await start();
    expect(add).toHaveBeenCalledWith([{ at: 1, number: 2, colours: [], green: false }]);
  });

  it("a broken one is logged and left out", async () => {
    const { start } = setup();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    writeFileSync(path.join(root, OWNER_EXTRA_FILE), "export function start() { throw new Error('no'); }");
    writeFileSync(path.join(root, OWNER_TOOLS_FLAG), "");
    (await start())();
    expect(err).toHaveBeenCalledOnce();
    err.mockRestore();
  });

  it("its notices carry their own ids, never a journal notice's, and ring with the green gas giants", () => {
    const { notices } = setup();
    const n = { system: "", systemAddress: null, body: null, bodyKey: null, title: "x", text: "" };
    expect(notices.announceOwnerExtra({ ...n, id: "ggg:1:2" }, "2026-12-22T00:00:00Z")).toBe(false);
    expect(notices.announceOwnerExtra({ ...n, id: "record:1" }, "2026-12-22T00:00:00Z")).toBe(false);
    expect(notices.announceOwnerExtra({ ...n, id: "ggg-x:1:2" }, "2026-12-22T00:00:00Z")).toBe(true);
    expect(chimeOccasionOf("ggg-x:1:2")).toBe("ggg");
  });
});
