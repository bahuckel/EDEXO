/**
 * The whole-galaxy hunt (plan-1.4.0 §6.2, owner 2026-11-15: "entire galaxy search ... it scans unfinished H boxels
 * because that's where they are located most often"): every g / h boxel of the named sectors, the target's commonest
 * code by default, systems already flown taken off what is left to find.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { boxelsInGalaxy, boxelsWithin, boxelKey, GALAXY_CODES, loadSectorNames } from "../src/server/expedition.js";
import { galaxyCodesFor, loadFeatureTable } from "../src/server/expeditionTargets.js";
import { expeditionField, type ExpeditionDeps } from "../src/server/expeditionService.js";
import { loadRegionMap } from "../src/server/regionMapData.js";
import { loadPriceList } from "../src/server/priceList.js";
import { buildEncyclopediaPayload, getCachedSpeciesDatabase } from "../src/server/snapshot.js";
import type { BioIndex } from "../src/server/bioIndex.js";

const root = path.resolve(__dirname, "..");
const SOL = { x: 0, y: 0, z: 0 };
const WR = { kind: "star" as const, star: "Wolf-Rayet" };

function fakeIndex(points: { x: number; y: number; z: number }[]): BioIndex {
  return {
    systemCount: points.length,
    forEachPoint: (cb: (i: number, x: number, y: number, z: number, t: number, n: number) => void) =>
      points.forEach((p, i) => cb(i, p.x, p.y, p.z, 0, 1)),
    forEachPointIn: (from: number, to: number, cb: (i: number, x: number, y: number, z: number, t: number, n: number) => void) => {
      for (let i = from; i < to; i++) cb(i, points[i]!.x, points[i]!.y, points[i]!.z, 0, 1);
    },
  } as unknown as BioIndex;
}

function deps(points: { x: number; y: number; z: number }[] = []): ExpeditionDeps {
  buildEncyclopediaPayload();
  return {
    root,
    index: fakeIndex(points),
    prices: loadPriceList(root),
    species: getCachedSpeciesDatabase().species,
    regionMap: loadRegionMap(root),
    catalogue: null,
  };
}

describe("whole-galaxy hunt", () => {
  const names = loadSectorNames(root);

  it("lists one h and eight g boxels per named sector, named and placed as the sphere does", () => {
    const h = boxelsInGalaxy(["h"], names, SOL);
    expect(h).toHaveLength(names.byCell.size);
    expect(boxelsInGalaxy(["g"], names, SOL)).toHaveLength(names.byCell.size * 8);
    // Near Sol it is the same boxel, name and centre as the sphere's.
    const near = boxelsWithin(SOL, 2000, ["h"], names).boxels.filter((b) => b.name);
    const byKey = new Map(h.map((b) => [boxelKey(b), b]));
    for (const b of near) {
      const g = byKey.get(boxelKey(b))!;
      expect(g.name).toBe(b.name);
      expect(g.center).toEqual(b.center);
      expect(g.distanceLy).toBeCloseTo(b.distanceLy, 6);
    }
  });

  it("picks the codes where the target is commonest", () => {
    const t = loadFeatureTable(root);
    expect(galaxyCodesFor(WR, t, GALAXY_CODES)).toEqual(["h"]);
    expect(galaxyCodesFor({ kind: "exobio" }, t, GALAXY_CODES)).toEqual(["g", "h"]);
    // A neutron star is a d or e boxel's: none of the galaxy's codes, the commonest of all says so.
    expect(galaxyCodesFor({ kind: "star", star: "Neutron Star" }, t, ["a", "b", "c", "d", "e", "f", "g", "h"])).toEqual(["e"]);
  });

  it("scores every boxel of the code, nearest first through the jumps, and takes flown systems off", async () => {
    const open = await expeditionField({ from: SOL, radiusLy: 0, jumpRangeLy: 60, target: WR, galaxy: true, limit: 500 }, deps());
    expect(open.galaxy).toBe(true);
    expect(open.codes).toEqual(["h"]);
    expect(open.commonestCodes).toEqual(["h"]);
    expect(open.scored).toBeGreaterThan(10_000);
    expect(open.boxels).toHaveLength(500);
    expect(open.boxels[0]!.distanceLy).toBeLessThan(3000);
    // The Bubble is left out of a Stars hunt (owner 2026-12-04, shared/bubble.ts).
    expect(open.bubbleOut).toBeGreaterThan(0);
    expect(open.boxels.every((b) => Math.hypot(b.center.x, b.center.y, b.center.z) > 500)).toBe(true);
    // Recorded systems are flown systems: the boxel holds fewer to find (another jump range: a field is cached). On a
    // row the tables count: the star predictor counts the unlogged numbers, not points.
    const top = open.boxels.find((b) => !b.countFrom)!;
    const flown = Array.from({ length: 30 }, () => top.center);
    const crowded = await expeditionField(
      { from: SOL, radiusLy: 0, jumpRangeLy: 61, target: WR, galaxy: true, limit: 500 },
      deps(flown),
    );
    const again = crowded.boxels.find((b) => b.key === top.key)!;
    expect(again.recorded).toBe(30);
    expect(again.matches!).toBeLessThan(top.matches!);
  });

  it("flies only the likely names when the hunt's Visit setting says so: fewer jumps, more per jump", async () => {
    const q = { from: SOL, radiusLy: 0, jumpRangeLy: 63, target: WR, galaxy: true, limit: 500 } as const;
    const whole = await expeditionField(q, deps());
    const likely = await expeditionField({ ...q, visitShare: 0.25 }, deps());
    expect(whole.visitShare).toBeUndefined();
    expect(likely.visitShare).toBe(0.25);
    const row = whole.boxels.find((b) => b.countFrom === "predictor" && (b.matches ?? 0) > 1)!;
    const again = likely.boxels.find((b) => b.key === row.key);
    if (again) {
      expect(again.jumps).toBeLessThan(row.jumps);
      expect(again.matches!).toBeLessThanOrEqual(row.matches!);
      expect(again.matchesPerJump!).toBeGreaterThan(row.matchesPerJump!);
    }
    // A boxel the tables count is counted whole either way.
    const tables = whole.boxels.find((b) => !b.countFrom)!;
    expect(likely.boxels.find((b) => b.key === tables.key)?.matches).toBe(tables.matches);
  });

  it("a jump ranks the kept scores from the new place, the same as scoring all again (HUD review §88a item 10)", async () => {
    const d = deps();
    const q = { radiusLy: 0, jumpRangeLy: 58, target: WR, galaxy: true, limit: 25 } as const;
    await expeditionField({ ...q, from: SOL }, d);
    const from = { x: SOL.x + 900, y: SOL.y, z: SOL.z + 400 };
    const ranked = await expeditionField({ ...q, from }, d);
    // minEv is part of the scores' key and unused by a Stars hunt: a whole new scoring from `from`.
    const fresh = await expeditionField({ ...q, from, minEv: 1e-9 }, d);
    expect(ranked.boxels.map((b) => [b.key, b.distanceLy, b.jumps, b.matchesPerJump])).toEqual(
      fresh.boxels.map((b) => [b.key, b.distanceLy, b.jumps, b.matchesPerJump]),
    );
    expect(ranked.scored).toBe(fresh.scored);
    // No wall-clock limit here (review 2026-12-11: it failed under a loaded gate, and proved nothing the equality does not).
  });

  it("counts the recorded systems once per index, wherever the ship is next (review R11)", async () => {
    const top = (await expeditionField({ from: SOL, radiusLy: 0, jumpRangeLy: 61, target: WR, galaxy: true, limit: 1 }, deps())).boxels[0]!;
    const points = Array.from({ length: 12 }, () => top.center);
    let passes = 0;
    const d = deps(points);
    const each = d.index!.forEachPointIn!.bind(d.index);
    (d.index as { forEachPointIn: typeof each }).forEachPointIn = (from, to, cb) => {
      if (from === 0) passes++;
      each(from, to, cb);
    };
    const first = await expeditionField({ from: SOL, radiusLy: 0, jumpRangeLy: 62, target: WR, galaxy: true, limit: 500 }, d);
    // A jump on: the field is scored again (another position), the index is not walked again.
    const moved = await expeditionField({ from: { x: 120, y: 0, z: 40 }, radiusLy: 0, jumpRangeLy: 62, target: WR, galaxy: true, limit: 500 }, d);
    expect(passes).toBe(1);
    expect(first.boxels.find((b) => b.key === top.key)!.recorded).toBe(12);
    expect(moved.boxels.find((b) => b.key === top.key)?.recorded ?? 12).toBe(12);
    expect(moved.from).toEqual({ x: 120, y: 0, z: 40 });
  });
});
