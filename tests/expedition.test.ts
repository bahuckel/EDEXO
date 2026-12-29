/**
 * Expedition scoring (plan 2.3, 2026-10-11): boxels within a radius named as the game names them, the
 * expected first-footfall value of a boxel from a hand-built table, recorded systems taken off, position
 * rules with the boxel's half-diagonal as slack, candidate system names.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import {
  boxelCountWithin,
  boxelEV,
  boxelEVForSpecies,
  boxelKey,
  boxelKeyAt,
  boxelSpatialFactor,
  boxelsWithin,
  RecordedCounter,
  evPerJump,
  genusKey,
  genusValues,
  loadEvTable,
  loadSectorNames,
  type EvTable,
  type ExpeditionBoxel,
} from "../src/server/expedition.js";
import { loadSpatialCatalogue } from "../src/server/spatialCatalogue.js";

const root = path.resolve(__dirname, "..");
/** Synuefue KI-E b4-9, a system of the boxel at position 73226. */
const SYNUEFUE = { x: -2423, y: -88.84375, z: -981.90625 };

const table: EvTable = {
  builtAt: "test",
  genera: ["Bacterium", "Stratum", "Bark Mounds"],
  byMass: {
    d: { systems: 1e6, known: 400_000, bio: 20_000, bioBodies: 40_000, signals: 80_000, dss: 10_000, genera: [8_000, 2_000, 0], sysPerBoxel: 100 },
  },
  cells: {
    "Inner Orion Spur|d": {
      systems: 50_000, known: 10_000, bio: 1_000, bioBodies: 3_000, signals: 6_000, dss: 1_000, genera: [500, 500, 10],
      sysPerBoxel: 200, boxelsEstimated: 100,
    },
    "Tiny Region|d": { systems: 100, known: 50, bio: 5, bioBodies: 5, signals: 5, dss: 5, genera: [5, 0, 0], sysPerBoxel: 9, boxelsEstimated: 2 },
  },
};
const box = (over: Partial<ExpeditionBoxel> = {}): ExpeditionBoxel => ({
  code: "d", cell: [37, 31, 18], position: 0, name: "Synuefue AA-A d0", mixed: false, center: SYNUEFUE, cubeLy: 80, distanceLy: 0, ...over,
});

describe("expedition: the boxels around a point", () => {
  it("finds and names the boxel a known system is in, nearest first", () => {
    const names = loadSectorNames(root);
    const { boxels, skipped } = boxelsWithin(SYNUEFUE, 30, ["b"], names);
    expect(skipped).toEqual([]);
    expect(boxels[0]!.name).toBe("Synuefue KI-E b4");
    expect(boxels[0]!.position).toBe(73226);
    expect(boxels[0]!.distanceLy).toBeLessThan(20);
    for (let i = 1; i < boxels.length; i++) expect(boxels[i]!.distanceLy).toBeGreaterThanOrEqual(boxels[i - 1]!.distanceLy);
    // The point's own boxel key is the enumerated one's.
    expect(boxelKeyAt("b", SYNUEFUE)).toBe(boxelKey(boxels[0]!));
  });

  it("keeps the boxel the ship is in past the radius: an h hunt at 500 ly is never empty (owner 2026-12-05, §4g)", () => {
    const names = loadSectorNames(root);
    // Synuefue sits in the h boxel of its sector; its centre is hundreds of ly off.
    const { boxels } = boxelsWithin(SYNUEFUE, 100, ["h"], names);
    expect(boxels).toHaveLength(1);
    expect(boxels[0]!.here).toBe(true);
    expect(boxels[0]!.distanceLy).toBeGreaterThan(100);
    expect(boxels[0]!.name).toBe("Synuefue AA-A h");
    expect(boxelKeyAt("h", SYNUEFUE)).toBe(boxelKey(boxels[0]!));
    // Small boxels: only the one it is in carries the mark.
    const b = boxelsWithin(SYNUEFUE, 30, ["b"], names).boxels;
    expect(b.filter((x) => x.here).map((x) => x.name)).toEqual(["Synuefue KI-E b4"]);
  });

  it("skips a mass code that would enumerate too many boxels", () => {
    expect(boxelCountWithin("a", 500)).toBeGreaterThan(100_000);
    const { skipped, boxels } = boxelsWithin(SYNUEFUE, 500, ["a", "h"], null);
    expect(skipped).toEqual(["a"]);
    expect(boxels.every((b) => b.code === "h" && b.name === null)).toBe(true);
  });

  it("buckets recorded systems into the boxels near the field only", () => {
    const pts = [SYNUEFUE, { ...SYNUEFUE, x: SYNUEFUE.x + 1 }, { x: 9000, y: 0, z: 9000 }];
    const m = new RecordedCounter(SYNUEFUE, 50, ["b", "d"]);
    for (const p of pts) m.add(p.x, p.y, p.z, null);
    const own = boxelsWithin(SYNUEFUE, 80, ["b", "d"], null).boxels;
    const b = own.find((x) => x.code === "b" && boxelKey(x) === boxelKeyAt("b", SYNUEFUE))!;
    expect(m.countIn(b)).toBe(2);
    const d = own.find((x) => x.code === "d" && boxelKey(x) === boxelKeyAt("d", SYNUEFUE))!;
    expect(m.countIn(d)).toBe(2);
    // The far point counts nowhere near the field.
    expect(m.countIn({ code: "b", center: { x: 9000, y: 0, z: 9000 } })).toBe(0);
  });

  it("counts a system with a known mass code only in its own code's boxel", () => {
    // Synuefue KI-E b4-9 is a b system: it is no d system of the d boxel round it (2026-10-13: counting every
    // system in every code's cube made bubble boxels look 20 times as recorded as they are).
    const m = new RecordedCounter(SYNUEFUE, 50, ["b", "d"]);
    for (const code of ["b", "d", null] as const) m.add(SYNUEFUE.x, SYNUEFUE.y, SYNUEFUE.z, code);
    const own = boxelsWithin(SYNUEFUE, 80, ["b", "d"], null).boxels;
    expect(m.countIn(own.find((x) => x.code === "b" && boxelKey(x) === boxelKeyAt("b", SYNUEFUE))!)).toBe(2);
    expect(m.countIn(own.find((x) => x.code === "d" && boxelKey(x) === boxelKeyAt("d", SYNUEFUE))!)).toBe(2);
  });
});

describe("expedition: what a boxel is worth", () => {
  const genusValue = [1_000_000, 4_000_000, 20_000_000];
  it("scores systems x P(bio) x bodies x value per body x 5: P(bio) and bodies from the mass code, genera from the region", () => {
    const s = boxelEV(box(), { table, region: "Inner Orion Spur", genusValue });
    expect(s.regional).toBe(true);
    expect(s.systems).toBe(200);
    // The mass code's 20,000 of 400,000 (2.8: the region's own rate carries its upload coverage).
    expect(s.pBio).toBeCloseTo(0.05, 6);
    expect(s.bioBodiesPerSystem).toBe(2);
    // per DSS'd bio body, the region's genus mix: 0.5 x 1 M + 0.5 x 4 M + 0.01 x 20 M = 2.7 M
    expect(s.ev).toBeCloseTo(200 * 0.05 * 2 * 2_700_000 * 5, -2);
    expect(s.topGenera[0]!.genus).toBe("Stratum");
  });

  it("takes the boxel's own size where its known numbers tell it (plan §4h, every hunt since 2026-12-05)", () => {
    const own = boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, systems: 12 });
    expect(own.systems).toBe(12);
    expect(own.ev).toBeCloseTo(boxelEV(box(), { table, region: "Inner Orion Spur", genusValue }).ev * (12 / 200), -2);
    // None told: the region's.
    expect(boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, systems: null }).systems).toBe(200);
  });

  it("takes recorded systems off, and falls back to the mass code where the region is thin", () => {
    const full = boxelEV(box(), { table, region: "Inner Orion Spur", genusValue });
    const half = boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, recorded: 5 });
    expect(half.ev).toBeCloseTo(full.ev / 2, -2);
    expect(boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, recorded: 1e6 }).ev).toBe(0);
    const thin = boxelEV(box(), { table, region: "Tiny Region", genusValue });
    expect(thin.regional).toBe(false);
    expect(thin.systems).toBe(100);
    expect(thin.pBio).toBeCloseTo(0.05, 6);
  });

  it("reads P(bio) from the recently updated systems where the table has them", () => {
    const recent: EvTable = { ...table, byMass: { d: { ...table.byMass.d!, knownRecent: 100_000, bioRecent: 20_000 } } };
    expect(boxelEV(box(), { table: recent, region: "Inner Orion Spur", genusValue }).pBio).toBeCloseTo(0.2, 6);
  });

  it("takes the commander's own visited systems off the systems left, biology or not", () => {
    const full = boxelEV(box(), { table, region: "Inner Orion Spur", genusValue });
    const half = boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, visited: 100 });
    expect(half.remaining).toBe(100);
    expect(half.ev).toBeCloseTo(full.ev / 2, -2);
    expect(evPerJump(half, 98, 50).jumps).toBe(2 + 100);
  });

  it("takes off the systems flown since 2025 without biology, or his own visits, whichever is more", () => {
    const full = boxelEV(box(), { table, region: "Inner Orion Spur", genusValue });
    const barren = boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, barren: 100 });
    expect(barren.barren).toBe(100);
    expect(barren.remaining).toBe(100);
    expect(barren.ev).toBeCloseTo(full.ev / 2, -2);
    // His uploads are among Spansh's: 60 of his and 100 barren is 100 flown, not 160.
    expect(boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, barren: 100, visited: 60 }).remaining).toBe(100);
    expect(boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, barren: 40, visited: 150 }).remaining).toBe(50);
    expect(boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, barren: 0 }).ev).toBe(full.ev);
    expect(boxelEV(box(), { table, region: "Inner Orion Spur", genusValue, barren: 1e6 }).ev).toBe(0);
  });

  it("per jump: the jumps to reach it plus one per system in it", () => {
    // 100 ly at 50 ly is three jumps in the game, star to star (shared/jumpRange.ts).
    expect(evPerJump({ ev: 1000, systems: 9 }, 100, 50)).toEqual({ jumps: 12, evPerJump: 1000 / 12 });
  });

  it("values a genus by its species, weighted by how often each is logged", () => {
    const v = genusValues(
      ["Bark Mounds", "Stratum"],
      [
        { genus: "Bark Mounds", name: "Bark Mounds", price: 1_471_900 },
        { genus: "Stratum", name: "Stratum Tectonicas", price: 19_010_800 },
        { genus: "Stratum", name: "Stratum Paleas", price: 1_362_000 },
      ],
      (n) => (n === "Stratum Paleas" ? 3 : 1),
    );
    expect(v[0]).toBe(1_471_900);
    expect(v[1]).toBeCloseTo((19_010_800 + 3 * 1_362_000) / 4, 0);
    expect(genusKey("Amphora Plant")).toBe(genusKey("Amphora"));
    expect(genusKey("Brain Trees")).toBe(genusKey("Brain Tree"));
  });
});

describe("expedition: target species", () => {
  const cat = loadSpatialCatalogue(root);
  it("lights radialem only where its nebula rule can be met, with the boxel's half-diagonal as slack", () => {
    // Inside the Coalsack: passes. 175 ly from a nebula: a 20 ly b boxel cannot reach 150 ly, only the
    // 200 ly band at a tenth of the chance; an 80 ly d boxel (half-diagonal 69 ly) can.
    const center = { x: 645.625, y: -586.3125, z: -1172.0625 };
    expect(boxelSpatialFactor("electricae_electricae_radialem", box({ center: { x: 340, y: 10, z: 210 } }), cat)).toBeGreaterThan(0);
    expect(boxelSpatialFactor("electricae_electricae_radialem", box({ center, code: "b", cubeLy: 20 }), cat)).toBe(0.1);
    expect(boxelSpatialFactor("electricae_electricae_radialem", box({ center, cubeLy: 80 }), cat)).toBe(1);
    expect(boxelSpatialFactor("electricae_electricae_radialem", box({ center, cubeLy: 80 }), cat)).toBeGreaterThan(0);
    // No position rule: always.
    expect(boxelSpatialFactor("stratum_stratum_paleas", box({ code: "b", cubeLy: 20 }), cat)).toBeGreaterThan(0);
  });

  it("gives the planetary nebula rule the same slack (2026-10-14)", () => {
    // A planetary nebula alone in the catalogue, 130 ly off: a 40 ly boxel (half-diagonal 35 ly) can reach 110 ly,
    // a 20 ly one (17 ly) cannot.
    const pn = cat!.planetary!.find((p) => cat!.nebulae.every((n) => Math.hypot(n.x - p.x, n.y - p.y, n.z - p.z) > 1000))!;
    const only = { ...cat!, planetary: [pn], records: { radialem: [] } };
    const center = { x: pn.x + 130, y: pn.y, z: pn.z };
    expect(boxelSpatialFactor("electricae_electricae_radialem", box({ center, cubeLy: 40 }), only)).toBeGreaterThan(0);
    expect(boxelSpatialFactor("electricae_electricae_radialem", box({ center, code: "b", cubeLy: 20 }), only)).toBe(0);
  });

  it("keeps a gate's soft band at its factor, as the body matcher does (Brain Trees, 2026-11-02)", () => {
    const site = { n: "test site", x: 0, y: 0, z: 0 };
    const only = { ...cat!, guardian: [site], guardianSites: [site] };
    const at = (x: number) => boxelSpatialFactor("brain_tree_roseum", box({ center: { x, y: 0, z: 0 }, code: "b", cubeLy: 20 }), only);
    expect(at(500)).toBe(1);
    expect(at(850)).toBe(0.5);
    expect(at(1100)).toBe(0);
    expect(boxelSpatialFactor("brain_tree_roseum", box({ center: { x: 850, y: 0, z: 0 }, code: "b", cubeLy: 20 }), only)).toBeGreaterThan(0);
  });

  it("expects species bodies from the genus rate and its share in the genus", () => {
    const r = boxelEVForSpecies(box(), {
      table, region: "Inner Orion Spur", genus: "Stratum", speciesId: "stratum_stratum_paleas", shareInGenus: 0.25, catalogue: cat,
    });
    // 200 x 0.05 bio systems x 2 bodies x 0.5 Stratum x 0.25
    expect(r.bodies).toBeCloseTo(2.5, 6);
    const site = { n: "test site", x: 0, y: 0, z: 0 };
    const none = boxelEVForSpecies(box({ center: { x: 5000, y: 0, z: 0 } }), {
      table, region: "Inner Orion Spur", genus: "Brain Tree", speciesId: "brain_tree_roseum", shareInGenus: 1,
      catalogue: { ...cat!, guardian: [site], guardianSites: [site] },
    });
    expect(none).toEqual({ bodies: 0, passesGate: false });
  });

  it("sizes a species hunt's boxel by its looked-up numbers and leaves out the systems he has flown, as every hunt does", () => {
    const ctx = { table, region: "Inner Orion Spur", genus: "Stratum", speciesId: "stratum_stratum_paleas", shareInGenus: 0.25, catalogue: cat };
    expect(boxelEVForSpecies(box(), { ...ctx, systems: 40 }).bodies).toBeCloseTo(0.5, 6);
    expect(boxelEVForSpecies(box(), { ...ctx, visited: 100 }).bodies).toBeCloseTo(1.25, 6);
  });
});

describe("expedition: candidate systems", () => {
  it("loads the shipped table", () => {
    const t = loadEvTable(root);
    expect(Object.keys(t.byMass)).toHaveLength(8);
    const s = boxelEV(box(), { table: t, region: "Inner Orion Spur", genusValue: t.genera.map(() => 1_000_000) });
    expect(s.ev).toBeGreaterThan(0);
  });
});
