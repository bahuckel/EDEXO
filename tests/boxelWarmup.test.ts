/**
 * The Boxels screen readied after the boot (1.4.4, boxelWarmup.ts): the replaced-stars table read and the disk index
 * built a little after the journal boot, and only for a commander with saved boxels.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ table: 0, index: 0 }));
vi.mock("../src/server/boxelReplacedMap.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/boxelReplacedMap.js")>()),
  loadReplacedTable: () => {
    calls.table++;
    return null;
  },
}));
vi.mock("../src/server/boxelIndexSlice.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/boxelIndexSlice.js")>()),
  ensureBoxelIndexCache: () => {
    calls.index++;
  },
}));
const { warmBoxelsAfterBoot } = await import("../src/server/boxelWarmup.js");

beforeEach(() => {
  calls.table = 0;
  calls.index = 0;
});

const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("the Boxels warm-up", () => {
  it("reads the table and builds the index after the boot, with saved boxels", async () => {
    let boot!: () => void;
    const booted = new Promise<void>((r) => (boot = r));
    warmBoxelsAfterBoot({ booted, root: ".", hasSavedBoxels: () => true, delayMs: 5 });
    await settle(30);
    expect(calls).toEqual({ table: 0, index: 0 }); // not before the boot is over
    boot();
    await settle(30);
    expect(calls).toEqual({ table: 1, index: 1 });
  });

  it("does nothing without saved boxels", async () => {
    warmBoxelsAfterBoot({ booted: Promise.resolve(), root: ".", hasSavedBoxels: () => false, delayMs: 1 });
    await settle(30);
    expect(calls).toEqual({ table: 0, index: 0 });
  });
});
