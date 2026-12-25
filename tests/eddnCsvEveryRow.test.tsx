// @vitest-environment jsdom
/** The EDDN watch's CSV files hold every row the search leaves, not the page on screen. */
import { afterEach, expect, it, vi } from "vitest";
import { EddnCsvButton, everyRow } from "../src/client/eddn/EddnCsvButton";
import { WatchFeed } from "../src/server/eddn/watchFeed";
import type { WatchEvent } from "../src/server/eddn/watchEvents";
import { screen } from "./helpers/screen";

afterEach(() => vi.restoreAllMocks());

it("reads page after page, and keeps a row once that moved between two of them", async () => {
  const rows = Array.from({ length: 12_000 }, (_, i) => ({ id: String(i) }));
  const read = vi.fn(async (page: number, size: number) => ({
    total: rows.length,
    // Something new came in at the top after the first page: every later one starts a row early.
    rows: page === 0 ? rows.slice(0, size) : rows.slice(page * size - 1, page * size - 1 + size),
  }));
  const all = await everyRow(read, (r) => r.id);
  expect(read).toHaveBeenCalledTimes(3);
  expect(new Set(all!.map((r) => r.id)).size).toBe(all!.length);
  expect(all!.length).toBeGreaterThanOrEqual(11_999);
});

it("gives nothing when a page could not be read, and the button says so instead of saving half a list", async () => {
  expect(await everyRow(async (page) => (page ? null : { total: 9000, rows: [{ id: "1" }] }), (r) => r.id)).toBeNull();
  const saved = vi.fn(() => "blob:x");
  Object.assign(URL, { createObjectURL: saved, revokeObjectURL: () => {} });
  const s = screen();
  await s.show(<EddnCsvButton name="x" columns={[{ label: "Id", value: (r: { id: string }) => r.id }]} rows={async () => null} />);
  await s.click(s.button("Export CSV"));
  expect(s.text()).toContain("no file was saved");
  expect(saved).not.toHaveBeenCalled();
  s.close();
});

it("lets the file ask for everything the watch holds", () => {
  const f = new WatchFeed(5000);
  for (let i = 0; i < 3000; i++)
    f.add({ systemId64: "1", system: "Test System", pos: { x: 0, y: 0, z: i }, at: "2026-12-01T10:00:00Z", software: "EDMC", kind: "scan", bodyId: i, body: `Test System ${i}`, scan: { starType: "K" }, discovered: true, mapped: true, footfall: null } as unknown as WatchEvent);
  const all = f.query({ limit: 100_000 }, null);
  expect(all.rows).toHaveLength(3000);
  // Its place goes with the row, so the list can measure from where the commander is now.
  expect(all.rows[0]!.pos).toEqual({ x: 0, y: 0, z: 2999 });
});
