/**
 * @vitest-environment jsdom
 *
 * Options › Research (src/client/options/OwnerToolsPanel.tsx; owner 2026-12-05: "Only in my .exe, not shipping to
 * others"): nothing at all unless the server says the owner tools are on.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { OwnerToolsPanel } from "../src/client/options/OwnerToolsPanel";

let host: HTMLDivElement;
let root: Root;
const realFetch = globalThis.fetch;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  globalThis.fetch = realFetch;
});
const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve());
};

describe("Options › Research", () => {
  it("renders nothing in a build without the owner tools (the route answers 404)", async () => {
    globalThis.fetch = (async () => new Response("", { status: 404 })) as typeof fetch;
    act(() => root.render(<OwnerToolsPanel />));
    await flush();
    expect(host.textContent).toBe("");
  });

  it("shows both trackers when they are on", async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: true, on: true }), { status: 200 })) as typeof fetch;
    act(() => root.render(<OwnerToolsPanel />));
    await flush();
    expect(host.textContent).toContain("Research (your exe only)");
    expect(host.textContent).toContain("Gas giants worth a photo");
    expect(host.textContent).toContain("Body count tracker");
    expect(host.textContent).toContain("Materials by metallicity");
  });
});
