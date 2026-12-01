/**
 * Young b / c arrival stars shown as likely with their T Tauri share (owner 2026-12-01: "build the likely with T Tauri
 * odds change"; docs/plan-01122026-procgen-checks.md §4): on real systems of the golden fixture (generated names
 * 22,000 ly and more from the galaxy's centre, where the boxel's kind is sure), a young one carries the odds, says so
 * in the cell and the hover text and answers to the T Tauri filter (b); a path-A or old one is as before.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { boxelStarSet } from "../src/server/boxelStars.js";
import { setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import { agePathName } from "../src/shared/bioByAgePath.js";
import { predictedStarKeys, predictedStarLabel } from "../src/shared/predictedStarWords.js";
import { YOUNG_T_TAURI } from "../src/shared/stellarClass.js";

const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "stellar-class-golden.json"), "utf8")) as {
  stars: Record<string, { name: string; address: string; n: number }[]>;
};
afterEach(() => setBoxelLookupSource(null));

/** The prediction for one golden system, its boxel framed from its own address. */
function predicted(s: { name: string; address: string; n: number }) {
  const prefix = s.name.replace(/\d+$/, "");
  setBoxelSectorSource(null);
  setBoxelLookupSource(() => ({ systems: { [String(s.n)]: { id64: Number(s.address) } } }) as unknown as BoxelLookupRecord);
  return boxelStarSet(prefix, s.n, null, new Map())?.stars.get(s.n) ?? null;
}

describe("young b and c arrival stars", () => {
  for (const [key, code] of [
    ["1", "b"],
    ["2", "c"],
  ] as const) {
    it(`mass code ${code}: young ones likely with the T Tauri share, the others as before`, () => {
      const stars = golden.stars[key] ?? golden.stars[code]!;
      let young = 0;
      let other = 0;
      for (const s of stars) {
        const p = predicted(s);
        if (!p || p.stage) continue;
        if (agePathName(code, BigInt(s.address)) === "young") {
          young++;
          expect(p.youngTTauri, s.name).toBe(true);
          expect(p.likely, s.name).toBe(true);
          const tts = p.odds!.find((o) => o.key === "TTS")!;
          expect(tts.share).toBeCloseTo(YOUNG_T_TAURI[code]!, 2);
          expect(p.odds![0]!.key).toBe(p.cls);
          expect(p.odds![0]!.share).toBeLessThan(0.95);
          const words = predictedStarLabel(p);
          expect(words.text).toMatch(new RegExp(`^${p.cls}\\? \\d+ %`));
          expect(words.title).toContain("still a T Tauri star while it is under 212 million years old");
          if (code === "b") {
            expect(words.text).toContain("· T Tauri star 6 %");
            expect(predictedStarKeys(p)).toContain("TTS");
          }
        } else {
          other++;
          expect(p.youngTTauri, s.name).toBeUndefined();
          expect(p.odds, s.name).toBeUndefined();
        }
      }
      // The fixture holds both kinds.
      expect(young).toBeGreaterThan(3);
      expect(other).toBeGreaterThan(3);
    });
  }
});
