import { describe, expect, it } from "vitest";
import { legSeconds, paceFromEvents, supercruiseSeconds, type PaceEvent } from "../src/server/traderPace";
import { traderSearchOf, withPace, type TraderShip } from "../src/server/routes/traderRoutes";
import { tradeSearchQuery } from "../src/server/edexoApiReads";
import { shipPad } from "../src/shared/shipNames";

const T0 = Date.parse("2026-12-18T10:00:00Z");
const at = (s: number) => new Date(T0 + s * 1000).toISOString();

/** Docked at A (bought), 2 jumps to B (sold), 2 jumps back to A. */
function roundTrip(start: number, a = 1, b = 2): PaceEvent[] {
  return [
    { event: "Docked", timestamp: at(start), MarketID: a, StationName: "Alpha Port", StarSystem: "Alpha", DistFromStarLS: 100 },
    { event: "MarketBuy", timestamp: at(start + 60), MarketID: a },
    { event: "Undocked", timestamp: at(start + 120) },
    { event: "StartJump", timestamp: at(start + 160), JumpType: "Hyperspace" },
    { event: "FSDJump", timestamp: at(start + 180), JumpDist: 20 },
    { event: "StartJump", timestamp: at(start + 200), JumpType: "Hyperspace" },
    { event: "FSDJump", timestamp: at(start + 220), JumpDist: 18 },
    { event: "Docked", timestamp: at(start + 400), MarketID: b, StationName: "Beta Hub", StarSystem: "Beta", DistFromStarLS: 1000 },
    { event: "MarketSell", timestamp: at(start + 430), MarketID: b },
    { event: "Undocked", timestamp: at(start + 480) },
    { event: "StartJump", timestamp: at(start + 520), JumpType: "Hyperspace" },
    { event: "FSDJump", timestamp: at(start + 540), JumpDist: 20 },
    { event: "StartJump", timestamp: at(start + 560), JumpType: "Hyperspace" },
    { event: "FSDJump", timestamp: at(start + 580), JumpDist: 18 },
    { event: "Docked", timestamp: at(start + 700), MarketID: a, StationName: "Alpha Port", StarSystem: "Alpha", DistFromStarLS: 100 },
  ];
}

describe("trader pace", () => {
  it("is measured on a round trip A -> B -> A", () => {
    const p = paceFromEvents(roundTrip(0));
    expect(p).not.toBeNull();
    expect(p!.roundTrips).toBe(1);
    // (220 - 160) / 2 jumps = 30 s a jump, both legs
    expect(p!.secondsPerJump).toBe(30);
    expect(p!.longestJumpLy).toBe(20);
    expect(p!.last).toEqual({ from: "Alpha Port", to: "Beta Hub", minutes: 9.7 });
    // leg out: 280 s, 60 jumping, supercruise to 1,000 Ls taken out, the 80 s stay at B added
    const out = 280 - 60 - supercruiseSeconds(1000) + 80;
    const back = 220 - 60 - supercruiseSeconds(100) + 0;
    expect(p!.stopSeconds).toBe(Math.round((out + back) / 2));
  });

  it("needs the trade at both ends and the way back to A", () => {
    const noBuy = roundTrip(0).filter((e) => e.event !== "MarketBuy");
    expect(paceFromEvents(noBuy)).toBeNull();
    const noSell = roundTrip(0).filter((e) => e.event !== "MarketSell");
    expect(paceFromEvents(noSell)).toBeNull();
    const elsewhere = roundTrip(0).map((e, i, all) => (i === all.length - 1 ? { ...e, MarketID: 3 } : e));
    expect(paceFromEvents(elsewhere)).toBeNull();
  });

  it("drops a leg broken by a restart or a death", () => {
    const ev = roundTrip(0);
    ev.splice(4, 0, { event: "Died", timestamp: at(170) });
    expect(paceFromEvents(ev)).toBeNull();
  });

  it("averages the last round trips", () => {
    const ev = [...roundTrip(0), ...roundTrip(2000)];
    expect(paceFromEvents(ev)!.roundTrips).toBe(2);
  });

  it("times a leg at that pace", () => {
    const p = paceFromEvents(roundTrip(0))!;
    expect(legSeconds(null, 10, 100, 20)).toBeNull();
    expect(legSeconds(p, 50, 1000, null)).toBeNull(); // no range: jumps unknown
    expect(legSeconds(p, 0, 1000, null)).toBe(supercruiseSeconds(1000) + p.stopSeconds); // same system
    expect(legSeconds(p, 41, 1000, 20)).toBe(3 * 30 + supercruiseSeconds(1000) + p.stopSeconds);
    // Three full ranges to the light year take a fourth jump, star to star.
    expect(legSeconds(p, 60, 1000, 20)).toBe(4 * 30 + supercruiseSeconds(1000) + p.stopSeconds);
  });
});

const SHIP: TraderShip = { type: "python", typeName: "Python", name: null, cargoT: 280, pad: "M", ladenRangeLy: 20 };

describe("trader search", () => {
  it("takes the ship's hold and pad unless overridden, empty limits as none", () => {
    const r = traderSearchOf({ hop: "", r: "40", maxAgeDays: "7" }, SHIP, { x: 1, y: 2, z: 3 });
    expect("search" in r && r.search).toMatchObject({ x: 1, y: 2, z: 3, cargo: 280, pad: "M", hop: null, r: 40, maxAgeDays: 7, round: true });
    const o = traderSearchOf({ cargo: "100", pad: "l", prohibited: "0" }, SHIP, { x: 0, y: 0, z: 0 });
    expect("search" in o && o.search).toMatchObject({ cargo: 100, pad: "L", prohibited: false, permit: true });
    expect(traderSearchOf({}, SHIP, null)).toEqual({ error: expect.stringMatching(/position/) });
    expect(traderSearchOf({}, { ...SHIP, cargoT: null }, { x: 0, y: 0, z: 0 })).toEqual({ error: expect.stringMatching(/hold/) });
    expect(traderSearchOf({}, { ...SHIP, cargoT: 0 }, { x: 0, y: 0, z: 0 })).toEqual({ error: expect.stringMatching(/Python carries no cargo racks/) });
  });

  it("asks EDEXO-API with only the limits that are set", () => {
    const q = tradeSearchQuery({ x: 1, y: 2, z: 3, cargo: 280, pad: "M", hop: null, r: 40, prohibited: false, round: true });
    expect(q).toBe("x=1&y=2&z=3&cargo=280&pad=M&r=40&prohibited=0&round=1");
  });

  it("adds the time and profit per hour at his pace", () => {
    const pace = paceFromEvents(roundTrip(0))!;
    const route = { from: { distLs: 100 }, to: { distLs: 1000 }, ly: 41, profit: 1_000_000 };
    const a = withPace({ routes: [route], round: [route] }, pace, 20) as { routes: Array<{ seconds: number; perHour: number }>; round: Array<{ seconds: number }> };
    const one = 3 * 30 + supercruiseSeconds(1000) + pace.stopSeconds;
    expect(a.routes[0]!.seconds).toBe(Math.round(one));
    expect(a.routes[0]!.perHour).toBe(Math.round((1_000_000 * 3600) / one));
    expect(a.round[0]!.seconds).toBe(Math.round(one + 3 * 30 + supercruiseSeconds(100) + pace.stopSeconds));
    const none = withPace({ routes: [route] }, null, 20) as { routes: Array<{ seconds: unknown; perHour: unknown }> };
    expect(none.routes[0]).toMatchObject({ seconds: null, perHour: null });
  });

  it("knows each ship's pad, an unknown one as large", () => {
    expect(shipPad("cutter")).toBe("L");
    expect(shipPad("Python")).toBe("M");
    expect(shipPad("adder")).toBe("S");
    expect(shipPad("brand_new_ship")).toBe("L");
    expect(shipPad(null)).toBe("L");
  });
});

describe("trader ship from the journal", () => {
  it("takes the newest Loadout when EDEXO's state has no ship yet", async () => {
    const { lastLoadoutOf } = await import("../src/server/traderPace");
    const { traderShip } = await import("../src/server/routes/traderRoutes");
    const ev: PaceEvent[] = [
      { event: "Loadout", timestamp: at(0), Ship: "Python", ShipName: "Old", CargoCapacity: 200 },
      ...roundTrip(10),
      { event: "Loadout", timestamp: at(900), Ship: "Type9", ShipName: " Hauler ", CargoCapacity: 720 },
    ];
    const l = lastLoadoutOf(ev);
    expect(l).toEqual({ ship: "type9", name: "Hauler", cargoT: 720 });
    // a Loadout in the middle of a trip breaks nothing
    expect(paceFromEvents(ev)!.roundTrips).toBe(1);
    const s = traderShip(undefined, l);
    expect(s).toMatchObject({ type: "type9", typeName: "Type-9 Heavy", cargoT: 720, pad: "L" });
  });
});

describe("trader runs", () => {
  it("lists each run bought at A and sold at B with what it made", async () => {
    const { tradeRunsFromEvents } = await import("../src/server/traderPace");
    const ev = roundTrip(0).map((e) =>
      e.event === "MarketSell" ? { ...e, Type: "gold", Count: 100, soldAt: 10_000, AvgPricePaid: 9_000 } : e,
    );
    const runs = tradeRunsFromEvents(ev);
    // the way back sold nothing at A: only the run out counts
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      from: { station: "Alpha Port", system: "Alpha" },
      to: { station: "Beta Hub", system: "Beta" },
      profit: 100_000,
      jumps: 2,
      ly: 38,
      goods: [{ name: "gold", tons: 100 }],
      minutes: 4.7,
      // A -> B -> A was flown: the run out is part of the round trip the pace is measured on
      round: true,
    });
    expect(runs[0]!.perHour).toBe(Math.round((100_000 * 3600) / 280));
  });
});

describe("trader journal (review 2026-12-18)", () => {
  it("counts a session that starts docked at A (Location, no Docked event)", () => {
    const ev = roundTrip(0);
    ev[0] = { event: "Location", timestamp: at(0), Docked: true, MarketID: 1, StationName: "Alpha Port", StarSystem: "Alpha", DistFromStarLS: 100 };
    expect(paceFromEvents([{ event: "LoadGame", timestamp: at(-5) }, ...ev])?.roundTrips).toBe(1);
  });

  it("does not let a break set the stop, and counts A -> B -> A -> B -> A as two loops", () => {
    const one = roundTrip(0);
    const p1 = paceFromEvents(one)!;
    // the second loop starts from the first one's final dock at A after an hour's break
    const two = [...one, ...roundTrip(700 + 3600).slice(1)];
    const p2 = paceFromEvents(two)!;
    expect(p2.roundTrips).toBe(2);
    // the hour docked at A is no stop: the median stays the first loop's
    expect(p2.stopSeconds).toBeLessThan(p1.stopSeconds + 60);
  });

  it("counts only the goods bought at A in a run's profit", async () => {
    const { tradeRunsFromEvents } = await import("../src/server/traderPace");
    const ev = roundTrip(0).map((e) =>
      e.event === "MarketBuy"
        ? { ...e, Type: "gold", Count: 1 }
        : e.event === "MarketSell"
          ? { ...e, Type: "platinum", Count: 100, soldAt: 200_000, AvgPricePaid: 0 }
          : e,
    );
    // he sold mined platinum at B, not the gold: no trade run
    expect(tradeRunsFromEvents(ev)).toHaveLength(0);
    const both = [...ev];
    both.splice(9, 0, { event: "MarketSell", timestamp: at(431), MarketID: 2, Type: "gold", Count: 1, soldAt: 10_000, AvgPricePaid: 9_000 });
    expect(tradeRunsFromEvents(both)[0]).toMatchObject({ profit: 1_000, goods: [{ name: "gold", tons: 1 }] });
  });

  it("breaks a leg flown in another ship (a swap at B)", () => {
    const ev = roundTrip(0);
    ev.unshift({ event: "Loadout", timestamp: at(-1), ShipID: 7 });
    // after selling at B he swaps to ship 9 and flies back
    ev.splice(10, 0, { event: "Loadout", timestamp: at(450), ShipID: 9 });
    expect(paceFromEvents(ev)).toBeNull();
  });
});

describe("the search's limits (review 2026-12-18)", () => {
  const ship = { typeName: "Type-9", cargoT: 720, pad: "L" } as unknown as TraderShip;
  const at = { x: 0, y: 0, z: 0 };
  it("says a limit out of range instead of dropping it", () => {
    expect(traderSearchOf({ cargo: "7200" }, ship, at)).toEqual({ error: "The hold must be 1 to 2,000 t." });
    expect(traderSearchOf({ hop: "0" }, ship, at)).toEqual({ error: "The distance A to B must be at least 0.1 ly." });
    expect(traderSearchOf({ maxAgeDays: "x" }, ship, at)).toHaveProperty("error");
  });
  it("leaves an empty field unset", () => {
    const r = traderSearchOf({ cargo: "", hop: " " }, ship, at);
    expect(r).toHaveProperty("search");
    if ("search" in r) expect(r.search).toMatchObject({ cargo: 720, hop: null });
  });
});
