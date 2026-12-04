/**
 * Young b / c arrival stars shown as likely with their T Tauri share (owner 2026-12-01: "build the likely with T Tauri
 * odds change", then "Measure on EDDN, then tune"; docs/plan-01122026-queue.md item 0): the share goes by the distance
 * from Sol (a fifth of young systems near Sol, about 1 % beyond 10,000 ly). Real systems: young and calm ones within
 * 500 ly of Sol (EDDN year), and the golden fixture's (22,000 ly and more from the galaxy's centre, far from Sol).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { setBubbleRuleForTests } from "../src/shared/bubble.js";
import { boxelStarSet } from "../src/server/boxelStars.js";
import { setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import { agePathName } from "../src/shared/bioByAgePath.js";
import { predictedStarKeys, predictedStarLabel } from "../src/shared/predictedStarWords.js";
import { YOUNG_T_TAURI_FROM, youngTTauriShare } from "../src/shared/stellarClass.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";

const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "stellar-class-golden.json"), "utf8")) as {
  stars: Record<string, { name: string; address: string; n: number }[]>;
};
afterEach(() => setBoxelLookupSource(null));

type Sys = { name: string; address: string; n: number };
/** The prediction for one system, its boxel framed from its own address. */
function predicted(s: Sys) {
  const prefix = s.name.replace(/\d+$/, "");
  setBoxelSectorSource(null);
  setBoxelLookupSource(() => ({ systems: { [String(s.n)]: { id64: Number(s.address) } } }) as unknown as BoxelLookupRecord);
  return boxelStarSet(prefix, s.n, null, new Map())?.stars.get(s.n) ?? null;
}
const fromSol = (address: string) => {
  const f = boxelFrame(BigInt(address))!;
  const h = f.cubeLy / 2;
  return Math.hypot(f.origin[0] + h, f.origin[1] + h, f.origin[2] + h);
};

// EDDN-year systems within 500 ly of Sol (young: roll 1 % 100 > 50, roll 2 % 100 < 75).
const NEAR: Record<"b" | "c", Sys[]> = {
  b: [
    { name: "Col 285 Sector JD-H b24-1", address: "2869977163241", n: 1 },
    { name: "Col 285 Sector AJ-M b22-0", address: "668538578393", n: 0 },
    { name: "Col 285 Sector BD-P b7-3", address: "7263729493337", n: 3 },
    { name: "Synuefai AO-F b58-6", address: "13859993232881", n: 6 },
    { name: "Synuefe KE-F b44-2", address: "5069805528441", n: 2 },
  ],
  c: [
    { name: "Rho Ophiuchi Sector DG-X c1-3", address: "908620632874", n: 3 },
    { name: "Col 285 Sector KN-S c4-19", address: "5306197217970", n: 19 },
    { name: "Synuefai YI-I c26-3", address: "907882205922", n: 3 },
    { name: "Wregoe HJ-G c24-31", address: "8605604549330", n: 31 },
    { name: "Col 285 Sector LW-M c7-26", address: "7231080698570", n: 26 },
  ],
};

describe("the young T Tauri share", () => {
  it("goes by the distance from Sol", () => {
    expect(youngTTauriShare("b", 100)).toBeCloseTo(0.221, 3);
    expect(youngTTauriShare("c", 1500)).toBeCloseTo(0.119, 3);
    expect(youngTTauriShare("b", 30000)).toBeLessThan(YOUNG_T_TAURI_FROM);
    expect(youngTTauriShare("d", 100)).toBeNull();
  });
});

describe("young b and c arrival stars", () => {
  for (const code of ["b", "c"] as const) {
    it(`mass code ${code} in the Bubble: nothing predicted (owner 2026-12-04, shared/bubble.ts)`, () => {
      for (const s of NEAR[code]) expect(predicted(s), s.name).toBeNull();
    });

    it(`mass code ${code} near Sol, the Bubble rule off (the T Tauri rule itself): young ones likely with their share, the others as before`, () => {
      // No b or c system of the fixtures lies between the Bubble and 2,000 ly; the rule is the same code there.
      setBubbleRuleForTests(false);
      onTestFinished(() => setBubbleRuleForTests(true));
      let young = 0;
      let other = 0;
      for (const s of NEAR[code]) {
        const p = predicted(s);
        if (!p || p.stage) continue;
        const share = youngTTauriShare(code, fromSol(s.address))!;
        if (agePathName(code, BigInt(s.address)) === "young") {
          young++;
          expect(p.youngTTauri, s.name).toBe(true);
          expect(p.likely, s.name).toBe(true);
          const tts = p.odds!.find((o) => o.key === "TTS")!;
          expect(tts.share).toBeLessThanOrEqual(share + 1e-9);
          expect(tts.share).toBeGreaterThan(0.1);
          expect(p.odds![0]!.key).toBe(p.cls);
          const words = predictedStarLabel(p);
          expect(words.text).toMatch(new RegExp(`^${p.cls}\\? \\d+ % · T Tauri star \\d+ %$`));
          expect(words.title).toContain("it goes by the distance from Sol");
          expect(predictedStarKeys(p)).toContain("TTS");
        } else {
          other++;
          expect(p.youngTTauri, s.name).toBeUndefined();
        }
      }
      expect(young).toBeGreaterThan(0);
      expect(other).toBeGreaterThan(0);
    });

    it(`mass code ${code} far from Sol: told as before, the T Tauri chance too small to change the answer`, () => {
      let checked = 0;
      for (const s of golden.stars[code]!) {
        const p = predicted(s);
        if (!p || p.stage) continue;
        const share = youngTTauriShare(code, fromSol(s.address))!;
        if (share >= YOUNG_T_TAURI_FROM) continue;
        checked++;
        expect(p.youngTTauri, s.name).toBeUndefined();
        expect(p.odds, s.name).toBeUndefined();
      }
      expect(checked).toBeGreaterThan(5);
    });
  }
});
