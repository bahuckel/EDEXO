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
