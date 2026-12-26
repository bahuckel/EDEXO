/**
 * @vitest-environment jsdom
 * What there is to download shows in one place, the header's data icon: a plain count. The Galaxy map's menu entry stays
 * as it is, and asks nothing.
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataUpdatesIcon } from "../src/client/DataUpdatesIcon";
import { AppMenuEntries } from "../src/client/header/AppMenuEntries";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

describe("something to download", () => {
  it("is counted on the data icon, downloaded before or not, and not on the Galaxy map entry", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(String(url));
      const body = String(url).includes("data-downloads/due") ? { ok: true, newer: ["Galaxy index"], missing: ["Stations", "Neutron stars"] } : { present: true, updateAvailable: true, extrasMissing: 1 };
      return { ok: true, json: async () => body };
    });
    const host = document.createElement("div");
    const root = createRoot(host);
    const open = new Proxy({}, { get: () => () => undefined }) as Parameters<typeof AppMenuEntries>[0]["open"];
    await act(async () => {
      root.render(
        <>
          <DataUpdatesIcon />
          <AppMenuEntries feederAvailable={false} photoMode={false} open={open} asMenu={false} />
        </>,
      );
    });
    const icon = host.querySelector('[data-testid="data-updates"]')!;
    expect(icon.getAttribute("aria-label")).toBe("Download / update data: 3 to download");
    expect([...host.querySelectorAll('[data-testid="data-updates-count"]')].map((e) => e.textContent)).toEqual(["3"]);
    // Counts, never calls: the class that would make it stand out is the plain one.
    expect(icon.className).toBe("appbar-icon-btn data-updates-btn");
    expect(host.querySelector('[aria-label="Galaxy map"]')).not.toBeNull();
    expect(asked).toEqual(["/api/data-downloads/due"]);
    await act(async () => root.unmount());
  });
});
