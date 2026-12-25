/**
 * A boxel's metallicity (owner 2026-12-05: "start the build"; plan-1.4.5 §1d; src/shared/metallicity.ts,
 * src/server/boxelMetal.ts): its stars' temperature factor is one hidden value with its gas giants' helium, and it
 * moves how many bodies its systems hold when they have planets, their gas giants and whether those are helium-rich.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  metalHeliumShare,
  metalLevelOf,
  metalLine,
  metalRowOf,
  withMetal,
  withMetalMix,
  type BoxelMetal,
} from "../src/shared/metallicity.js";
import { METAL_TABLE } from "../src/shared/metallicityTable.js";
import { checkBoxelBodies, planetOddsWords, type BodyCheckSystem, type PlanetOdds } from "../src/shared/planetOdds.js";
import { boxelMetalOf, fileMetalOf, loadMetalTable, parseMetalTable } from "../src/server/boxelMetal.js";
import { heliumRichWords } from "../src/shared/heliumRich.js";

const stats = { n: 100, bodies: 10, gasGiants: 0.6, gasGiantShare: 0.3, landable: 3, ringed: 1, valuableShare: 0.05 };
const odds: PlanetOdds = {
  ...stats,
  path: "A",
  richness: 5,
  average: stats,
  mix: { planetShare: 0.66, withPlanets: 16, without: 2, from: "code" },
};
const metal = (factor: number, from: BoxelMetal["from"] = "eddn", witnesses = 3): BoxelMetal => ({ factor, witnesses, from });

describe("the metallicity table", () => {
  it("rises with the factor: bodies when planets and gas giants, the share with planets flat", () => {
    for (const code of ["b", "c", "d"]) {
      const low = metalRowOf(code, 0.98)!.row;
      const high = metalRowOf(code, 1.009)!.row;
      expect(high[2]).toBeGreaterThan(low[2] * 1.8);
      expect(high[4]).toBeGreaterThan(low[4] * 5);
      expect(Math.abs(high[1] - low[1])).toBeLessThan(0.05);
    }
    expect(metalRowOf("f", 1)).toBeNull();
    // Mass code e (owner 2026-12-05): its own rows, and there the share with planets moves too.
    expect(metalRowOf("e", 1.009)!.row[2]).toBeGreaterThan(metalRowOf("e", 0.98)!.row[2] * 1.6);
    expect(metalRowOf("e", 1.009)!.row[1]).toBeGreaterThan(metalRowOf("e", 0.98)!.row[1] + 0.15);
    expect(metalRowOf("d", 0.9)).toBeNull();
    expect(METAL_TABLE.d!.all![0]).toBeGreaterThan(1_000_000);
  });

  it("names the level by the bodies a system with planets holds against the code's average", () => {
    expect(metalLevelOf("d", 0.96)).toBe("low");
    expect(metalLevelOf("d", 0.98)).toBe("low");
    expect(metalLevelOf("d", 1.001)).toBe("average");
    expect(metalLevelOf("d", 1.005)).toBe("high");
    expect(metalLevelOf("d", 1.009)).toBe("rich");
    expect(metalLevelOf("d", 1.015)).toBe("rich");
  });

  it("gives a helium-rich chance only to the very metal-rich boxels", () => {
    expect(metalHeliumShare("d", 1.015)!).toBeGreaterThan(0.5);
    expect(metalHeliumShare("c", 1.015)!).toBeGreaterThan(0.3);
    expect(metalHeliumShare("d", 1.001)).toBeNull();
    expect(metalHeliumShare("b", 0.98)).toBeNull();
  });
});

describe("a system's odds moved by its boxel's metallicity", () => {
  it("moves bodies when planets and the gas giant share, the share with planets barely in d, once", () => {
    const rich = withMetal(odds, "d", metal(1.009));
    expect(rich.mix!.planetShare).toBeCloseTo(0.66, 1);
    expect(rich.mix!.withPlanets).toBeGreaterThan(22);
    expect(rich.gasGiantShare).toBeGreaterThan(0.45);
    expect(rich.bodies).toBeGreaterThan(odds.bodies);
    expect(rich.metal).toMatchObject({ factor: 1.009, from: "eddn", level: "rich" });
    // Applied once: an already moved odds stays as it is.
    expect(withMetal(rich, "d", metal(1.009))).toBe(rich);
    const poor = withMetal(odds, "d", metal(0.98));
    expect(poor.mix!.withPlanets).toBeLessThan(12);
    expect(poor.gasGiantShare).toBeLessThan(0.07);
    // A band or code not measured: as it was.
    expect(withMetal(odds, "f", metal(1.009))).toBe(odds);
    expect(withMetal(odds, "e", metal(0.98)).mix!.planetShare).toBeLessThan(0.5);
    expect(withMetalMix(odds.mix!, "d", metal(0.9))).toBe(odds.mix);
  });

  it("says so in the Bodies hover", () => {
    const w = planetOddsWords(withMetal(odds, "d", metal(1.015, "scan", 1)));
    expect(w.title).toContain("This boxel is very metal-rich");
    expect(w.title).toContain("read off the star you scanned there");
    expect(metalLine({ ...metal(0.98, "eddn", 4), level: "low" })).toContain("read off 4 stars scanned there in the EDDN year");
    expect(planetOddsWords(odds).title).not.toContain("metal");
  });

  it("the body check judges with the same metallicity the table shows", () => {
    const sys = (n: number, bodies: number): BodyCheckSystem => ({ n, odds, bodies, hasGasGiant: false, star: null, judged: true });
    const plain = checkBoxelBodies("d", [sys(1, 30)]);
    const moved = checkBoxelBodies("d", [sys(1, 30)], true, metal(1.009));
    expect(moved[0]!.shown).toBeGreaterThan(plain[0]!.shown);
  });

  it("a helium-rich mark from the metallicity alone reads as such", () => {
    const w = heliumRichWords({ helium: 0, systems: 2, from: "metal", ggShare: 0.67, share: 0.3 });
    expect(w.text).toBe("He-rich 30 %");
    expect(w.title).toContain("its stars' temperature says it is very metal-rich");
    expect(w.title).not.toContain("0.0 % helium");
  });
});

/** A small boxel-metal file: `entries` of [base, factor byte, witnesses] for one mass code. */
function fileOf(mc: number, entries: readonly (readonly [number, number, number])[]): Buffer {
  const meta = Buffer.from(JSON.stringify({ q: 0.0003, min: 0.95 }));
  const head = Buffer.alloc(16);
  head.write("EDEXOMET", 0, "latin1");
  head.writeUInt32LE(1, 8);
  head.writeUInt32LE(meta.length, 12);
  const body: number[] = [mc, ...[0, 0, 0, 0]];
  const count = Buffer.alloc(4);
  count.writeUInt32LE(entries.length);
  body.splice(1, 4, ...count);
  let prev = 0;
  for (const [base, f, w] of entries) {
    let gap = base - prev;
    prev = base;
    for (;;) {
      const b = gap % 128;
      gap = Math.floor(gap / 128);
      if (gap) body.push(b | 0x80);
      else {
        body.push(b);
        break;
      }
    }
    body.push(f, w);
  }
  return Buffer.concat([head, meta, Buffer.from(body)]);
}

describe("the shipped boxel metallicity file", () => {
  it("finds a boxel across the sparse index's steps and misses the ones it does not hold", () => {
    const entries = Array.from({ length: 700 }, (_, i) => [1000 + i * 37, i % 200, 1 + (i % 9)] as const);
    const t = parseMetalTable(fileOf(3, entries));
    for (const i of [0, 1, 255, 256, 257, 511, 512, 699]) {
      const [base, f, w] = entries[i]!;
      expect(fileMetalOf(t, 3, base)).toEqual({ factor: Math.round((0.95 + f * 0.0003) * 10000) / 10000, witnesses: w, from: "eddn" });
    }
    expect(fileMetalOf(t, 3, 999)).toBeNull();
    expect(fileMetalOf(t, 3, 1001)).toBeNull();
    expect(fileMetalOf(t, 3, 1000 + 700 * 37)).toBeNull();
    expect(fileMetalOf(t, 2, 1000)).toBeNull();
    expect(() => parseMetalTable(Buffer.from("NOTAFILE00000000"))).toThrow("not a boxel-metal file");
  });

  it("his scans' factor goes before the file's", () => {
    const t = parseMetalTable(fileOf(3, [[5000, 100, 4]]));
    expect(boxelMetalOf({ factor: 1.004, witnesses: 2 }, t, 3, 5000)).toEqual({ factor: 1.004, witnesses: 2, from: "scan" });
    expect(boxelMetalOf({ factor: null, witnesses: 0 }, t, 3, 5000)!.from).toBe("eddn");
    expect(boxelMetalOf(null, null, 3, 5000)).toBeNull();
  });

  it("the real file holds millions of b to e boxels with factors in range", () => {
    const t = loadMetalTable(path.join(__dirname, ".."))!;
    expect(t).not.toBeNull();
    const total = [...t.codes.values()].reduce((a, p) => a + p.count, 0);
    expect(total).toBe(Number(t.meta.boxels));
    expect(total).toBeGreaterThan(5_000_000);
    expect([...t.codes.keys()].sort()).toEqual([1, 2, 3, 4]);
    // The first boxel of each code is found again, with a factor in the witnesses' range.
    for (const [mc, part] of t.codes) {
      const got = fileMetalOf(t, mc, part.keys[0]!)!;
      expect(got.factor).toBeGreaterThanOrEqual(0.95);
      expect(got.factor).toBeLessThanOrEqual(1.0205);
    }
  });
});

describe("his own scans of a mass code e boxel (owner 2026-12-05: \"No chip on the e-boxel\")", () => {
  it("an e arrival star witnesses the boxel's metallicity, though e star classes do not use it", async () => {
    const { starDice } = await import("../src/shared/stellarClass.js");
    const { temperatureWitness } = await import("../src/shared/stellarScoop.js");
    // A main-sequence e star with its dice's birth mass, 0.4 % hotter than its dice say: find an address whose dice
    // land in the temperature rule's range.
    let got: { ratio: number; calm: boolean } | null = null;
    let plain: { ratio: number; calm: boolean } | null = null;
    for (let n = 0n; n < 400n && !got; n++) {
      const address = 4n | (n << 32n);
      const dice = starDice(address, "e", 0);
      if (!dice) continue;
      const scan = { starType: "B", stellarMass: dice.birthMass / 256, temperature: dice.temperature * 1.004 };
      plain = temperatureWitness(address, "e", 0, scan);
      got = temperatureWitness(address, "e", 0, scan, true);
    }
    expect(plain).toBeNull();
    expect(got!.ratio).toBeCloseTo(1.004, 6);
  });

  it("reads a heavy star's temperature by the age its scan gives", async () => {
    const { starDice } = await import("../src/shared/stellarClass.js");
    const { temperatureWitness } = await import("../src/shared/stellarScoop.js");
    let asked = 0;
    for (let n = 0n; n < 400n; n++) {
      const address = 4n | (n << 32n);
      const old = starDice(address, "e", 0, 240)!;
      const none = starDice(address, "e", 0)!;
      if (Math.abs(none.temperature / old.temperature - 1) < 0.1) continue;
      asked++;
      const scan = { starType: "B", stellarMass: old.birthMass / 256, temperature: old.temperature * 1.004 };
      expect(temperatureWitness(address, "e", 0, { ...scan, age: 240 }, true)!.ratio).toBeCloseTo(1.004, 6);
      expect(temperatureWitness(address, "e", 0, scan, true)).toBeNull();
    }
    expect(asked).toBeGreaterThan(0);
  });
});

describe("mass codes a, f, g and h: the gas giants' helium stands in (owner 2026-12-05: \"some data is better than no data\")", () => {
  it("names the level on d's scale and keeps the body counts as they were", async () => {
    const { heliumLevelOf, systemMetalOf, withMetal: wm, withMetalMix: wmm } = await import("../src/shared/metallicity.js");
    expect(heliumLevelOf(24.8)).toBe("low");
    expect(heliumLevelOf(25.9)).toBe("average");
    expect(heliumLevelOf(27.0)).toBe("high");
    expect(heliumLevelOf(29.0)).toBe("rich");
    const he = { factor: 30.2, witnesses: 3, from: "edastro" as const };
    const m = systemMetalOf("f", he)!;
    expect(m.kind).toBe("helium");
    expect(m.metal.level).toBe("rich");
    expect(m.band).toEqual({ from: 29.5, to: 31 });
    // The table's He-rich share rises in the top band; bodies are not moved by helium.
    expect(m.here[5]).toBeGreaterThan(0.3);
    expect(wm(odds, "f", he)).toBe(odds);
    expect(wmm(odds.mix!, "d", { ...he, from: "gasGiants" })).toBe(odds.mix);
    expect(systemMetalOf("b", he)).toBeNull();
  });

  it("the shipped helium file holds a, f, g and h boxels in range", () => {
    const t = loadMetalTable(path.join(__dirname, ".."), "boxel-metal-he.bin")!;
    expect(t.from).toBe("edastro");
    expect([...t.codes.keys()].sort()).toEqual([0, 5, 6, 7]);
    for (const [mc, part] of t.codes) {
      const got = fileMetalOf(t, mc, part.keys[0]!)!;
      expect(got.from).toBe("edastro");
      expect(got.factor).toBeGreaterThanOrEqual(20);
      expect(got.factor).toBeLessThanOrEqual(40.4);
    }
  });
});
