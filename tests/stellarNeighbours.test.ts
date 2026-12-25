/**
 * What the types of a boxel's stars say of its age window (src/shared/stellarNeighbours.ts): the bases left are the ones
 * that give every star the life its type stands for.
 */
import { describe, expect, it } from "vitest";
import { boxelAgeWindows, MASS_BAND, stageAt } from "../src/shared/stellarClass.js";
import { typeReading, windowByTypes, windowsByTypes, type TypeReading } from "../src/shared/stellarNeighbours.js";
import { agePathOfRolls, oldAgeOf, systemRolls } from "../src/shared/stellarPlacement.js";

/** The systems of a made-up mass code d boxel. */
const base = 3n | (77n << 9n);
const systems = Array.from({ length: 400 }, (_, n) => {
  const address = base | (BigInt(n) << 35n);
  const v = systemRolls(address, 4);
  return { address, v, path: agePathOfRolls(v), birthMass: MASS_BAND.d![0] + (v[0]! % MASS_BAND.d![1]) };
});
type System = (typeof systems)[number];
/** 0 itself, 1 the small star in its place, 2 a giant, 3 dead, in a window `width` wide from base `b`. */
const lifeAt = (s: System, width: number, b: number): number => {
  const stage = stageAt("d", s.birthMass, s.path === "old" ? oldAgeOf(b + (s.v[3]! % width)) : b + (s.v[2]! % width));
  return stage === "main" ? 0 : stage === "small" ? 1 : stage === "giant" ? 2 : 3;
};
const TYPE = ["F", "", "K_OrangeGiant", "N"];

describe("a star's type as a reading", () => {
  const calm = systems.find((s) => s.path === "a")!;
  const read = (type: string, address = calm.address, code: "d" | "e" | "c" = "d") => typeReading(address, code, type)?.life ?? null;

  it("knows a dead star, a giant and a hot star still itself, in the journal's and Spansh's words", () => {
    expect(["N", "H", "DA", "DAB", "White Dwarf (DA) Star", "Neutron Star"].map((t) => read(t))).toEqual([3, 3, 3, 3, 3, 3]);
    expect(["K_RedGiant", "M_RedGiant", "K giant", "M (Red giant) Star", "CN", "S"].map((t) => read(t))).toEqual([2, 2, 2, 2, 2, 2]);
    expect(["A", "F", "F (White) Star", "B"].map((t) => read(t))).toEqual([0, 0, 0, 0]);
  });

  it("takes nothing from a star that may be a small one in another's place, a young system, or another mass code", () => {
    expect(["K", "G", "M", "L", "TTS", "AeBe", ""].map((t) => read(t))).toEqual([null, null, null, null, null, null, null]);
    expect(read("N", systems.find((s) => s.path === "young")!.address)).toBeNull();
    expect(read("N", calm.address, "e")).toBeNull();
    expect(read("N", calm.address, "c")).toBeNull();
  });
});

describe("the windows the types leave", () => {
  const wide = boxelAgeWindows("d", 1300, [])!;
  const disc = boxelAgeWindows("d", 0, [])!;
  const asked = systems.filter((s) => s.path !== "young").slice(0, 6);
  /** The types the asked systems have in a boxel with this window, the ones that may be small stars left out. */
  const seenAt = (width: number, b: number): TypeReading[] =>
    asked.flatMap((s) => {
      const r = typeReading(s.address, "d", TYPE[lifeAt(s, width, b)]!);
      return r ? [r] : [];
    });

  it("keep every base that gives each star its life, and only those", () => {
    for (const [windows, width, b] of [[wide, 4000, 700], [wide, 4000, 3100], [disc, 1270, 1200]] as const) {
      const got = windowsByTypes(windows, seenAt(width, b));
      const fits = (w: number, x: number) => asked.every((s) => lifeAt(s, width, b) === 1 || lifeAt(s, w, x) === lifeAt(s, width, b));
      for (const [w, low, high] of windows.ranges)
        for (let x = low; x <= high; x += 13)
          expect(got.ranges.some(([gw, from, to]) => gw === w && x >= from && x <= to), `${w} ${x}`).toBe(fits(w, x));
      expect(got.ranges.some(([w, from, to]) => w === width && b >= from && b <= to)).toBe(true);
      expect(got).toMatchObject({ kind: windows.kind, sureOnly: false });
    }
  });

  it("say that they come from the types only where those cut something off", () => {
    expect(windowsByTypes(wide, seenAt(4000, 3100))).toMatchObject({ kind: "wide", fromScans: true, fromTypes: true });
    expect(windowsByTypes(wide, [])).toBe(wide);
    // A light star is itself at every age the disc has.
    const light = systems.find((s) => s.path === "a" && s.birthMass < 260)!;
    expect(windowsByTypes(disc, [typeReading(light.address, "d", "F")!])).toBe(disc);
  });

  it("are left as they were where no base fits all the types", () => {
    const heavy = systems.find((s) => s.path === "a" && s.birthMass > 440)!;
    const light = systems.find((s) => s.path === "a" && s.birthMass < 240)!;
    // The heaviest still itself, the lightest already dead.
    const clash = [typeReading(heavy.address, "d", "A")!, typeReading(light.address, "d", "N")!];
    expect(windowsByTypes(wide, clash)).toBe(wide);
  });

  it("settle which of two bases a scanned window has", () => {
    const [low, high] = [1000, 1128];
    const s = systems.find((x) => x.path === "a" && lifeAt(x, 4000, low) === 0 && lifeAt(x, 4000, high) > 0)!;
    const itself = typeReading(s.address, "d", "A")!;
    expect(windowByTypes({ width: 4000, bases: [low, high] }, [itself]).bases).toEqual([low]);
    expect(windowByTypes({ width: 4000, bases: [low, high] }, []).bases).toEqual([low, high]);
    // One base is settled by scans: a type that does not fit it changes nothing.
    expect(windowByTypes({ width: 4000, bases: [high] }, [itself]).bases).toEqual([high]);
  });
});
