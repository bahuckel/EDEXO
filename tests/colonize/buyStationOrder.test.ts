/**
 * The order sellers of a material are listed in: nearest to the site first, a market the commander docked at before
 * the others at the same distance, then by name; a seller nobody has measured comes after every measured one.
 */
import { describe, expect, it } from "vitest";
import { orderHitsNearestFirst } from "../../src/shared/colonize/buyStationSort";
import type { MaterialBuyStationHit } from "../../src/shared/colonize/materialBuyIndexTypes";
import { galaxyDistancePairKey } from "../../src/shared/colonize/systemDistanceLy";

const hit = (systemName: string, stationName: string, extra: Partial<MaterialBuyStationHit> = {}): MaterialBuyStationHit => ({
  systemName,
  stationName,
  marketId: "",
  distanceLy: null,
  buyPrice: 100,
  supply: 1000,
  spanshCommodity: "Steel",
  dataSource: "spansh",
  foundAtIso: "2026-12-01T00:00:00Z",
  ...extra,
});

const SITE = "Synuefue KI-E b4-9";
const ly = {
  [galaxyDistancePairKey(SITE, "Near")]: 10,
  [galaxyDistancePairKey(SITE, "Far")]: 40,
  // Another site's distance says nothing about this one.
  [galaxyDistancePairKey("Other Site", "Unmeasured")]: 1,
};
const names = (hits: MaterialBuyStationHit[]) => hits.map((h) => h.stationName);

describe("the order of a material's sellers", () => {
  it("is nearest first, the site's own system before all, an unmeasured one last", () => {
    const hits = [hit("Unmeasured", "U"), hit("Far", "F"), hit(SITE.toUpperCase(), "Home"), hit("near", "N")];
    expect(names(orderHitsNearestFirst(SITE, hits, ly))).toEqual(["Home", "N", "F", "U"]);
  });

  it("goes by the measured distance, not by the one saved with the seller", () => {
    const hits = [hit("Far", "F", { distanceLy: 1 }), hit("Unmeasured", "U", { distanceLy: 2 }), hit("Near", "N", { distanceLy: 300 })];
    expect(names(orderHitsNearestFirst(SITE, hits, ly))).toEqual(["N", "F", "U"]);
  });

  it("puts a docked market first among equals, then goes by name", () => {
    const hits = [hit("Near", "C"), hit("Near", "B"), hit("Near", "D", { dataSource: "journal" }), hit("Near", "A", { dataSource: "inara" })];
    expect(names(orderHitsNearestFirst(SITE, hits, ly))).toEqual(["D", "A", "B", "C"]);
    const unknown = [hit("X", "B"), hit("Y", "A"), hit("Z", "C", { dataSource: "journal" })];
    expect(names(orderHitsNearestFirst(SITE, unknown))).toEqual(["C", "A", "B"]);
  });

  it("leaves the list it was given as it was", () => {
    const hits = [hit("Far", "F"), hit("Near", "N")];
    orderHitsNearestFirst(SITE, hits, ly);
    expect(names(hits)).toEqual(["F", "N"]);
  });
});
