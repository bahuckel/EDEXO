// @vitest-environment jsdom
/**
 * Review R29 (2026-12-03): My discoveries fetches one list per tab. Leaving a tab before its list arrived dropped the
 * answer, and coming back fetched it again (the Bodies list is 23 MB). A list asked for is kept and asked for once.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MyExobiologyModal } from "../src/client/MyExobiologyModal";

let root: Root | null = null;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root?.unmount());
  vi.unstubAllGlobals();
});

describe("My discoveries' tabs", () => {
  it("keeps a list that arrives after its tab was left, and asks for it once", async () => {
    const asked: string[] = [];
    const waiting: (() => void)[] = [];
    vi.stubGlobal("fetch", (url: string) => {
      const list = new URL(url, "http://x").searchParams.get("list")!;
      asked.push(list);
      return new Promise((resolve) =>
        waiting.push(() => resolve(new Response(JSON.stringify({ generatedAt: "2026-12-03T10:00:00Z", systems: [], bodies: [], stars: [] }), { status: 200 }))),
      );
    });
    await act(async () => root!.render(<MyExobiologyModal entries={[]} onClose={() => undefined} />));
    const tab = (name: string) => [...host.ownerDocument.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.trim() === name)!;
    await act(async () => tab("Bodies").click());
    await act(async () => tab("Stars").click());
    await act(async () => {
      for (const go of waiting.splice(0)) go();
    });
    await act(async () => tab("Bodies").click());
    expect(asked.filter((l) => l === "bodies")).toHaveLength(1);
  });
});
