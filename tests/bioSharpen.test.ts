/**
 * The chance of biology sharpened by the boxel's systems he scanned whole (night 2026-12-01: biology is partly a
 * boxel's own; src/shared/bioByAgePath.ts sharpenBioByBoxel): their mean departure from their own odds, shrunk by
 * n / (n + k). Spansh's look-up and an incomplete scan do not count.
 */
import { describe, expect, it } from "vitest";
import { BIO_SHARPEN_K, sharpenBioByBoxel, type BioOdds } from "../src/shared/bioByAgePath.js";
import { boxelTable } from "../src/server/boxel.js";
import { holdsWith } from "./helpers/holds.js";

const odds: BioOdds = { chance: 0.05, path: "A", average: 0.068 };

describe("sharpening the chance of biology by the boxel", () => {
  it("moves the chance by the known systems' departures, shrunk by mass code", () => {
    expect(BIO_SHARPEN_K).toEqual({ e: 32 });
    const two = [
      { chance: 0.05, hasBio: true },
      { chance: 0.05, hasBio: false },
    ];
    // d: weight 2 / 66 (k 64); mean departure (0.95 - 0.05) / 2 = 0.45.
    const s = sharpenBioByBoxel("d", odds, two);
    expect(s.chance).toBeCloseTo(0.05 + (2 / 66) * 0.45, 4);
    expect(s.boxel).toEqual({ systems: 2, change: 0.0136 });
    // e weighs the boxel more (k 32).
    expect(sharpenBioByBoxel("e", odds, two).chance).toBeCloseTo(0.05 + (2 / 34) * 0.45, 4);
    expect(sharpenBioByBoxel("d", odds, [])).toBe(odds);
    // Kept above nothing.
    expect(sharpenBioByBoxel("d", odds, Array.from({ length: 100 }, () => ({ chance: 0.3, hasBio: false }))).chance).toBeGreaterThan(0);
  });

  it("counts his systems scanned whole only, not Spansh's look-up or a system he scanned in part", () => {
    const t = boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 4, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [[11, "Eol Prou AB-C d1-0"], [12, "Eol Prou AB-C d1-1"]],
      speciesName: (id) => id,
      // System 0: whole, biology there; system 1: 2 of 9 bodies, so not counted.
      journal: (addr) => ({
        mainStar: "F5 V",
        otherStars: [],
        starClasses: ["F"],
        bodies: addr === 11 ? { scanned: 5, total: 5 } : { scanned: 2, total: 9 },
        notables: [],
        bodyTypes: [],
        bio: { signals: addr === 11 ? 2 : 0, species: [] },
      }),
      lookup: () =>
        ({
          fetchedAt: "2026-12-01T00:00:00Z",
          complete: true,
          systems: { "2": { id64: 2, mainStar: "F", otherStars: [], starClasses: ["F"], bodyCount: 3, notables: [], bodyTypes: [], species: [] } },
        }) as never,
      holds: () => () => holdsWith(0.05, { path: "A" }),
    });
    const free = t.rows.filter((r) => r.bioOdds);
    expect(free.map((r) => r.n)).toEqual([2, 3, 4]);
    for (const r of free) expect(r.bioOdds!.boxel).toEqual({ systems: 1, change: Math.round((1 / 65) * 0.95 * 10000) / 10000 });
  });
});
