/**
 * Planet odds by a system's dice (owner 2026-12-01: "build the odds hints"; plan-01122026-procgen-checks §4):
 * the age path and richness read the way the measurement did (the Python helper docs/perf/ggg-study-23112026/
 * forge_contents.py), the table cell they pick against the mass code's average, the words, and the Boxels column.
 */
import { describe, expect, it } from "vitest";
import { planetDice, planetOddsOf, planetOddsWords, GAS_GIANTS_LIKELIER } from "../src/shared/planetOdds.js";
import { PLANET_ODDS } from "../src/shared/planetOddsTable.js";
import { boxelColumns } from "../src/client/boxel/boxelColumns.js";
import type { BoxelTableRowDTO } from "../src/shared/boxel.js";

describe("a system's dice", () => {
  it("reads the age path and the richness tenth as the measurement did", () => {
    // Expected values from forge_contents.stream (Python) for these addresses.
    const ids = [10477373803n, 1234567n, 2869709482353n, 5068732140953n];
    expect(ids.map((a) => planetDice("a", a))).toEqual([
      { path: "A", richness: 5 },
      { path: "A", richness: 9 },
      { path: "A", richness: 7 },
      { path: "A", richness: 8 },
    ]);
    expect(ids.map((a) => planetDice("d", a))).toEqual([
      { path: "A", richness: 6 },
      { path: "A", richness: 6 },
      { path: "B", richness: 7 },
      { path: "A", richness: 2 },
    ]);
  });
});

describe("the odds", () => {
  it("are the cell its dice pick, beside the mass code's average", () => {
    const o = planetOddsOf("d", 2869709482353n)!;
    const cell = PLANET_ODDS.d!.cells[1]![7]!;
    expect(o).toMatchObject({ path: "B", richness: 7, n: cell[0], bodies: cell[1], gasGiantShare: cell[3] });
    expect(o.average.bodies).toBe(PLANET_ODDS.d!.all[1]);
    expect(planetOddsOf("z", 1n)).toBeNull();
  });

  it("follow what was measured: richer draws hold more gas giants, mass code e's path B more bodies", () => {
    for (const code of ["b", "c", "d"]) {
      const cells = PLANET_ODDS[code]!.cells;
      for (const path of [0, 1]) expect(cells[path]![9]![3], `${code} path ${path}`).toBeGreaterThan(cells[path]![0]![3]);
    }
    const e = PLANET_ODDS.e!.cells;
    expect(e[1]![5]![1]).toBeGreaterThan(e[0]![5]![1] * 1.3);
  });

  it("say so in words, marked when gas giants are clearly likelier", () => {
    const rich = { ...planetOddsOf("b", 1234567n)!, gasGiantShare: 0.31, richness: 9 };
    const w = planetOddsWords(rich);
    expect(w.bodies).toMatch(/^≈ \d+$/);
    expect(w.gasGiants).toBe("GG 31 %");
    expect(w.likelier).toBe(0.31 >= rich.average.gasGiantShare * GAS_GIANTS_LIKELIER);
    expect(w.csv).toMatch(/^≈ \d+ \(gas giant 31 %\)$/);
    expect(w.title).toContain("a rich draw: 10 of 10");
    expect(w.title).toContain(`for this mass code`);
    // Small shares keep a decimal.
    expect(planetOddsWords({ ...rich, valuableShare: 0.0016 }).title).toContain("world in 0.2 %");
  });
});

describe("the Boxels table's Bodies column", () => {
  const col = boxelColumns({
    byId: new Map(),
   orders: new Map(),
    order: new Map(),
    knownMax: new Map(),
    openRow: () => undefined,
    patch: async () => undefined,
    setCutAsk: () => undefined,
  }).find((c) => c.key === "bodies")!;
  const row = (over: Partial<BoxelTableRowDTO>) =>
    ({ boxelId: "x", boxel: "B", sector: "S", n: 1, name: "S AA-A d1-1", flown: false, skipped: false, visitedAt: null, systemAddress: null, from: null, mainStar: null, otherStars: [], starClasses: [], bodies: null, notables: [], bodyTypes: [], bio: null, ...over }) as BoxelTableRowDTO;

  it("shows the odds where nothing is known, the count where it is", () => {
    const odds = planetOddsOf("d", 2869709482353n)!;
    const guessed = row({ planetOdds: odds });
    expect(col.value(guessed)).toBe(planetOddsWords(odds).csv);
    expect(col.sortValue!(guessed)).toBe(odds.bodies);
    const known = row({ bodies: { scanned: null, total: 12 }, planetOdds: odds });
    expect(col.value(known)).toBe(12);
    expect(col.sortValue!(known)).toBe(12);
  });
});
