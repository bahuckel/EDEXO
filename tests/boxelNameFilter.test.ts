/** Searching boxels by name (shared/boxelNameFilter.ts, server/expeditionNames.ts) and the hole in a system's body numbers. */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { boxelsNamed, codesNamed, gridBoxOf, placerFor, sectorCellOf, type SearchArea } from "../src/server/expeditionNames.js";
import { boxelsWithin, loadSectorNames } from "../src/server/expedition.js";
import { boxelNameAt, boxelsPerAxis, MASS_CODE_LETTERS, type MassCode } from "../src/shared/boxelAdvice.js";
import { nameFits, parseBoxelNameFilter, placesNamed } from "../src/shared/boxelNameFilter.js";
import { hasNumberGap } from "../src/shared/bodyNumbers.js";

const root = path.resolve(__dirname, "..");
const parse = (s: string) => parseBoxelNameFilter(s)!;

describe("reading a boxel's name", () => {
  it("takes letters alone, a sector alone, both, and a whole name down to its boxel", () => {
    expect(parse(" gg-g ")).toMatchObject({ sector: null, pair: 6 + 26 * 6, third: 6, code: null, text: "GG-G" });
    expect(parse("GG")).toMatchObject({ sector: null, third: null, text: "GG-" });
    expect(parse("gg-*")).toMatchObject({ third: null, text: "GG-" });
    expect(parse("Eol Prou")).toMatchObject({ sector: "Eol Prou", pair: null, text: "Eol Prou" });
    expect(parse("Eol  Prou gg-")).toMatchObject({ sector: "Eol Prou", third: null, text: "Eol Prou GG-" });
    expect(parse("Eol Prou GG-F d11")).toMatchObject({ code: "d", number: 11, text: "Eol Prou GG-F d11" });
    expect(parse("Eol Prou GG-F d11-52")).toEqual(parse("eol prou gg-f D11") && { ...parse("Eol Prou GG-F d11") });
    expect(parse("GG-Y d")).toMatchObject({ code: "d", number: null });
    expect(parseBoxelNameFilter("  ")).toBeNull();
    expect(parseBoxelNameFilter(["GG"])).toBeNull();
  });

  it("does not take a sector's last word for letters", () => {
    expect(parse("Dryio Ab")).toMatchObject({ sector: "Dryio Ab", pair: null });
  });

  it("finds every place of a sector the name can stand for, and no other", () => {
    const re = { "GG-G": /^GG-G /, "GG-": /^GG-/, "AA-A": /^AA-A /, "GG-F d11": /^GG-F d11$/, "ZZ-": /^ZZ-/ };
    for (const [text, want] of Object.entries(re))
      for (const code of MASS_CODE_LETTERS.filter((c) => c >= "b")) {
        const per = boxelsPerAxis(code);
        const all: number[] = [];
        for (let z = 0; z < per; z++)
          for (let y = 0; y < per; y++) for (let x = 0; x < per; x++) if (want.test(boxelNameAt(code, x + 128 * y + 16384 * z))) all.push(x + 128 * y + 16384 * z);
        expect(placesNamed(parse(text), code), `${text} ${code}`).toEqual(all.sort((a, b) => a - b));
        expect(all.every((p) => nameFits(parse(text), code, p))).toBe(true);
      }
    // GG-G is only ever an a, b or c boxel.
    expect(codesNamed(parse("GG-G"))).toEqual(["a", "b", "c"]);
    expect(codesNamed(parse("AA-A"))).toContain("h");
  });
});

describe("the boxels a name means in an area", () => {
  const names = loadSectorNames(root);
  const from = { x: -1200, y: -100, z: 21000 };
  const codes: MassCode[] = ["c", "d", "e", "f"];

  it("are the ones of the scored sphere with that name", () => {
    const area: SearchArea = { kind: "sphere", from, radiusLy: 500 };
    const want = boxelsWithin(from, 500, codes, names).boxels.filter((b) => / GG-/.test(b.name ?? ""));
    const got = boxelsNamed(parse("GG-"), area, codes, names);
    expect(want.length).toBeGreaterThan(5);
    expect(got.boxels.map((b) => b.name).sort()).toEqual(want.map((b) => b.name).sort());
    const one = got.boxels[0]!;
    expect(one).toMatchObject({ ...want.find((b) => b.name === one.name)!, distanceLy: expect.closeTo(want.find((b) => b.name === one.name)!.distanceLy, 6) });
  });

  it("lie in the named sector, however far, whatever the case; an unknown one is none", () => {
    const at = sectorCellOf(names, "eol prou")!;
    expect(at.name).toBe("Eol Prou");
    const { boxels } = boxelsNamed(parse("eol prou GG-"), { kind: "sector", from, ...at }, ["d"], names);
    expect(boxels.length).toBe(placesNamed(parse("GG-"), "d").length);
    expect(boxels.every((b) => b.name!.startsWith("Eol Prou GG-"))).toBe(true);
    expect(sectorCellOf(names, "Nosuch")).toBeNull();
  });

  it("leaves out a mass code with too many and names it", () => {
    const r = boxelsNamed(parse("eol prou"), { kind: "sector", from, ...sectorCellOf(names, "Eol Prou")! }, ["b", "e"], names);
    expect(r.skipped).toEqual(["b"]);
    expect(r.boxels).toHaveLength(8 ** 3);
  });

  it("has a grid box that leaves out no boxel of its area", () => {
    const areas: SearchArea[] = [
      { kind: "sphere", from, radiusLy: 700 },
      { kind: "route", from, to: { x: 300, y: 50, z: 20100 }, widthLy: 200 },
      { kind: "sector", from, ...sectorCellOf(names, "Eol Prou")! },
    ];
    for (const area of areas) {
      const box = gridBoxOf(area, "e")!;
      const place = placerFor(area, "e");
      const inside: string[] = [];
      for (let x = box.min[0] - 3; x <= box.max[0] + 3; x++)
        for (let y = box.min[1] - 3; y <= box.max[1] + 3; y++)
          for (let z = box.min[2] - 3; z <= box.max[2] + 3; z++) {
            if (!place(x, y, z)) continue;
            inside.push(`${x},${y},${z}`);
            expect([x >= box.min[0], x <= box.max[0], y >= box.min[1], y <= box.max[1], z >= box.min[2], z <= box.max[2]]).not.toContain(false);
          }
      expect(inside.length).toBeGreaterThan(5);
    }
  });
});

describe("a hole in a system's body numbers", () => {
  it("is a planet or a moon left out below the highest one", () => {
    expect(hasNumberGap(["1", "2", "4"])).toBe(true);
    expect(hasNumberGap(["1", "1 b"])).toBe(true);
    expect(hasNumberGap(["1", "2 a"])).toBe(true);
    expect(hasNumberGap(["A 1", "A 2", "B 2"])).toBe(true);
  });
  it("is not one round another star, a belt, a barycentre, or nothing at all", () => {
    expect(hasNumberGap([null, "1", "2", "2 a", "2 b", "2 b a", "3"])).toBe(false);
    expect(hasNumberGap(["A", "B", "A 1", "AB 1", "B 1", "C"])).toBe(false);
    expect(hasNumberGap(["A Belt Cluster 4", "barycentre 4", "1"])).toBe(false);
    expect(hasNumberGap([])).toBe(false);
  });
});
