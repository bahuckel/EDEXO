/**
 * My discoveries > Systems' metallicity and helium (src/server/visitedMetals.ts): the metallicity is the System card's
 * own answer, the helium his scans of the system, else of its boxel, else the shipped files'.
 */
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fileMetalOf, loadMetalTable } from "../src/server/boxelMetal.js";
import { loadHeliumTable } from "../src/server/boxelHelium.js";
import { setBoxelFlownSource, setBoxelLookupSource } from "../src/server/boxelPositions.js";
import { runSync } from "../src/server/sliced.js";
import { systemMetalAnswer } from "../src/server/systemMetal.js";
import { PackedSoldScans } from "../src/server/packedSoldScans.js";
import { clearVisitedMetals, visitedMetals, visitedMetalSteps } from "../src/server/visitedMetals.js";
import { metalOrder, metalSource, systemMetalOf } from "../src/shared/metallicity.js";
import { starDice } from "../src/shared/stellarClass.js";
import { boxelFrame, NORMAL_FROM_LY, predictBoxelPlacement } from "../src/shared/stellarPlacement.js";

const root = path.join(__dirname, "..");
type Scan = Record<string, unknown>;

function store(systems: [address: number, name: string, scans: Scan[]][]) {
  const scans = new Map(systems.map(([a, , s]) => [a, s]));
  return {
    commanderPos: null,
    currentSystem: null,
    visitedSystems: new Map(systems.map(([a, name]) => [a, name])),
    explorationScans: new Map(),
    soldExplorationScans: new PackedSoldScans(),
    // What the card's own panel counts besides.
    systemVisitedAt: new Map(),
    fssDiscoveryScanBySystem: new Map(),
    honkBodyCountBySystem: new Map(),
    soldExplorationBySystem: new Map(),
    fssAllBodiesCompleteSystems: new Set(),
    systemBodyCount: () => null,
    bodiesOfSystem: () => [],
    liveScansInSystem: (a: number) => scans.get(a) ?? [],
    soldScansInSystem: () => [],
    scanFact: (a: number, _name: string, work: (rows: Scan[]) => unknown) => work(scans.get(a) ?? []),
  };
}
const read = (s: ReturnType<typeof store>) => runSync(visitedMetalSteps(s as never, root));
const giant = (helium: number): Scan => ({
  bodyId: 1,
  planetClass: "Sudarsky class I gas giant",
  atmosphereComposition: [
    { Name: "Hydrogen", Percent: 100 - helium },
    { Name: "Helium", Percent: helium },
  ],
});
/** A boxel of a shipped file whose metallicity has a level: its system 0's address. */
function fileBoxel(code: "d" | "f", fits: (base: number) => boolean = () => true): number {
  const t = loadMetalTable(root, code === "f" ? "boxel-metal-he.bin" : "boxel-metal.bin")!;
  const mc = "abcdefgh".indexOf(code);
  for (const base of t.codes.get(mc)!.keys) {
    const m = fileMetalOf(t, mc, base);
    if (m && systemMetalOf(code, m) && fits(base)) return base;
  }
  throw new Error("no such boxel in the file");
}
const step = (code: "d" | "f") => 2 ** (44 - 3 * "abcdefgh".indexOf(code));

beforeEach(clearVisitedMetals);
afterEach(() => {
  setBoxelFlownSource(null);
  setBoxelLookupSource(null);
});

describe("the metallicity of the systems he visited", () => {
  it("is the System card's for every system of the boxel", () => {
    for (const code of ["d", "f"] as const) {
      const base = fileBoxel(code);
      const s = store([
        [base, `Test AB-C ${code}1-0`, []],
        [base + 3 * step(code), `Test AB-C ${code}1-3`, []],
      ]);
      const got = read(s);
      const card = systemMetalAnswer(s as never, root, `Test AB-C ${code}1-0`, base, null).metal!;
      for (const a of [base, base + 3 * step(code)])
        expect(got.get(a)!.metal).toEqual({ level: card.metal.level, factor: card.metal.factor, from: card.metal.from, witnesses: card.metal.witnesses });
    }
  });

  it("reads his own star scans first, and again once he has scanned more there", () => {
    // Far enough out that the boxel's kind is sure without a seen position.
    const far = (base: number) => {
      const o = boxelFrame(base)!.origin;
      return Math.hypot(o[0], o[2] - 25_900) > NORMAL_FROM_LY + 500 && loadHeliumTable(root)?.boxels.has(base) !== true;
    };
    const base = fileBoxel("d", far);
    const frame = boxelFrame(base)!;
    const placed = predictBoxelPlacement(frame, 60)!;
    const star = (n: number, factor: number): Scan[] | null => {
      const dice = starDice(frame.base | (BigInt(n) << frame.shift), "d", placed.after.get(n)!, 1000);
      if (!dice || !(dice.temperature > 3800 && dice.temperature < 7300)) return null;
      const starType = dice.temperature > 6100 ? "F" : dice.temperature > 5250 ? "G" : "K";
      return [{ bodyId: 0, bodyType: "Star", starType, stellarMass: dice.birthMass / 256, surfaceTemperature: dice.temperature * factor, ageMy: 1000 }];
    };
    const numbers = Array.from({ length: 61 }, (_, n) => n).filter((n) => star(n, 1));
    expect(numbers.length).toBeGreaterThan(3);
    const list = (count: number, factor: number) =>
      numbers.slice(0, count).map((n) => [base + n * step("d"), `Test AB-C d1-${n}`, star(n, factor)!] as [number, string, Scan[]]);
    setBoxelFlownSource(() => [{ n: 0, address: base, pos: placed.positions.get(0)! }]);
    const one = store(list(1, 1.004));
    const first = read(one).get(base + numbers[0]! * step("d"))!.metal!;
    expect(first.from).toBe("scan");
    expect(first.witnesses).toBe(1);
    expect(first.factor).toBeCloseTo(1.004, 3);
    const more = store(list(3, 1.004));
    expect(read(more).get(base + numbers[0]! * step("d"))!.metal!.witnesses).toBe(3);
  });

  it("reads his star scans once a look-up has settled the boxel's kind, with nothing new scanned", () => {
    // In the crowded middle a boxel's kind is open until some of its systems have a real position.
    const base = fileBoxel("d", (b) => {
      const o = boxelFrame(b)!.origin;
      return Math.hypot(o[0], o[2] - 25_900) < 8000 && loadHeliumTable(root)?.boxels.has(b) !== true;
    });
    const frame = boxelFrame(base)!;
    const placed = predictBoxelPlacement(frame, 60)!;
    const n = Array.from({ length: 61 }, (_, i) => i).find((i) => {
      const d = starDice(frame.base | (BigInt(i) << frame.shift), "d", placed.after.get(i)!, 1000);
      return d && d.temperature > 5250 && d.temperature < 6100;
    })!;
    const dice = starDice(frame.base | (BigInt(n) << frame.shift), "d", placed.after.get(n)!, 1000)!;
    const sun = { bodyId: 0, bodyType: "Star", starType: "G", stellarMass: dice.birthMass / 256, surfaceTemperature: dice.temperature * 1.004, ageMy: 1000 };
    const at = base + n * step("d");
    const s = store([[at, `Test AB-C d1-${n}`, [sun]]]);
    expect(read(s).get(at)!.metal!.from).not.toBe("scan");
    const systems = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i, { id64: base + i * step("d"), pos: placed.positions.get(i)! }]));
    setBoxelLookupSource(() => ({ systems }) as never);
    expect(read(s).get(at)!.metal).toMatchObject({ from: "scan", witnesses: 1 });
  });

  it("is left out for a hand-named system", () => {
    const got = read(store([[7, "Sol", []], [8, "Colonia", [giant(27.3)]]]));
    expect(got.has(7)).toBe(false);
    expect(got.get(8)).toEqual({ helium: { pct: 27.3, from: "system", systems: 1 } });
  });
});

describe("the helium of the systems he visited", () => {
  it("is the system's own where he scanned its gas giants, else the mean of the boxel's", () => {
    const base = fileBoxel("d");
    const at = (n: number) => base + n * step("d");
    const got = read(
      store([
        [at(0), "Test AB-C d1-0", [giant(28.42), giant(28.1)]],
        [at(1), "Test AB-C d1-1", [giant(28.3)]],
        [at(2), "Test AB-C d1-2", []],
      ]),
    );
    expect(got.get(at(0))!.helium).toEqual({ pct: 28.1, from: "system", systems: 1 });
    expect(got.get(at(1))!.helium).toEqual({ pct: 28.3, from: "system", systems: 1 });
    expect(got.get(at(2))!.helium).toEqual({ pct: 28.2, from: "boxel", systems: 2 });
  });

  it("is the shipped file's where he scanned none", () => {
    const f = fileBoxel("f");
    const he = fileMetalOf(loadMetalTable(root, "boxel-metal-he.bin"), 5, f)!;
    expect(read(store([[f, "Test AB-C f1-0", []]])).get(f)!.helium).toEqual({ pct: Math.round(he.factor * 100) / 100, from: "edastro", systems: he.witnesses });
    const [base, rich] = [...loadHeliumTable(root)!.boxels].find(([a]) => a % 8 === 3)!;
    expect(read(store([[base, "Test AB-C d1-0", []]])).get(base)!.helium).toEqual({ pct: rich.helium, from: "edastro", systems: rich.systems });
  });

  it("answers by address, and two requests at once share a pass", async () => {
    const base = fileBoxel("f");
    const s = store([[base, "Test AB-C f1-0", []]]);
    const a = visitedMetals(s as never, root);
    expect(visitedMetals(s as never, root)).toBe(a);
    expect(Object.keys((await a).systems)).toEqual([String(base)]);
  });
});

describe("a metallicity in the table", () => {
  const m = (level: string, factor: number, from = "eddn", witnesses = 4) => ({ level, factor, from, witnesses }) as never;
  it("sorts poorest first, by the reading inside a level, star and helium readings alike", () => {
    const order = [m("poor", 0.98), m("average", 1.001), m("average", 0.999), m("high", 27.9, "edastro"), m("rich", 30, "gasGiants")];
    expect([...order].sort((a, b) => metalOrder(b) - metalOrder(a)).map((x: { level: string; factor: number }) => `${x.level} ${x.factor}`)).toEqual([
      "rich 30",
      "high 27.9",
      "average 1.001",
      "average 0.999",
      "poor 0.98",
    ]);
  });
  it("says where the reading is from", () => {
    expect(metalSource(m("low", 1, "scan", 1))).toBe("your scan");
    expect(metalSource(m("low", 1, "scan", 3))).toBe("3 of your scans");
    expect(metalSource(m("low", 1, "spansh", 1))).toBe("1 star, Spansh + EDDN");
    expect(metalSource(m("low", 28, "gasGiants", 2))).toBe("your gas giants in 2 systems");
    expect(metalSource(m("low", 28, "edastro", 1))).toBe("1 system, EDAstro");
  });
});
