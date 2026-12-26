/**
 * A boxel set to Shortest (owner, 2026-12-04: "instead of printing the order under the filter, it should restructure
 * the systems below"): the Boxels table's # column sorts its rows by their stop in the shortest order, what is left
 * first, then the rest by number; another boxel keeps the number order (src/client/boxel/boxelColumns.tsx).
 */
import { describe, expect, it } from "vitest";
import { boxelColumns } from "../src/client/boxel/boxelColumns";
import type { BoxelTableRowDTO, SavedBoxelDTO } from "../src/shared/boxel";

const row = (boxelId: string, n: number, flown = false) => ({ boxelId, n, flown, name: `X ${n}` }) as unknown as BoxelTableRowDTO;

describe("the Boxels table in the shortest order", () => {
  it("sorts a Shortest boxel's rows by stop, the rest by number after, and leaves other boxels by number", () => {
    const short = {
      id: "a",
      prefix: "Eol Prou AB-C d1-",
      shortest: true,
      placed: 3,
      order: [
        { n: 7, ly: 12 },
        { n: 2, ly: 30, predicted: true },
        { n: 5, ly: 9 },
        { n: 9, ly: null },
      ],
    } as unknown as SavedBoxelDTO;
    const plain = { id: "b", prefix: "Eol Prou AB-C d2-" } as unknown as SavedBoxelDTO;
    const cols = boxelColumns({
      byId: new Map([
        ["a", short],
        ["b", plain],
      ]),
      orders: new Map([["a", short.order!]]),
      order: new Map([
        ["a", 0],
        ["b", 1],
      ]),
      knownMax: new Map(),
      openRow: () => {},
      patch: async () => null,
      setCutAsk: () => {},
    });
    const n = cols.find((c) => c.key === "n")!;
    const rows = [row("a", 0, true), row("a", 1, true), row("a", 2), row("a", 5), row("a", 7), row("a", 9), row("b", 3), row("b", 1)];
    const sorted = [...rows].sort((x, y) => (n.value!(x) as number) - (n.value!(y) as number)).map((r) => `${r.boxelId}${r.n}`);
    expect(sorted).toEqual(["a7", "a2", "a5", "a9", "a0", "a1", "b1", "b3"]);
  });
});
