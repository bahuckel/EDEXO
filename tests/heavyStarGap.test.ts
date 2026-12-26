/**
 * The strips along Sol's X and Z axes that hold no heavy star (shared/heavyStarGap.ts), through the predictions that
 * read them: the f, g and h odds, the boxel tables, the neutron planner and the Wolf-Rayet list. The systems are
 * addresses nobody needs to know; their places follow from the address.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import { setBoxelLookupSource } from "../src/server/boxelPositions.js";
import { nearReplaced, type ReplacedTable } from "../src/server/boxelReplacedMap.js";
import { boxelStarSet } from "../src/server/boxelStars.js";
import { gapSeenOf, windowVerdictOf } from "../src/server/boxelStarsTyped.js";
import { boxelNeutrons, type BoxelFact } from "../src/server/predictedNeutrons.js";
import { predictedWolfRayets } from "../src/server/wolfRayetList.js";
import { gapStarOdds, inInnerGap, starGapOf } from "../src/shared/heavyStarGap.js";
import { predictedStarLabel } from "../src/shared/predictedStarWords.js";
import type { ArrivalStarScan } from "../src/shared/stellarClass.js";
import { boxelFrame, systemRolls, type BoxelFrame } from "../src/shared/stellarPlacement.js";
import { fgStarOdds, hStarOdds, typedStarGap, TYPED_MASS_BAND } from "../src/shared/stellarTypes.js";

const root = path.join(__dirname, "..");

/** The boxel of a mass code round a place: the address bits from the sector grid's corner. */
function frameAt(code: "d" | "e" | "f" | "g" | "h", x: number, y: number, z: number): BoxelFrame {
  const mc = "abcdefgh".indexOf(code);
  const cube = 10 * 2 ** mc;
  const [ix, iy, iz] = [x + 49985, y + 40985, z + 24105].map((v) => BigInt(Math.floor(v / cube))) as [bigint, bigint, bigint];
  const w = BigInt(14 - mc);
  const base = BigInt(mc) | (iz << 3n) | (iy << (3n + w)) | (ix << (3n + w + w - 1n));
  return boxelFrame(base)!;
}
const addressOf = (f: BoxelFrame, n: number) => f.base | (BigInt(n) << f.shift);
const birthMass = (code: "f" | "g" | "h", a: bigint) => TYPED_MASS_BAND[code][0] + (systemRolls(a, 1)[0]! % TYPED_MASS_BAND[code][1]);

describe("the strips without heavy stars", () => {
  it("goes by the boxel's low corner and, further out, by the birth mass", () => {
    expect(starGapOf("d", [335, 0, 9000], 400)).toBe("inner");
    expect(starGapOf("d", [415, 0, 9000], 400)).toBeNull();
    expect(starGapOf("e", [9000, 0, -385], 1200)).toBe("inner");
    expect(starGapOf("g", [1215, 0, 9000], 4096)).toBe("outer");
    expect(starGapOf("g", [1215, 0, 9000], 4095)).toBeNull();
    expect(starGapOf("h", [-1345, 0, 9000], 7680)).toBe("outer");
    expect(starGapOf("h", [2495, 0, 9000], 30000)).toBeNull();
    // The light mass codes are as elsewhere.
    expect(starGapOf("c", [15, 0, 9000], 200)).toBeNull();
    expect(inInnerGap([15, 0, 9000])).toBe(true);
    expect(inInnerGap([9000, 0, 9000])).toBe(false);
  });

  it("gives shares that add up to one", () => {
    for (const code of ["f", "g", "h"] as const)
      for (const gap of ["inner", "outer"] as const)
        for (const young of [true, false])
          for (const seen of [null, 0, 0.4, 1]) {
            const sum = gapStarOdds(code, gap, young, true, seen).reduce((t, o) => t + o.share, 0);
            expect(sum, `${code} ${gap} ${young} ${seen}`).toBeGreaterThan(0.98);
            expect(sum).toBeLessThanOrEqual(1.002);
          }
  });

  it("calls every f, g and h star in the inner strips a T Tauri star, and none a Wolf-Rayet out to the edge", () => {
    for (const code of ["f", "g", "h"] as const) {
      const f = frameAt(code, 100, -20, 12000);
      expect(f.code).toBe(code);
      for (let n = 0; n < 40; n++) {
        const a = addressOf(f, n);
        const odds = code === "h" ? hStarOdds(a, null).odds : fgStarOdds(code, a, null, null).odds;
        expect(odds[0]).toEqual({ key: "TTS", share: 0.996 });
      }
    }
    const outer = frameAt("h", -700, -700, 12000);
    for (let n = 0; n < 40; n++) expect(hStarOdds(addressOf(outer, n), "alive").odds.some((o) => o.key === "W")).toBe(false);
    const beyond = frameAt("h", 3000, -700, 12000);
    expect(Array.from({ length: 40 }, (_, n) => hStarOdds(addressOf(beyond, n), "alive").odds.some((o) => o.key === "W"))).toContain(true);
  });

  it("keeps a g star born under 16 solar masses, and reads its boxel's age only off such stars", () => {
    const f = frameAt("g", 900, -300, 12000);
    const all = Array.from({ length: 400 }, (_, n) => n);
    const light = all.filter((n) => birthMass("g", addressOf(f, n)) < 4096);
    const heavy = all.filter((n) => birthMass("g", addressOf(f, n)) >= 4096);
    expect(light.length).toBeGreaterThan(5);
    for (const n of light) expect(typedStarGap("g", addressOf(f, n))).toBeNull();
    // Heavy ones known as T Tauri stars say what the others are, not that the boxel replaces its light ones.
    const seen = new Map(heavy.slice(0, 5).map((n) => [n, "T Tauri Star"]));
    expect(["none", null]).toContain(windowVerdictOf(f, seen));
    expect(gapSeenOf(f, seen)).toBe(1);
    expect(fgStarOdds("g", addressOf(f, heavy[9]!), null, null, 1).odds[0]).toEqual({ key: "TTS", share: 0.927 });
    expect(fgStarOdds("g", addressOf(f, heavy[9]!), null, null, 0).odds.find((o) => o.key === "TTS")!.share).toBe(0.054);
    expect(gapSeenOf(f, new Map(light.slice(0, 5).map((n) => [n, "Black Hole"])))).toBeNull();
  });

  it("calls the dead stars its ages give small ones, with no scan and no neighbour to say so", () => {
    // The game has K stars in 150 and 86 of this boxel; by their ages they would be neutron stars.
    const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "replaced-near-golden.json"), "utf8")) as {
      prefix: string;
      top: number;
      systems: Record<string, [number, number, number, number, string | null]>;
      scans: [number, ArrivalStarScan][];
    };
    const systems = Object.fromEntries(Object.entries(golden.systems).map(([n, [id64, x, y, z, mainStar]]) => [n, { id64, pos: [x, y, z], mainStar }]));
    setBoxelLookupSource(() => ({ prefix: golden.prefix, systems }) as unknown as BoxelLookupRecord);
    onTestFinished(() => setBoxelLookupSource(null));
    const stars = boxelStarSet(golden.prefix, golden.top, null, new Map(golden.scans))!.stars;
    for (const n of [150, 86]) {
      expect(stars.get(n), `-${n}`).toMatchObject({ stage: "small", aged: "cross", right: 0.99 });
      expect(predictedStarLabel(stars.get(n)!).title).toContain("In the void cross stars this heavy are replaced by small ones");
    }
    expect([...stars.values()].filter((p) => p.stage && p.stage !== "small" && p.stage !== "tTauri")).toEqual([]);
  });

  it("lists no Wolf-Rayet there", () => {
    const list = predictedWolfRayets(root)!;
    expect(list.length).toBeGreaterThan(12_000);
    const off = (address: string) => {
      const o = boxelFrame(BigInt(address))!.origin;
      return Math.min(Math.abs(o[0]), Math.abs(o[2]));
    };
    expect(list.filter((w) => off(w.address) < 1400)).toEqual([]);
  });

  it("predicts no neutron star in the inner strips, and still does beside them", () => {
    const fact = (f: BoxelFrame): BoxelFact => {
      // An old system's age settles the boxel's window as an old one: its heavy stars are dead.
      const n = Array.from({ length: 200 }, (_, i) => i).find((i) => {
        const v = systemRolls(addressOf(f, i), 3);
        return v[1]! % 100 <= 50;
      })!;
      return { base: f.base, top: 200, readings: [{ n, age: 9000 }], skip: new Set<number>() } as unknown as BoxelFact;
    };
    const opts = { minChance: 0.01, replaced: () => 0 };
    expect(boxelNeutrons(fact(frameAt("d", 100, 1200, 12000)), opts)).toEqual([]);
    expect(boxelNeutrons(fact(frameAt("d", 700, 1200, 12000)), opts).length).toBeGreaterThan(0);
  });

  it("asks no boxel of the strips about a boxel beside them", () => {
    const inside = frameAt("d", 380, -20, 12000);
    const beside = frameAt("d", 430, -20, 12000);
    const centre = (f: BoxelFrame) => f.origin.map((v) => v + f.cubeLy / 2) as [number, number, number];
    const table: ReplacedTable | null = null;
    const own = new Map([[Number(inside.base), { at: centre(inside), replaced: true }]]);
    expect(nearReplaced(table, centre(beside), 0.05, { own })).toEqual({ share: expect.closeTo(0.05, 10), witnesses: 0 });
    const other = frameAt("d", 510, -20, 12000);
    const mate = new Map([[Number(other.base), { at: centre(other), replaced: true }]]);
    expect(nearReplaced(table, centre(beside), 0.05, { own: mate }).share).toBeGreaterThan(0.5);
  });
});
