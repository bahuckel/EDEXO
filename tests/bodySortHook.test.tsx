/**
 * @vitest-environment jsdom
 *
 * The held order behind "Most profitable" (owner's test, 2026-09-26): it must follow the figures when
 * they move — a DSS map narrowing the genera — and hold still otherwise.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { act, useState } from "react";
import { sortBodies, useSortedBodies, type BodySortMode } from "../src/client/bodySort";
import { keep, keptRouteUrl, MIN_KEY, onRouteSettings, SKIPS_KEY } from "../src/client/scanRoute/routeAsk";
import { useRouteOrder } from "../src/client/scanRoute/useRouteOrder";
import type { AppSnapshot, BodyComputed } from "../src/shared/types";

function body(id: number, label: string, price: number): BodyComputed {
  return {
    state: { key: `1:${id}`, bodyId: id, biologicalSignals: 1 },
    tabLabel: label,
    matches: [{ entry: { genus: "Stratum" }, priceCredits: price, unlikely: false }],
    exoPayoutRange: null,
  } as unknown as BodyComputed;
}

function run(steps: BodyComputed[][], mode: BodySortMode): string[][] {
  const seen: string[][] = [];
  let set: (b: BodyComputed[]) => void = () => {};
  function Probe({ initial }: { initial: BodyComputed[] }) {
    const [bodies, setBodies] = useState(initial);
    set = setBodies;
    const out = useSortedBodies(bodies, mode, null, 1);
    seen.push(out.map((b) => b.tabLabel));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe initial={steps[0]!} />));
  for (const s of steps.slice(1)) act(() => set(s));
  act(() => root.unmount());
  return seen;
}

describe("useSortedBodies", () => {
  it("re-sorts Most profitable when a body's value changes", () => {
    const before = [body(1, "A 2", 1_000_000), body(2, "C 6", 500_000)];
    const after = [body(1, "A 2", 1_000_000), body(2, "C 6", 19_000_000)];
    const seen = run([before, after], "profit");
    expect(seen[0]).toEqual(["A 2", "C 6"]);
    expect(seen[seen.length - 1]).toEqual(["C 6", "A 2"]);
  });

  it("holds Alphabetical still when only values change", () => {
    const seen = run(
      [
        [body(1, "2", 1), body(2, "1", 2)],
        [body(1, "2", 50), body(2, "1", 60)],
      ],
      "alpha",
    );
    expect(seen[seen.length - 1]).toEqual(["1", "2"]);
  });
});

describe("the Scan route's order", () => {
  const bodies = [body(1, "1", 5), body(2, "2", 5), body(3, "3", 5), body(4, "4", 5)];
  const labels = (l: readonly BodyComputed[]) => l.map((b) => b.tabLabel).join(" ");
  let asked: string[];
  let answer: (url: string) => Promise<unknown>;
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    asked = [];
    answer = async () => ({ route: { order: [3, 9, 1] } });
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      asked.push(url);
      const off = new Promise<never>((_, no) => init.signal!.addEventListener("abort", () => no(new Error("aborted"))));
      return Promise.race([answer(url), off]).then((d) => ({ ok: true, json: async () => d }));
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const snap = (more: object = {}) =>
    ({ currentSystemAddress: 1, currentSystem: "Sol", viewingSystemAddress: null, viewingSystemName: null, shipProximity: null, systemMap: null, ...more }) as unknown as AppSnapshot;

  function mount(first: AppSnapshot, on = true) {
    let set: (s: AppSnapshot, b?: BodyComputed[]) => void = () => {};
    const now = { tabs: "", waiting: false };
    function Probe() {
      const [at, setAt] = useState({ snap: first, bodies });
      set = (s, b = bodies) => setAt({ snap: s, bodies: b });
      const route = useRouteOrder(on, at.snap, at.bodies);
      now.tabs = labels(useSortedBodies(at.bodies, "route", null, at.snap.viewingSystemAddress ?? at.snap.currentSystemAddress, route.keys));
      now.waiting = route.waiting;
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    return { now, wait, set: (s: AppSnapshot, b?: BodyComputed[]) => act(() => set(s, b)), end: () => act(() => root.unmount()) };
  }

  it("puts the route's stops first, in its order, and the rest behind them as they were", () => {
    expect(labels(sortBodies(bodies, "route", null, ["1:3", "1:9", "1:1"]))).toBe("3 1 2 4");
    expect(labels(sortBodies(bodies, "route", null))).toBe("1 2 3 4");
  });

  it("asks once, with the settings of the Scan route, and holds the first tab back until the answer", async () => {
    keep(MIN_KEY, "250000");
    keep(SKIPS_KEY, JSON.stringify([["1", [2]]]));
    const m = mount(snap());
    expect(m.now).toEqual({ tabs: "1 2 3 4", waiting: true });
    await m.wait(0);
    expect(m.now).toEqual({ tabs: "3 1 2 4", waiting: false });
    expect(asked).toEqual([keptRouteUrl(1, "Sol")]);
    const q = new URL(asked[0]!, "http://x").searchParams;
    expect(Object.fromEntries(q)).toEqual({ min: "250000", bioMin: "0", codex: "0", addr: "1", name: "Sol", skip: "1:2" });
    m.set(snap()); // another push with nothing new
    await m.wait(5000);
    expect(asked).toHaveLength(1);
    m.end();
  });

  it("asks again after a landing, a scan, a map, a sample and a changed setting, once for a burst", async () => {
    const m = mount(snap());
    await m.wait(0);
    const map = (n: number, cr: number) => ({ detailsByBodyId: Object.fromEntries(Array.from({ length: n }, (_, i) => [i, {}])), journalExplorationSaleCreditsFocused: cr });
    const landed = { originBodyKey: "1:3" };
    let n = 1;
    const step = async (s: AppSnapshot, b?: BodyComputed[]) => {
      m.set(s, b);
      await m.wait(300);
      expect(asked).toHaveLength(n);
      await m.wait(200);
      expect(asked).toHaveLength(++n);
    };
    await step(snap({ shipProximity: landed }));
    await step(snap({ shipProximity: landed, systemMap: map(1, 10) }));
    await step(snap({ shipProximity: landed, systemMap: map(1, 20) }));
    await step(snap({ shipProximity: landed, systemMap: map(2, 20) })); // a body others scanned: nothing to sell
    const s = snap({ shipProximity: landed, systemMap: map(2, 20) });
    const done = { ...bodies[0]!, matches: [{ ...bodies[0]!.matches[0]!, organicAnalysisComplete: true }] } as BodyComputed;
    await step(s, [done, ...bodies.slice(1)]);
    m.set(snap({ systemMap: map(5, 1) }));
    await m.wait(200);
    m.set(snap({ systemMap: map(6, 1) }));
    await m.wait(1000);
    expect(asked).toHaveLength(++n);
    act(() => keep(MIN_KEY, "1"));
    await m.wait(1000);
    expect(asked).toHaveLength(++n);
    act(() => keep(MIN_KEY, "1")); // no change
    await m.wait(1000);
    expect(asked).toHaveLength(n);
    expect(asked.at(-1)).toContain("min=1&");
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key: SKIPS_KEY }))); // another window of the app
    await m.wait(1000);
    expect(asked).toHaveLength(++n);
    m.end();
    const told = vi.fn();
    const stop = onRouteSettings(told);
    keep(MIN_KEY, "2");
    keep("edexo.scanRoute.names", "all"); // not the route's
    expect(told).toHaveBeenCalledTimes(1);
    stop();
    keep(MIN_KEY, "3");
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("does not let an old answer that comes late undo a newer one", async () => {
    const come: ((d: unknown) => void)[] = [];
    answer = () => new Promise((r) => come.push(r));
    const m = mount(snap());
    await m.wait(0);
    m.set(snap({ shipProximity: { originBodyKey: "1:3" } }));
    await m.wait(500);
    come[1]!({ route: { order: [4] } });
    await m.wait(0);
    come[0]!({ route: { order: [2] } });
    await m.wait(0);
    expect(m.now.tabs).toBe("4 1 2 3");
    m.end();
  });

  it("goes without the route when it fails or is slow, takes it when it comes, and keeps an old one over an error", async () => {
    answer = () => Promise.reject(new Error("503"));
    const m = mount(snap());
    await m.wait(0);
    expect(m.now).toEqual({ tabs: "1 2 3 4", waiting: false });
    let come: (d: unknown) => void = () => {};
    answer = () => new Promise((r) => (come = r));
    m.set(snap({ viewingSystemAddress: 1, viewingSystemName: "x" })); // the same system under another name: not waited for
    expect(m.now.waiting).toBe(false);
    await m.wait(500);
    come({ route: { order: [4] } });
    await m.wait(0);
    expect(m.now.tabs).toBe("4 1 2 3");
    answer = () => Promise.reject(new Error("503"));
    m.set(snap({ shipProximity: { originBodyKey: "1:3" } }));
    await m.wait(500);
    expect(m.now.tabs).toBe("4 1 2 3");
    // Another system: the last one's order is not its order.
    answer = () => new Promise((r) => (come = r));
    m.set(snap({ viewingSystemAddress: 2, viewingSystemName: "Achenar" }));
    expect(m.now).toEqual({ tabs: "1 2 3 4", waiting: true });
    await m.wait(1400);
    expect(m.now.waiting).toBe(true);
    await m.wait(200);
    expect(m.now.waiting).toBe(false);
    expect(asked.at(-1)).toContain("addr=2&name=Achenar");
    m.end();
  });

  it("asks for nothing in another order", async () => {
    const m = mount(snap(), false);
    await m.wait(2000);
    expect(asked).toEqual([]);
    expect(m.now.waiting).toBe(false);
    m.end();
  });
});
