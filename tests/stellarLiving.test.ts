/** Living and dead boxels of mass code e, and what they make of a star the Herbig roll picks (shared/stellarLiving.ts). */
import { afterEach, describe, expect, it } from "vitest";
import { boxelOthers, boxelWindow, setBoxelOthersSource } from "../src/server/boxelOthers.js";
import {
  ageShareUnder, boxelAgeWindows, calmItselfShare, deadWindow, lifeLimits, stageAt, starDice, systemAges, type AgeReading,
} from "../src/shared/stellarClass.js";
import { E_DEAD_SHARE, eLivingShare, livingOddsByAge, livingOddsByStar } from "../src/shared/stellarLiving.js";
import { temperatureWitness } from "../src/shared/stellarScoop.js";
import { agePathOfRolls, boxelFrame, boxelFrameAt, oldAgeOf, systemRolls } from "../src/shared/stellarPlacement.js";
import { E_HERBIG_SHARE, eHerbigShare, herbigPicked } from "../src/shared/stellarTypes.js";

/** A mass code e boxel's system 0 with its low corner `layer` boxels of 160 ly above the sector floor in sector layer `sy`. */
const frameAt = (sy: number, layer: number) => boxelFrameAt("e", [40, sy, 20], 3 + 128 * layer)!;
const centreY = (f: { origin: readonly number[]; cubeLy: number }) => f.origin[1]! + f.cubeLy / 2;
const disc = frameAt(32, 0);
const high = frameAt(30, 0);
const AT = 12;
const addressOf = (f: typeof disc, n: number) => f.base | (BigInt(n) << f.shift);
const birth = (a: bigint) => 460 + (systemRolls(a, 1)[0]! % 1100);
const pathOf = (a: bigint) => agePathOfRolls(systemRolls(a, 3));
/** The first system of the boxel that `ok` holds for. */
const find = (f: typeof disc, ok: (a: bigint) => boolean): bigint => {
  for (let n = 0; n < 20000; n++) if (ok(addressOf(f, n))) return addressOf(f, n);
  throw new Error("none");
};
const heavyPicked = (path: string) => (a: bigint) => birth(a) >= 1101 && herbigPicked(a, AT) && pathOf(a) === path;

afterEach(() => setBoxelOthersSource(null));

describe("a mass code e boxel is a living or a dead one", () => {
  it("is living near the galaxy's plane, and one in four past 1,024 ly from it", () => {
    expect(Math.abs(centreY(disc))).toBeLessThan(1024);
    expect(Math.abs(centreY(high))).toBeGreaterThan(1024);
    expect(eLivingShare(centreY(disc), [1 / 1000])).toBe(1);
    expect(eLivingShare(centreY(high), [])).toBeCloseTo(1 - E_DEAD_SHARE, 12);
  });
  it("is told by one system's age, or by a known star", () => {
    const a: AgeReading = { upper: 100, roll: 5 };
    expect(eLivingShare(1500, [livingOddsByAge(a)])).toBeGreaterThan(0.99);
    expect(eLivingShare(1500, [livingOddsByAge({ upper: 400, roll: 5 })])).toBeLessThan(0.01);
    // An old system of a living boxel can be up to 166 My old: 294 with its twin.
    expect(livingOddsByAge({ upper: 294, roll: 5, old: true })).toBeGreaterThan(1);
    const calm = find(high, (x) => pathOf(x) === "a" && birth(x) >= 1101);
    const young = find(high, (x) => pathOf(x) === "young");
    expect(livingOddsByStar(calm, "N")).toBeLessThan(0.01);
    expect(livingOddsByStar(calm, "B")).toBeGreaterThan(100);
    expect(livingOddsByStar(young, "B")).toBeNull();
    expect(livingOddsByStar(young, "AeBe")).toBeGreaterThan(100);
    expect(livingOddsByStar(calm, "K")).toBeNull();
  });
  it("gives a high boxel the disc's windows where its known stars show it living, the wide one else", () => {
    const calm = find(high, (x) => pathOf(x) === "a" && birth(x) >= 1101);
    const n = Number(calm >> high.shift);
    const by = (star: string) => boxelWindow("e", centreY(high), [], boxelOthers(high, new Map([[n, star]])));
    expect(by("B")).toMatchObject({ agedBy: "types", windows: { kind: "disc", fromScans: true } });
    expect(by("N").windows!.kind).toBe("wide");
    expect(by("N").living).toBeLessThan(0.01);
    expect(boxelWindow("e", centreY(high), [], boxelOthers(high, new Map())).windows!.kind).toBe("wide");
    expect(boxelWindow("e", centreY(disc), [], boxelOthers(disc, new Map())).living).toBe(1);
  });
});

describe("a star the Herbig roll picks", () => {
  const living = boxelAgeWindows("e", 0, [])!;
  const dead = boxelAgeWindows("e", 2000, [])!;
  it("is a newborn Herbig star in a young system of a living boxel, never in a dead one", () => {
    const a = find(disc, heavyPicked("young"));
    expect(systemAges(a, "e", AT)).toEqual([1]);
    expect(eHerbigShare(a, AT, 1, null, living)).toBe(E_HERBIG_SHARE);
    expect(eHerbigShare(a, AT, 0, null, dead)).toBe(0);
    // No Herbig roll there: the age is that very roll, and the temperature the one after it.
    const v = systemRolls(a, AT + 4);
    expect(deadWindow(null, dead)).toBe(true);
    const length = 11000 * (birth(a) / 256) ** -2.5;
    const [age] = systemAges(a, "e", AT, null, true);
    expect(age).toBeLessThan(length + 2);
    expect((v[AT + 1]! - age!) % 1).toBe(0);
    const d = starDice(a, "e", AT, undefined, true)!;
    expect(d.temperature / d.base).toBeCloseTo(0.9 + (v[AT + 2]! % 52429) / 262144, 12);
    const alive = starDice(a, "e", AT)!;
    expect(alive.temperature / alive.base).toBeCloseTo(0.9 + (v[AT + 3]! % 52429) / 262144, 12);
  });
  it("is one in a calm system for as many of its possible ages as lie under 100 My", () => {
    const a = find(disc, heavyPicked("old"));
    const v = systemRolls(a, 4);
    let under = 0;
    let all = 0;
    for (const width of [59, 60])
      for (let base = 0; base <= width; base++) {
        all++;
        if (oldAgeOf(base + (v[3]! % width)) < 100) under++;
      }
    expect(ageShareUnder(100, true, v, null, living)).toBeCloseTo(under / all, 12);
    expect(eHerbigShare(a, AT, 1, null, living)).toBeCloseTo((under / all) * E_HERBIG_SHARE, 12);
    expect(eHerbigShare(a, AT, 0.01, null, dead)).toBe(0);
  });
  it("is none where it is born too light, or not picked", () => {
    expect(eHerbigShare(find(disc, (a) => birth(a) < 1101 && herbigPicked(a, AT)), AT, 1, null, living)).toBe(0);
    expect(eHerbigShare(find(disc, (a) => birth(a) >= 1101 && !herbigPicked(a, AT)), AT, 1, null, living)).toBe(0);
  });
});

describe("what else goes by it", () => {
  it("a calm star is still itself for the ages under its life, as far as the boxel lives", () => {
    const living = boxelAgeWindows("e", 0, [])!;
    const a = find(disc, (x) => pathOf(x) === "old" && birth(x) > 1500);
    const share = calmItselfShare(a, living)!;
    expect(share).toBeGreaterThan(0.3);
    expect(share).toBeLessThan(1);
    expect(calmItselfShare(a, living, 0.5)).toBeCloseTo(share / 2, 12);
    expect(calmItselfShare(find(disc, (x) => pathOf(x) === "a" && birth(x) < 600), living)).toBe(0.99);
    expect(calmItselfShare(find(disc, (x) => pathOf(x) === "young"), living)).toBeNull();
  });
  it("a star of 6 solar masses is a giant for about 4 My, one of 2.3 for about 90", () => {
    const [, small, giant] = lifeLimits(1536);
    expect(giant - small).toBeGreaterThan(3);
    expect(giant - small).toBeLessThan(5);
    expect(stageAt("e", 1536, small + 1)).toBe("giant");
    expect(stageAt("e", 1536, small + 6)).toBe("collapsed");
    const [, s2, g2] = lifeLimits(600);
    expect(g2 - s2).toBeGreaterThan(80);
    expect(g2 - s2).toBeLessThan(95);
    // Mass code d keeps its own fit.
    expect(lifeLimits(400)[2] - lifeLimits(400)[1]).toBeGreaterThan(140);
  });
  it("a heavy young star of a high boxel shows its metallicity by whichever roll fits, and not where both do", () => {
    expect(boxelFrame(addressOf(high, 1))!.origin).toEqual(high.origin);
    const kelvin = (a: bigint, dead: boolean) => starDice(a, "e", AT, undefined, dead)!.temperature;
    const heavyYoung = (a: bigint) => birth(a) >= 1101 && pathOf(a) === "young";
    const witness = (a: bigint, temperature: number) =>
      temperatureWitness(a, "e", AT, { starType: "B", stellarMass: birth(a) / 256, temperature }, true);
    const apart = find(high, (a) => heavyYoung(a) && Math.abs(kelvin(a, true) / kelvin(a, false) - 1) > 0.1);
    for (const dead of [true, false]) expect(witness(apart, 0.99 * kelvin(apart, dead))!.ratio).toBeCloseTo(0.99, 12);
    const near = find(high, (a) => heavyYoung(a) && Math.abs(kelvin(a, true) / kelvin(a, false) - 1) < 0.01);
    expect(witness(near, 0.99 * kelvin(near, false))).toBeNull();
    // Near the plane there is one roll only.
    const low = find(disc, (a) => heavyYoung(a) && Math.abs(kelvin(a, true) / kelvin(a, false) - 1) > 0.1);
    expect(witness(low, 0.99 * kelvin(low, false))!.ratio).toBeCloseTo(0.99, 12);
    expect(witness(low, 0.99 * kelvin(low, true))).toBeNull();
  });
});
