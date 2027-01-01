/**
 * The HUD's "Copied <system> · boxel run" line: there while the copied system is the next to fly, gone when the run is
 * over, wherever it was ended, and when the boxel is left. A neutron route has its own.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BootContext } from "../src/server/edexoBootContext.js";
import { createBoxelAndNeutron } from "../src/server/edexoBootBoxels.js";
import { GameStateStore } from "../src/server/gameState.js";
import { createLiveJournalLine, type LiveJournalLineDeps } from "../src/server/liveJournalLine.js";
import type { JournalLine } from "../src/shared/types.js";

let dir: string;
let before: string | undefined;
beforeEach(() => {
  before = process.env.EDEXO_USER_DATA_DIR;
  dir = mkdtempSync(path.join(tmpdir(), "edexo-boxel-line-"));
  process.env.EDEXO_USER_DATA_DIR = dir;
});
afterEach(() => {
  if (before === undefined) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = before;
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const B = "Testing AB-C d1-";
const idle = (): unknown => new Proxy((): unknown[] => [], { get: () => () => [] });

/** The app's own boxel wiring and its journal line, every other service idle. */
function app() {
  const store = new GameStateStore();
  const push = vi.fn();
  const ctx = { store, push } as unknown as BootContext;
  createBoxelAndNeutron(ctx);
  // As the desktop app: it writes the clipboard itself.
  ctx.boxelNextListeners.add(() => {});
  const own = { store, push, projectRoot: ".", boxelRun: ctx.boxelRun, neutronLive: ctx.neutronLive, shipHere: ctx.shipHere };
  const live = createLiveJournalLine(new Proxy(own as unknown as LiveJournalLineDeps, { get: (t, k) => (k in t ? (t as unknown as Record<string | symbol, unknown>)[k] : idle()) }));
  let n = 0;
  const jump = (to: string) => {
    n++;
    const line = { timestamp: `2026-10-02T10:${String(n).padStart(2, "0")}:00Z`, event: "FSDJump", StarSystem: to, SystemAddress: 1000 + n, StarPos: [n, 0, 0] };
    // The handler reports a line it could not follow and goes on: here that is a failure.
    const errors = vi.spyOn(console, "error");
    live(line as unknown as JournalLine, { path: "Journal.2026-10-02T100000.01.log", line: n } as never);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  };
  const line = () => store.boxelCopied && `${store.boxelCopied.name}${store.boxelCopied.run ? " · run" : ""}`;
  return { store, ctx, push, jump, line };
}
/** A run begun in the boxel's first system. */
function running() {
  const a = app();
  a.jump(`${B}0`);
  a.ctx.boxelRun.toggle();
  const id = a.ctx.savedBoxels.runId()!;
  a.ctx.savedBoxels.confirmEnd(id, 2);
  expect(a.line()).toBe(`${B}1 · run`);
  return { ...a, id };
}

describe("the HUD's copied boxel system", () => {
  it("follows the run from jump to jump and goes with its last system", () => {
    const a = running();
    a.jump(`${B}1`);
    expect(a.line()).toBe(`${B}2 · run`);
    // On the way through a system elsewhere the run still has its next.
    a.jump("Testing XY-Z c5-9");
    expect(a.line()).toBe(`${B}2 · run`);
    a.jump(`${B}2`);
    expect(a.line()).toBeNull();
  });

  it("goes when the run is ended in the Boxels screen or its boxel deleted, and every window is told", async () => {
    for (const end of ["finish", "delete"] as const) {
      const a = running();
      const rev = a.store.boxelsRevision;
      a.push.mockClear();
      if (end === "finish") a.ctx.savedBoxels.setRun(null);
      else a.ctx.savedBoxels.remove(a.id);
      await Promise.resolve();
      expect([end, a.line(), a.store.boxelsRevision > rev, a.push.mock.calls.length > 0]).toEqual([end, null, true, true]);
    }
  });

  it("without a run: stays until the copied system is reached, goes when its boxel is left", () => {
    for (const [to, left] of [[`${B}2`, `${B}1`], [`${B}1`, null], ["Testing XY-Z c5-9", null]] as const) {
      const a = app();
      a.jump(`${B}0`);
      a.ctx.savedBoxels.add(`${B}5`);
      a.ctx.savedBoxels.setAutoCopyNext(false);
      a.ctx.boxelRun.copyNext();
      expect(a.line()).toBe(`${B}1`);
      a.jump(to);
      expect([to, a.line()]).toEqual([to, left]);
    }
  });

  it("leaves a neutron route's line alone", () => {
    const a = running();
    a.store.boxelCopied = { name: "Test Neutron", at: "", run: false, source: "neutron" };
    a.ctx.savedBoxels.setRun(null);
    a.jump("Testing XY-Z c5-9");
    expect(a.line()).toBe("Test Neutron");
  });
});
