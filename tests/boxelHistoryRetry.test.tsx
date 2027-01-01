/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useRef, useState } from "react";
import { expect, it, vi } from "vitest";
import type { PreviousBoxelDTO } from "../src/shared/boxel";
import { useBoxelHistory } from "../src/client/boxel/useBoxelHistory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Flown through: the server gone while the list's end is in view asks again after a wait, not without a pause. */
it("waits after a page that failed", async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private readonly cb: (e: { isIntersecting: boolean }[]) => void) {}
      observe() {
        setTimeout(() => this.cb([{ isIntersecting: true }]), 10);
      }
      disconnect() {}
    },
  );
  const asked = vi.fn(async (url: string) => {
    if (/offset=0\b/.test(url)) return Response.json({ items: [{}], total: 5 });
    await new Promise((r) => setTimeout(r, 20));
    throw new TypeError("Failed to fetch");
  });
  vi.stubGlobal("fetch", asked);
  function Host() {
    const [previous, setPrevious] = useState<PreviousBoxelDTO[] | null>(null);
    const [prevTotal, setPrevTotal] = useState<number | null>(null);
    const [prevLoading, setPrevLoading] = useState(false);
    const more = useRef<HTMLDivElement | null>(null);
    const front = useRef(true);
    const gen = useRef(0);
    useBoxelHistory({
      showPrevious: true, sideQuery: "", prevDays: 7, previous, setPrevious, prevTotal, setPrevTotal, prevLoading, setPrevLoading,
      prevGen: gen, prevMore: more, inFront: true, inFrontNow: front, saved: null, currentSystem: "Sol",
    });
    return <div ref={more} />;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Host />));
  const seconds = async (n: number) => {
    for (let i = 0; i < n * 10; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
  };
  await seconds(4);
  expect(asked.mock.calls.length).toBe(2); // the first page, and the one that failed
  await seconds(3);
  expect(asked.mock.calls.length).toBe(3);
  await act(async () => root.unmount());
  vi.useRealTimers();
});

/** Scrolling to the end asks for the next page, and so does the end coming into view: often both at once. */
it("lists a page once when it was asked for twice", async () => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  const page = (from: number) => [0, 1, 2].map((i) => ({ prefix: `Testo AB-C d${from + i}-` }) as PreviousBoxelDTO);
  vi.stubGlobal("fetch", async (url: string) => Response.json({ items: page(Number(/offset=(\d+)/.exec(url)![1])), total: 9 }));
  let shown: PreviousBoxelDTO[] = [];
  let next = () => {};
  function Host() {
    const [previous, setPrevious] = useState<PreviousBoxelDTO[] | null>(null);
    const [prevTotal, setPrevTotal] = useState<number | null>(null);
    const [prevLoading, setPrevLoading] = useState(false);
    const more = useRef<HTMLDivElement | null>(null);
    const front = useRef(true);
    const gen = useRef(0);
    const { loadPrevious } = useBoxelHistory({
      showPrevious: true, sideQuery: "", prevDays: 7, previous, setPrevious, prevTotal, setPrevTotal, prevLoading, setPrevLoading,
      prevGen: gen, prevMore: more, inFront: true, inFrontNow: front, saved: null, currentSystem: "Sol",
    });
    shown = previous ?? [];
    next = () => loadPrevious(false);
    return <div ref={more} />;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Host />));
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
  expect(shown).toHaveLength(3);
  const twice = async () => {
    await act(async () => {
      next();
      next();
      await new Promise((r) => setTimeout(r, 30));
    });
    return shown.map((b) => b.prefix);
  };
  expect(await twice()).toEqual([0, 1, 2, 3, 4, 5].map((n) => `Testo AB-C d${n}-`));
  expect(await twice()).toHaveLength(9);
  await act(async () => root.unmount());
});
