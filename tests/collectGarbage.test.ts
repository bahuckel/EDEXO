/**
 * Full collections at the moments V8 does not choose itself: once after a big job, and when the heap has grown well past
 * what the last collection left.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MB = 1048576;

let collectGarbageSoon: typeof import("../src/server/collectGarbage.js").collectGarbageSoon;
let keepHeapTidy: typeof import("../src/server/collectGarbage.js").keepHeapTidy;

beforeEach(async () => {
  // Afresh each time: it remembers when the last collection ran.
  vi.resetModules();
  ({ collectGarbageSoon, keepHeapTidy } = await import("../src/server/collectGarbage.js"));
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("collectGarbageSoon", () => {
  it("collects once, a few seconds later, however often it is asked in between", () => {
    const gc = vi.fn();
    collectGarbageSoon(gc);
    collectGarbageSoon(gc);
    expect(gc).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(gc).toHaveBeenCalledTimes(1);
    // A later job asks again: another collection.
    collectGarbageSoon(gc);
    vi.advanceTimersByTime(3000);
    expect(gc).toHaveBeenCalledTimes(2);
  });

  it("does nothing where gc cannot be had", () => {
    expect(() => collectGarbageSoon(null)).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("switches gc on at run time (no V8 flag needed at start)", () => {
    collectGarbageSoon();
    expect(vi.getTimerCount()).toBe(1);
    expect(() => vi.advanceTimersByTime(3000)).not.toThrow();
  });
});

describe("keepHeapTidy", () => {
  /** A heap with `live` in use and garbage on top, which a collection takes away. */
  const heap = (live: number) => {
    const h = { live, now: live, runs: 0 };
    const gc = () => {
      h.runs++;
      h.now = h.live;
    };
    return { h, gc, used: () => h.now * MB };
  };

  it("collects when the heap has grown past what the last collection left, and not for less", () => {
    const { h, gc, used } = heap(300);
    const stop = keepHeapTidy(gc, used);
    vi.advanceTimersByTime(4 * 60_000);
    const first = h.runs;
    expect(first).toBeGreaterThan(0);
    h.now = 340;
    vi.advanceTimersByTime(10 * 60_000);
    expect(h.runs).toBe(first);
    h.now = 420;
    vi.advanceTimersByTime(60_000);
    expect(h.runs).toBe(first + 1);
    expect(h.now).toBe(300);
    stop();
  });

  it("rests between two, however fast the garbage comes back", () => {
    const { h, gc, used } = heap(300);
    const stop = keepHeapTidy(gc, used);
    vi.advanceTimersByTime(5 * 60_000);
    const before = h.runs;
    for (let i = 0; i < 12; i++) {
      h.now = 900;
      vi.advanceTimersByTime(60_000);
    }
    expect(h.runs - before).toBeLessThanOrEqual(4);
    expect(h.runs - before).toBeGreaterThanOrEqual(3);
    stop();
  });

  it("counts the buffers beside the heap", () => {
    const gc = vi.fn();
    const stop = keepHeapTidy(gc);
    vi.advanceTimersByTime(10 * 60_000);
    const before = gc.mock.calls.length;
    const held = Buffer.alloc(300 * MB);
    vi.advanceTimersByTime(60_000);
    expect(gc.mock.calls.length).toBe(before + 1);
    expect(held.length).toBe(300 * MB);
    stop();
  });

  it("stops, and does nothing where gc cannot be had", () => {
    const { h, gc, used } = heap(300);
    const stop = keepHeapTidy(gc, used);
    stop();
    h.now = 900;
    vi.advanceTimersByTime(20 * 60_000);
    expect(h.runs).toBe(0);
    expect(() => keepHeapTidy(null)()).not.toThrow();
  });
});
