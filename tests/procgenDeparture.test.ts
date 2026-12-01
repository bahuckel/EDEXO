/**
 * The procgen checks' live half (owner 2026-12-01: "Every visited star goes through the procgen"): a jump out of a
 * system hands the system left to the checks (server/liveJournalLine.ts), once, after the line; a jump that does not
 * change system, or the first jump of a run, hands nothing.
 */
import { describe, expect, it, vi } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { createLiveJournalLine, type LiveJournalLineDeps } from "../src/server/liveJournalLine.js";
import type { JournalLine } from "../src/shared/types.js";

/** Every other service: methods that do nothing and answer an empty list. */
const idle = (): unknown =>
  new Proxy(
    {},
    {
      get: () => () => [],
    },
  );

describe("a jump out of a system", () => {
  it("hands the system left to the procgen checks", async () => {
    const store = new GameStateStore();
    const departed = vi.fn();
    const deps = new Proxy({ store, procgenChecks: { departed }, push: () => {}, projectRoot: "." } as Partial<LiveJournalLineDeps>, {
      get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : idle()),
    }) as LiveJournalLineDeps;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const live = createLiveJournalLine(deps);
    const at = { path: "Journal.2026-12-01T100000.01.log", line: 1 } as never;
    const jump = (name: string, addr: number) =>
      live({ timestamp: "2026-12-01T10:00:00Z", event: "FSDJump", StarSystem: name, SystemAddress: addr, StarPos: [1, 2, 3] } as unknown as JournalLine, at);
    jump("Hypuae Aim XY-Z d1-5", 1001);
    await new Promise((r) => setImmediate(r));
    expect(departed).not.toHaveBeenCalled();
    jump("Hypuae Aim XY-Z d1-6", 1002);
    await new Promise((r) => setImmediate(r));
    expect(departed).toHaveBeenCalledTimes(1);
    expect(departed).toHaveBeenCalledWith(1001);
    errors.mockRestore();
  });
});
