/**
 * Commodity names with their spaces (owner 2026-12-05: "some commodities are missing a 'space' in the name ...
 * insulatingmembrane must be Insulating Membrane, Liquidoxygen - Liquid Oxygen"): the journal's codes run the words
 * together, so a label without a space is read from the commodity table.
 */
import { describe, expect, it } from "vitest";
import { commodityDisplayLabel } from "../src/shared/colonize/commodityKey.js";
import { applyJournalMarketBuyLine, migrateJournalShopRecord, type JournalShopRecord } from "../src/shared/colonize/journalShopHistory.js";

describe("commodity names on screen", () => {
  it("puts the spaces back on a journal code", () => {
    expect(commodityDisplayLabel("insulatingmembrane")).toBe("Insulating Membrane");
    expect(commodityDisplayLabel("Liquidoxygen")).toBe("Liquid Oxygen");
    expect(commodityDisplayLabel("$insulatingmembrane_name;")).toBe("Insulating Membrane");
    expect(commodityDisplayLabel("cmmcomposite")).toBe("CMM Composite");
  });

  it("keeps one-word names, names with spaces and localised names", () => {
    expect(commodityDisplayLabel("steel")).toBe("Steel");
    expect(commodityDisplayLabel("Insulating Membrane")).toBe("Insulating Membrane");
    expect(commodityDisplayLabel("Membrane isolante")).toBe("Membrane isolante");
  });

  it("a MarketBuy line and a saved record show the name with its spaces", () => {
    const shops = new Map<string, JournalShopRecord>();
    applyJournalMarketBuyLine(
      shops,
      { event: "MarketBuy", MarketID: 3700000001, Type: "liquidoxygen", Count: 10, BuyPrice: 500, timestamp: "2026-12-05T10:00:00Z" },
      { stationName: "Test Port", starSystem: "Test", stationType: "Coriolis" },
    );
    expect([...shops.values()][0]!.purchases[0]!.label).toBe("Liquid Oxygen");
    const saved = migrateJournalShopRecord({
      marketId: "3700000002",
      stationName: "Old Port",
      starSystem: "Test",
      visitedAt: "2026-11-01T00:00:00Z",
      purchases: [{ commodityId: "insulatingmembrane", label: "Insulatingmembrane", count: 4, buyPrice: 900, boughtAt: "2026-11-01T00:00:00Z" }],
      marketItems: [{ commodityId: "liquidoxygen", label: "Liquidoxygen", supply: 100, buyPrice: 500 }],
    })!;
    expect(saved.purchases[0]!.label).toBe("Insulating Membrane");
    expect(saved.marketItems![0]!.label).toBe("Liquid Oxygen");
  });
});
