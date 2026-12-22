/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const front = vi.hoisted(() => ({ now: true }));
vi.mock("../src/client/tabs/TabHost", () => ({ useTabInFront: () => front.now }));

afterEach(() => vi.useRealTimers());

/** A tab once opened stays mounted: the kept list is asked for only while it is in front, and at once on coming back. */
it("stops asking for the kept bodies behind another tab", async () => {
  vi.useFakeTimers();
  const { EddnKeptView } = await import("../src/client/eddn/EddnKeptView");
  const { UiFeedbackProvider } = await import("../src/client/ui/feedback");
  const fetched = vi.fn(async () => ({ ok: true, json: async () => ({ total: 0, rows: [] }) }));
  vi.stubGlobal("fetch", fetched);
  const root = createRoot(document.createElement("div"));
  const draw = () =>
    act(async () =>
      root.render(
        <UiFeedbackProvider>
          <EddnKeptView status={null} />
        </UiFeedbackProvider>,
      ),
    );
  const minute = () => act(async () => void (await vi.advanceTimersByTimeAsync(60_000)));
  await draw();
  await minute();
  expect(fetched.mock.calls.length).toBeGreaterThan(10);
  front.now = false;
  await draw();
  fetched.mockClear();
  await minute();
  expect(fetched).not.toHaveBeenCalled();
  front.now = true;
  await draw();
  expect(fetched).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});
