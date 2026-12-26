/**
 * @vitest-environment jsdom
 *
 * The galaxy map's side panel for any picked system (client/galaxyMap/SelectionAside.tsx, client/galaxy3d/SystemMore.tsx):
 * what it holds, the buttons that open it in the app, and the boxel preview that goes when the panel closes.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoxelPreviewDTO } from "../src/shared/dto/boxelPreview.js";
import type { SystemAboutDTO } from "../src/shared/dto/systemAbout.js";
import type { Selection } from "../src/client/galaxy3d/engineTypes";
import { markerSystem, type PickLookups } from "../src/client/galaxy3d/pickedSystem";
import { forgetSystemFacts } from "../src/client/galaxy3d/systemFacts";
import { SystemMore } from "../src/client/galaxy3d/SystemMore";
import { SelectionAside } from "../src/client/galaxyMap/SelectionAside";
import { useBoxelPreview, type BoxelPreviewState } from "../src/client/galaxyMap/useBoxelPreview";
import { OPEN_SCREEN_EVENT, tabStore } from "../src/client/tabs/tabStore";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NAME = "Eol Prou AB-C d1-7";
const about = (extra: Partial<SystemAboutDTO> = {}): SystemAboutDTO => ({
  name: NAME, addr: "123", jumpLy: 50, visitedAt: null, visited: false, firstDiscovered: null, kind: null, bookmarks: [], pois: [], carriers: { count: 0, shown: [] }, ...extra,
});
const values = {
  addr: "123", name: NAME, state: "ok", source: "edexo-api", bodyCount: 3, bodyTotal: 3, missing: 0, fssCr: 1, dssCr: 0, dssBodies: 0, totalCr: 1, bioCr: 0, codexNew: 0, codexFirst: 0, bodies: [], fetchedAt: null,
  contents: { stars: [{ type: "K", n: 2 }], planets: [{ type: "Icy body", n: 4 }, { type: "Water world", n: 1 }], landable: 3, landableAtmosphere: 1, terraformable: 0, ringed: 1, volcanic: 0, clusters: 5, farthestLs: 1200 },
};
const preview = (extra: Partial<BoxelPreviewDTO> = {}): BoxelPreviewDTO => ({
  prefix: "Eol Prou AB-C d1-", name: "Eol Prou AB-C d1", massCode: "d", cubeLy: 80, origin: [0, 0, 0], end: 8,
  systems: [
    { n: 7, x: 1, y: 1, z: 1, state: "known", star: "K" },
    { n: 8, x: 2, y: 2, z: 2, state: "predicted", placed: true, star: "G?", starPredicted: true },
  ],
  visited: 0, known: 1, predicted: 1, unplaced: 7, exact: 0.99, lookup: { state: "done" }, ...extra,
});

let host: HTMLElement;
let root: Root;
let asked: string[];
let answers: Record<string, unknown>;
beforeEach(() => {
  forgetSystemFacts();
  localStorage.clear();
  tabStore.resetForTests();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  asked = [];
  answers = { "/api/system/about": about(), "/api/route/system-values": values, "/api/boxel/preview": preview(), "/api/ui/view-system": { ok: true }, "/api/expedition/lookup": {} };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${url}${init?.body ? ` ${String(init.body)}` : ""}`);
    const a = answers[url.split("?")[0]!];
    return new Response(JSON.stringify(a ?? {}), { status: a ? 200 : 404 });
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const show = (el: ReactNode) => act(async () => root.render(el));
const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name)!;
const system = { name: NAME, addr: null, x: 10, y: 0, z: 0 };
const marker = (layer: string, id: string): Selection => ({ kind: "marker", layer, id, x: 10, y: 0, z: 0 });
const none: BoxelPreviewState = { prefix: null, data: null, error: false, show: vi.fn(), hide: vi.fn() };
const engine = { current: { select: vi.fn(), flyTo: vi.fn(), setMarkers: vi.fn(), setPathLine: vi.fn() } } as never;

describe("what the panel says of any system", () => {
  it("its distance and jumps, your visit and bookmark, and what it holds", async () => {
    answers["/api/system/about"] = about({
      visitedAt: "2026-12-01T12:00:00Z", visited: true, firstDiscovered: true, kind: "colony",
      bookmarks: [{ body: "A 3", tags: ["Scenic"], note: "Two rings" }],
      pois: [1, 2, 3, 4].map((i) => ({ name: `Place ${i}`, typeLabel: "Nebula", summary: "", rating: null, url: null })),
      carriers: { count: 2, shown: [{ callsign: "AAA-111", name: "First", lastSeenDays: 0 }, { callsign: "BBB-222", name: "", lastSeenDays: 3 }] },
    });
    await show(<SystemMore system={system} ship={{ x: 130, y: 0, z: 0 }} />);
    const text = host.textContent!;
    expect(text).toContain("120 ly from your ship, about 3 jumps");
    expect(text).toMatch(/you were here on 1 Dec 2026 · you discovered it · a player colony/);
    expect(text).toContain("★ A 3 · Scenic");
    expect(text).toContain("Two rings");
    // The rare world first.
    expect([...host.querySelectorAll(".g3d-contents li")].map((li) => li.textContent)).toEqual(["K-type star ×2", "1 Water world", "4 icy"]);
    expect(text).toContain("3 landable (1 with an atmosphere) · 1 with rings · asteroid belts · farthest body 1,200 ls out");
    expect(text).toContain("1 more points of interest");
    expect(text).toContain("2 fleet carriers last seen here: First (today), BBB-222 (3 d ago)");
  });

  it("names the system behind a mark of any layer", () => {
    const c = {
      extraData: { poi: { points: [[1, 2, 3, "The Place", "Colonia"]] } }, route: null, navShown: [], mine: new Map([["5", { name: "Mine" }]]), planStops: new Map(), jumpById: new Map(), expByKey: new Map(), expField: null,
      spanshPicked: new Map([["9", { starSystem: "Found", systemAddress: 9 }]]), searchHits: new Map(), codexSystems: new Map([["k", { name: "Codexed" }]]), neutronHops: [{ name: "Hop" }], jumpPicked: null, finderHitFor: () => null, boxel: preview(),
    } as unknown as PickLookups;
    const of = (layer: string, id: string) => markerSystem(marker(layer, id) as never, c);
    expect(of("you", "5")).toMatchObject({ name: "Mine", addr: "5", x: 10 });
    expect(of("neutron", "0")).toMatchObject({ name: "Hop", addr: null });
    expect(of("spansh", "9")).toMatchObject({ name: "Found", addr: "9" });
    expect(of("boxel", "8")).toMatchObject({ name: "Eol Prou AB-C d1-8" });
    expect(of("codex", "k")).toMatchObject({ name: "Codexed" });
    expect(of("plan", "33")).toEqual({ ordinal: 33 });
    expect(of("expedition", "x")).toBeNull();
  });
});

describe("the panel's buttons", () => {
  it("open the system in the System map, once its address is known", async () => {
    await show(<SelectionAside selection={marker("spansh", "9")} system={system} panel={null} engine={engine} boxel={none} />);
    await act(async () => button("Open in system map").click());
    expect(asked).toContain(`POST /api/ui/view-system {"systemAddress":123,"starSystem":"${NAME}"}`);
    expect(tabStore.get()).toMatchObject({ tabs: ["systemMap"], active: "systemMap" });
    await act(async () => button("Show on main screen").click());
    expect(tabStore.get().active).toBe("main");
  });

  it("with Tab view off ask the app to open its pop-up", async () => {
    tabStore.resetForTests({ on: false });
    const opened = vi.fn();
    window.addEventListener(OPEN_SCREEN_EVENT, opened);
    await show(<SelectionAside selection={marker("spansh", "9")} system={system} panel={null} engine={engine} boxel={none} />);
    await act(async () => button("Open in system map").click());
    window.removeEventListener(OPEN_SCREEN_EVENT, opened);
    expect((opened.mock.calls[0]![0] as CustomEvent).detail).toBe("systemMap");
    expect(tabStore.get().tabs).toEqual([]);
  });

  it("say so when the app could not open it, and do nothing without an address", async () => {
    delete answers["/api/ui/view-system"];
    await show(<SelectionAside selection={marker("spansh", "9")} system={system} panel={null} engine={engine} boxel={none} />);
    await act(async () => button("Open in system map").click());
    expect(host.textContent).toContain("Could not open it.");
    expect(tabStore.get().tabs).toEqual([]);
    forgetSystemFacts();
    answers["/api/system/about"] = about({ addr: null });
    await show(<SelectionAside key="2" selection={marker("spansh", "9")} system={{ ...system, name: "Nowhere" }} panel={null} engine={engine} boxel={none} />);
    expect(button("Open in system map").disabled).toBe(true);
    // A name of its own has no boxel.
    expect(button("Preview boxel")).toBeUndefined();
  });

  it("does not look up the bodies of a system nobody recorded", async () => {
    const boxel = { ...none, prefix: "Eol Prou AB-C d1-", data: preview() };
    await show(<SelectionAside selection={marker("boxel", "8")} system={{ ...system, name: "Eol Prou AB-C d1-8" }} panel={null} engine={engine} boxel={boxel} />);
    expect(asked.some((a) => a.includes("system-values"))).toBe(false);
    expect(button("Hide boxel").getAttribute("aria-pressed")).toBe("true");
    await show(<SelectionAside selection={marker("boxel", "7")} system={system} panel={null} engine={engine} boxel={boxel} />);
    expect(asked.some((a) => a.includes("system-values"))).toBe(true);
  });
});

describe("the boxel preview", () => {
  it("asks again after an answer that got lost", async () => {
    vi.useFakeTimers();
    let state!: BoxelPreviewState;
    const Probe = () => {
      state = useBoxelPreview({ engine: { current: null } as never, stats: null, selection: marker("you", "5") });
      return null;
    };
    answers["/api/boxel/preview"] = preview({ lookup: { state: "queued" } });
    await show(<Probe />);
    await act(async () => state.show(NAME));
    delete answers["/api/boxel/preview"];
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(state).toMatchObject({ error: false, data: { lookup: { state: "queued" } } });
    answers["/api/boxel/preview"] = preview({ known: 2, lookup: { state: "done", source: "edexo-api" } });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(state.data?.known).toBe(2);
    await act(async () => state.hide());
  });

  it("draws the systems and their cube, looks the boxel up once, and goes with the panel", async () => {
    vi.useFakeTimers();
    const e = { setMarkers: vi.fn(), setPathLine: vi.fn(), flyTo: vi.fn() };
    let state!: BoxelPreviewState;
    const Probe = ({ sel }: { sel: Selection | null }) => {
      state = useBoxelPreview({ engine: { current: e } as never, stats: null, selection: sel });
      return null;
    };
    answers["/api/boxel/preview"] = preview({ lookup: { state: "none" } });
    await show(<Probe sel={marker("you", "5")} />);
    await act(async () => state.show(NAME));
    expect(state.data?.lookup.state).toBe("queued");
    expect(asked.filter((a) => a.startsWith("POST /api/expedition/lookup"))).toHaveLength(1);
    expect(e.setMarkers.mock.lastCall![1]).toHaveLength(2);
    expect(e.setPathLine.mock.lastCall![1]).toHaveLength(16);
    expect(e.flyTo).toHaveBeenCalledTimes(1);
    // The look-up came in: more systems, the camera stays.
    answers["/api/boxel/preview"] = preview({ known: 2, lookup: { state: "done", source: "edexo-api" } });
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(state.data?.known).toBe(2);
    expect(e.flyTo).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(asked.filter((a) => a.startsWith("GET /api/boxel/preview"))).toHaveLength(2);
    // Another of its systems picked: it stays. The panel closed: it goes.
    await show(<Probe sel={marker("boxel", "8")} />);
    expect(state.prefix).toBe("Eol Prou AB-C d1-");
    await show(<Probe sel={null} />);
    expect(state).toMatchObject({ prefix: null, data: null });
    expect(e.setMarkers.mock.lastCall![1]).toEqual([]);
    expect(e.setPathLine.mock.lastCall![1]).toEqual([]);
  });
});
