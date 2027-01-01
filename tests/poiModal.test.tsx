// @vitest-environment jsdom
/** Points of interest: 200 rows, and the next ones as the list's end comes into view, to the last of the catalogue. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CarriersPanel } from "../src/client/CarriersPanel";
import { PoiModal } from "../src/client/PoiModal";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

const row = (i: number) => ({
  key: `GEC:${i}`, name: `Place ${i}`, system: `Sys ${i}`, region: "", typeLabel: "Nebula", group: "nebulae", organic: false,
  distanceLy: i, x: i, y: 0, z: 0, summary: "", rating: null, url: null, source: "GEC",
}); // prettier-ignore
const TOTAL = 450;
let s: Screen | null = null;
/** The end of the list comes into view (jsdom lays nothing out). */
let seen: (() => void) | null = null;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
      observe() {
        seen = () => this.cb([{ isIntersecting: true }]);
      }
      disconnect() {
        seen = null;
      }
    },
  );
});
afterEach(() => {
  s?.close();
  s = null;
  seen = null;
  vi.unstubAllGlobals();
});
const scrollToEnd = async () => {
  act(() => seen?.());
  await settle();
};
const rows = () => [...document.querySelectorAll(".poi-table tbody tr")].map((r) => r.querySelector("strong")!.textContent);
const page = (url: string, from = 0) => {
  const q = new URL(url, "http://x").searchParams;
  const at = Number(q.get("offset") ?? 0) - from;
  const all = Array.from({ length: TOTAL }, (_, i) => row(i));
  return { rows: all.slice(at, at + Number(q.get("limit"))), matchCount: TOTAL, status: { haveData: true, rowCount: TOTAL, cooldownMsRemaining: 0 }, origin: { x: 0, y: 0, z: 0 } };
};
const queries = (asked: { url: string }[]) => asked.filter((a) => a.url.startsWith("/api/poi/query")).map((a) => new URL(a.url, "http://x").searchParams.get("offset"));

describe("points of interest", () => {
  it("goes on past 200 to the last one, then asks for no more", async () => {
    const asked = answerWith((url) => (url.startsWith("/api/poi/query") ? page(url) : {}));
    s = screen();
    await s.show(<PoiModal onClose={() => {}} />);
    expect(rows()).toHaveLength(200);
    expect(s.text()).toContain("of 450 matching");
    expect(s.button("Show 200 more")).toBeTruthy();
    await scrollToEnd();
    expect(rows()).toHaveLength(400);
    expect(s.button("Show 50 more")).toBeTruthy();
    // The button does the same.
    await s.click(s.button("Show 50 more"));
    expect(rows()).toEqual(Array.from({ length: TOTAL }, (_, i) => `Place ${i}`));
    expect(s.text()).not.toContain("matching");
    expect(seen).toBeNull();
    expect(queries(asked)).toEqual([null, "200", "400"]);
  });

  it("shows a row once when the ship moved between two pages", async () => {
    answerWith((url) => (url.startsWith("/api/poi/query") ? page(url, url.includes("offset") ? 10 : 0) : {}));
    s = screen();
    await s.show(<PoiModal onClose={() => {}} />);
    await scrollToEnd();
    expect(rows()).toHaveLength(390);
    expect(new Set(rows()).size).toBe(390);
  });

  it("a page that failed waits for a press; a new search starts at the first page again", async () => {
    let down = true;
    const asked = answerWith((url) => (!url.startsWith("/api/poi/query") ? {} : url.includes("offset") && down ? 500 : page(url)));
    s = screen();
    await s.show(<PoiModal onClose={() => {}} />);
    await scrollToEnd();
    expect(rows()).toHaveLength(200);
    expect(seen).toBeNull();
    down = false;
    await s.click(s.button("Show 200 more"));
    expect(rows()).toHaveLength(400);
    await s.click(s.button("7+ rated"));
    expect(rows()).toHaveLength(200);
    expect(asked.at(-1)!.url).toContain("minRating=7");
    expect(asked.at(-1)!.url).not.toContain("offset");
  });

  it.each([
    ["points of interest", "/api/poi/", <PoiModal key="p" onClose={() => {}} />],
    ["carriers", "/api/carriers/", <CarriersPanel key="c" />],
  ])("says why the %s could not be fetched, with the list still there", async (_what, api, el) => {
    answerWith((url) =>
      url === `${api}fetch`
        ? { ok: false, error: "EDAstro did not answer." }
        : url.startsWith(`${api}query`)
          ? { rows: [], matchCount: 0, status: { haveData: false, rowCount: 0, cooldownMsRemaining: 0 }, origin: null }
          : {},
    );
    s = screen();
    await s.show(el);
    await s.click(s.button("Fetch from EDAstro"));
    expect(s.text()).toContain("EDAstro did not answer.");
  });

  it.each([
    ["points of interest", "/api/poi/", <PoiModal key="p" onClose={() => {}} />, "7+ rated", "minRating=7"],
    ["carriers", "/api/carriers/", <CarriersPanel key="c" />, "DSSA only", "dssaOnly=1"],
  ])("lists the %s as they are asked for now, when a filter changed during the download", async (_what, api, el, filter, param) => {
    const asked = answerWith((url) => (url.startsWith(`${api}query`) ? { rows: [], matchCount: 0, status: { haveData: true, rowCount: 5, dssaCount: 2, cooldownMsRemaining: 0 }, origin: null } : { ok: true }));
    const answer = fetch;
    let arrived = () => {};
    const download = new Promise<void>((r) => (arrived = r));
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => (url === `${api}fetch` ? download.then(() => answer(url, init)) : answer(url, init)));
    s = screen();
    await s.show(el);
    await s.click(s.button("Refresh from EDAstro"));
    await s.click(s.button(filter));
    arrived();
    await settle();
    expect(asked.at(-2)!.url).toBe(`${api}fetch`);
    expect(asked.at(-1)!.url).toContain(param);
  });
});
