/** A boxel for the galaxy map: which of its systems are visited, known or predicted, and where each star comes from. */
import { describe, expect, it } from "vitest";
import type { PredictedStarDTO } from "../src/shared/boxel.js";
import type { IndexedSystem } from "../src/server/boxelIndexSlice.js";
import { boxelPreview } from "../src/server/boxelPreview.js";
import { boxelFrameFor, PREDICT_MAX_NUMBER, setBoxelSectorSource, type BoxelPositionSet } from "../src/server/boxelPositions.js";
import { addressOfName } from "../src/server/systemAbout.js";
import { STAR_CLASSES, STAR_NONE } from "../src/shared/galaxyTraits.js";
import { cubeEdges } from "../src/client/galaxyMap/useBoxelPreview.js";
import { starTally, starWord } from "../src/client/galaxy3d/BoxelCard.js";

const PREFIX = "Eol Prou AB-C d1-";
const inIndex = (n: number, main: number): IndexedSystem =>
  ({ sys: { name: `${PREFIX}${n}`, x: n, y: 0, z: 0 }, traits: { main, stars: 0, bodies: 0 } }) as unknown as IndexedSystem;
const places = (at: Record<number, number>, predicted: number[]): BoxelPositionSet =>
  ({
    positions: new Map(Object.entries(at).map(([n, x]) => [Number(n), [x, 1, 1] as const])),
    predicted: new Set(predicted),
    exact: 0.99,
    checked: 0,
    neighbours: 0,
  }) as unknown as BoxelPositionSet;
const base = {
  query: `${PREFIX}2`,
  visited: new Map<number, string | null>(),
  index: new Map<number, IndexedSystem>(),
  looked: new Map<number, { mainStar: string | null }>(),
  sighted: new Map<number, string>(),
  unnamed: new Set<number>(),
  places: () => places({}, []),
  stars: () => null,
  lookup: { state: "none" as const },
};

describe("a boxel on the galaxy map", () => {
  it("goes to the highest number anybody knows, and says of each how it is known", () => {
    const asked: { upTo: number; known: [number, string][] }[] = [];
    const G = STAR_CLASSES.findIndex((s) => s.key === "G");
    const d = boxelPreview({
      ...base,
      visited: new Map([[0, "F"]]),
      index: new Map([
        [3, inIndex(3, G)],
        [4, inIndex(4, STAR_NONE)],
      ]),
      looked: new Map([[5, { mainStar: "K" }]]),
      sighted: new Map([[1, "N"]]),
      places: () => places({ 0: 10, 1: 11, 2: 12, 4: 14, 5: 15 }, [1, 2, 4, 5]),
      stars: (upTo, known) => {
        asked.push({ upTo, known: [...known] });
        return new Map([[2, { cls: "A", right: 0.99 } as unknown as PredictedStarDTO]]);
      },
    })!;
    expect(d).toMatchObject({ prefix: PREFIX, name: "Eol Prou AB-C d1", massCode: "d", cubeLy: 80, end: 5, unplaced: 0, visited: 1, known: 4, predicted: 1, exact: 0.99 });
    expect(d.systems.map((s) => [s.n, s.state, s.star, !!s.starPredicted, !!s.placed])).toEqual([
      [0, "visited", "F", false, false],
      [1, "known", "N", false, true],
      [2, "predicted", "A", true, true],
      [3, "known", "G", false, false],
      [4, "known", undefined, false, false],
      [5, "known", "K", false, true],
    ]);
    // The index's own place wins over a worked-out one.
    expect(d.systems[4]!.x).toBe(4);
    // The predictor is told what is recorded.
    expect(asked).toEqual([{ upTo: 5, known: [[0, "F"], [5, "K"], [1, "N"], [3, "G"]] }]);
  });

  it("past the highest number it can predict, shows the recorded ones and counts the rest", () => {
    const far = PREDICT_MAX_NUMBER + 10;
    const d = boxelPreview({ ...base, index: new Map([[far, inIndex(far, STAR_NONE)]]), visited: new Map([[1, null]]) })!;
    expect(d.systems.map((s) => s.n)).toEqual([far]);
    expect(d).toMatchObject({ end: far, unplaced: far, predicted: 0, exact: null });
  });

  it("leaves out the numbers of catalogue stars, which no system is called by, unless one was seen under it", () => {
    const d = boxelPreview({
      ...base,
      query: `${PREFIX}4`,
      visited: new Map([[1, "F"]]),
      unnamed: new Set([0, 1, 3, 9]),
      places: () => places({ 0: 10, 1: 11, 2: 12, 3: 13, 4: 14 }, [2, 4]),
    })!;
    expect(d.systems.map((s) => [s.n, s.state])).toEqual([[1, "visited"], [2, "predicted"], [4, "predicted"]]);
    expect(d).toMatchObject({ end: 4, visited: 1, known: 0, predicted: 2, unplaced: 0, catalogue: 2 });
  });

  it("is null for a system with a name of its own", () => {
    expect(boxelPreview({ ...base, query: "Colonia" })).toBeNull();
  });
});

describe("a system's address by its name", () => {
  it("comes from a procedural name's own numbers", () => {
    setBoxelSectorSource((sector) => (sector.toLowerCase() === "eol prou" ? [31, 31, 34] : null));
    // As the journals have it for Eol Prou IW-W e1-1.
    expect(addressOfName(null, "Eol Prou IW-W e1-1")).toBe("5353982100");
    const f = boxelFrameFor("Eol Prou IW-W e1-")!;
    expect(addressOfName(null, "Eol Prou IW-W e1-7")).toBe(String(f.base + (7n << f.shift)));
    expect(addressOfName(null, "Colonia")).toBeNull();
  });
});

describe("the boxel's drawing and words", () => {
  it("walks every edge of the cube, one axis at a time", () => {
    const pts = cubeEdges([0, 0, 0], 10);
    const edges = new Set<string>();
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1]!, pts[i]!];
      expect([a.x !== b.x, a.y !== b.y, a.z !== b.z].filter(Boolean)).toHaveLength(1);
      edges.add([a, b].map((p) => `${p.x},${p.y},${p.z}`).sort().join("|"));
    }
    expect(edges.size).toBe(12);
  });

  it("tallies stars by type, whatever their subtype or odds", () => {
    const s = (star?: string) => ({ n: 0, x: 0, y: 0, z: 0, state: "known" as const, ...(star ? { star } : {}) });
    expect(starTally([s("DC"), s("DAB"), s("WD"), s("F"), s("N?"), s(), s("M_RedGiant")])).toBe("3 white dwarf, 1 F, 1 M giant, 1 neutron star");
    expect(starWord("WR WO?")).toBe("Wolf-Rayet");
    expect(starWord("A? / WR")).toBe("A");
    expect(starWord("N / BH")).toBe("neutron star or black hole");
  });
});
