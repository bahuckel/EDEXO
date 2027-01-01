// @vitest-environment jsdom
/**
 * The lists measure from where the commander is now: after a jump the distances move without the list being asked for
 * again, a list picked by nearness is asked for once, and one behind other tabs waits until it is in front.
 */
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BookmarksModal } from "../src/client/Bookmarks";
import { PoiModal } from "../src/client/PoiModal";
import { forgetCommanderPosition, lyFrom, useCommanderPosition } from "../src/client/commanderPosition";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

const server = vi.hoisted(() => ({ moved: new Set<() => void>(), front: true }));
vi.mock("../src/client/serverChanges", () => ({
  onServerChange: (topic: string, fn: () => void) => {
    if (topic !== "commander-position") return () => {};
    server.moved.add(fn);
    return () => server.moved.delete(fn);
  },
}));
vi.mock("../src/client/tabs/TabHost", async (original) => ({
  ...(await original<typeof import("../src/client/tabs/TabHost")>()),
  useTabInFront: () => server.front,
}));

let here = { x: 0, y: 0, z: 0 };
let s: Screen;
const jumpTo = async (x: number) => {
  here = { x, y: 0, z: 0 };
  act(() => server.moved.forEach((f) => f()));
  await settle();
};

beforeEach(() => {
  localStorage.clear();
  forgetCommanderPosition();
  server.front = true;
  here = { x: 0, y: 0, z: 0 };
  s = screen();
});
afterEach(() => {
  s.close();
  vi.unstubAllGlobals();
});

const bookmark = (id: string, system: string, x: number | null, tags: string[]) => ({
  id,
  system,
  systemAddress: 1,
  body: null,
  bodyKey: null,
  tags,
  note: "",
  createdAt: "2026-10-22T10:00:00Z",
  updatedAt: "2026-10-22T10:00:00Z",
  pos: x == null ? null : { x, y: 0, z: 0 },
  distanceLy: x,
});

it("measures from the new place, and keeps the row's own distance while a place is unknown", () => {
  expect(lyFrom({ x: 1, y: 2, z: 3 }, { x: 1, y: 2, z: 13 }, 5)).toBe(10);
  expect(lyFrom({ x: 1, y: 2, z: 3 }, { x: 1, y: null, z: 13 }, 5)).toBe(5);
  expect(lyFrom(undefined, { x: 1, y: 2, z: 13 }, 5)).toBe(5);
});

it("keeps the newest place when an older answer comes in after it", async () => {
  const waiting: ((x: number) => void)[] = [];
  vi.stubGlobal("fetch", () => new Promise<Response>((r) => waiting.push((x) => r(new Response(JSON.stringify({ position: { x, y: 0, z: 0 } }))))));
  const Where = () => <p>{useCommanderPosition()?.x ?? "nowhere"}</p>;
  await s.show(<Where />);
  act(() => server.moved.forEach((f) => f()));
  expect(waiting).toHaveLength(2);
  waiting[1]!(20);
  await settle();
  waiting[0]!(10);
  await settle();
  expect(document.querySelector("p")!.textContent).toBe("20");
});

it("asks for the nearest again on the first jump of a commander nobody knew a place of", async () => {
  let known = false;
  const asked = answerWith((url) =>
    url === "/api/commander-position"
      ? { position: known ? here : null }
      : { rows: [], matchCount: 0, status: { haveData: true, rowCount: 1, fetchedAtMs: 1, cooldownMsRemaining: 0, sourceUrl: "" }, origin: null },
  );
  const lists = () => asked.filter((a) => a.url.startsWith("/api/poi/query")).length;
  await s.show(<PoiModal onClose={() => {}} />);
  expect(lists()).toBe(1);
  known = true;
  await jumpTo(20);
  expect(lists()).toBe(2);
});

it("moves the bookmarks' distances and their order with a jump, asking for the bookmarks once", async () => {
  const asked = answerWith((url) =>
    url === "/api/commander-position" ? { position: here } : { items: [bookmark("a", "Near One", 100, []), bookmark("b", "Far One", 900, [])], customTags: [] },
  );
  await s.show(<BookmarksModal onClose={() => {}} currentSystemAddress={null} />);
  await s.click(s.button("Nearest first"));
  const rows = () => [...s.host.querySelectorAll("tbody tr")].map((r) => r.textContent);
  expect(rows()[0]).toMatch(/^100 ly.*Near One/);
  await jumpTo(1000);
  expect(rows()[0]).toMatch(/^100 ly.*Far One/);
  expect(rows()[1]).toMatch(/^900 ly.*Near One/);
  expect(asked.filter((a) => a.url === "/api/bookmarks")).toHaveLength(1);
});

it("does not let a tag no bookmark carries any more empty the list", async () => {
  localStorage.setItem("edexo.filters.bookmarks.tags", JSON.stringify(["Gone"]));
  answerWith((url) => (url === "/api/commander-position" ? { position: null } : { items: [bookmark("a", "Near One", 100, ["Biology"])], customTags: [] }));
  await s.show(<BookmarksModal onClose={() => {}} currentSystemAddress={null} />);
  expect(s.host.querySelectorAll("tbody tr")).toHaveLength(1);
  // A search that finds nothing offers the way out.
  const search = s.host.querySelector<HTMLInputElement>('input[type="search"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "zzz");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(s.text()).toContain("Nothing matches");
  await s.click(s.button("Show all bookmarks"));
  expect(s.host.querySelectorAll("tbody tr")).toHaveLength(1);
});

it("asks for the nearest points of interest again after a jump, and only while the tab is in front", async () => {
  const asked = answerWith((url) =>
    url === "/api/commander-position"
      ? { position: here }
      : { rows: [], matchCount: 0, status: { haveData: true, rowCount: 1, fetchedAtMs: 1, cooldownMsRemaining: 0, sourceUrl: "" }, origin: here },
  );
  const lists = () => asked.filter((a) => a.url.startsWith("/api/poi/query")).length;
  const draw = () => s.show(<PoiModal onClose={() => {}} />);
  await draw();
  expect(lists()).toBe(1);
  await jumpTo(50);
  expect(lists()).toBe(2);
  server.front = false;
  await draw();
  await jumpTo(90);
  expect(lists()).toBe(2);
  server.front = true;
  await draw();
  expect(lists()).toBe(3);
});
