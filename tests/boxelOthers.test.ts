/**
 * What other commanders' stars bring to a boxel's star predictions (src/server/boxelOthers.ts): the metallicity file, the
 * scanned ages of the neutron file and the known main stars, his own scans over them, and none of them for the very star
 * a self-check judges. On the real boxels of tests/fixtures/stellar-class-golden.json.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { boxelOthers, boxelWindow, othersWithout, setBoxelOthersSource, type BoxelOthers } from "../src/server/boxelOthers.js";
import { setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import { boxelStarCheck, boxelStarSet, checkBoxelArrivalStars } from "../src/server/boxelStars.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import type { BoxelMetal } from "../src/shared/metallicity.js";
import { predictedStarLabel } from "../src/shared/predictedStarWords.js";
import { ageReading, type ArrivalStarScan } from "../src/shared/stellarClass.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";
import { typeReading } from "../src/shared/stellarNeighbours.js";

interface LowStar { address: string; n: number; sharpened: string; real: ArrivalStarScan; alive: boolean; calm: boolean }
interface AgedStar { address: string; n: number; path: string; age: number; real: ArrivalStarScan; realStage: string }
const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "stellar-class-golden.json"), "utf8")) as {
  boxels: { kind: string; factor: number; systems: LowStar[] }[];
  aged: { boxels: { kind: string; systems: AgedStar[] }[] };
};
const low = golden.boxels.find((b) => b.kind === "low")!;
const wide = golden.aged.boxels.find((b) => b.kind === "wide")!;
const prefix = "Test Sector AA-A d1-";
const topOf = (b: { systems: { n: number }[] }) => Math.max(...b.systems.map((s) => s.n));
const placeAt = (address: string) =>
  setBoxelLookupSource(() => ({ systems: { 0: { id64: Number(address) } } }) as unknown as BoxelLookupRecord);
const file = (factor: number, witnesses = 4): BoxelMetal => ({ factor, witnesses, from: "eddn" });
const nothing = () => setBoxelOthersSource(null);
const files = (factor: BoxelMetal | null, ages: { n: number; age: number }[] = []) =>
  setBoxelOthersSource({ factor: () => factor, ages: () => ages });

beforeEach(() => setBoxelSectorSource(null));
afterEach(() => {
  nothing();
  setBoxelLookupSource(null);
});

describe("the metallicity of a boxel he has not scanned", () => {
  beforeEach(() => placeAt(low.systems[0]!.address));
  const living = low.systems.filter((s) => s.alive);
  const predicted = (scans = new Map<number, ArrivalStarScan>()) => boxelStarSet(prefix, topOf(low), null, scans)!;

  it("reads every class as his own scans of it would", () => {
    const plain = predicted();
    files(file(low.factor));
    const sharp = predicted();
    for (const s of living) expect(sharp.stars.get(s.n)!.cls, `-${s.n}`).toBe(s.sharpened);
    expect([...sharp.stars.values()].every((s) => s.stage || s.sharpened === "others")).toBe(true);
    // It is not his: the answer's own factor stays his scans' (his metallicity column says whose it is).
    expect(sharp).toMatchObject({ factor: null, witnesses: 0 });
    const wrong = (of: typeof plain) => living.filter((s) => of.stars.get(s.n)!.cls !== s.real.starType).length;
    expect(wrong(sharp)).toBeLessThan(wrong(plain));
    // No digit says more than the surest ones were right.
    const digits = [...sharp.stars.values()].flatMap((s) => s.digitRight ?? []);
    expect(digits.length).toBeGreaterThan(0);
    expect(Math.min(...digits)).toBeGreaterThanOrEqual(0.9);
    expect(Math.max(...digits)).toBeLessThanOrEqual(0.99);
    const sure = (of: typeof plain) => [...of.stars.values()].filter((s) => !s.likely).length;
    expect(sure(sharp)).toBeGreaterThan(sure(plain));
  });

  it("gives way to a calm star he scanned, not to a young one", () => {
    const by = (s: LowStar) => [...predicted(new Map([[s.n, s.real]])).stars.values()].find((x) => x.sharpened)!.sharpened;
    const calm = living.find((s) => s.calm)!;
    const young = living.find((s) => !s.calm)!;
    files(file(low.factor));
    expect(by(calm)).toBe("scans");
    expect(by(young)).toBe("others");
    nothing();
    expect(by(young)).toBe("scans");
  });

  it("is left out of a self-check when the file read it off the very star that is judged", () => {
    const left = (witnesses: number, ratio: number | null) =>
      othersWithout({ factor: file(0.98, witnesses), ages: [], types: [] }, 3, ratio).factor;
    expect(left(1, 0.9801)).toBeNull();
    expect(left(1, 0.982)).not.toBeNull();
    expect(left(2, 0.98)).not.toBeNull();
    expect(left(1, null)).not.toBeNull();
    const s = living.find((x) => x.calm)!;
    files(file(low.factor, 5));
    const judged = checkBoxelArrivalStars(prefix, [s.n], new Map([[s.n, s.real]]), new Map(), () => null).get(s.n)!;
    expect(judged.predicted!.sharpened).toBe("others");
  });

  it("is not asked for in mass code e, whose classes do not need it", () => {
    files(file(0.98));
    expect(boxelOthers(boxelFrame(4n)!, new Map()).factor).toBeNull();
    expect(boxelOthers(boxelFrame(3n)!, new Map()).factor).not.toBeNull();
  });
});

describe("the age of a boxel he has not scanned", () => {
  beforeEach(() => placeAt(wide.systems[0]!.address));
  const calm = wide.systems.filter((s) => s.path !== "young");
  const dead = calm.filter((s) => s.realStage === "neutron" || s.realStage === "whiteDwarf");
  const pathA = calm.filter((s) => s.path === "a").slice(0, 3);
  const predicted = (known = new Map<number, string>(), scans = new Map<number, ArrivalStarScan>()) =>
    boxelStarSet(prefix, topOf(wide), null, scans, known)!;
  const typesOf = (list: readonly AgedStar[]) => new Map(list.map((s) => [s.n, s.real.starType] as const));
  const rightOf = (of: ReturnType<typeof predicted>, list: readonly AgedStar[]) =>
    list.filter((s) => (of.stars.get(s.n)!.stage ?? "main") === s.realStage).length;

  it("comes from the ages commanders scanned: the same window his own would settle", () => {
    files(null, pathA.map((s) => ({ n: s.n, age: s.age })));
    const theirs = predicted();
    expect(theirs.window).not.toBeNull();
    const star = theirs.stars.get(dead[0]!.n)!;
    expect(star).toMatchObject({ stage: dead[0]!.realStage, aged: "base", agedBy: "ages" });
    expect(predictedStarLabel(star).title).toContain("its age follows from the ages of the systems commanders scanned in this boxel");
    // The same ages from his own scans: his, and nobody else is named.
    nothing();
    const mine = predicted(new Map(), new Map(pathA.map((s) => [s.n, { ...s.real, age: s.age }] as const)));
    expect(mine.window).toEqual(theirs.window);
    expect(mine.stars.get(dead[0]!.n)!.agedBy).toBeUndefined();
  });

  it("comes from the types of its known stars where no age is known", () => {
    const before = predicted();
    const known = typesOf(dead.slice(0, 4));
    const after = predicted(known);
    const rest = calm.filter((s) => !known.has(s.n));
    expect(rightOf(after, rest)).toBeGreaterThanOrEqual(rightOf(before, rest));
    const gained = dead.filter((s) => !known.has(s.n) && after.stars.get(s.n)!.right > before.stars.get(s.n)!.right);
    expect(gained.length).toBeGreaterThan(0);
    const star = after.stars.get(gained[0]!.n)!;
    expect(star).toMatchObject({ aged: "base", agedBy: "types", window: "wide" });
    expect(predictedStarLabel(star).title).toContain("its age follows from what is known of this boxel's other stars");
  });

  it("uses the types of his own scans too, where their ages are not told", () => {
    const own = new Map(dead.slice(0, 4).map((s) => [s.n, { ...s.real, age: undefined }] as const));
    expect([...predicted(new Map(), own).stars.values()].some((s) => s.agedBy === "types")).toBe(true);
  });

  it("falls back to his own ages where the file's do not fit them, and to the types where his do not either", () => {
    const frame = boxelFrame(BigInt(wide.systems[0]!.address))!;
    const y = frame.origin[1] + frame.cubeLy / 2;
    const [a, b, c] = pathA;
    const read = (s: AgedStar, age = s.age) => ({ n: s.n, reading: ageReading(BigInt(s.address), age)!, type: null });
    const others = (o: Partial<BoxelOthers>): BoxelOthers => ({ factor: null, ages: [], types: [], ...o });
    const good = boxelWindow("d", y, [read(a!), read(b!)], others({}));
    expect(good.window).not.toBeNull();
    const off = read(c!, c!.age + 700);
    expect(boxelWindow("d", y, [read(a!), read(b!)], others({ ages: [off] }))).toEqual(good);
    // His own two do not fit each other: nothing known, until a dead star says how old the boxel is.
    const clash = [read(a!), read(b!, b!.age + 700)];
    expect(boxelWindow("d", y, clash, others({}))).toEqual({ window: null, windows: null });
    const types = dead.slice(0, 4).map((s) => ({ n: s.n, reading: typeReading(BigInt(s.address), "d", s.real.starType)! }));
    expect(boxelWindow("d", y, clash, others({ types }))).toMatchObject({ window: null, agedBy: "types" });
  });

  it("is never told to a self-check by the star it judges", () => {
    const one = dead[0]!;
    const known = typesOf([one]);
    const judge = (scans: Map<number, ArrivalStarScan>, types: Map<number, string>) =>
      checkBoxelArrivalStars(prefix, [one.n], scans, types, () => one.real.starType).get(one.n)!;
    const blind = judge(new Map(), new Map());
    files(null, [{ n: one.n, age: one.age }]);
    const got = judge(new Map([[one.n, { ...one.real, age: one.age }]]), known);
    expect(got.predicted).toEqual(blind.predicted);
    expect(got.evidence).toEqual({ scans: 0, known: 0 });
    // The other stars known there count as what it stood on.
    const more = typesOf(dead.slice(0, 3));
    expect(judge(new Map(), more).evidence.known).toBe(2);
    expect(boxelStarCheck(prefix, topOf(wide), null, new Map([[one.n, one.real]]), more)!.checked).toBe(1);
  });
});
