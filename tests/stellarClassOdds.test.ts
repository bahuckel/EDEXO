/**
 * How sure a predicted star's class is, and its digit (src/shared/stellarClassOdds.ts): by how far its temperature lies
 * from a class limit, not one share for all.
 */
import { describe, expect, it } from "vitest";
import { classOdds, type ClassDice, type ClassPlace } from "../src/shared/stellarClassOdds.js";

const dice = (temperature: number, o: Partial<ClassDice> = {}): ClassDice => ({ temperature, base: temperature, calm: true, ...o });
const far: ClassPlace = { factor: null, fromCentreLy: 35_000, fromSolLy: 12_000 };
const known = (factor = 1): ClassPlace => ({ ...far, factor });

describe("a class's certainty", () => {
  it("is near certain in the middle of a class and a coin's toss on a limit", () => {
    expect(classOdds("d", dice(6700), known())).toMatchObject({ cls: "F" });
    expect(classOdds("d", dice(6700), known()).right).toBeGreaterThan(0.99);
    const onLimit = classOdds("d", dice(6000), known());
    expect(onLimit.right).toBeGreaterThan(0.45);
    expect(onLimit.right).toBeLessThan(0.55);
  });

  it("goes up with the distance from the limit, and faster once the boxel's factor is known", () => {
    const shares = (place: ClassPlace) => [6010, 6030, 6060, 6120, 6200].map((k) => classOdds("d", dice(k), place).right);
    const open = shares(far);
    const sharp = shares(known());
    expect(sharp).toEqual([...sharp].sort((a, b) => a - b));
    // Without the factor the first ones may be the cooler class still: from 1 % over the limit it only goes up.
    expect(open.slice(2)).toEqual([...open.slice(2)].sort((a, b) => a - b));
    for (let i = 0; i < open.length; i++) expect(sharp[i]!).toBeGreaterThanOrEqual(open[i]!);
    // 0.5 % over the limit: sure with the factor, not without it.
    expect(sharp[1]!).toBeGreaterThan(0.99);
    expect(open[1]!).toBeLessThan(0.8);
  });

  it("moves the class with the boxel's factor, and takes the likelier side where it is not known", () => {
    expect(classOdds("d", dice(6050), known(0.98)).cls).toBe("G");
    expect(classOdds("d", dice(6050), known(1)).cls).toBe("F");
    // Far from the centre boxels sit low more often than high: a star a hair over the limit is the cooler class there.
    expect(classOdds("d", dice(6003), far).cls).toBe("G");
    expect(classOdds("d", dice(6003), { ...far, fromCentreLy: 5000 }).cls).toBe("F");
  });

  it("is lower for a young star near Sol, whose temperature is on another roll half the time", () => {
    const young = dice(6300, { calm: false });
    const at = (fromSolLy: number) => classOdds("d", young, { ...known(), fromSolLy }).right;
    expect(at(500)).toBeLessThan(at(1500));
    expect(at(1500)).toBeLessThan(at(4000));
    expect(at(4000)).toBeLessThan(at(9000));
    expect(at(9000)).toBeLessThan(at(20_000));
    expect(at(20_000)).toBeGreaterThan(0.99);
    // The calm ones do not care.
    expect(classOdds("d", dice(6300), { ...known(), fromSolLy: 500 }).right).toBeGreaterThan(0.99);
    // With every roll in the same class nothing is lost: an M star stays one.
    expect(classOdds("b", dice(2900, { calm: false }), { ...known(), fromSolLy: 500 }).right).toBeGreaterThan(0.99);
  });

  it("knows the brown dwarfs under 2,000 K and the hot end", () => {
    expect(classOdds("b", dice(1900), known())).toMatchObject({ cls: "L" });
    expect(classOdds("e", dice(15_000), known())).toMatchObject({ cls: "B" });
    expect(classOdds("e", dice(40_000), known())).toMatchObject({ cls: "O" });
  });
});

describe("the digit", () => {
  it("is the class's range in tenths, 0 the hottest", () => {
    const of = (k: number) => {
      const o = classOdds("d", dice(k), known());
      return `${o.cls}${o.digit}`;
    };
    // F runs from 6,000 to 7,500 K: 150 K a digit. G from 5,200 to 6,000: 80 K.
    expect([of(6075), of(6975), of(7425), of(5560), of(5960), of(3775), of(9900)]).toEqual(["F9", "F3", "F0", "G5", "G0", "K9", "A0"]);
  });

  it("is never surer than the class, and sure only well inside its tenth", () => {
    for (let k = 5210; k < 7490; k += 7) {
      const o = classOdds("d", dice(k), known());
      expect(o.digitRight!).toBeLessThanOrEqual(o.right + 1e-12);
    }
    expect(classOdds("d", dice(6675), known()).digitRight!).toBeGreaterThan(0.99);
    expect(classOdds("d", dice(6601), known()).digitRight!).toBeLessThan(0.75);
    expect(classOdds("d", dice(6675), far).digitRight!).toBeLessThan(0.9);
  });

  it("is not told for B, O and L stars, nor in mass code e", () => {
    for (const o of [classOdds("e", dice(15_000), known()), classOdds("e", dice(9000), known()), classOdds("b", dice(1900), known())])
      expect(o.digit).toBeUndefined();
  });
});
