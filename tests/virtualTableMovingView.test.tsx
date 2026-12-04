/**
 * @vitest-environment jsdom
 *
 * The windowed table when measuring moves the view (owner, 2026-12-04: "when scrolling the Boxel page ... Minified
 * React error #185"): a Shortest boxel's "≈1,234 ly" in the # column changes the column's width between windows, so
 * rows measure differently each time, the spacers change, and the scroll area reports a new top after every render.
 * The re-measures are capped per second as well as per top, so the two cannot feed each other (ui/DataTable.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { Table } from "../src/client/ui/DataTable";

type Row = { n: number };
const ROWS: Row[] = Array.from({ length: 3000 }, (_, n) => ({ n }));

/** Rows were measured since the position was last read: the spacers above changed, so the position moved. */
let shifted = false;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // Never the same height twice: every measure finds a change, and moves the view (shifted below).
  let flip = 0;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.dataset?.rowKey != null) shifted = true;
    const h = this.dataset?.rowKey != null ? 30 + (flip++ % 7) * 9 : 0;
    return { x: 0, y: 0, top: 0, left: 0, bottom: h, right: 100, width: 100, height: h, toJSON: () => ({}) };
  });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("windowed table, a view that moves when rows are measured", () => {
  it("stops re-measuring instead of looping until React gives up", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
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
    const vp = host.querySelector<HTMLDivElement>(".disc-table-wrap")!;
    // After rows are measured the position is further on, as the spacers above the window grew.
    let top = 20_000;
    const read = () => {
      if (shifted) top += 300;
      shifted = false;
      return top;
    };
    Object.defineProperty(vp, "scrollTop", { get: read, set: (v: number) => (top = v), configurable: true });
    Object.defineProperty(vp, "clientHeight", { get: () => 400, configurable: true });
    let thrown: unknown = null;
    try {
      for (let i = 0; i < 30; i++)
        act(() => {
          vp.dispatchEvent(new Event("scroll"));
        });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeNull();
    expect(errors.mock.calls.filter((c) => /Maximum update depth|#185/.test(String(c[0])))).toEqual([]);
    expect(host.querySelectorAll("tr[data-row-key]").length).toBeGreaterThan(0);
  });
});
