import { describe, expect, it } from "vitest";
import { boxelAgeWindows, replacedYoungAge, systemAges, VERY_YOUNG_BELOW_MY, YOUNG_RULE_FROM_MASS } from "../src/shared/stellarClass.js";
import { systemRolls } from "../src/shared/stellarPlacement.js";
import { planetOddsOf, planetMixOf } from "../src/shared/planetOdds.js";
import { systemHoldsOf } from "../src/server/systemHolds.js";
import { holdsWith } from "./helpers/holds.js";
import { herbigPicked } from "../src/shared/stellarTypes.js";
import {
  AGE_FACTORS, ageClassLine, ageClassOfScan, bioOddsByAge, BODY_AGE_FACTORS, bodyFactorsByAge, holdsByAge, planetOddsByAge, systemAgeClass,
} from "../src/shared/systemAgeClass.js";

// Addresses of a mass code d (3) or e (4) boxel: the low 3 bits are the mass code, system n sits at n << (44 - 3 × mc).
const addressIn = (mc: 3 | 4, base: bigint, n: number) => base | (BigInt(n) << BigInt(44 - 3 * mc));
const path = (a: bigint) => {
  const v = systemRolls(a, 3);
  return v[1]! % 100 <= 50 ? "a" : v[2]! % 100 < 75 ? "young" : "old";
};
function find(mc: 3 | 4, ok: (a: bigint) => boolean): bigint {
  for (let n = 0; n < 200000; n++) {
    const a = addressIn(mc, 0x12345n * 8n + BigInt(mc), n);
    if (ok(a)) return a;
  }
  throw new Error("none found");
}
const birthMassE = (a: bigint) => 460 + (systemRolls(a, 1)[0]! % 1100);

describe("systemAges: heavy mass code e young stars read one roll more", () => {
  it("a picked one is a newborn (1 My), the Herbig roll's own", () => {
    const a = find(4, (x) => path(x) === "young" && birthMassE(x) > 1100 && herbigPicked(x, 12));
    expect(systemAges(a, "e", 12)).toEqual([1]);
  });
  it("an unpicked one takes its age from the roll after the Herbig roll", () => {
    const a = find(4, (x) => path(x) === "young" && birthMassE(x) > 1100 && !herbigPicked(x, 12));
    const v = systemRolls(a, 16);
    const bm = birthMassE(a);
    expect(systemAges(a, "e", 12)).toEqual([v[14]! % Math.ceil(11000 * (bm / 256) ** -2.5)]);
  });
  it("leaves lighter e stars on the roll after their placement", () => {
    const a = find(4, (x) => path(x) === "young" && birthMassE(x) < 1000);
    const [age] = systemAges(a, "e", 12);
    // roll 13 (after + 1) modulo the young modulus, which is floor(length) + 0..2 (stellarYoungModulus.ts).
    const floor = Math.floor(11000 * (birthMassE(a) / 256) ** -2.5);
    const roll = systemRolls(a, 14)[13]!;
    expect([floor, floor + 1, floor + 2].some((m) => roll % m === age)).toBe(true);
  });
  it("gives an old system its age with `after` 0 too (roll 3 is always read)", () => {
    const a = find(3, (x) => path(x) === "old");
    const window = { width: 1270, bases: [400] };
    const [age] = systemAges(a, "d", 0, window);
    expect(Number.isFinite(age)).toBe(true);
    expect(age).toBe(((400 + (systemRolls(a, 4)[3]! % 1270)) * 2867) >> 11);
    expect(systemAges(a, "d", 0, window)).toEqual(systemAges(a, "d", 9, window));
  });
});

const birthMassD = (a: bigint) => 230 + (systemRolls(a, 1)[0]! % 230);
const smallMass = (a: bigint, after: number) => 25 + (systemRolls(a, after + 2)[after + 1]! % 256);
const youngModulusNear = (m: number) => {
  const floor = Math.floor(11000 * (m / 256) ** -2.5);
  return [floor - 2, floor - 1, floor, floor + 1, floor + 2];
};

describe("replacedYoungAge: a replaced young d system's age is the small star's", () => {
  it("is the roll after the small star's mass roll % its young modulus, from 238/256 up", () => {
    const a = find(3, (x) => path(x) === "young" && smallMass(x, 12) >= YOUNG_RULE_FROM_MASS);
    const age = replacedYoungAge(a, "d", 12)!;
    const roll = systemRolls(a, 15)[14]!;
    expect(youngModulusNear(smallMass(a, 12)).some((m) => roll % m === age)).toBe(true);
    expect(age).not.toBe(systemAges(a, "d", 12)[0]);
  });
  it("is not told for a lighter small star, another path or mass code e", () => {
    expect(replacedYoungAge(find(3, (x) => path(x) === "young" && smallMass(x, 12) < YOUNG_RULE_FROM_MASS), "d", 12)).toBeNull();
    expect(replacedYoungAge(find(3, (x) => path(x) === "a"), "d", 12)).toBeNull();
    expect(replacedYoungAge(find(4, (x) => path(x) === "young"), "e", 12)).toBeNull();
  });
});

describe("systemAgeClass", () => {
  it("classes a replaced young d system by the small star's age, and calls a lighter one older", () => {
    const a = find(3, (x) => path(x) === "young" && birthMassD(x) >= 240 && smallMass(x, 12) >= YOUNG_RULE_FROM_MASS);
    const age = replacedYoungAge(a, "d", 12)!;
    expect(systemAgeClass(a, "d", 12, null, null, true)).toEqual({ cls: age < VERY_YOUNG_BELOW_MY ? "veryYoung" : "older", age, replaced: true });
    expect(systemAgeClass(a, "d", 12, null, null)!.age).toBe(systemAges(a, "d", 12)[0]);
    const b = find(3, (x) => path(x) === "young" && smallMass(x, 12) < YOUNG_RULE_FROM_MASS);
    expect(systemAgeClass(b, "d", 12, null, null, true)).toEqual({ cls: "older", replaced: true });
  });
  it("tells a young d star born under 238/256 no age: older", () => {
    const a = find(3, (x) => path(x) === "young" && birthMassD(x) < YOUNG_RULE_FROM_MASS);
    expect(systemAgeClass(a, "d", 12, null, null)).toEqual({ cls: "older", light: true });
  });
  it("is null outside mass codes d and e, and with nothing to tell the age", () => {
    expect(systemAgeClass(1n, "c", 12, null, null)).toBeNull();
    const calm = find(3, (x) => path(x) === "a");
    expect(systemAgeClass(calm, "d", 12, null, null)).toBeNull();
    const young = find(3, (x) => path(x) === "young");
    expect(systemAgeClass(young, "d", null, null, null)).toBeNull();
  });
  it("tells a young system by its dice", () => {
    const a = find(4, (x) => path(x) === "young" && birthMassE(x) > 1100 && herbigPicked(x, 12));
    expect(systemAgeClass(a, "e", 12, null, null)).toEqual({ cls: "veryYoung", age: 1 });
  });
  it("tells a path-A system by a settled window", () => {
    const a = find(3, (x) => path(x) === "a");
    expect(systemAgeClass(a, "d", 12, { width: 1270, bases: [5000] }, null)).toMatchObject({ cls: "older" });
    expect(systemAgeClass(a, "d", 12, { width: 59, bases: [0] }, null)?.cls).toBe(
      systemRolls(a, 3)[2]! % 59 < VERY_YOUNG_BELOW_MY ? "veryYoung" : "older",
    );
  });
  it("calls every path-A system in a mass code e disc boxel very young or likely so, with no scan at all", () => {
    const disc = boxelAgeWindows("e", 0, [])!;
    let n = 0;
    for (let i = 0; i < 300; i++) {
      const a = addressIn(4, 0x777n * 8n + 4n, i);
      if (path(a) !== "a") continue;
      const c = systemAgeClass(a, "e", null, null, disc)!;
      // Bases 0-60 and a width of 59-60: the age is 0-119 My, under 100 for most bases.
      expect(["veryYoung", "likelyVeryYoung"]).toContain(c.cls);
      expect(c.share).toBeGreaterThanOrEqual(0.5);
      n++;
    }
    expect(n).toBeGreaterThan(50);
    // The wide window (an old boxel): never very young.
    const wide = boxelAgeWindows("e", 2000, [])!;
    const a = find(4, (x) => path(x) === "a");
    expect(systemAgeClass(a, "e", null, null, wide)).toEqual({ cls: "older", share: 0 });
  });
});

describe("the odds moved by the age class", () => {
  const a = find(4, (x) => path(x) === "young" && birthMassE(x) > 1100 && herbigPicked(x, 12));
  const young = systemAgeClass(a, "e", 12, null, null)!;
  it("moves biology and the planets by the class's factors", () => {
    const bio = { chance: 0.2, path: "young" as const, average: 0.13 };
    const moved = bioOddsByAge(bio, "e", young);
    expect(moved.chance).toBeCloseTo(Math.min(1, bio.chance * AGE_FACTORS.e.veryYoung.bio), 4);
    expect(moved.age).toEqual(young);
    const po = { ...planetOddsOf("e", a)!, mix: planetMixOf("e", "B")! };
    const [share, withPlanets, bodies] = bodyFactorsByAge("e", young);
    expect(bodies).toBeLessThan(0.7);
    const p = planetOddsByAge(po, "e", young);
    expect(p.mix!.planetShare).toBeCloseTo(Math.min(1, po.mix.planetShare * share), 4);
    expect(p.mix!.withPlanets).toBeCloseTo(po.mix.withPlanets * withPlanets, 6);
    expect(p.bodies).toBeCloseTo(Math.max(1, po.bodies * bodies), 6);
    expect(p.age).toEqual(young);
  });
  it("leaves the odds alone with no class, or outside d and e", () => {
    const bio = { chance: 0.2, path: "young" as const, average: 0.13 };
    expect(bioOddsByAge(bio, "e", null)).toBe(bio);
    expect(bioOddsByAge(bio, "c", young)).toBe(bio);
  });
  it("moves every kind of world the same way, until a honk has counted the bodies", () => {
    const h = systemHoldsOf("e", a, { star: "B" })!;
    const moved = holdsByAge(h, "e", young);
    expect(moved.bio).toBeCloseTo(h.bio * AGE_FACTORS.e.veryYoung.bio, 3);
    expect(moved.terra).toBeCloseTo(h.terra * AGE_FACTORS.e.veryYoung.terra, 3);
    expect(moved.ww).toBeCloseTo(h.ww * AGE_FACTORS.e.veryYoung.valuable, 3);
    expect(moved.gg).toBe(h.gg);
    expect(moved.age).toEqual(young);
    const counted = systemHoldsOf("e", a, { star: "B", bodies: 3 })!;
    expect(holdsByAge(counted, "e", young)).toBe(counted);
    expect(holdsByAge(h, "c", young)).toBe(h);
  });
  it("very young systems hold less: the factors say so", () => {
    for (const code of ["d", "e"] as const) {
      const f = AGE_FACTORS[code].veryYoung;
      expect(f.bio).toBeLessThan(1);
      for (const b of [BODY_AGE_FACTORS[code].seen[0], BODY_AGE_FACTORS[code].told[0], BODY_AGE_FACTORS[code].untold.veryYoung])
        for (const x of b) expect(x).toBeLessThan(1);
    }
  });
  it("reads the bodies by the age in the journal's years: most of all at 200 to 500 My, fewer later", () => {
    for (const code of ["d", "e"] as const) {
      const f = BODY_AGE_FACTORS[code];
      // The dice's 99 shows as 198 in the journal, 100 as 200.
      expect(bodyFactorsByAge(code, { cls: "veryYoung", age: 99 })).toBe(f.told[0]);
      expect(bodyFactorsByAge(code, { cls: "older", age: 100 })).toBe(f.told[1]);
      expect(bodyFactorsByAge(code, { cls: "older", age: 500 })).toBe(f.told[2]);
      expect(bodyFactorsByAge(code, { cls: "older", age: 5000 })).toBe(f.told[3]);
      expect(bodyFactorsByAge(code, { cls: "likelyVeryYoung", share: 0.6 })).toBe(f.untold.likelyVeryYoung);
      for (const steps of [f.seen, f.told]) {
        const most = Math.max(...steps.map((s) => s[2]));
        expect(steps[1][2]).toBe(most);
      }
    }
  });
  it("takes a scan's age over the dice's", () => {
    expect(ageClassOfScan(199)).toEqual({ cls: "veryYoung", seen: 199 });
    expect(ageClassOfScan(200)).toEqual({ cls: "older", seen: 200 });
    expect(bodyFactorsByAge("e", ageClassOfScan(499.6))).toBe(BODY_AGE_FACTORS.e.seen[2]);
    expect(bodyFactorsByAge("e", ageClassOfScan(499))).toBe(BODY_AGE_FACTORS.e.seen[1]);
    expect(ageClassLine(ageClassOfScan(12))).toMatch(/^Very young \(about 12 My old by its star's scan\)/);
  });
  it("says why in the hover text, with the age as the scan will show it", () => {
    expect(ageClassLine({ cls: "veryYoung", age: 1 })).toMatch(/^Very young \(about 2 My old by its dice\)/);
    expect(ageClassLine({ cls: "likelyVeryYoung", share: 0.7 })).toMatch(/70 % of the age windows/);
    expect(ageClassLine({ cls: "older", age: 300 })).toMatch(/^Not very young \(about 344 My old by its dice\): systems of 200 to 500 My hold the most bodies/);
    expect(ageClassLine({ cls: "older", age: 2100 })).toBe("Not very young (about 2,152 My old by its dice).");
    expect(ageClassLine({ cls: "veryYoung", age: 40, replaced: true })).toMatch(/the dice of the small star in its place/);
    expect(ageClassLine({ cls: "older", replaced: true })).toMatch(/^Not very young \(the small star in its place/);
    expect(ageClassLine({ cls: "older", light: true })).toMatch(/^Not very young \(a star this light/);
  });
});

describe("in the Boxels table", () => {
  it("moves an unflown system's Bodies and Biology odds by its predicted star's age class, after the sharpening", async () => {
    const { boxelTable } = await import("../src/server/boxel.js");
    const stats = { n: 100, bodies: 10, gasGiants: 0.6, gasGiantShare: 0.3, landable: 3, ringed: 1, valuableShare: 0.05 };
    const odds = { ...stats, path: "A" as const, richness: 5, average: stats };
    const t = boxelTable({
      boxels: [{ id: "a", prefix: "Eol Prou AB-C d1-", end: 4, skipped: [], boxel: "AB-C d1", sector: "Eol Prou" } as never],
      index: null,
      visited: [],
      speciesName: (id) => id,
      stars: () =>
        new Map([
          [3, { cls: "F", right: 0.9, ageClass: { cls: "veryYoung" as const, age: 40 } }],
          [4, { cls: "F", right: 0.9, ageClass: { cls: "older" as const, age: 1500 } }],
        ]),
      planetOdds: () => () => odds,
      holds: () => () => holdsWith(0.2, { path: "A", third: "middle" }),
    });
    const r3 = t.rows.find((r) => r.n === 3)!;
    const r4 = t.rows.find((r) => r.n === 4)!;
    const r2 = t.rows.find((r) => r.n === 2)!;
    expect(r3.planetOdds!.bodies).toBeCloseTo(10 * BODY_AGE_FACTORS.d.told[0][2], 6);
    expect(r3.bioOdds!.chance).toBeCloseTo(0.2 * AGE_FACTORS.d.veryYoung.bio, 4);
    expect(r3.planetOdds!.age).toEqual({ cls: "veryYoung", age: 40 });
    expect(r4.bioOdds!.chance).toBeCloseTo(0.2 * AGE_FACTORS.d.older.bio, 4);
    // No predicted star, no age: as the dice say.
    expect(r2.planetOdds!.bodies).toBe(10);
    expect(r2.bioOdds!.chance).toBe(0.2);
    expect(r2.planetOdds!.age).toBeUndefined();
    // The chance of a valuable world moves with it, in the Notable column and in the Bodies hover alike.
    expect(r3.holds!.valuable).toBeCloseTo(0.1 * AGE_FACTORS.d.veryYoung.valuable, 4);
    expect(r3.planetOdds!.valuableShare).toBe(r3.holds!.valuable);
    expect(r2.planetOdds!.valuableShare).toBe(0.1);
    expect(r2.planetOdds!.gasGiantShare).toBe(0.3);
  });
});
