/**
 * Planet odds sharpened by the boxel's known systems (docs/plan-01122026-queue.md item 6: boxels hold alike beyond
 * their dice; src/shared/planetOdds.ts sharpenByBoxel): the known systems' mean departure from their own odds, shrunk
 * by n / (n + 8), moves an unscanned system's body count and gas giant share.
 */
import { describe, expect, it } from "vitest";
import { planetOddsWords, sharpenByBoxel, SHARPEN_K, type PlanetOdds } from "../src/shared/planetOdds.js";
import { boxelTable } from "../src/server/boxel.js";

const stats = { n: 100, bodies: 10, gasGiants: 0.6, gasGiantShare: 0.3, landable: 3, ringed: 1, valuableShare: 0.05 };
const odds: PlanetOdds = { ...stats, path: "A", richness: 5, average: stats };

describe("sharpening by the boxel", () => {
  it("moves the body count and the gas giant share by the known systems' departures, shrunk", () => {
    expect(SHARPEN_K).toBe(8);
    const known = [
      { odds: stats, bodies: 20, hasGasGiant: true },
      { odds: stats, bodies: 20, hasGasGiant: true },
    ];
    const s = sharpenByBoxel(odds, known);
    // Two of them: weight 2 / 10.
    expect(s.bodies).toBe(12);
    expect(s.gasGiantShare).toBeCloseTo(0.3 + 0.2 * 0.7, 6);
    expect(s.boxel).toEqual({ systems: 2, bodies: 2, gasGiantShare: 0.14 });
    expect(planetOddsWords(s).title).toContain("Sharpened by 2 systems of this boxel whose bodies are known: boxels hold alike (+2.0 bodies, gas giants +14 points).");
    // A helium-rich boxel: the body count only.
    expect(sharpenByBoxel(odds, known, false).gasGiantShare).toBe(0.3);
    // Nothing known: as it was.
    expect(sharpenByBoxel(odds, [])).toBe(odds);
  });

  it("keeps the share inside 1-99 % and a body or more", () => {
    const bare = Array.from({ length: 50 }, () => ({ odds: stats, bodies: 0, hasGasGiant: false }));
    const s = sharpenByBoxel(odds, bare);
    expect(s.bodies).toBeGreaterThanOrEqual(1);
    expect(s.gasGiantShare).toBeGreaterThanOrEqual(0.01);
  });
});

describe("in the Boxels table", () => {
  it("takes Spansh's look-up and his complete scans, not a system he scanned in part", () => {
    const t = boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 4, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [[11, "Eol Prou AB-C d1-0"]],
      speciesName: (id) => id,
      // His one system: 3 of 9 bodies scanned — not complete, so not used.
      journal: () => ({ mainStar: "F5 V", otherStars: [], starClasses: ["F"], bodies: { scanned: 3, total: 9 }, notables: [], bodyTypes: [], bio: { signals: 0, species: [] } }),
      lookup: () =>
        ({
          fetchedAt: "2026-12-01T00:00:00Z",
          complete: true,
          systems: {
            "1": { id64: 1, mainStar: "F", otherStars: [], starClasses: ["F"], bodyCount: 30, notables: [], bodyTypes: ["gg1"], species: [] },
            "2": { id64: 2, mainStar: "F", otherStars: [], starClasses: ["F"], bodyCount: 30, notables: [], bodyTypes: ["gg3", "icy"], species: [] },
          },
        }) as never,
      planetOdds: () => () => odds,
    });
    const free = t.rows.filter((r) => r.planetOdds);
    expect(free.map((r) => r.n)).toEqual([3, 4]);
    for (const r of free) expect(r.planetOdds!.boxel).toEqual({ systems: 2, bodies: 4, gasGiantShare: 0.14 });
  });
});
