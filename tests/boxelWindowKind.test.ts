/**
 * What causes the boxel misses, and the fixes (owner, 2026-11-29: "build those with tests and rerun the judge";
 * docs/boxel-star-placement-23112026.md §3x):
 * - a boxel's age window is not known before two scans, but its kind is: under 1,024 ly from the galaxy's plane the
 *   disc's, from there the old boxels' wide one; the stage is the one most of that kind's windows give, and one scan
 *   narrows the base to one or two (shared/stellarClass.ts `boxelAgeWindows`);
 * - mass code e: the boxels that replace their heavy stars hold young T Tauri stars there, most often; its young
 *   "small star" by age is not told (right 5 times in 40).
 * (A young system's class shown as likely: tests/stellarClass.test.ts.) The real boxels are the ones of
 * tests/fixtures/stellar-class-golden.json (Spansh systems, EDDN scans).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { boxelFrame, systemRolls } from "../src/shared/stellarPlacement.js";
import {
  boxelAgeWindows,
  E_REPLACED_T_TAURI,
  predictArrivalStar,
  stageAt,
  STAR_STAGE_SHARE,
  unagedItself,
  windowKindAt,
  type ArrivalStarScan,
} from "../src/shared/stellarClass.js";
import { boxelStarSet, setBoxelReplacedSource } from "../src/server/boxelStars.js";
import { E_HERBIG_FROM_MASS, E_HERBIG_SHARE_YOUNG, herbigPicked } from "../src/shared/stellarTypes.js";
import { boxelPositionSet, setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";

interface AgedStar {
  address: string;
  n: number;
  after: number;
  path: "a" | "young" | "old";
  age: number;
  real: ArrivalStarScan;
  realStage: string;
}
const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "stellar-class-golden.json"), "utf8")) as {
  stars: Record<string, { address: string; n: number; after: number }[]>;
  aged: { boxels: { kind: "wide" | "disc"; baseAge: number; width: number; readings: { upper: number; roll: number }[]; systems: AgedStar[] }[] };
};
const boxel = (kind: "wide" | "disc") => golden.aged.boxels.find((b) => b.kind === kind)!;
const wide = boxel("wide");
const disc = boxel("disc");
const centreY = (address: string) => {
  const f = boxelFrame(BigInt(address))!;
  return f.origin[1] + f.cubeLy / 2;
};
const placeBy = (address: string) => {
  setBoxelSectorSource(null);
  setBoxelLookupSource(() => ({ systems: { 0: { id64: Number(address) } } }) as unknown as BoxelLookupRecord);
};

afterEach(() => {
  setBoxelReplacedSource(null);
  setBoxelLookupSource(null);
});

describe("the kind of a boxel's age window, from its height", () => {
  it("is the disc's under 1,000 ly from the galaxy's plane and the wide one from there, every base counting once", () => {
    const discRanges = [
      [1270, 0, 1270],
      [1271, 0, 1271],
    ];
    expect(boxelAgeWindows("d", 999.9, [])).toEqual({ kind: "disc", ranges: discRanges, fromScans: false, sureOnly: false });
    expect(boxelAgeWindows("d", -999, [])!.kind).toBe("disc");
    for (const y of [1024, -1025, 4200]) {
      expect(boxelAgeWindows("d", y, [])).toEqual({ kind: "wide", ranges: [[4000, 250, 9200]], fromScans: false, sureOnly: false });
    }
    // The edge lies between 1,015 and 1,025 ly: mass code e's boxels centred 1,015 ly up have the disc's
    // (docs/plan-01122026-queue.md item 1).
    expect(boxelAgeWindows("e", 1015, [])!.kind).toBe("disc");
    expect(boxelAgeWindows("e", -1065, [])!.kind).toBe("wide");
    expect([1000, 1015, 1023.9, -1023.9].map(windowKindAt)).toEqual(["disc", "disc", "disc", "disc"]);
    expect([1024, -1024, 1025, -1065].map(windowKindAt)).toEqual(["wide", "wide", "wide", "wide"]);
    // Mass code e: its disc windows tell only an answer every base agrees on. Mass codes without windows: none.
    expect(boxelAgeWindows("e", 10, [])).toMatchObject({ kind: "disc", ranges: [[59, 0, 59], [60, 0, 60]], sureOnly: true });
    expect(boxelAgeWindows("e", 1500, [])).toMatchObject({ kind: "wide", sureOnly: false });
    expect(boxelAgeWindows("c", 10, [])).toBeNull();
    // The fixture's boxels sit where their kinds say.
    expect(centreY(wide.systems[0]!.address)).toBe(-1025);
    expect(Math.abs(centreY(disc.systems[0]!.address))).toBeLessThan(1000);
  });

  it("is narrowed to one or two bases by one scan, to the base by more, and to nothing by scans it cannot make", () => {
    const y = centreY(wide.systems[0]!.address);
    expect(boxelAgeWindows("d", y, wide.readings.slice(0, 1))).toEqual({
      kind: "wide",
      ranges: [
        [4000, wide.baseAge, wide.baseAge],
        [4000, wide.baseAge - 128, wide.baseAge - 128],
      ],
      fromScans: true,
      sureOnly: false,
    });
    const all = boxelAgeWindows("d", y, wide.readings)!;
    expect(all.ranges).toContainEqual([4000, wide.baseAge, wide.baseAge]);
    expect(all.ranges.length).toBeLessThanOrEqual(2);
    // The disc boxel's scans fit its own kind, not the wide one.
    const dy = centreY(disc.systems[0]!.address);
    expect(boxelAgeWindows("d", dy, disc.readings)!.ranges).toContainEqual([disc.width, disc.baseAge, disc.baseAge]);
    expect(boxelAgeWindows("d", 1500, disc.readings)).toBeNull();
  });

  it("gives the stage most of the windows give, with how many do, as counting every base one by one would", () => {
    const windows = boxelAgeWindows("d", -1025, [])!;
    let right = 0;
    let sure = 0;
    const calm = wide.systems.filter((s) => s.path !== "young");
    for (const s of calm) {
      const star = predictArrivalStar(BigInt(s.address), "d", s.after, 1, null, windows)!;
      expect(star, `-${s.n}`).toMatchObject({ aged: "height", window: "wide" });
      // Every base from 250 to 9,200, one by one: path A's age is the base plus roll 2, the old path's 1.4 times
      // the base plus roll 3.
      const birth = Math.round(star.solarMasses * 256);
      const rolls = systemRolls(BigInt(s.address), 4);
      const count = new Map<string, number>();
      for (let base = 250; base <= 9200; base++) {
        const age = s.path === "a" ? base + (rolls[2]! % 4000) : ((base + (rolls[3]! % 4000)) * 2867) >> 11;
        const st = stageAt("d", birth, age);
        count.set(st, (count.get(st) ?? 0) + 1);
      }
      const [top, k] = [...count].sort((a, b) => b[1] - a[1])[0]!;
      expect(star.stage ?? "main", `-${s.n}`).toBe(top);
      if (k === 8951) expect(star.chance, `-${s.n}`).toBeUndefined();
      else expect(star.chance, `-${s.n}`).toBeCloseTo(k / 8951, 12);
      if ((star.stage ?? "main") === s.realStage) right++;
      if (star.chance == null) {
        sure++;
        expect(star.stage ?? "main", `-${s.n}`).toBe(s.realStage);
      }
    }
    // Without a window the app told none of these; now half, all of them as likely answers in this very old boxel
    // (base 8,830: every star here is dead or dying, and which by now the base decides).
    expect([calm.length, right, sure]).toEqual([14, 7, 0]);
    expect(calm.every((s) => predictArrivalStar(BigInt(s.address), "d", s.after)!.aged === undefined)).toBe(true);
  });

  it("says how often a star with no age told is still itself by the boxel's height and the system's age path", () => {
    // The "wall": in the old zone a tenth to a third; in the disc a path A star nearly always.
    for (const code of ["d", "e"] as const)
      for (const path of ["A", "old", "young"] as const) {
        expect(unagedItself(code, -1025, path), `${code} ${path}`).toBeLessThan(0.35);
        expect(unagedItself(code, 1025, path)).toBe(unagedItself(code, -1025, path));
      }
    expect(unagedItself("e", 10, "A")).toBeGreaterThan(0.95);
    expect(unagedItself("e", 10, "old")).toBeLessThan(0.4);
    expect(unagedItself("d", 1015, "A")).toBe(unagedItself("d", 10, "A"));
    expect(unagedItself("d", 10, "A")).toBeGreaterThan(0.95);
    expect(unagedItself("c", 10, "A")).toBeNull();
  });

  it("leaves a young system's age on its own dice, whatever the window", () => {
    const young = [...wide.systems, ...disc.systems].find((s) => s.path === "young")!;
    const star = predictArrivalStar(BigInt(young.address), "d", young.after, 1, null, boxelAgeWindows("d", -1025, []))!;
    expect(star.aged).toBe("dice");
    expect(star.chance).toBeUndefined();
  });
});

describe("a wide-window boxel's stars with no scan, in the table", () => {
  it("shows the stage most of the wide windows give, as likely where not all do", () => {
    placeBy(wide.systems[0]!.address);
    const highest = Math.max(...wide.systems.map((s) => s.n));
    const set = boxelStarSet("Test Sector AA-A d1-", highest, null, new Map())!;
    expect(set.window).toBeNull();
    let right = 0;
    for (const s of wide.systems.filter((x) => x.path !== "young")) {
      const p = set.stars.get(s.n)!;
      expect(p, `-${s.n}`).toMatchObject({ aged: "height", window: "wide" });
      if ((p.stage ?? "main") === s.realStage) right++;
      if (p.chance != null && p.chance < 0.95) expect(p.likely, `-${s.n}`).toBe(true);
      if (p.stage && p.stage !== "small") expect(p.right, `-${s.n}`).toBeCloseTo(0.99 * (p.chance ?? 1), 12);
    }
    expect(right).toBe(7);
  });
});

describe("mass code e", () => {
  // A real mass code e boxel (Spooroea JG-Y e), placed from one system's address.
  const e0 = golden.stars.e![0]!;
  const prefix = "Spooroea JG-Y e";
  const top = 300;

  it("calls a heavy star a likely T Tauri star where the boxels round it replace such stars", () => {
    placeBy(e0.address);
    setBoxelReplacedSource({ share: () => ({ share: 0.9, witnesses: 4 }), note: () => undefined, version: () => 1 });
    const set = boxelStarSet(prefix, top, null, new Map())!;
    expect(set.stars.size).toBeGreaterThan(100);
    for (const p of set.stars.values()) {
      expect(p).toMatchObject({ stage: "tTauri", aged: "near", likely: true });
      expect(p.right).toBeCloseTo(0.9 * E_REPLACED_T_TAURI, 12);
    }
  });

  it("does not call a young system's star a small one by its age, but shows its class as likely", () => {
    placeBy(e0.address);
    expect(STAR_STAGE_SHARE.e!.young.small).toBeLessThan(0.5);
    const set = boxelStarSet(prefix, top, null, new Map())!;
    const { frame, after } = boxelPositionSet(prefix, top, null);
    // The numbers whose own dice put the star in its main sequence's last twentieth.
    const lastTwentieth = [...after!].filter(([n, at]) => {
      const p = predictArrivalStar(frame!.base | (BigInt(n) << frame!.shift), "e", at);
      return p?.aged === "dice" && p.stage === "small";
    });
    expect(lastTwentieth.length).toBeGreaterThan(0);
    let herbigs = 0;
    for (const [n, at] of lastTwentieth) {
      const p = set.stars.get(n)!;
      const address = frame!.base | (BigInt(n) << frame!.shift);
      // The Herbig roll overrides the age (§3z): such a star, born heavy enough, is a likely Herbig star instead.
      if (herbigPicked(address, at) && 460 + (systemRolls(address, 1)[0]! % 1100) >= E_HERBIG_FROM_MASS) {
        herbigs++;
        expect(p, `-${n}`).toMatchObject({ stage: "herbig", aged: "dice", likely: true });
        // Less only the place's small chance that the boxel replaces its heavy stars.
        expect(p.right, `-${n}`).toBeLessThanOrEqual(E_HERBIG_SHARE_YOUNG);
        expect(p.right, `-${n}`).toBeGreaterThan(0.75);
        continue;
      }
      expect(p.stage, `-${n}`).toBeUndefined();
      expect(p, `-${n}`).toMatchObject({ aged: "dice", likely: true });
      expect(p.alive, `-${n}`).toBeLessThanOrEqual(0.5);
    }
    expect(herbigs).toBeLessThan(lastTwentieth.length);
  });
});
