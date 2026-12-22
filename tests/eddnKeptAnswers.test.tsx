/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../src/client/tabs/TabHost", () => ({ useTabInFront: () => true }));
const api = vi.hoisted(() => ({ bodies: vi.fn(), body: vi.fn() }));
vi.mock("../src/client/eddn/eddnCollectClient", async (orig) => ({ ...(await orig<object>()), eddnCollect: api }));
import { EddnKeptView } from "../src/client/eddn/EddnKeptView";
import { UiFeedbackProvider } from "../src/client/ui/feedback";

const row = (key: string) => ({ key, body: `Body ${key}`, system: "Sys", rules: [], values: {}, keptAt: "2026-12-01T00:00:00Z", lastAt: "2026-12-01T00:00:00Z" });
beforeEach(() => vi.useFakeTimers());

/** The kept list and a body's details: an answer that comes late never replaces what was asked for after it. */
it("keeps to the newest answer, and says so when a body's details cannot be read", async () => {
  const waiting: ((d: unknown) => void)[] = [];
  api.bodies.mockImplementation(() => new Promise((r) => waiting.push(r)));
  api.body.mockResolvedValue(null);
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <UiFeedbackProvider>
        <EddnKeptView status={null} />
      </UiFeedbackProvider>,
    ),
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(5000)));
  expect(waiting).toHaveLength(2);
  await act(async () => waiting[1]!({ total: 1, rows: [row("new")] }));
  await act(async () => waiting[0]!({ total: 1, rows: [row("old")] }));
  expect(host.textContent).toContain("Body new");
  expect(host.textContent).not.toContain("Body old");
  await act(async () => host.querySelector<HTMLElement>("[aria-expanded]")!.click());
  expect(host.textContent).toContain("could not be read");
  await act(async () => root.unmount());
  vi.useRealTimers();
});
