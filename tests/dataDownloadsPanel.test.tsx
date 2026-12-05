/**
 * @vitest-environment jsdom
 *
 * Options → Download / update data (src/client/options/DataDownloadsPanel.tsx; owner 2026-12-05): the button opens the
 * panel, each row shows what is here and what is newest with its own button, and "Update all" counts the due rows.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { DataDownloadsButton } from "../src/client/options/DataDownloadsPanel";
import type { DataDownloadDTO, DataDownloadsDTO } from "../src/shared/dataDownloads";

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
  for (let i = 0; i < 6; i++) await act(async () => await Promise.resolve());
};

const row = (key: DataDownloadDTO["key"], label: string, state: DataDownloadDTO["state"], extra: Partial<DataDownloadDTO> = {}): DataDownloadDTO => ({
  key,
  label,
  source: "release",
  what: "what it is for",
  present: state !== "missing",
  here: state === "missing" ? null : "92.2k stations · dump 2026-11-20",
  latest: "93.0k stations · dump 2026-12-01",
  bytes: 12_400_000,
  state,
  downloading: null,
  error: null,
  ...extra,
});

describe("Download / update data", () => {
  it("opens the panel: rows with here and newest, a button each, Update all for the due ones", async () => {
    const snap: DataDownloadsDTO = {
      ok: true,
      allRunning: false,
      rows: [
        row("stations", "Stations", "update"),
        row("neutrons", "Neutron stars", "current"),
        row("finder", "Finder index", "missing"),
        row("carriers", "Fleet carriers", "update", { source: "edastro", waitMs: 3 * 3_600_000, bytes: null }),
      ],
    };
    const calls: string[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return new Response(JSON.stringify(snap), { status: 200 });
    }) as typeof fetch;
    act(() => root.render(<DataDownloadsButton />));
    const open = host.querySelector("button")!;
    expect(open.textContent).toBe("Download / update data…");
    act(() => open.click());
    await flush();
    const text = document.body.textContent!;
    expect(text).toContain("92.2k stations · dump 2026-11-20");
    expect(text).toContain("93.0k stations · dump 2026-12-01 · 12 MB");
    expect(text).toContain("Update available");
    expect(text).toContain("Not downloaded");
    const buttons = [...document.querySelectorAll(".modal-panel--data-dl button")].map((b) => b.textContent);
    expect(buttons).toContain("Update all (1)");
    expect(buttons).toContain("Update");
    expect(buttons).toContain("Download");
    expect(buttons).toContain("Download again");
    expect(buttons).toContain("EDAstro again in 3 h");
    const upd = [...document.querySelectorAll(".modal-panel--data-dl button")].find((b) => b.textContent === "Update")! as HTMLButtonElement;
    act(() => upd.click());
    await flush();
    expect(calls).toContain("POST /api/data-downloads/stations");
    const all = [...document.querySelectorAll(".modal-panel--data-dl button")].find((b) => b.textContent === "Update all (1)")! as HTMLButtonElement;
    act(() => all.click());
    await flush();
    expect(calls).toContain("POST /api/data-downloads/all");
  });
});
