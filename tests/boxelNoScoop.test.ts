/**
 * Mass code a's "not scoopable" mark (owner, 2026-11-29: "only the not scoopable mark"; src/shared/stellarClass.ts
 * `notScoopableShare`, src/server/boxelStars.ts). The golden file holds real Spansh systems of mass code a with the
 * main star they really have, and the birth mass a second implementation of the rule (Python,
 * docs/perf/ggg-study-23112026/forge_bd15_golden.py) gives them: a sample of 598, and one whole boxel.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STAR_CLASS_SURE } from "../src/shared/stellarClass.js";
import {
  massCodeABirthMass,
  NO_SCOOP_SHARE,
  notScoopableShare,
  scoopableStarType,
} from "../src/shared/stellarScoop.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";
import { boxelStarCheck, boxelStarSet } from "../src/server/boxelStars.js";
import {
  PREDICT_MAX_NUMBER,
  setBoxelCatalogueSource,
  setBoxelLookupSource,
  setBoxelSectorSource,
} from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";

const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "no-scoop-golden.json"), "utf8")) as {
  /** Address, birth mass, main star as a journal StarType. */
  sample: [string, number, string][];
  /** System number, address, birth mass, main star. */
  boxel: { prefix: string; systems: [number, string, number, string][] };
};

describe("the not-scoopable mark from a mass code a system's address", () => {
  it("reads the birth mass one roll later, as the reference does", () => {
    for (const [address, birth] of golden.sample) expect(massCodeABirthMass(BigInt(address)), address).toBe(birth);
    for (const [n, address, birth] of golden.boxel.systems) expect(massCodeABirthMass(BigInt(address)), `-${n}`).toBe(birth);
  });

  it("marks a star born under 41/256 solar masses not scoopable, 41 to 45 likely so, and leaves the rest", () => {
    const tiers = { sure: [0, 0], likely: [0, 0], none: [0, 0] };
    for (const [address, , star] of golden.sample) {
      const share = notScoopableShare("a", BigInt(address));
      const tier = share === NO_SCOOP_SHARE.sure ? tiers.sure : share === NO_SCOOP_SHARE.likely ? tiers.likely : tiers.none;
      tier[0]!++;
      if (scoopableStarType(star)) tier[1]!++;
    }
    // Systems, and how many of them hold a scoopable star: the marks are wrong for 1 of 463 and 10 of 66, and the
    // unmarked ones are scoopable a third of the time.
    expect(tiers).toEqual({ sure: [463, 1], likely: [66, 10], none: [69, 25] });
    expect(NO_SCOOP_SHARE.sure).toBeGreaterThanOrEqual(STAR_CLASS_SURE);
    expect(NO_SCOOP_SHARE.likely).toBeLessThan(STAR_CLASS_SURE);
    // Only mass code a: the others have their class told.
    expect(notScoopableShare("b", BigInt(golden.sample[0]![0]))).toBeNull();
  });

  it("knows the scoopable stars by their journal StarType: O B A F G K M and their giants", () => {
    const yes = ["O", "B", "A", "F", "G", "K", "M", "K_OrangeGiant", "M_RedGiant", "M_RedSuperGiant", "A_BlueWhiteSuperGiant"];
    const no = ["L", "T", "Y", "TTS", "AeBe", "MS", "S", "C", "CN", "W", "WC", "DA", "N", "H", "SupermassiveBlackHole"];
    expect(yes.filter(scoopableStarType)).toEqual(yes);
    expect(no.filter(scoopableStarType)).toEqual([]);
  });
});

describe("a mass code a boxel's marks for the table, the order and the check", () => {
  const { prefix, systems } = golden.boxel;
  const highest = systems.length - 1;
  const frame = boxelFrame(systems[0]![1])!;
  const real = new Map(systems.map(([n, , , star]) => [n, { starType: star, stellarMass: 0.05, temperature: 900 }] as const));

  beforeEach(() => {
    setBoxelSectorSource(null);
    // Its place from one of its systems' addresses, as a look-up gives it.
    setBoxelLookupSource(() => ({ systems: { 0: { id64: Number(systems[0]![1]) } } }) as unknown as BoxelLookupRecord);
  });
  afterEach(() => {
    setBoxelLookupSource(null);
    setBoxelCatalogueSource(null);
  });

  it("marks each system by its own birth mass, no placement and no scan needed", () => {
    expect(frame.code).toBe("a");
    const set = boxelStarSet(prefix, highest, null, new Map())!;
    const sure = { cls: "L/T/Y", right: 0.997, noScoop: true, scoop: 0 };
    const likely = { cls: "L/T/Y", right: 0.87, noScoop: true, likely: true, scoop: 0.13 };
    expect(systems.map(([n, , birth]) => [n, birth, set.stars.get(n) ?? null])).toEqual([
      [0, 8, sure],
      [1, 11, sure],
      [2, 44, likely],
      [3, 39, sure],
      [4, 38, sure],
      [5, 49, null],
      [6, 24, sure],
      [7, 14, sure],
      [8, 7, sure],
      [9, 42, likely],
    ]);
    expect(set.witnesses).toBe(0);
    expect(set.window).toBeNull();
    // Listed only as far as the boxel is.
    expect([...boxelStarSet(prefix, 3, null, new Map())!.stars.keys()]).toEqual([0, 1, 2, 3]);
  });

  it("leaves catalogue stars out: they are real stars, not rolled", () => {
    setBoxelCatalogueSource((base) => (base === frame.base ? new Map([[4, [0, 0, 0] as [number, number, number]]]) : new Map()));
    const set = boxelStarSet(prefix, highest, null, new Map())!;
    expect([...set.stars.keys()]).toEqual([0, 1, 2, 3, 6, 7, 8, 9]);
    expect(boxelStarCheck(prefix, highest, null, real)!.checked).toBe(8);
  });

  it("checks each mark against his scans: the M dwarf born at 44/256 is the miss", () => {
    expect(boxelStarCheck(prefix, highest, null, real)).toEqual({
      checked: 9,
      right: 8,
      misses: [{ n: 2, predicted: { cls: "L/T/Y", right: 0.87, noScoop: true, likely: true, scoop: 0.13 }, real: "M" }],
    });
    // A scoopable giant is named as one; a system with no mark is not checked.
    const giant = new Map([
      [3, { starType: "K_OrangeGiant", stellarMass: 1, temperature: 4500 }],
      [5, { starType: "M", stellarMass: 0.2, temperature: 3000 }],
    ]);
    expect(boxelStarCheck(prefix, highest, null, giant)).toEqual({
      checked: 1,
      right: 0,
      misses: [{ n: 3, predicted: { cls: "L/T/Y", right: 0.997, noScoop: true, scoop: 0 }, real: "giant" }],
    });
    expect(boxelStarCheck(prefix, highest, null, new Map())).toBeNull();
  });

  it("marks nothing where the boxel's place is not known or it is listed too far", () => {
    expect(boxelStarSet(prefix, PREDICT_MAX_NUMBER + 1, null, new Map())).toBeNull();
    setBoxelLookupSource(null);
    expect(boxelStarSet(prefix, highest, null, new Map())).toBeNull();
    expect(boxelStarCheck(prefix, highest, null, real)).toBeNull();
  });
});
