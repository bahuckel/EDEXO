/**
 * EDSM's live upload (communityUploads.ts): a refused key is not sent again every three minutes.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { GameStateStore } from "../src/server/gameState.js";

let creds = { commanderName: "CMDR", apiKey: "a" };
let fatal = true;
/** What a run tells while it goes on, before its end. */
let tells: object[] = [];
const runs = vi.fn(async (o: { onProgress?: (p: unknown) => void }) => {
  for (const p of tells) o.onProgress?.(p);
  return { fatal, error: fatal ? "refused" : null, eventsSent: 0 };
});
vi.mock("../src/server/edsmCatchUp.js", () => ({ runEdsmCatchUp: runs }));
vi.mock("../src/server/edsmCredentials.js", () => ({ readEdsmCredentials: () => creds, edsmSwitches: () => ({ autoFetch: false, upload: true, live: true }) }));
const { createCommunityUploads } = await import("../src/server/communityUploads.js");

const TICK = 3 * 60_000;
beforeEach(() => {
  vi.useFakeTimers();
  runs.mockClear();
  creds = { commanderName: "CMDR", apiKey: "a" };
  fatal = true;
  tells = [];
});
afterEach(() => vi.useRealTimers());

const uploads = (store: object = { setEdsmUploadProgress() {} }) => {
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

it("takes the error away once a later run went well, though there was nothing to send", async () => {
  fatal = false;
  const shown: unknown[] = [];
  const store = {
    edsmUploadProgress: null as unknown,
    setEdsmUploadProgress(p: unknown) {
      shown.push((this.edsmUploadProgress = p));
    },
  };
  uploads(store);
  const going = { running: true, eventsSent: 0, error: null };
  const ended = { running: false, eventsSent: 0, error: null };
  tells = [{ ...ended, error: "EDSM's list of unwanted events could not be fetched, so nothing was sent." }];
  await vi.advanceTimersByTimeAsync(TICK + 1000);
  expect(store.edsmUploadProgress).toMatchObject({ error: expect.stringContaining("could not be fetched") });
  tells = [going, ended];
  await vi.advanceTimersByTimeAsync(TICK);
  expect(store.edsmUploadProgress).toEqual(ended);
  // And from then on a run with nothing to send shows nothing.
  await vi.advanceTimersByTimeAsync(TICK * 2);
  expect(shown).toHaveLength(2);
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
