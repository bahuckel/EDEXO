/**
 * Review R2 (docs/review-03122026-since-139.md; docs/plan-1.4.5.md §3): the star self-checks were quadratic. In mass
 * codes f to h each scan predicted every system of the boxel to read one; now only that one is predicted, from the
 * placement made once. The answers must be the ones the whole set gives, system by system.
 */
import { afterEach, describe, expect, it } from "vitest";
import { boxelStarCheck, boxelStarSet, checkBoxelArrivalStars } from "../src/server/boxelStars.js";
import { setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import type { ArrivalStarScan } from "../src/shared/stellarClass.js";

afterEach(() => setBoxelLookupSource(null));

const scan = (starType: string): ArrivalStarScan => ({ starType, stellarMass: 1, age: null }) as unknown as ArrivalStarScan;

for (const code of ["g", "h"] as const) {
  describe(`mass code ${code}: each scanned star judged from the rest`, () => {
    // A frame from one address of the mass code (its low three bits: a = 0 … h = 7).
    const prefix = `Test Sector AA-A ${code}1-`;
    const address = (code === "g" ? 6 : 7) + 8 * 4097;
    const setup = () => {
      setBoxelSectorSource(null);
      setBoxelLookupSource(() => ({ systems: { 0: { id64: address } } }) as unknown as BoxelLookupRecord);
    };

    it("predicts the boxel at all (the test's frame works)", () => {
      setup();
      expect(boxelStarSet(prefix, 40, null, new Map())?.stars.size ?? 0).toBeGreaterThan(0);
    });

    it("gives the same answer as the whole set with that system left out", () => {
      setup();
      const types = ["W", "B", "M", "K", "H", "AeBe", "O", "N", "F", "M"];
      const scans = new Map(types.map((t, i) => [i * 4 + 1, scan(t)] as const));
      const known = new Map([[30, "B"], [33, "W"]]);
      const upTo = 40;
      const self = boxelStarCheck(prefix, upTo, null, scans, known)!;
      const each = checkBoxelArrivalStars(prefix, [...scans.keys()], scans, known, () => null);
      let checked = 0;
      const misses: number[] = [];
      for (const [n, s] of scans) {
        const otherScans = new Map(scans);
        otherScans.delete(n);
        const others = new Map(known);
        others.delete(n);
        // The old way: the whole boxel predicted, one system read.
        const whole = boxelStarSet(prefix, upTo, null, otherScans, others)?.stars.get(n);
        expect(each.get(n)!.predicted).toEqual(whole ?? null);
        if (!whole?.odds?.length) continue;
        checked++;
        if (each.get(n)!.verdict === "wrong") misses.push(n);
        expect(self.misses.some((m) => m.n === n)).toBe(each.get(n)!.verdict === "wrong");
        void s;
      }
      expect(checked).toBeGreaterThan(3);
      expect(self.checked).toBe(checked);
      expect(self.misses.map((m) => m.n)).toEqual(misses);
    });
  });
}
