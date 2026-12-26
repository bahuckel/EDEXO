/**
 * @vitest-environment jsdom
 *
 * The shortest-order line of a saved boxel (src/client/boxel/BoxelOrderLine.tsx): positions worked out from the
 * system's address are marked as predicted, with how often such a prediction is exact (owner, 2026-11-24: "show
 * threshold and mark predicted"). The stops themselves are the Boxels table's rows since 2026-12-04 (owner: "instead
 * of printing the order under the filter, it should restructure the systems below"; tests/boxelShortestRows.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { BoxelOrderLine } from "../src/client/boxel/BoxelOrderLine";
import type { SavedBoxelDTO } from "../src/shared/boxel";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const boxel = (extra: Partial<SavedBoxelDTO>): SavedBoxelDTO =>
  ({ id: "1", prefix: "Eol Prou AB-C d1-", shortest: true, placed: 3, orderLy: 120, numericLy: 300, ...extra }) as SavedBoxelDTO;
/** The line and its hover text: the line is short, the how is on hover (owner 2026-12-05). */
const show = (b: SavedBoxelDTO) => {
  act(() => root.render(<BoxelOrderLine b={b} />));
  return `${host.textContent ?? ""}
${host.querySelector("p")?.getAttribute("title") ?? ""}`;
};
const line = () => host.textContent ?? "";

describe("the shortest-order line", () => {
  it("marks the predicted positions and says how often they are exact", () => {
    const text = show(
      boxel({
        order: [
          { n: 4, ly: 12 },
          { n: 7, ly: 30, predicted: true },
          { n: 5, ly: 78, predicted: true },
        ],
        predicted: 2,
        predictedExact: 0.8,
        predictedChecked: 0,
      }),
    );
    expect(text).toContain("2 of the 3 positions are predicted from the system's address");
    expect(text).toContain("its kind is a guess: exact for about 80 % of systems in a mass code d boxel this crowded");
  });

  it("says so once a real position has told the boxel's kind", () => {
    const text = show(
      boxel({
        order: [{ n: 4, ly: 12 }, { n: 7, ly: 30, predicted: true }, { n: 5, ly: 78, predicted: true }],
        predicted: 2,
        predictedExact: 0.99,
        predictedChecked: 1,
      }),
    );
    expect(text).toContain("The boxel's kind was read from 1 real position: such predictions are exact for 99 % of systems.");
    expect(text).not.toContain("guess");
  });

  it("says where the kind came from when the boxels of its sector gave it", () => {
    const text = show(
      boxel({
        order: [{ n: 4, ly: 12 }, { n: 7, ly: 30, predicted: true }],
        placed: 2,
        predicted: 1,
        predictedExact: 0.976,
        predictedChecked: 0,
        predictedNeighbours: 3,
      }),
    );
    expect(text).toContain("its kind is taken from 3 boxels of its sector you have flown or plotted");
    expect(text).toContain("exact for about 98 % of systems");
    expect(text).not.toContain("this crowded");
  });

  it("says nothing about predictions when every position was seen", () => {
    const text = show(boxel({ order: [{ n: 4, ly: 12 }, { n: 7, ly: 30 }, { n: 5, ly: 78 }] }));
    expect(text).not.toContain("predicted");
    expect(text).not.toContain("≈");
    expect(text).toContain("120 ly for the 3 with a position");
  });

  it("reads the mass code of a sector's first boxel, which has no number", () => {
    const text = show(
      boxel({ prefix: "Eembaids EG-Y g", order: [{ n: 4, ly: 12, predicted: true }], placed: 1, predicted: 1, predictedExact: 0.7 }),
    );
    expect(text).toContain("1 of the 1 positions is predicted");
    expect(text).toContain("in a mass code g boxel this crowded");
    // A mass code with one kind only needs no guess.
    const sure = show(
      boxel({ prefix: "Eembaids EG-Y g", order: [{ n: 4, ly: 12, predicted: true }], placed: 1, predicted: 1, predictedExact: 0.99 }),
    );
    expect(sure).toContain("Such predictions are exact for 99 % of systems.");
    expect(sure).not.toContain("guess");
  });

  it("stands when the figures are a system ahead of the stops", () => {
    const text = show(boxel({ order: [{ n: 4, ly: 12 }, { n: 7, ly: 30 }], placed: 3 }));
    expect(line()).toBe("Shortest order: 120 ly (by number 300)");
    expect(text).not.toContain("onward by number");
  });

  it("points to the table for the stops instead of listing them (owner 2026-12-04)", () => {
    const text = show(
      boxel({
        order: [{ n: 4, ly: 12 }, { n: 7, ly: 30, predicted: true }, { n: 5, ly: 78 }, { n: 9, ly: null }],
      }),
    );
    expect(text).toContain("The table lists what is left in the shortest order from you, each stop with its light years from the one before, then d1-9 onward by number.");
    expect(line()).toBe("Shortest order: 120 ly (by number 300) · 1 by number, no position");
    expect(text).not.toContain("d1-4 12 ly");
    expect(text).not.toContain("(F?)");
    expect(text).not.toContain("brackets");
    expect(text).toContain("120 ly for the 3 with a position");
  });

  it("is one short line, the how on hover (owner 2026-12-05: \"needs to go or be A LOT shorter\")", () => {
    show(
      boxel({
        prefix: "Dryi Aoc NO-Q e5-",
        order: Array.from({ length: 46 }, (_, i) => ({ n: i, ly: 30, predicted: true })),
        placed: 46,
        orderLy: 1656,
        numericLy: 2646,
        predicted: 46,
        predictedExact: 0.99,
        predictedChecked: 11,
      }),
    );
    expect(line()).toBe("Shortest order: 1,656 ly (by number 2,646) · 46 ≈ predicted, 99 % exact");
    expect(show(boxel({ order: [{ n: 4, ly: null }], placed: 0 }))).toContain("Shortest order: no positions yet, by number.");
  });
});
