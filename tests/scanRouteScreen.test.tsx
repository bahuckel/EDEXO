// @vitest-environment jsdom
/** The Scan route screen: its system's copy button, stops skipped and put back, kept per system on this PC. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScanRouteScreen } from "../src/client/scanRoute/ScanRouteScreen";
import { keep, MIN_KEY, readSkips, skippedIn, SKIPS_KEY, tellRouteSettings, withSkips } from "../src/client/scanRoute/routeAsk";
import { answerWith, screen, type Screen } from "./helpers/screen";

// No WebGL in jsdom: the view is a stand-in.
vi.mock("../src/client/scanRoute/scanRouteScene", () => ({
  createScanRouteScene: () => ({ show() {}, clear() {}, setShip() {}, setNames() {}, follow() {}, focus() {}, fit() {}, dispose() {} }),
}));

const body = (id: number, target: string | null) => ({
  id, name: `Test ${id}`, short: String(id), kind: id ? "planet" : "star", cls: id ? "Icy body" : "K", tag: null, pos: { x: id * 100, y: 0, z: 0 },
  viewPos: { x: 0, y: 0, z: 0 }, moon: false, group: String(id), fssCr: 500, dssCr: 2000, mapped: false, bioSignals: null, bioCr: null, codexNew: 0, codexFirst: 0, others: false, target,
}); // prettier-ignore
/** The server's answer: the route without what `skip` names, as scanRouteView.ts plans it. */
function view(url: string) {
  const q = new URL(url, "http://x").searchParams;
  const addr = q.get("addr") ?? "42";
  const [of, ids] = (q.get("skip") ?? "").split(":");
  const skip = of === addr ? ids!.split(",").map(Number) : [];
  const stops = [1, 2, 3];
  return {
    addr, name: "Test", source: "journal", state: "ok", atMs: 0, minDssCr: 0, bioMinCr: 0, codexOn: false,
    totals: { scanCr: 1, mappedCr: 2, currentCr: null, codexNew: 0, codexFirst: 0 }, startId: 0,
    bodies: [body(0, null), ...stops.map((i) => body(i, "dss"))],
    route: { order: stops.filter((i) => !skip.includes(i)), totalLs: 300 },
    ...(skip.length ? { skipped: stops.filter((i) => skip.includes(i)) } : {}),
    bodyCount: { known: 4, total: 4, missing: 0 }, routeDssCr: 0, routeBioCr: 0,
  }; // prettier-ignore
}
const ship = { addr: "42", atId: null, atFrom: null, targetId: null, fix: null, flight: "normal", netlog: { on: false, state: "off" } };
const answers = (url: string) =>
  url.startsWith("/api/scan-route/ship") ? ship : url.startsWith("/api/scan-route?") ? view(url) : url.startsWith("/api/galaxy/route") ? { position: null, system: "Test", route: [], mineRev: "1", navRoute: [] } : {};

let s: Screen | null = null;
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockReturnValue(document.body);
});
afterEach(() => {
  s?.close();
  s = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const stopsShown = () => [...document.querySelectorAll(".scan-route__stop strong")].map((e) => e.textContent);
const lastSkip = (asked: { url: string }[]) => new URL(asked.filter((a) => a.url.startsWith("/api/scan-route?")).at(-1)!.url, "http://x").searchParams.get("skip");

describe("the scan route screen", () => {
  it("copies the shown system's name", async () => {
    answerWith(answers);
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("isSecureContext", true);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    s = screen();
    await s.show(<ScanRouteScreen />);
    await s.click(s.button("Copy Test"));
    expect(writeText).toHaveBeenCalledWith("Test");
  });

  it("skips a stop, picks nothing by it, keeps it for the next time and puts it back", async () => {
    const asked = answerWith(answers);
    s = screen();
    await s.show(<ScanRouteScreen />);
    expect(stopsShown()).toEqual(["1", "2", "3"]);
    expect(lastSkip(asked)).toBeNull();
    await s.click(s.button("Skip 2"));
    expect(stopsShown()).toEqual(["1", "3"]);
    expect(lastSkip(asked)).toBe("42:2");
    expect(document.querySelector(".scan-route__detail")).toBeNull();
    expect(s.text()).toContain("Skipped");
    expect(s.button("put all back")).toBeUndefined();
    s.close();
    s = screen();
    await s.show(<ScanRouteScreen />);
    expect(stopsShown()).toEqual(["1", "3"]);
    await s.click(s.button("Skip 1"));
    expect(stopsShown()).toEqual(["3"]);
    await s.click(s.button("Put 2 back"));
    expect(stopsShown()).toEqual(["2", "3"]);
    await s.click(s.button("Skip 2"));
    await s.click(s.button("put all back"));
    expect(stopsShown()).toEqual(["1", "2", "3"]);
    expect(JSON.parse(localStorage.getItem(SKIPS_KEY)!)).toEqual([]);
  });

  it("asks for the route again when a plant is finished where the ship stands", async () => {
    vi.useFakeTimers();
    try {
      let plantsRev = 4;
      const asked = answerWith((url) => (url.startsWith("/api/scan-route/ship") ? { ...ship, atId: 1, plantsRev } : answers(url)));
      const routes = () => asked.filter((a) => a.url.startsWith("/api/scan-route?")).length;
      s = screen();
      await s.show(<ScanRouteScreen />);
      await act(() => vi.advanceTimersByTimeAsync(5000));
      const before = routes();
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(routes()).toBe(before);
      plantsRev++;
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(routes()).toBe(before + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells the app what is changed here, and nothing when it is only opened", async () => {
    answerWith(answers);
    const sent: unknown[] = [];
    const stop = tellRouteSettings((body) => sent.push(body));
    s = screen();
    await s.show(<ScanRouteScreen />);
    await new Promise((r) => setTimeout(r, 450));
    expect(sent).toEqual([]);
    await s.click(s.button("Skip 2"));
    expect(sent).toEqual([{ route: expect.objectContaining({ skips: [["42", [2]]] }) }]);
    stop();
  });

  it("a window with settings of its own offers them at its start, for an app that has none", () => {
    keep(MIN_KEY, "250000");
    const sent: unknown[] = [];
    tellRouteSettings((body) => sent.push(body))();
    expect(sent).toEqual([{ route: expect.objectContaining({ minDssCr: 250_000 }), ifUnset: true }]);
  });

  it("can take back a skip when it was the last stop", async () => {
    answerWith(answers);
    s = screen();
    await s.show(<ScanRouteScreen />);
    for (const n of [1, 2, 3]) await s.click(s.button(`Skip ${n}`));
    expect(stopsShown()).toEqual([]);
    expect(s.text()).toContain("every stop skipped");
    await s.click(s.button("Put 3 back"));
    expect(stopsShown()).toEqual(["3"]);
    expect(s.text()).toContain("1 stop ·");
  });

  it("keeps the last 50 systems' lists and reads nothing from a broken one", () => {
    let all = readSkips();
    for (let i = 0; i < 60; i++) all = withSkips(all, String(i), [i]);
    all = withSkips(all, "12", [1, 2]);
    expect(all).toHaveLength(50);
    expect(all.at(-1)).toEqual(["12", [1, 2]]);
    expect(skippedIn(all, "9")).toEqual([]);
    expect(skippedIn(all, "59")).toEqual([59]);
    for (const bad of ["{", "{}", '[["1"]]', '[["1",["x"]]]', "null"]) {
      localStorage.setItem(SKIPS_KEY, bad);
      expect(readSkips()).toEqual([]);
    }
  });
});
