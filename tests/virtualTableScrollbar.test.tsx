/**
 * @vitest-environment jsdom
 *
 * The windowed table with a wide row at the edge of its window: drawn, it brings the horizontal scrollbar, which makes
 * the view 10 px lower. The window must not follow that: the row left out again took the scrollbar with it, and the
 * whole table jumped sideways every frame (ui/DataTable.tsx SAME_HEIGHT_PX).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { Table } from "../src/client/ui/DataTable";

type Row = { n: number };
const ROWS: Row[] = Array.from({ length: 400 }, (_, n) => ({ n }));
const ROW_PX = 26;

let host: HTMLDivElement;
let root: Root;
let height = 0;
let wide = -1;
/** How often the scrollbar came or went; past 40 it stays as it is, so that a table that never settles ends the test. */
let turns = 0;
let bar = false;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const h = this.dataset?.rowKey != null ? ROW_PX : 0;
    return { x: 0, y: 0, top: 0, left: 0, bottom: h, right: 100, width: 100, height: h, toJSON: () => ({}) };
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (this: HTMLElement) {
    if (!this.classList.contains("disc-table-wrap")) return 0;
    const now = !!this.querySelector(`tr[data-row-key="${wide}"]`);
    if (now !== bar && turns < 40) {
      bar = now;
      turns++;
    }
    return height - (bar ? 10 : 0);
  });
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => {
  host.remove();
  vi.restoreAllMocks();
});

const drawn = () => [...host.querySelectorAll<HTMLElement>("tr[data-row-key]")].map((r) => Number(r.dataset.rowKey));

function show(): void {
  root = createRoot(host);
  act(() =>
    root.render(
      <Table<Row>
        rows={ROWS}
        columns={[{ key: "n", label: "#", numeric: true, value: (r) => r.n, render: (r) => String(r.n) }]}
        sort={{ key: "n", dir: 1 }}
        onSort={() => {}}
        rowKey={(r) => String(r.n)}
        empty="none"
      />,
    ),
  );
}

describe("windowed table, a wide row at the window's edge", () => {
  it("settles at every height and place of that row", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const unsettled: string[] = [];
    for (height = 590; height < 644; height += 6)
      for (wide = 45; wide < 53; wide++) {
        turns = 0;
        bar = false;
        show();
        if (turns > 3) unsettled.push(`${height}/${wide}`);
        expect(drawn()[0]).toBe(0);
        act(() => root.unmount());
      }
    expect(unsettled).toEqual([]);
  });

  it("still follows a panel that is really made taller", () => {
    height = 400;
    wide = -1;
    show();
    const before = drawn().length;
    height = 700;
    act(() => {
      host.querySelector(".disc-table-wrap")!.dispatchEvent(new Event("scroll"));
    });
    expect(drawn().length).toBeGreaterThanOrEqual(before + 11);
    act(() => root.unmount());
  });
});
