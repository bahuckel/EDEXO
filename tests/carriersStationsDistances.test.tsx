// @vitest-environment jsdom
/**
 * Carriers & Stations: every distance is from the same place, the system looked around or the ship, and the ones from
 * an earlier place go after a jump.
 */
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CarriersPanel } from "../src/client/CarriersPanel";
import { StationsPanel } from "../src/client/StationsPanel";
import { forgetCommanderPosition } from "../src/client/commanderPosition";
import { answerWith, screen, settle, type Screen } from "./helpers/screen";

const server = vi.hoisted(() => ({ moved: new Set<() => void>() }));
vi.mock("../src/client/serverChanges", () => ({
  onServerChange: (topic: string, fn: () => void) => {
    if (topic !== "commander-position") return () => {};
    server.moved.add(fn);
    return () => server.moved.delete(fn);
  },
}));
vi.mock("../src/client/tabs/TabHost", async (original) => ({
  ...(await original<typeof import("../src/client/tabs/TabHost")>()),
  useTabInFront: () => true,
}));

let ship = 0;
let s: Screen;
const jumpTo = async (x: number) => {
  ship = x;
  act(() => server.moved.forEach((f) => f()));
  await settle();
};
/** From the point a request names, else from the ship, as the server does it. */
const awayFrom = (url: string, x: number) => Math.abs(x - Number(new URL(url, "http://here").searchParams.get("x") ?? ship));

const CARRIER = { callsign: "ABC-12D", name: "", system: "Old Place", systemAddress: null, region: "", x: 100, y: 0, z: 0, lastSeenDays: 5, dwellDays: 1, services: [], dssa: null, network: null };
const STATION = { name: "Made Up Port", system: "Sys", x: 500, y: 0, z: 0, type: "Coriolis Starport", pad: "L", distanceLs: 10, services: [], updated: "2026-10-12", sys: -1 };

function answer(url: string): unknown {
  if (url === "/api/commander-position") return { position: { x: ship, y: 0, z: 0 } };
  if (url.startsWith("/api/carriers/query"))
    return {
      rows: [{ ...CARRIER, distanceLy: awayFrom(url, 100) }],
      matchCount: 1,
      status: { haveData: true, rowCount: 1, fetchedAtMs: 1, sourceLastModified: null, cooldownMsRemaining: 0, sourceUrl: "", dssaCount: 0 },
      origin: null,
    };
  if (url.startsWith("/api/carriers/live"))
    return { ok: true, fix: { callsign: "ABC-12D", system: "New Place", updatedAt: null, distanceLy: awayFrom(url, 300), differs: true, marketId: null, source: "galmap", network: null } };
  if (url.startsWith("/api/stations/status")) return { present: true, live: false, release: null, stations: 1, dump: "2026-10-12", services: [] };
  if (url.startsWith("/api/stations/")) return { stations: [{ ...STATION, distanceLy: awayFrom(url, 500) }] };
  return {};
}

beforeEach(() => {
  localStorage.clear();
  forgetCommanderPosition();
  ship = 0;
  s = screen();
});
afterEach(() => {
  s.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const row = () => s.host.querySelector("tbody tr")?.textContent ?? "";

it("measures a carrier checked live from the system looked around, as the list does, and drops the answer with the place", async () => {
  answerWith(answer);
  await s.show(<CarriersPanel from={{ x: 50, y: 0, z: 0 }} />);
  expect(row()).toMatch(/^50(\.0)? ly/);
  await s.click(s.button("Check live"));
  expect(row()).toMatch(/^250(\.0)? ly/);
  expect(row()).toContain("New Place");

  await s.show(<CarriersPanel from={{ x: 90, y: 0, z: 0 }} />);
  expect(row()).toMatch(/^10(\.0)? ly/);
  expect(s.button("Check live")).toBeDefined();
});

it("drops a carrier's live answer after a jump, also one still on its way", async () => {
  const waiting: (() => void)[] = [];
  answerWith(answer);
  const plain = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const res = await plain(url, init);
    if (url.startsWith("/api/carriers/live")) await new Promise<void>((r) => waiting.push(r));
    return res;
  });
  await s.show(<CarriersPanel />);
  await s.click(s.button("Check live"));
  waiting.shift()!();
  await settle();
  expect(row()).toMatch(/^300(\.0)? ly/);

  await jumpTo(90);
  expect(row()).toMatch(/^10(\.0)? ly/);
  await s.click(s.button("Check live"));
  await jumpTo(95);
  waiting.shift()!();
  await settle();
  expect(row()).toMatch(/^5(\.0)? ly/);
  expect(s.button("Check live")).toBeDefined();
});

it("measures the stations found by name from the new place after a jump", async () => {
  vi.useFakeTimers();
  const wait = () => act(async () => void (await vi.advanceTimersByTimeAsync(300)));
  const asked = answerWith(answer);
  const searches = () => asked.filter((a) => a.url.startsWith("/api/stations/search")).length;
  await s.show(<StationsPanel />);
  const box = s.host.querySelector<HTMLInputElement>("input")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box, "Made Up");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait();
  expect(searches()).toBe(1);
  expect(row()).toContain("500 ly");

  await jumpTo(460);
  await wait();
  expect(searches()).toBe(2);
  expect(row()).toContain("40.0 ly");
  await wait();
  expect(searches()).toBe(2);
});
