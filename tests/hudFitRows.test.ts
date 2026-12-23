// @vitest-environment jsdom
/**
 * The d3d11 HUD's lists stop at the edge of the screen (owner, 2026-12-23: "HUD goes outside of the screen"): the page
 * is told how tall it can be and every list shows only as many rows as that leaves room for (src/client/hud/fitRows.ts).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fitRows, rowCap } from "../src/client/hud/fitRows.js";
import { bodiesAround } from "../src/client/hud/sections/bodies.js";
import { colonize } from "../src/client/hud/sections/colonize.js";
import type { ColonizeHudNeed } from "../src/shared/colonize/hud.js";
import { act } from "react";
import { createRoot } from "react-dom/client";

/** A page of lists: 50 px of its own, 20 px a row, 16 px for a list's "+N more". */
function page(lists: number[]) {
  const p = {
    lists,
    draws: 0,
    draw: () => void p.draws++,
    height: () => 50 + p.lists.reduce((a, n) => a + 20 * Math.min(n, rowCap()) + (n > rowCap() ? 16 : 0), 0),
    fit(max: number | null) {
      p.draws = 0;
      fitRows(p, max);
      return rowCap();
    },
  };
  return p;
}

describe("as many rows as fit", () => {
  afterEach(() => fitRows(page([]), null));

  it("leaves a page alone that fits, or that has no limit", () => {
    const p = page([30, 9]);
    expect(p.fit(null)).toBe(Infinity);
    expect(p.fit(2000)).toBe(Infinity);
    expect(p.draws).toBe(0);
  });

  it("shows exactly as many rows as there is room for, the longest list first", () => {
    const p = page([30, 4]);
    // 50 + 4 x 20 + 16 leaves 254 of 400 px: 12 rows
    expect(p.fit(400)).toBe(12);
    expect(p.height()).toBeLessThanOrEqual(400);
    expect(p.draws).toBeLessThanOrEqual(6);
  });

  it("stays where it is while nothing changes, and follows the list and the room", () => {
    const p = page([30]);
    const first = p.fit(400);
    p.fit(400);
    expect([rowCap(), p.draws]).toEqual([first, 0]);
    expect(p.fit(300)).toBeLessThan(first);
    expect(p.fit(400)).toBe(first);
    p.lists = [30, 6];
    expect(p.fit(400)).toBeLessThan(first);
    p.lists = [5];
    expect(p.fit(400)).toBe(Infinity);
    expect(p.fit(null)).toBe(Infinity);
  });

  it("shows the last row again where only \"+1 more\" stood, a moment later", () => {
    vi.useFakeTimers();
    const p = page([30]);
    expect(p.fit(400)).toBe(16);
    p.lists = [17]; // as tall as before: 16 rows and "+1 more"
    vi.advanceTimersByTime(3000);
    expect(p.fit(400)).toBe(Infinity);
    p.lists = [30];
    p.fit(400);
    p.fit(400);
    expect(p.draws).toBe(0); // not looked for on every frame
    vi.useRealTimers();
  });

  it("keeps one row of each list when even that is too tall", () => {
    const p = page([30, 30, 30]);
    expect(p.fit(60)).toBe(1);
    p.fit(60);
    expect(p.draws).toBe(0);
  });

  it("Colonize counts the finished materials it leaves out too", () => {
    const need = (i: number, done: boolean): ColonizeHudNeed => ({
      commodityId: `m${i}`, label: `Material ${i}`, required: 100, provided: done ? 100 : 10, aboard: 0, done,
    });
    const needs = [...[1, 2].map((i) => need(i, false)), ...[3, 4, 5, 6, 7].map((i) => need(i, true))];
    const colonizeHud = {
      sites: [], moreSites: 0, deliver: null, next: null, hold: { used: 0, capacity: null },
      target: { marketId: "1", label: "Site", system: null, pct: 50, leftTons: 180, needs },
    };
    localStorage.setItem("edexoHudCzFinished", "1");
    const host = document.createElement("div");
    const root = createRoot(host);
    const shown = () => {
      act(() => root.render(colonize.render({ colonizeHud } as never)));
      const site = host.querySelector('[data-f="site"]')!.textContent!;
      return { rows: site.match(/Material \d/g)!.map((m) => Number(m.at(-1))), more: /\+\d+ more/.exec(site)?.[0] };
    };
    try {
      expect(shown()).toEqual({ rows: [1, 2, 3, 4, 5, 6, 7], more: undefined });
      expect(page([30]).fit(150)).toBe(4);
      expect(shown()).toEqual({ rows: [1, 2, 3, 4], more: "+3 more" });
    } finally {
      act(() => root.unmount());
      localStorage.clear();
    }
  });

  it("the Exo bodies line keeps the body on show", () => {
    const list = Array.from({ length: 20 }, (_, i) => ({ key: String(i) }));
    const keys = (at: string | null, rows: number) => bodiesAround(list, at, rows).map((b) => Number(b.key));
    expect(keys("3", Infinity)).toHaveLength(20);
    expect(keys("0", 2)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(keys("10", 2)).toEqual([7, 8, 9, 10, 11, 12]);
    expect(keys("19", 2)).toEqual([14, 15, 16, 17, 18, 19]);
    expect(keys(null, 1)).toEqual([0, 1, 2]);
  });
});
