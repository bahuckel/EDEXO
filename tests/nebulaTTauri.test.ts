/**
 * The b and c T Tauri share by the place next to the nebulae (owner 2026-12-05: "Nebula T Tauri table - do it";
 * shared/nebulaTTauri.ts, table from docs/perf/1.4.5/nebula_tts_table.ts). Path A and old systems next to a real
 * nebula become likely with their T Tauri share; far from one they are told as before.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { boxelStarSet, setBoxelNebulaSource } from "../src/server/boxelStars.js";
import { setBoxelLookupSource, setBoxelSectorSource } from "../src/server/boxelPositions.js";
import type { BoxelLookupRecord } from "../src/server/boxelLookup.js";
import { agePathName } from "../src/shared/bioByAgePath.js";
import { nebulaDistances, nebulaTTauriShare } from "../src/shared/nebulaTTauri.js";
import { NEBULA_TTS } from "../src/shared/nebulaTTauriTable.js";
import { YOUNG_T_TAURI_FROM, youngTTauriShare } from "../src/shared/stellarClass.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";
import type { SpatialPoint } from "../src/shared/spatialGates.js";
import { loadSpatialCatalogue } from "../src/server/spatialCatalogue.js";

const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "stellar-class-golden.json"), "utf8")) as {
  stars: Record<string, { name: string; address: string; n: number }[]>;
};
afterEach(() => {
  setBoxelLookupSource(null);
  setBoxelNebulaSource(null);
});

type Sys = { name: string; address: string; n: number };
const centreOf = (address: string): [number, number, number] => {
  const f = boxelFrame(BigInt(address))!;
  const h = f.cubeLy / 2;
  return [f.origin[0] + h, f.origin[1] + h, f.origin[2] + h];
};
function predicted(s: Sys, nebulae: SpatialPoint[] | null) {
  const prefix = s.name.replace(/\d+$/, "");
  setBoxelSectorSource(null);
  setBoxelNebulaSource(nebulae ? () => nebulae : null);
  setBoxelLookupSource(() => ({ systems: { [String(s.n)]: { id64: Number(s.address) } } }) as unknown as BoxelLookupRecord);
  return boxelStarSet(prefix, s.n, null, new Map())?.stars.get(s.n) ?? null;
}
const point = (at: [number, number, number], t?: string) => ({ x: at[0], y: at[1], z: at[2], ...(t ? { t } : {}) }) as SpatialPoint;

describe("the nebula T Tauri table", () => {
  it("measures the distance to the nearest real and procgen nebula apart", () => {
    const d = nebulaDistances([point([10, 0, 0]), point([0, 3, 4], "procgen"), point([100, 0, 0], "procgen")], [0, 0, 0]);
    expect(d.real).toBeCloseTo(10, 6);
    expect(d.proc).toBeCloseTo(5, 6);
    expect(nebulaDistances([], [0, 0, 0])).toEqual({ real: Infinity, proc: Infinity });
  });

  it("reads the full cell, then the path by Sol band, never for other mass codes", () => {
    // Mass code c, path A, 1,000-2,000 ly from Sol, 25-50 ly from a real nebula: about 6 %, against 0.4 % far away.
    const near = nebulaTTauriShare("c", "A", 1500, { real: 30, proc: Infinity })!;
    expect(near).toBe(NEBULA_TTS.c.full["A|1|1|0"]);
    expect(near).toBeGreaterThan(0.04);
    expect(nebulaTTauriShare("c", "A", 1500, { real: 5000, proc: Infinity })!).toBeLessThan(YOUNG_T_TAURI_FROM);
    // Young path near Sol, by the table, close to the Sol-only one.
    const young = nebulaTTauriShare("b", "young", 1500, { real: 800, proc: 900 })!;
    expect(Math.abs(young - youngTTauriShare("b", 1500)!)).toBeLessThan(0.08);
    expect(nebulaTTauriShare("d", "A", 1500, { real: 30, proc: Infinity })).toBeNull();
    expect(nebulaTTauriShare("e", "young", 1500, { real: 30, proc: Infinity })).toBeNull();
  });

  it("every share is a fraction and every key is well formed", () => {
    for (const code of ["b", "c"] as const) {
      for (const [k, v] of Object.entries(NEBULA_TTS[code].full)) {
        expect(k).toMatch(/^(A|young|old)\|\d\|\d\|[01]$/);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(0.5);
      }
      for (const k of Object.keys(NEBULA_TTS[code].bySol)) expect(k).toMatch(/^(A|young|old)\|\d$/);
    }
  });
});

// Spansh systems 1,100-3,400 ly from Sol within 40 ly of a real nebula (docs/perf/1.4.5/neb_pick_fixture.ts).
const NEXT_TO: { s: Sys; path: string; shown: boolean }[] = [
  { s: { name: "Hubble's Variable Sector EB-X c1-4", address: "1185377489066", n: 4 }, path: "A", shown: true },
  { s: { name: "Hubble's Variable Sector LC-V c2-1", address: "360810844338", n: 1 }, path: "A", shown: true },
  { s: { name: "NGC 1360 Sector JH-V c2-0", address: "84657082994", n: 0 }, path: "A", shown: true },
  { s: { name: "Flaming Star Sector IC-U b3-0", address: "667464639233", n: 0 }, path: "young", shown: true },
  { s: { name: "Cocoon Sector IC-U b3-0", address: "628003841345", n: 0 }, path: "young", shown: true },
  { s: { name: "NGC 7027 Sector HR-V b2-0", address: "625588184593", n: 0 }, path: "A", shown: false },
  { s: { name: "Flaming Star Sector SJ-Q b5-0", address: "667464573713", n: 0 }, path: "A", shown: false },
  { s: { name: "Flaming Star Sector EB-X c1-2", address: "633205657986", n: 2 }, path: "old", shown: false },
];

describe("real systems next to a real nebula, the shipped catalogue", () => {
  const nebulae = loadSpatialCatalogue(path.join(__dirname, ".."))!.nebulae;
  for (const { s, path: agePath, shown } of NEXT_TO) {
    it(`${s.name} (${agePath}): ${shown ? "likely, with its T Tauri share" : "told as before"}`, () => {
      const code = s.name.match(/ ([bc])\d+-\d+$/)![1] as "b" | "c";
      expect(agePathName(code, BigInt(s.address))).toBe(agePath);
      const p = predicted(s, nebulae)!;
      expect(p, s.name).not.toBeNull();
      if (!shown) {
        expect(p.youngTTauri).toBeUndefined();
        return;
      }
      expect(p.youngTTauri).toBe(true);
      expect(p.likely).toBe(true);
      const tts = p.odds!.find((o) => o.key === "TTS")!.share;
      expect(tts).toBeGreaterThan(agePath === "young" ? 0.1 : 0.04);
      // Path A next to a nebula: shown, where the Sol-only table (young path only) said nothing.
      if (agePath === "A") expect(predicted(s, null)!.youngTTauri).toBeUndefined();
    });
  }
});

describe("b and c arrival stars next to a nebula", () => {
  for (const code of ["b", "c"] as const) {
    it(`mass code ${code}: a real nebula at the boxel's centre gives the table's share, on every age path`, () => {
      let checked = 0;
      for (const s of golden.stars[code]!) {
        const at = centreOf(s.address);
        const p = predicted(s, [point(at)]);
        if (!p || p.stage) continue;
        checked++;
        const share = nebulaTTauriShare(code, agePathName(code, BigInt(s.address)), Math.hypot(...at), { real: 0, proc: Infinity });
        if (share != null && share >= YOUNG_T_TAURI_FROM) {
          expect(p.youngTTauri, s.name).toBe(true);
          expect(p.likely, s.name).toBe(true);
          expect(p.odds!.find((o) => o.key === "TTS")!.share).toBeLessThanOrEqual(share + 1e-9);
        } else expect(p.youngTTauri, s.name).toBeUndefined();
      }
      // Far from Sol (the fixture) path A and old have no near cell: only the young path's share can show there.
      expect(checked).toBeGreaterThan(5);
    });

    it(`mass code ${code}: far from every nebula, told as before`, () => {
      let checked = 0;
      for (const s of golden.stars[code]!) {
        const without = predicted(s, null);
        const far = predicted(s, [point([1e6, 0, 0]), point([-1e6, 0, 0], "procgen")]);
        if (!without || without.stage) continue;
        checked++;
        if (agePathName(code, BigInt(s.address)) !== "young") expect(far, s.name).toEqual(without);
        else expect(far?.cls, s.name).toBe(without.cls);
      }
      expect(checked).toBeGreaterThan(5);
    });
  }
});
