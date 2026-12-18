import { describe, expect, it } from "vitest";
import { commodityName, duration, largestPad, limitsSummary, marketAge, sortRoutes, stationKind, traderQuery } from "../src/client/trader/traderFormat";
import { NO_LIMITS, type TradeRoute } from "../src/client/trader/traderTypes";

const st = (o: Partial<TradeRoute["from"]> = {}): TradeRoute["from"] => ({
  marketId: "1",
  name: "Port",
  system: "Sys",
  type: "Coriolis",
  carrier: false,
  pads: [2, 4, 1],
  distLs: 100,
  updated: "2026-12-18T00:00:00Z",
  youLy: 10,
  ...o,
});
const route = (o: Partial<TradeRoute>): TradeRoute => ({
  from: st(),
  to: st({ marketId: "2" }),
  ly: 10,
  out: { commodity: "gold", buy: 9000, sell: 10000, qty: 100, unitProfit: 1000, profit: 100_000 },
  profit: 100_000,
  jumps: null,
  seconds: null,
  perHour: null,
  ...o,
});

describe("trader words", () => {
  it("names goods as the game does", () => {
    expect(commodityName("thermalcoolingunits")).toBe("Thermal Cooling Units");
    expect(commodityName("onionheadc")).toBe("Onionhead Gamma Strain");
    expect(commodityName("somethingnew")).toBe("Somethingnew");
  });

  it("tells station kinds from the journal's symbols and Spansh's words", () => {
    expect(stationKind({ type: "CraterOutpost", carrier: false }).label).toBe("Surface outpost");
    expect(stationKind({ type: "Planetary Outpost", carrier: false })).toMatchObject({ label: "Surface outpost", surface: true });
    expect(stationKind({ type: "Orbis Starport", carrier: false }).label).toBe("Starport");
    expect(stationKind({ type: "Drake-Class Carrier", carrier: false })).toMatchObject({ label: "Fleet carrier", carrier: true });
    expect(stationKind({ type: "OnFootSettlement", carrier: false }).label).toBe("Settlement");
    expect(stationKind({ type: null, carrier: false }).label).toBe("Station");
  });

  it("says how old a market is and how far to trust it", () => {
    const now = Date.parse("2026-12-18T12:00:00Z");
    expect(marketAge("2026-12-18T11:30:00Z", now)).toEqual({ text: "30 min old", tone: "fresh" });
    expect(marketAge("2026-12-15T12:00:00Z", now)).toEqual({ text: "3 d old", tone: "ok" });
    expect(marketAge("2026-11-28T12:00:00Z", now)).toEqual({ text: "20 d old", tone: "old" });
    expect(marketAge("2024-12-18T12:00:00Z", now)).toEqual({ text: "2 years old", tone: "stale" });
    expect(largestPad([3, 0, 0])).toBe("S");
    expect(largestPad(null)).toBe("?");
    expect(duration(45)).toBe("45 s");
    expect(duration(3900)).toBe("1 h 05 min");
  });
});

describe("trader order and query", () => {
  it("orders by the chosen measure, profit breaking ties", () => {
    const a = route({ profit: 100, perHour: 50, ly: 30, from: st({ youLy: 5 }) });
    const b = route({ profit: 200, perHour: 10, ly: 10, from: st({ youLy: 50 }) });
    expect(sortRoutes([a, b], "profit")).toEqual([b, a]);
    expect(sortRoutes([a, b], "perHour")).toEqual([a, b]);
    expect(sortRoutes([a, b], "nearest")).toEqual([a, b]);
    expect(sortRoutes([a, b], "hop")).toEqual([b, a]);
    // no pace: per hour falls back to profit
    expect(sortRoutes([route({ profit: 1 }), route({ profit: 9 })], "perHour")[0]!.profit).toBe(9);
  });

  it("asks only for the limits set, and the point picked", () => {
    expect(traderQuery(NO_LIMITS, null)).toBe("");
    const q = traderQuery({ ...NO_LIMITS, hop: "30", maxAgeDays: " ", carriers: true, unusual: false, pad: "M" }, { x: 1, y: 2, z: 3 });
    expect(q).toBe("hop=30&pad=M&carriers=1&unusual=0&x=1&y=2&z=3");
    expect(limitsSummary({ ...NO_LIMITS, hop: "30", permit: false })).toEqual(["≤ 30 ly A to B", "no permit systems"]);
  });
});

describe("a run's day (review 2026-12-18)", () => {
  it("goes by calendar day, not 24-hour blocks", async () => {
    const { when } = await import("../src/client/trader/RunsView");
    const now = new Date(2026, 11, 18, 0, 30);
    expect(when(new Date(2026, 11, 18, 0, 5).toISOString(), now)).toMatch(/^today /);
    // 23:50 the evening before is 40 minutes ago: yesterday, not today
    expect(when(new Date(2026, 11, 17, 23, 50).toISOString(), now)).toMatch(/^yesterday /);
    // 36 hours ago is two days back: a date
    expect(when(new Date(2026, 11, 16, 12, 30).toISOString(), now)).not.toMatch(/^(today|yesterday) /);
  });
});
