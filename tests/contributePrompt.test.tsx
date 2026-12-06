// @vitest-environment jsdom
/**
 * The one-time "share your discoveries?" question (owner 2026-12-06), and the EDEXO-API box in Options.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AppSnapshot } from "../src/shared/types.js";
import { ContributePrompt } from "../src/client/ContributePrompt";
import { EdexoApiUploadPanel } from "../src/client/OptionsPanels";

let root: Root | null = null;
let host: HTMLDivElement;
const win = window as unknown as { edexoElectron?: unknown };
const snap = (due: boolean) => ({ contributePromptDue: due }) as unknown as AppSnapshot;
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

const show = (due: boolean) =>
  act(() => {
    root!.render(<ContributePrompt snap={snap(due)} />);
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
});

describe("Send to EDEXO-API panel", () => {
  it("says the name is not sent, posts its own setting, shows what waits", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
    vi.stubGlobal("fetch", fetchMock);
    act(() => {
      root!.render(<EdexoApiUploadPanel state={{ enabled: false, sent: 0, failed: 0, pending: 0 }} />);
    });
    expect(host.textContent).toContain("Your CMDR name is not sent");
    await act(async () => {
      host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
      await new Promise((r) => setTimeout(r, 0));
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/settings/edexo-api-upload");
    expect(JSON.parse(init.body as string)).toEqual({ enabled: true });
    act(() => {
      root!.render(<EdexoApiUploadPanel state={{ enabled: true, sent: 40, failed: 0, pending: 7 }} />);
    });
    expect(host.textContent).toContain("40 sent, 7 waiting to be sent");
  });
});
