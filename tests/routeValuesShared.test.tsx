/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useRouteValues } from "../src/client/routeValues";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Two open lists wait for the same systems (Scan route and a drawer on the Galaxy map): closing one leaves the other its. */
it("goes on reading the systems another open list still waits for", async () => {
  vi.useFakeTimers();
  // The batch leaves everything out, so the systems are asked one at a time.
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(url.includes("addr=") ? { addr: Number(/addr=(\d+)/.exec(url)![1]), state: "none" } : { values: [] }),
    ),
  );
  const route = [1, 2, 3, 4].map((addr) => ({ addr, name: `S${addr}` }));
  const read: Record<string, number> = {};
  function List({ id }: { id: string }) {
    read[id] = useRouteValues(route, true).read;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const draw = (ids: string[]) => act(async () => root.render(ids.map((id) => <List key={id} id={id} />)));
  await draw(["a", "b"]);
  await draw(["a"]);
  await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
  expect(read.a).toBe(4);
  await act(async () => root.unmount());
  vi.useRealTimers();
});
