/**
 * The Boxels table's optional Birth mass and Age columns (owner 2026-12-01: "Birth mass / age columns"): a system's
 * dice from its address — birth mass from roll 0 in its mass code's band (a: roll 1), age path from rolls 1 and 2 —
 * and the columns' values.
 */
import { describe, expect, it } from "vitest";
import { AGE_PATH_TEXT, systemDiceOf } from "../src/shared/systemDice.js";
import { systemRolls } from "../src/shared/stellarPlacement.js";
import { agePathName } from "../src/shared/bioByAgePath.js";
import { boxelColumns } from "../src/client/boxel/boxelColumns.js";
import type { BoxelTableRowDTO } from "../src/shared/boxel.js";

const ADDRS = [10477373803n, 1234567n, 2869709482353n, 5068732140953n, 164685176737n];
const BANDS: Record<string, [number, number]> = {
  b: [51, 64],
  c: [115, 115],
  d: [230, 230],
  e: [460, 1100],
  f: [1560, 2280],
  g: [3840, 3840],
  h: [7680, 23040],
};
const r3 = (x: number) => Math.round(x * 1000) / 1000;

describe("a system's dice", () => {
  it("birth mass from roll 0 in its band, and its age path", () => {
    for (const [code, [first, width]] of Object.entries(BANDS))
      for (const a of ADDRS) {
        const d = systemDiceOf(code, a)!;
        expect(d.birthMass, `${code} ${a}`).toBe(r3((first + (systemRolls(a, 1)[0]! % width)) / 256));
        expect(d.path).toBe(agePathName(code as "b", a));
        expect(d.birthMass).toBeGreaterThanOrEqual(first / 256);
        expect(d.birthMass).toBeLessThan((first + width) / 256);
      }
  });

  it("mass code a from roll 1 (its budget rule), one roll later for the path; nothing for an unknown code", () => {
    for (const a of ADDRS) {
      expect(systemDiceOf("a", a)!.birthMass).toBe(r3((2 + (systemRolls(a, 2)[1]! % 49)) / 256));
      expect(systemDiceOf("a", a)!.path).toBe(agePathName("a", a));
    }
    expect(systemDiceOf("z", 1n)).toBeNull();
  });
});

describe("the two columns", () => {
  const cols = boxelColumns({
    byId: new Map(),
   orders: new Map(),
    order: new Map(),
    knownMax: new Map(),
    openRow: () => undefined,
    patch: async () => undefined,
    setCutAsk: () => undefined,
  });
  const row = (over: Partial<BoxelTableRowDTO>) => ({ boxelId: "x", n: 1, name: "S AA-A d1-1", flown: false, mainStar: null, otherStars: [], ...over }) as BoxelTableRowDTO;

  it("read the dice, and nothing without them", () => {
    const mass = cols.find((c) => c.key === "birthMass")!;
    const age = cols.find((c) => c.key === "agePath")!;
    const withDice = row({ dice: { birthMass: 1.234, path: "young" } });
    expect(mass.value(withDice)).toBe(1.234);
    expect(age.value(withDice)).toBe(AGE_PATH_TEXT.young.short);
    expect(mass.value(row({}))).toBeNull();
    expect(age.value(row({}))).toBeNull();
    // Placed after Main star.
    const keys = cols.map((c) => c.key);
    expect(keys.indexOf("birthMass")).toBe(keys.indexOf("main") + 1);
    expect(keys.indexOf("agePath")).toBe(keys.indexOf("main") + 2);
  });
});
