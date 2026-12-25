import { describe, expect, it } from "vitest";
import { boxelTable } from "../src/server/boxel.js";
import { holdsWith } from "./helpers/holds.js";

// The owner's test flight (2026-12-02): 10 of 38 unlogged numbers were catalogue stars, which no system of the boxel's
// name is in the game. The Boxels table marks them and gives them none of the dice's odds.
describe("Boxels table: catalogue star numbers", () => {
  const stats = { n: 100, bodies: 10, gasGiants: 0.6, gasGiantShare: 0.3, landable: 3, ringed: 1, valuableShare: 0.05 };
  const odds = { ...stats, path: "A" as const, richness: 5, average: stats };
  const dice = { birthMass: 300, path: "A" } as never;
  const table = () =>
    boxelTable({
      boxels: [{ id: "a", prefix: "Swoilz EX-A d1-", end: 4, skipped: [], boxel: "EX-A d1", sector: "Swoilz" } as never],
      index: null,
      visited: [[99, "Swoilz EX-A d1-4"]],
      speciesName: (id) => id,
      stars: () => new Map([[3, { cls: "F", right: 0.9 }]]),
      planetOdds: () => () => odds,
      holds: () => () => holdsWith(0.2, { path: "A", third: "middle" }),
      dice: () => () => dice,
      here: [0, 0, 0],
      positions: () => ({ positions: new Map([[1, [3, 4, 0]], [3, [6, 8, 0]]]), predicted: new Set([3]) }),
      catalogue: () => new Set([0, 1, 4]),
    });

  it("marks an unlogged catalogue number, with its distance and no odds, dice or star", () => {
    const r1 = table().rows.find((r) => r.n === 1)!;
    expect(r1.catalogue).toBe(true);
    expect(r1.ly).toBe(5);
    expect(r1.gap).toBeUndefined();
    expect(r1.bioOdds).toBeUndefined();
    expect(r1.holds).toBeUndefined();
    expect(r1.planetOdds).toBeUndefined();
    expect(r1.dice).toBeUndefined();
    expect(r1.predictedStar).toBeUndefined();
  });

  it("leaves the boxel's own systems as they were", () => {
    const r3 = table().rows.find((r) => r.n === 3)!;
    expect(r3.catalogue).toBeUndefined();
    expect(r3.gap).toBe(true);
    expect(r3.bioOdds?.chance).toBe(0.2);
    expect(r3.planetOdds?.bodies).toBe(10);
    expect(r3.dice).toEqual(dice);
    expect(r3.predictedStar?.cls).toBe("F");
  });

  it("does not mark a system flown under the boxel's name, even on a catalogue number", () => {
    const r4 = table().rows.find((r) => r.n === 4)!;
    expect(r4.flown).toBe(true);
    expect(r4.catalogue).toBeUndefined();
  });
});
