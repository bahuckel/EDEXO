/** What the first scan and jump ask of the whole history, readied after the boot (server/playWarmup.ts). */
import { expect, it, vi } from "vitest";
import { warmPlayAfterBoot } from "../src/server/playWarmup.js";
import { emitJournalReread } from "../src/server/journalTap.js";
import { GameStateStore } from "../src/server/gameState.js";
import * as ownMetal from "../src/server/ownMetal.js";

it("starts after the boot, one thing after the other, and again when the logs were read again", async () => {
  const did: string[] = [];
  const metal = vi.spyOn(ownMetal, "ownMetalReady").mockImplementation(async () => void did.push("metal"));
  let boot!: () => void;
  warmPlayAfterBoot({
    booted: new Promise<void>((r) => (boot = r)),
    store: new GameStateStore(),
    root: ".",
    notices: { prepare: async () => void did.push("records") },
    noticesContext: {} as never,
    achievementWatch: { prime: () => void did.push("achievements") },
    delayMs: 0,
  });
  await new Promise((r) => setTimeout(r, 20));
  expect(did).toEqual([]);
  boot();
  await vi.waitFor(() => expect(metal).toHaveBeenCalled());
  expect(did).toEqual(["records", "achievements", "metal"]);
  // The game started a new log: read again, once for however many times it was asked.
  emitJournalReread();
  emitJournalReread();
  await vi.waitFor(() => expect(metal).toHaveBeenCalledTimes(2));
  await new Promise((r) => setTimeout(r, 20));
  expect(did).toHaveLength(6);
});
