/**
 * EDSM's live upload (communityUploads.ts): a refused key is not sent again every three minutes.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GameStateStore } from "../src/server/gameState.js";

let creds = { commanderName: "CMDR", apiKey: "a" };
let fatal = true;
const runs = vi.fn(async () => ({ fatal, error: fatal ? "refused" : null, eventsSent: 0 }));
vi.mock("../src/server/edsmCatchUp.js", () => ({ runEdsmCatchUp: runs }));
vi.mock("../src/server/edsmCredentials.js", () => ({ readEdsmCredentials: () => creds, edsmSwitches: () => ({ autoFetch: false, upload: true, live: true }) }));
const { createCommunityUploads } = await import("../src/server/communityUploads.js");

const TICK = 3 * 60_000;
beforeEach(() => {
  vi.useFakeTimers();
  runs.mockClear();
  creds = { commanderName: "CMDR", apiKey: "a" };
  fatal = true;
});
afterEach(() => vi.useRealTimers());

const uploads = () => {
  const store = { setEdsmUploadProgress() {} };
  return createCommunityUploads({
    store: store as unknown as GameStateStore,
    push: () => {},
    getJournalDir: () => "",
    getJournalPath: () => null,
    giants: { scans: { rows: () => new Map(), markSent: () => {} }, scanOf: () => null, verdictOf: () => null },
  });
};

it("waits after a refused key until the key changes or the button is pressed", async () => {
  const up = uploads();
  await vi.advanceTimersByTimeAsync(TICK * 5 + 1000);
  expect(runs).toHaveBeenCalledTimes(1);
  // The button always asks.
  up.startEdsmRun("week");
  await vi.advanceTimersByTimeAsync(TICK * 3);
  expect(runs).toHaveBeenCalledTimes(2);
  // Another key: the timer goes on.
  fatal = false;
  creds = { commanderName: "CMDR", apiKey: "b" };
  await vi.advanceTimersByTimeAsync(TICK * 2);
  expect(runs).toHaveBeenCalledTimes(4);
});

it("asks again by itself after an hour: the refusal may have been a proxy's", async () => {
  uploads();
  await vi.advanceTimersByTimeAsync(TICK + 1000);
  expect(runs).toHaveBeenCalledTimes(1);
  fatal = false;
  await vi.advanceTimersByTimeAsync(55 * 60_000);
  expect(runs).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(3 * TICK);
  expect(runs.mock.calls.length).toBeGreaterThan(1);
});
