/** What the matcher keeps per species and per count table (server/perSpecies.ts), and per body (matchSpeciesBands.ts). */
import { describe, expect, it, vi } from "vitest";
import { PerSpecies, tallyBy } from "../src/server/perSpecies.js";
import { exclusionValues, whileMatching } from "../src/server/matchSpeciesBands.js";
import { nearestPoint } from "../src/shared/spatialGates.js";
import type { PlanetScan, SpeciesEntry } from "../src/shared/types.js";

describe("a value per species", () => {
  const a = { id: "a" } as SpeciesEntry;
  it("is worked out once per entry and root, nothing found included, and again after a clear", () => {
    const work = vi.fn((root: string, e: SpeciesEntry) => (root === "none" ? null : `${root}/${e.id}`));
    const kept = new PerSpecies<string | null>();
    expect([kept.get("r", a, work), kept.get("r", a, work)]).toEqual(["r/a", "r/a"]);
    expect(work).toHaveBeenCalledTimes(1);
    expect([kept.get("none", a, work), kept.get("none", a, work)]).toEqual([null, null]);
    expect(work).toHaveBeenCalledTimes(2);
    expect(kept.get("r", { id: "a" } as SpeciesEntry, work)).toBe("r/a");
    expect(work).toHaveBeenCalledTimes(3);
    kept.clear();
    kept.get("none", a, work);
    expect(work).toHaveBeenCalledTimes(4);
  });
});

describe("a count table added up", () => {
  it("has each key's counts together, under its largest label, and leaves out what is no count", () => {
    const keyOf = vi.fn((l: string) => l.toLowerCase().replace(/^thin /, ""));
    const tally = tallyBy(keyOf);
    const counts = { "Thin Neon": 3, neon: 5, NEON: 5, Argon: 2, "": 4, none: 0, broken: NaN, minus: -1 };
    const got = tally(counts);
    expect(got.total).toBe(19);
    expect([...got.byKey]).toEqual([
      ["neon", { n: 13, label: "neon" }],
      ["argon", { n: 2, label: "Argon" }],
      ["", { n: 4, label: "" }],
    ]);
    const calls = keyOf.mock.calls.length;
    expect(tally(counts)).toBe(got);
    expect(keyOf.mock.calls.length).toBe(calls);
  });
});

describe("the body being matched", () => {
  const scan = { SurfaceTemperature: 200, MassEM: 0.1 } as PlanetScan;
  it("has its values worked out once for all species, and anew for any other body or afterwards", () => {
    whileMatching(scan, undefined, () => {
      const first = exclusionValues(scan, undefined);
      expect(first).toMatchObject({ temp: 200, mass: 0.1 });
      expect(exclusionValues(scan, undefined)).toBe(first);
      expect(exclusionValues({ ...scan, SurfaceTemperature: 300 } as PlanetScan, undefined).temp).toBe(300);
      whileMatching({ ...scan } as PlanetScan, undefined, () => expect(exclusionValues(scan, undefined)).not.toBe(first));
      expect(exclusionValues(scan, undefined)).toBe(first);
    });
    scan.SurfaceTemperature = 210;
    expect(exclusionValues(scan, undefined).temp).toBe(210);
    expect(() => whileMatching(scan, undefined, () => { throw new Error("x"); })).toThrow("x");
    expect(exclusionValues(scan, undefined)).not.toBe(exclusionValues(scan, undefined));
  });
});

describe("the nearest point", () => {
  it("is the nearest, with its distance; none without points", () => {
    const at = (name: string, x: number, y: number, z: number) => ({ name, x, y, z });
    expect(nearestPoint({ x: 0, y: 0, z: 0 }, [at("far", 30, 40, 0), at("near", 1, 2, 2), at("same", 2, 1, 2)] as never)).toMatchObject({ point: { name: "near" }, distanceLy: 3 });
    expect(nearestPoint({ x: 0, y: 0, z: 0 }, [])).toBeNull();
  });
});
