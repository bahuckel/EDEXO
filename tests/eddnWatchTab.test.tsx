// @vitest-environment jsdom
/**
 * The EDDN watch tab (plan-01122026-eddn-watch §4b; owner, 2026-12-01: "openable in a new tab in EDEXO,
 * displaying what we saw until now ... with an option to scan for specific entries and notify on the main screen only
 * when its tab is opened (even if its not clicked)"): the seen list and its search, the alerts while the tab is open,
 * and the tab itself.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { feedKey, feedTerms, feedText, WatchFeed } from "../src/server/eddn/watchFeed";
import type { WatchEvent } from "../src/server/eddn/watchEvents";
import { EddnTabAlerts, EDDN_ALERT_EVERY_MS } from "../src/client/eddn/EddnTabAlerts";
import { eddnTabStore } from "../src/client/eddn/eddnTabStore";
import { UiFeedbackProvider } from "../src/client/ui/feedback";
import { TAB_SCREENS } from "../src/client/tabs/tabStore";
import { EddnWatchScreen } from "../src/client/eddn/EddnWatchScreen";
import { noticesShownHere } from "../src/client/thisPc";
import { notifyBodyForDevice, notifySettingsForDevice } from "../src/server/routes/noticesRoutes";
import { ROUTE_REACH } from "../src/server/routeReach";
import type { NotifySettingsDTO } from "../src/shared/notices";

const where = { systemId64: "1", system: "Test System", pos: { x: 3, y: 4, z: 0 }, at: "2026-12-01T10:00:00Z", software: "EDMC" };
const scan = (scanFacts: Record<string, unknown>, over: Partial<WatchEvent> = {}): WatchEvent =>
  ({ ...where, kind: "scan", bodyId: 1, body: "Test System 1", scan: scanFacts, discovered: true, mapped: true, footfall: null, ...over }) as WatchEvent;

describe("the seen list", () => {
  it("puts each event in words", () => {
    expect(feedText(scan({ starType: "WO", subclass: 0, luminosity: "VII" }))).toBe("Wolf-Rayet star (WO0 VII)");
    expect(feedText(scan({ planetClass: "High metal content body", landable: true, terraformState: "Terraformable", atmosphere: "thin argon atmosphere", surfaceGravity: 1.96, surfaceTemperature: 165.4 }, { discovered: false } as never))).toBe(
      "High metal content body, landable, terraformable, thin argon atmosphere, 0.20 g, 165 K, undiscovered",
    );
    expect(feedText({ ...where, kind: "signals", bodyId: 1, body: "B", bio: 3, geo: null, genuses: ["$Codex_Ent_Bacterial_Genus_Name;"] })).toBe("3 biological signals: Bacterium");
    expect(feedText({ ...where, kind: "organic", bodyId: 1, body: "B", species: "$Codex_Ent_Bacterial_04_Name;", variant: null, genus: null }, () => null)).toBe("$Codex_Ent_Bacterial_04_Name; (organic scan)");
    expect(
      feedText({ ...where, kind: "codex", bodyId: null, body: null, token: "$Codex_Ent_Green_Sudarsky_Class_I_Name;", name: "green sudarsky class i", entryId: 1, category: null, subCategory: null, region: null }, (t) =>
        t.includes("Green") ? "Green Gas Giant" : null,
      ),
    ).toBe("Codex: Green Gas Giant");
  });

  it("searches case, spaces and hyphens aside, any of several texts, and never a Helium-rich giant for a Helium one", () => {
    expect(feedKey("Earth-like")).toBe(feedKey("Earthlike"));
    expect(feedTerms(" Helium gas giant , ,Wolf-Rayet")).toEqual(["heliumgasgiant", "wolfrayet"]);
    const f = new WatchFeed();
    f.add(scan({ planetClass: "Helium rich gas giant" }));
    f.add(scan({ planetClass: "Helium gas giant" }));
    f.add(scan({ planetClass: "Earthlike body" }));
    f.add(scan({ starType: "WN" }));
    const texts = (q: string) => f.query({ q }, null).rows.map((r) => r.text);
    expect(texts("helium gas giant")).toEqual(["Helium gas giant"]);
    expect(texts("earth-like, wolf-rayet")).toEqual(["Wolf-Rayet star (WN)", "Earthlike body"]);
    // A system's name finds its events too.
    expect(f.query({ q: "test system" }, null).matched).toBe(4);
  });

  it("gives the newest first, what came after a number, the distance from him, and keeps only the last so many", () => {
    const f = new WatchFeed(3);
    for (let i = 0; i < 5; i++) f.add(scan({ planetClass: `Class ${i}` }));
    const all = f.query({}, { x: 0, y: 0, z: 0 });
    expect(all.rows.map((r) => r.seq)).toEqual([5, 4, 3]);
    expect(all).toMatchObject({ last: 5, held: 3, matched: 3, since: "2026-12-01T10:00:00Z" });
    expect(all.rows[0]!.distanceLy).toBe(5);
    expect(f.query({ after: 4 }, null).rows.map((r) => r.seq)).toEqual([5]);
    expect(f.query({ limit: 1 }, null)).toMatchObject({ matched: 3, rows: [expect.objectContaining({ seq: 5 })] });
    expect(new WatchFeed().query({}, null)).toEqual({ rows: [], last: 0, held: 0, matched: 0, since: null });
  });

  it("still finds the right rows after old ones are dropped in a block", () => {
    const f = new WatchFeed(3);
    for (let i = 0; i < 1004; i++) f.add(scan({ planetClass: `Class ${i}` }));
    // 1,004 > 3 + 1,000: trimmed to the last 3 (1001-1003), and each search key went with its row.
    expect(f.query({}, null).rows.map((r) => r.text)).toEqual(["Class 1003", "Class 1002", "Class 1001"]);
    expect(f.query({ q: "class 1002" }, null).rows.map((r) => r.seq)).toEqual([1003]);
    expect(f.query({ q: "class 5" }, null).matched).toBe(0);
  });
});

describe("the tab", () => {
  it("is a tab screen of its own, named EDDN watch", () => {
    expect(TAB_SCREENS.find((s) => s.kind === "eddn")?.label).toBe("EDDN watch");
  });

  it("lists what was heard, searches on Enter, and the alert tick waits for a search", async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // 1.4.4: the 1.4.3 list is the tab's "Everything heard" view; the collector's Kept view opens first.
    eddnTabStore.resetForTests({ view: "heard" });
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        asked.push(url);
        const body = url.startsWith("/api/settings/notify")
          ? { prefs: { eddnWatch: { on: true } }, eddn: null }
          : url.startsWith("/api/eddn/collect/")
            ? { ok: true, pending: 0, kept: 0, keptToday: 0, droppedByRule: 0, recent: [], byEvent: {}, bySoftware: {}, rules: [], codexRows: 0 }
            : {
              rows: [{ seq: 2, at: "2026-12-01T10:00:05Z", kind: "codex", system: "Far System", body: null, text: "Codex: Green Gas Giant", software: null, distanceLy: 12.4 }],
              last: 2,
              held: 2,
              matched: 2,
              since: "2026-12-01T09:58:00Z",
            };
        return { ok: true, json: async () => body };
      }),
    );
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() =>
      root.render(
        <UiFeedbackProvider>
          <EddnWatchScreen onClose={() => {}} />
        </UiFeedbackProvider>,
      ),
    );
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(host.textContent).toContain("Codex: Green Gas Giant");
    expect(host.textContent).toContain("12 ly");
    expect(host.textContent).toContain("2 heard since 09:58 UTC");
    const tick = [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((b) => b.nextElementSibling?.textContent?.startsWith("Alert me"));
    expect(tick?.disabled).toBe(true);
    const input = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      set.call(input, "  green gas giant ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(eddnTabStore.get().query).toBe("green gas giant");
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
    expect(asked.some((u) => u.includes("q=green+gas+giant"))).toBe(true);
    expect(tick?.disabled).toBe(false);
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    eddnTabStore.resetForTests();
  });
});

describe("not on the phone (owner 2026-12-01: \"Do not show on phone\")", () => {
  it("leaves the EDDN watch's notices out of a phone's bell and HUD, and keeps them on the PC", () => {
    const items = [
      { id: "a", kind: "record", read: false },
      { id: "b", kind: "eddn", read: false },
      { id: "c", kind: "ggg", read: true },
    ];
    expect(noticesShownHere(items, true).map((n) => n.id)).toEqual(["a", "b", "c"]);
    expect(noticesShownHere(items, false).map((n) => n.id)).toEqual(["a", "c"]);
  });

  it("tells a phone nothing of the watch's settings or state, and ignores what it sends for it", () => {
    const s = { prefs: { eddnWatch: { on: true }, chime: true }, eddn: { state: "connected" } } as unknown as NotifySettingsDTO;
    expect(notifySettingsForDevice(s, true)).toBe(s);
    const phone = notifySettingsForDevice(s, false) as unknown as Record<string, Record<string, unknown>>;
    expect(phone.eddn).toBeUndefined();
    expect(phone.prefs).toEqual({ chime: true });
    expect(notifyBodyForDevice({ eddnWatch: { on: true }, chime: false }, false)).toEqual({ chime: false });
    expect(notifyBodyForDevice({ eddnWatch: { on: true } }, true)).toEqual({ eddnWatch: { on: true } });
  });

  it("serves the seen list and the finds list to the PC only", () => {
    expect(ROUTE_REACH["GET /api/eddn/feed"]).toBe("pc");
    expect(ROUTE_REACH["GET /api/eddn/finds"]).toBe("pc");
  });
});

describe("alerts on the main screen while the tab is open", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    eddnTabStore.resetForTests();
  });

  const row = (seq: number, text: string) => ({ seq, at: "2026-12-01T10:00:00Z", kind: "scan", system: "Far System", body: "Far System 2", text, software: null, distanceLy: 1234.5 });
  const stub = (pages: unknown[]) => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        const p = pages[Math.min(calls.length - 1, pages.length - 1)];
        return { ok: true, json: async () => p };
      }),
    );
    return calls;
  };
  const mount = (open: boolean) =>
    act(() => {
      root.render(
        <UiFeedbackProvider>
          <EddnTabAlerts open={open} />
        </UiFeedbackProvider>,
      );
    });
  const flush = async () => {
    await act(async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    });
  };

  it("is silent at first, then tells each new match as a toast, and stops when the tab is closed", async () => {
    eddnTabStore.set({ query: "Helium gas giant", alerts: true });
    const calls = stub([
      { rows: [], last: 40, held: 40, matched: 0, since: null },
      { rows: [row(41, "Helium gas giant")], last: 45, held: 45, matched: 1, since: null },
      { rows: [], last: 50, held: 50, matched: 0, since: null },
    ]);
    mount(true);
    await flush();
    expect(calls[0]).toContain("limit=1");
    expect(document.body.textContent).not.toContain("EDDN:");
    await act(async () => {
      vi.advanceTimersByTime(EDDN_ALERT_EVERY_MS);
    });
    await flush();
    expect(calls[1]).toContain("after=40");
    expect(calls[1]).toContain("q=Helium+gas+giant");
    expect(document.body.textContent).toContain("EDDN: Helium gas giant — Far System 2, 1,235 ly");
    // Closed: nothing more is asked.
    mount(false);
    const asked = calls.length;
    await act(async () => {
      vi.advanceTimersByTime(EDDN_ALERT_EVERY_MS * 3);
    });
    await flush();
    expect(calls.length).toBe(asked);
  });

  it("asks nothing while the alerts are unticked or there is no search", async () => {
    const calls = stub([{ rows: [], last: 1, held: 1, matched: 0, since: null }]);
    eddnTabStore.set({ query: "Helium gas giant", alerts: false });
    mount(true);
    await flush();
    eddnTabStore.set({ query: "", alerts: true });
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(EDDN_ALERT_EVERY_MS * 2);
    });
    expect(calls).toEqual([]);
  });

  it("tells more than three new matches as one line", async () => {
    eddnTabStore.set({ query: "neutron", alerts: true });
    stub([
      { rows: [], last: 1, held: 1, matched: 0, since: null },
      { rows: [5, 4, 3, 2, 1].map((s) => row(s + 1, `Neutron star ${s}`)), last: 6, held: 6, matched: 5, since: null },
    ]);
    mount(true);
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(EDDN_ALERT_EVERY_MS);
    });
    await flush();
    expect(document.body.textContent).toContain("EDDN: 2 more for “neutron” — see the EDDN watch tab");
  });
});
