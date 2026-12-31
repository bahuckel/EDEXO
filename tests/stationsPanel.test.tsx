// @vitest-environment jsdom
/** The Stations tab with and without EDEXO-API and the station file, and how it words when a station was last seen. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seenText, StationsPanel } from "../src/client/StationsPanel";
import { mount, settle, stubFetch } from "./helpers/engFixture";

const openInEdexoBrowser = vi.hoisted(() => vi.fn((_url: string) => true));
vi.mock("../src/client/tabs/browserOpen", async (real) => ({ ...(await real<object>()), openInEdexoBrowser }));

const PORT = { name: "Live Port", system: "Sys", x: 1, y: 0, z: 0, type: "Coriolis Starport", pad: "L", distanceLs: 10, services: ["Refuel"], updated: new Date(Date.now() - 12 * 60_000).toISOString(), distanceLy: 1, sys: -1 };
let view: ReturnType<typeof mount>;
let calls: { url: string }[];
let status: Record<string, unknown>;
let live: boolean;
let more: { name: string; deployingUntil: string }[];

beforeEach(() => {
  live = true;
  more = [];
  status = { present: false, live: true, release: null };
  calls = stubFetch((url) => {
    if (url.startsWith("/api/stations/status")) return { body: status };
    if (url.startsWith("/api/stations/nearest"))
      return { body: { from: { x: 0, y: 0, z: 0 }, live, stations: [PORT, ...more.map((m) => ({ ...PORT, ...m }))] } };
    return { body: {} };
  });
  view = mount();
});
afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
});

const asked = () => calls.filter((c) => c.url.startsWith("/api/stations/nearest")).length;

describe("the Stations tab", () => {
  it("searches without the station file while EDEXO-API answers, and says how long ago the station was seen", async () => {
    view.render(<StationsPanel from={{ x: 0, y: 0, z: 0 }} />);
    await settle();
    await vi.waitFor(() => expect(view.host.textContent).toContain("Live Port"));
    expect(view.host.textContent).toContain("Live from EDEXO-API");
    expect(view.host.textContent).toContain("12 min ago");
    expect(asked()).toBe(1);
    // Its page on Inara, in the form Inara documents for links; the words say it is a way there, not where the row is from.
    const link = view.host.querySelector<HTMLAnchorElement>("a.stations-inara")!;
    expect(link.href).toBe("https://inara.cz/elite/station/?search=Live%20Port%20%5BSys%5D");
    expect(link.textContent).toBe("View on Inara");
    expect(link.title).toContain("Nothing in this list comes from Inara.");
    // Clicked, that very address is what the Browser tab is asked to open.
    act(() => link.click());
    expect(openInEdexoBrowser).toHaveBeenCalledExactlyOnceWith(link.href);
    // By name only the file is searched.
    expect(view.host.querySelector("input")).toBeNull();
  });

  it("asks nothing while neither can answer, and looks again whether EDEXO-API can by now", async () => {
    vi.useFakeTimers();
    try {
      status = { present: false, live: false, release: null };
      view.render(<StationsPanel from={{ x: 0, y: 0, z: 0 }} />);
      await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
      expect(asked()).toBe(0);
      expect(view.host.textContent).not.toContain("Live from EDEXO-API");
      status = { present: false, live: true, release: null };
      await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
      expect(asked()).toBe(1);
      expect(view.host.textContent).toContain("Live Port");
      const looks = () => calls.filter((c) => c.url.startsWith("/api/stations/status")).length;
      const had = looks();
      await act(async () => void (await vi.advanceTimersByTimeAsync(120_000)));
      expect(looks()).toBe(had);
    } finally {
      vi.useRealTimers();
    }
  });

  it("marks a new station in deployment until the weekly restart, and no longer", async () => {
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    more = [
      { name: "New Port", deployingUntil: at(3_600_000) },
      { name: "Opened Port", deployingUntil: at(-1000) },
    ];
    view.render(<StationsPanel from={{ x: 0, y: 0, z: 0 }} />);
    await settle();
    await vi.waitFor(() => expect(view.host.textContent).toContain("Opened Port"));
    const marks = [...view.host.querySelectorAll<HTMLElement>("tbody tr")].map((tr) => tr.querySelector<HTMLElement>(".eng-badge")?.textContent ?? "");
    expect(marks).toEqual(["", "in deployment", ""]);
    expect(view.host.querySelector<HTMLElement>(".eng-badge")!.title).toContain("weekly restart");
  });

  it("says when the stations are the file's because EDEXO-API did not answer", async () => {
    status = { present: true, live: true, release: null, stations: 5, dump: "2026-10-12", services: ["Refuel"] };
    live = false;
    view.render(<StationsPanel from={{ x: 0, y: 0, z: 0 }} />);
    await settle();
    await vi.waitFor(() => expect(view.host.textContent).toContain("EDEXO-API did not answer just now, so from the file: 5 stations"));
    expect(view.host.textContent).not.toContain("Live from EDEXO-API");
  });

  it("words a docking's time by how long ago, the file's day as it is", () => {
    const now = Date.parse("2026-10-20T12:00:00Z");
    expect(seenText("2026-10-20T11:59:50Z", now)).toBe("just now");
    expect(seenText("2026-10-20T11:15:00Z", now)).toBe("45 min ago");
    expect(seenText("2026-10-19T12:00:00Z", now)).toBe("24 h ago");
    expect(seenText("2026-10-12T12:00:00Z", now)).toBe("2026-10-12");
    expect(seenText("2026-10-20", now)).toBe("2026-10-20");
    expect(seenText(null, now)).toBe("—");
  });
});
