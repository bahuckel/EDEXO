/**
 * All 75 GGGs of the catalogue: edGGG's (CMDR Arcanic; 72 on 2026-10-07, #73 added 2026-12-09, #74 and #75 listed
 * by 2026-12-18). #74 was added here on 2026-12-13 on the owner's word before edGGG listed it (a green class II
 * codex entry seen on EDDN, joined to the system's only class II); edGGG gave it the same number. With their scans
 * (tests/fixtures/ggg-catalogue-scans.json: [number, body, journal PlanetClass, surface temperature K, MassEM,
 * radius km], from Spansh's system dumps on 2026-10-07 and 2026-12-09; #74 from the EDDN Scan of 2026-12-13; #75
 * from Spansh's search 2026-12-18, a water-life giant at 158 K the ladder finds exactly):
 * - every one is marked by its name, with its catalogue number;
 * - under no name, the cloud ladder alone (aligned to his code) finds every one it can judge.
 */
import { describe, expect, it } from "vitest";
import scans from "./fixtures/ggg-catalogue-scans.json" with { type: "json" };
import { GGG_CATALOGUE } from "../src/shared/gggCatalogue.js";
import { ladderClassOf, ladderGreen, nudgeKeepChance, nudgeOf } from "../src/shared/gggLadder.js";
import { classifyGreenGiant, greenGiantLabel } from "../src/shared/greenGasGiant.js";

type Scan = [number, string, string, number, number, number];
const ROWS = scans as Scan[];
const input = ([, , planetClass, t, massEM, rkm]: Scan) => ({
  planetClass,
  surfaceTemperatureK: t,
  massEM,
  radiusM: rkm * 1000,
});
const ladder = (s: Scan) => {
  const i = input(s);
  return ladderGreen({
    planetClass: i.planetClass,
    tempK: i.surfaceTemperatureK,
    massEM: i.massEM,
    radiusM: i.radiusM,
  });
};

/**
 * His "maybe" nudge ranges: these five were moved by the nudge, so their own temperature misses. #73 (class I,
 * 115.97 K) can only be green from a nudged 121.2031 K (rung 7 on 270 K; docs/perf/1.4.6/ggg73_nudge.ts).
 */
const NUDGED_MAYBE = [10, 16, 50, 58, 73];
/** Always nudged (class II below 250 K, class III below 365 K, any giant at 80–100 K): only a visit tells. */
const NUDGED_ALWAYS = [
  11, 18, 20, 22, 23, 24, 25, 27, 28, 33, 34, 44, 46, 51, 52, 53, 54, 55, 63, 65, 66, 69, 70, 74,
];
/**
 * In a maybe range and on a crack ("can escape the nudge"). #19, #29 and #43 are a float step off it
 * by his rule and exactly on it with the cold nudge's own factor (shared/gggLadder.ts `COLD_KEPT`).
 */
const MAYBE_EXACT = [19, 29, 38, 40, 41, 43];

describe("the 75 GGGs of the catalogue", () => {
  it("are all here, each with Spansh's scan", () => {
    expect(GGG_CATALOGUE).toHaveLength(75);
    expect(ROWS.map((r) => r[0])).toEqual(GGG_CATALOGUE.map((r) => r[0]));
    for (const [n, body, cls] of ROWS) {
      const cat = GGG_CATALOGUE.find((r) => r[0] === n)!;
      expect([body, cls]).toEqual([cat[1], cat[2]]);
    }
  });

  it.each(ROWS)("#%i %s is marked green by its name", (n, body, ...rest) => {
    const v = classifyGreenGiant({ ...input([n, body, ...rest] as Scan), bodyName: body });
    expect(v).toMatchObject({ level: "catalogued", gggNumber: n });
    expect(greenGiantLabel(v!)).toBe(`Green gas giant #${n}`);
  });

  it("are found by the cloud ladder alone wherever it can judge: all 40 out of the nudge ranges exactly", () => {
    const judged = ROWS.filter((s) => nudgeOf(ladderClassOf(s[2])!, s[3]) === "none");
    expect(judged).toHaveLength(40);
    for (const s of judged) expect(ladder(s), `#${s[0]} ${s[1]}`).toMatchObject({ nudge: "none", keepChance: 1 });
    // … and the verdict calls each likely, under no name.
    for (const s of judged) expect(classifyGreenGiant(input(s))?.level, `#${s[0]}`).toBe("likely");
  });

  it("in his maybe ranges: six exactly on a crack, five moved by the nudge", () => {
    const byN = new Map(ROWS.map((s) => [s[0], s]));
    for (const n of MAYBE_EXACT) expect(ladder(byN.get(n)!), `#${n}`).toMatchObject({ nudge: "maybe" });
    // Those that kept their temperature stand higher in their range than those that were moved, on
    // average, but with no clean cut, as an even draw expects: #73 was moved at 0.72 of the range, #38
    // kept at 0.62 (and #41, class III at 370 K, kept at 0.10).
    const place = (n: number) => nudgeKeepChance(ladderClassOf(byN.get(n)![2])!, byN.get(n)![3]);
    const mean = (ns: number[]) => ns.reduce((a, n) => a + place(n), 0) / ns.length;
    expect(mean(MAYBE_EXACT)).toBeGreaterThan(mean(NUDGED_MAYBE) + 0.3);
    expect(place(73)).toBeGreaterThan(place(38));
    for (const n of NUDGED_MAYBE) {
      expect(nudgeOf(ladderClassOf(byN.get(n)![2])!, byN.get(n)![3]), `#${n}`).toBe("maybe");
      expect(ladder(byN.get(n)!), `#${n}`).toBeNull();
    }
    for (const n of NUDGED_ALWAYS)
      expect(nudgeOf(ladderClassOf(byN.get(n)![2])!, byN.get(n)![3]), `#${n}`).toBe("always");
    expect(MAYBE_EXACT.length + NUDGED_MAYBE.length + NUDGED_ALWAYS.length + 40).toBe(75);
  });
});
