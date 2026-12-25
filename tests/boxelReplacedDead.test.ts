/**
 * A boxel that replaces its heavier stars by small ones does it at any age (boxel-star-placement-23112026
 * §3l), so a star its age makes a giant or a dead one is the small star there. Before this was asked first, the Boxels
 * screen called such stars "neutron star" (99 %) and was wrong every time (§3v: 0 of about 1,700 calls).
 *
 * The fixture is a real boxel 1,375 ly from Sol: every system Spansh knows in it (address, position, main star) and
 * the EDDN year's arrival-star scans (star type, mass, temperature, age), standing in for his own scans
 * (docs/perf/ggg-study-23112026/forge_nb_fixture.ts).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { boxelStarSet } from "../src/server/boxelStars.js";
import { setBoxelCatalogueSource, setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import type { ArrivalStarScan } from "../src/shared/stellarClass.js";

/** A predicted star less its age class (shared/systemAgeClass.ts; tested in tests/systemAgeClass.test.ts). */
const noAge = (s: object | undefined) => s && Object.fromEntries(Object.entries(s).filter(([k]) => k !== "ageClass"));

const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "replaced-dead-golden.json"), "utf8")) as {
  prefix: string;
  top: number;
  /** System number → address, x, y, z, Spansh's main star. */
  systems: Record<string, [number, number, number, number, string | null]>;
  scans: [number, ArrivalStarScan][];
};
const { prefix, top } = golden;
const scans = new Map(golden.scans);
/** The system Spansh knows a G star in, which its age (and the boxel's window) would make a neutron star. */
const SMALL = 26;

describe("a dead-by-age star in a boxel that replaces its stars", () => {
  beforeEach(() => {
    setBoxelSectorSource(null);
    setBoxelCatalogueSource(null);
    const systems = Object.fromEntries(
      Object.entries(golden.systems).map(([n, [id64, x, y, z, mainStar]]) => [n, { id64, pos: [x, y, z], mainStar }]),
    );
    setBoxelLookupSource(() => ({ prefix, systems }) as unknown as BoxelLookupRecord);
  });
  afterEach(() => setBoxelLookupSource(null));

  it("is the small star in its place, not the dead star its age says", () => {
    expect(golden.systems[SMALL]![4]).toBe("G (White-Yellow) Star");
    expect(scans.has(SMALL)).toBe(false);
    const set = boxelStarSet(prefix, top, null, scans)!;
    // The scans show the boxel's age window and that it replaces its heavy stars (0.97); it is in the void cross too,
    // which is surer (shared/heavyStarGap.ts).
    expect(set.window).toEqual({ width: 1270, bases: [1082] });
    expect(set.replaced).toEqual({ heavy: 0.97, light: 0.02 });
    expect(noAge(set.stars.get(SMALL))).toEqual({ cls: set.stars.get(SMALL)!.cls, right: 0.99, stage: "small", aged: "kind", scoop: 0.91 });
  });

  it("calls no star of the boxel a neutron star: only heavy stars die as one, and the boxel replaces them all", () => {
    const set = boxelStarSet(prefix, top, null, scans)!;
    expect([...set.stars].filter(([, p]) => p.stage === "neutron").map(([n]) => n)).toEqual([]);
    // And Spansh knows no neutron star in it.
    expect(Object.values(golden.systems).filter((s) => /^Neutron/.test(s[4] ?? ""))).toEqual([]);
  });
});
