// @vitest-environment jsdom
/**
 * The one-time "share your discoveries?" question, with EDEXO-API greyed out while it is not answering.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AppSnapshot } from "../src/shared/types.js";
import { ContributePrompt } from "../src/client/ContributePrompt";

let root: Root | null = null;
let host: HTMLDivElement;
const win = window as unknown as { edexoElectron?: unknown };
const snap = (due: boolean, down = false) =>
  ({ contributePromptDue: due, edexoApiUpload: { down } }) as unknown as AppSnapshot;
const q = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root?.unmount();
  root = createRoot(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  delete win.edexoElectron;
  vi.unstubAllGlobals();
});

const show = (due: boolean, down = false) =>
  act(() => {
    root!.render(<ContributePrompt snap={snap(due, down)} />);
  });

async function click(id: string) {
  await act(async () => {
    q(id)!.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("the one-time share question", () => {
  it("shows in the desktop app only, and only when due", () => {
    show(true);
    expect(q("contribute-prompt")).toBeNull(); // a browser or a phone: never
    win.edexoElectron = {};
    show(false);
    expect(q("contribute-prompt")).toBeNull();
    show(true);
    expect(q("contribute-prompt")).not.toBeNull();
    expect(document.body.textContent).toContain("costs you nothing");
    expect(document.body.textContent).toContain("EDEXO-API never gets your CMDR name");
  });

  it("both boxes ticked, Next highlighted and focused, Skip for now the darker one", () => {
    win.edexoElectron = {};
    show(true);
    expect((q("contribute-eddn") as HTMLInputElement).checked).toBe(true);
    expect((q("contribute-edexo-api") as HTMLInputElement).checked).toBe(true);
    const next = q("contribute-share") as HTMLButtonElement;
    const skip = q("contribute-not-now") as HTMLButtonElement;
    expect([next.textContent, skip.textContent]).toEqual(["Next", "Skip for now"]);
    expect(next.className).toContain("ui-btn--primary");
    expect(skip.className).toContain("ui-btn--secondary");
    expect(document.activeElement).toBe(next);
  });

  it("Share sends the ticks, Not now sends none, either closes it", async () => {
    win.edexoElectron = {};
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
    vi.stubGlobal("fetch", fetchMock);
    show(true);
    await click("contribute-eddn"); // untick EDDN
    await click("contribute-share");
    expect(q("contribute-prompt")).toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/settings/contribute-prompt");
    expect(JSON.parse(init.body as string)).toEqual({ eddn: false, edexoApi: true });

    act(() => root!.unmount());
    root = createRoot(host);
    show(true);
    await click("contribute-not-now");
    expect(q("contribute-prompt")).toBeNull();
    expect(JSON.parse((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as string)).toEqual({
      eddn: false,
      edexoApi: false,
    });
  });

  it("while EDEXO-API is not answering: its box is greyed out and unticked, Share sends EDDN only", async () => {
    win.edexoElectron = {};
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
    vi.stubGlobal("fetch", fetchMock);
    show(true, true);
    const box = q("contribute-edexo-api") as HTMLInputElement;
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(false);
    expect(document.body.textContent).toContain("it is not answering right now, so its box waits");
    await click("contribute-share");
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({
      eddn: true,
      edexoApi: false,
    });
  });
});
