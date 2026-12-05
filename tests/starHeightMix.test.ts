/**
 * A boxel's height and its main stars in the hunt (owner 2026-12-01, docs/plan-01122026-queue.md item 4: "hunt by
 * predicted stars"; src/shared/starHeightMix.ts): from 1,024 ly off the plane a boxel's heavy stars are dead by now,
 * so a neutron star, white dwarf or black hole hunt ranks such boxels up and the living types down.
 */
import { describe, expect, it } from "vitest";
import path from "node:path";
import { starHeightFactor, starKeyOfName } from "../src/shared/starHeightMix.js";
import { expeditionField, type ExpeditionDeps } from "../src/server/expeditionService.js";
import { loadPriceList } from "../src/server/priceList.js";
import { loadRegionMap } from "../src/server/regionMapData.js";
import { buildEncyclopediaPayload, getCachedSpeciesDatabase } from "../src/server/snapshot.js";
import type { BioIndex } from "../src/server/bioIndex.js";

describe("the height factor", () => {
  it("names the Stars filter's types by key, a family by its key", () => {
    expect(["Neutron Star", "Black Hole", "Supermassive Black Hole", "White Dwarf", "White Dwarf (DA) Star", "Wolf-Rayet O Star"].map(starKeyOfName)).toEqual(["N", "H", "H", "D", "D", "W"]);
    expect(["A (Blue-White) Star", "A (Blue-White super giant) Star", "Herbig Ae/Be Star", "T Tauri Star", "CN Star", "L (Brown dwarf) Star"].map(starKeyOfName)).toEqual(["A", "giant", "AeBe", "TTS", "giant", "L"]);
    expect(starKeyOfName("Barycentre")).toBeNull();
  });

  it("raises the dead types out of the plane and lowers the living ones, from a low corner 1,000 ly out", () => {
    // Mass code d: neutron stars 7.0 % in the disc, 41.7 % out there (Spansh).
    expect(starHeightFactor("d", 10, "Neutron Star")).toBe(0.54);
    expect(starHeightFactor("d", -1025, "Neutron Star")).toBe(3.17);
    expect(starHeightFactor("d", 1015, "Neutron Star")).toBe(0.54);
    expect(starHeightFactor("d", 1100, "F (White) Star")).toBe(0.51);
    expect(starHeightFactor("d", 10, "White Dwarf")).toBe(0);
    expect(starHeightFactor("f", 1500, "Black Hole")).toBe(1.45);
    // The low corner, not the centre (plan-1.4.5 §5a, 2026-12-04): an f boxel from 935 ly (centred 1,095) is a disc one,
    // the h boxels from -1,305 (centred -665) wide ones, those from -25 (centred 615) the disc.
    expect(starHeightFactor("f", 1095, "Black Hole")).toBe(0.32);
    expect(starHeightFactor("h", -665, "Wolf-Rayet")).toBe(0.75);
    expect(starHeightFactor("h", 615, "Wolf-Rayet")).toBe(1.64);
    expect(starHeightFactor("h", 615, "Black Hole")).toBe(0.05);
    expect(starHeightFactor("h", 1895, "Wolf-Rayet")).toBe(0.75);
    // Nothing to split: 1.
    expect(starHeightFactor("d", 1500, "Barycentre")).toBe(1);
    expect(starHeightFactor("a", 10, "Neutron Star")).toBe(1);
  });
});

describe("a neutron star hunt across the edge", () => {
  it("expects more per system in the d boxels out of the plane than in those under it", async () => {
    buildEncyclopediaPayload();
    const root = path.resolve(__dirname, "..");
    const deps: ExpeditionDeps = {
      root,
      index: { systemCount: 0, forEachPoint: () => undefined, forEachPointIn: () => undefined } as unknown as BioIndex,
      prices: loadPriceList(root),
      species: getCachedSpeciesDatabase().species,
      regionMap: loadRegionMap(root),
      catalogue: null,
    };
    // A sphere straddling the edge 1,024 ly above the plane, well away from Sol.
    const f = await expeditionField(
      { from: { x: 2000, y: 1024, z: 8000 }, radiusLy: 150, jumpRangeLy: 60, codes: ["d"], target: { kind: "star", star: "Neutron Star" }, limit: 5000 },
      deps,
    );
    const per = (wide: boolean) => {
      const bs = f.boxels.filter((b) => (Math.abs(b.center.y) >= 1024) === wide && b.matches != null && b.systems > 0);
      return bs.reduce((t, b) => t + b.matches! / b.systems, 0) / bs.length;
    };
    expect(per(true)).toBeGreaterThan(4 * per(false));
  });
});
