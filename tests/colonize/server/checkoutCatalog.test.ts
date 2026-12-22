import { describe, expect, it } from "vitest";
import type { Ly } from "../../../src/shared/colonize/systemDistanceLy";
import { buildCatalogFromStationMap, soldNeeds, type NeedRow } from "../../../src/server/colonize/checkoutCatalog";
import type { Unified } from "../../../src/server/colonize/checkoutStationMap";

/** A station selling commodities at a price. `distanceLy: null` is a seller nobody has measured yet. */
function station(key: string, distanceLy: Ly, sells: Record<string, number>, supply = 50_000): Unified {
  return {
    key,
    systemName: `${key} System`,
    stationName: `${key} Port`,
    distanceLy,
    marketId: key,
    market: Object.entries(sells).map(([commodity, price]) => ({ commodity, supply, buy_price: price })),
    provenSpansh: new Set(Object.keys(sells)),
    needBuckets: new Set(Object.keys(sells).map((c) => c.toLowerCase())),
    commoditySources: new Map(),
    isPlanetaryOrGround: false,
    stationType: "Coriolis Starport",
    bodyName: null,
    marketUpdatedAt: null,
  };
}

const byKey = (...stations: Unified[]) => new Map(stations.map((s) => [s.key, s]));
const steel = { id: "steel", label: "Steel", quantityTons: 100 };
const titanium = { id: "titanium", label: "Titanium", quantityTons: 100 };
const row = (need: typeof steel): NeedRow => ({ ...need, spansh: need.label });

describe("which materials are sold somewhere", () => {
  it("leaves out what no station sells, and takes a name already known over the station's", () => {
    const map = byKey(station("Known", 10, { Steel: 300 }));
    expect(soldNeeds([steel, titanium], map)).toEqual([row(steel)]);
    expect(soldNeeds([steel], map, new Map([["steel", "steel"]]))).toEqual([{ ...steel, spansh: "steel" }]);
  });
});

describe("the station catalogue", () => {
  it("lists each station that sells something, nearest first, the unmeasured ones last", () => {
    const map = byKey(
      station("Unknown", null, { Steel: 100 }),
      station("Far", 40, { Steel: 300, Titanium: 900 }),
      station("Near", 10, { Titanium: 800 }),
      station("Other", 1, { Gold: 9000 }),
    );
    const catalog = buildCatalogFromStationMap(map, [row(steel), row(titanium)], null);
    expect(catalog.map((e) => [e.stationName, e.commodities.map((c) => [c.id, c.buyPrice])])).toEqual([
      ["Near Port", [["titanium", 800]]],
      ["Far Port", [["steel", 300], ["titanium", 900]]],
      ["Unknown Port", [["steel", 100]]],
    ]);
  });

  it("keeps a material without a price only where the commander is docked", () => {
    const map = byKey(station("Sold out", 10, { Steel: 300 }, 0));
    expect(buildCatalogFromStationMap(map, [row(steel)], null)).toEqual([]);
    const docked = { systemName: "Sold out System", stationName: "Sold out Port" };
    expect(buildCatalogFromStationMap(map, [row(steel)], docked)[0]!.commodities).toEqual([
      { id: "steel", label: "Steel", spanshCommodity: "Steel", quantityNeeded: 100, buyPrice: null, supply: 100, dataSource: "journal" },
    ]);
  });
});
