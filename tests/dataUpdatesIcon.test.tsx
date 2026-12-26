/**
 * @vitest-environment jsdom
 * New data at a source shows in one place, the header's data icon: it pulses with a count. The Galaxy map's menu entry
 * stays as it is, and asks nothing.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataUpdatesIcon } from "../src/client/DataUpdatesIcon";
import { AppMenuEntries } from "../src/client/header/AppMenuEntries";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

describe("a newer galaxy index", () => {
  it("lights the data icon, not the Galaxy map entry", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(String(url));
      const body = String(url).includes("data-downloads/due") ? { ok: true, due: 1, labels: ["Galaxy index"] } : { present: true, updateAvailable: true, extrasMissing: 1 };
      return { ok: true, json: async () => body };
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    const open = new Proxy({}, { get: () => () => undefined }) as Parameters<typeof AppMenuEntries>[0]["open"];
    await act(async () => {
      root.render(
        <>
          <DataUpdatesIcon />
          <AppMenuEntries feederAvailable={false} ownerTools={false} open={open} asMenu={false} />
        </>,
      );
    });
    const lit = [...host.querySelectorAll(".is-update-due")];
    expect(lit.map((e) => e.getAttribute("aria-label"))).toEqual(["Download / update data: 1 with newer data"]);
    expect(host.querySelector('[aria-label="Galaxy map"]')).not.toBeNull();
    expect(asked).toEqual(["/api/data-downloads/due"]);
    await act(async () => root.unmount());
  });
});
