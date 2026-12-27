/**
 * The Statistics screen's rows cut into windows, days and quarters of an hour, and the arithmetic behind
 * credits-per-hour.
 *
 * The rate is the part worth defending. Its denominator is play time, which the journal states only
 * as session spans, and a rate divided by almost no hours is a number that looks real and is not.
 */
import { describe, expect, it } from "vitest";
import {
  bucketEdges,
  bucketStatistics,
  playedHoursInWindow,
  playStreaks,
  sliceStatistics,
  STATS_WINDOWS,
  windowStartMs,
  type StatsWindowKey,
} from "../src/shared/statisticsWindows.js";
import { statisticsOf } from "../src/server/statistics.js";
import { applyScanLine, type JournalScan } from "../src/server/statisticsScan.js";

const NOW = Date.parse("2026-09-20T12:00:00Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

function scanOf(
  lines: Record<string, unknown>[],
  sessions: { from: string; to: string }[] = [],
): JournalScan {
  const scan: JournalScan = {
    income: [],
    quarters: {},
    species: [],
    bioSold: [],
    steps: [],
    unwalked: [],
    walkedOn: [],
    bioSales: [],
    balances: [],
    sessions,
    carrierBreaks: [],
    carrierIdentities: {},
    ranks: [],
    filesRead: 1,
    linesRead: lines.length,
  };
  for (const l of lines) applyScanLine(scan, l);
  return scan;
}

const slice = (scan: JournalScan, key: StatsWindowKey) =>
  sliceStatistics(statisticsOf(scan, undefined, "all", NOW), windowStartMs(key, NOW), NOW);

describe("windows", () => {
  it("offers the six the owner asked for", () => {
    expect(STATS_WINDOWS.map((w) => w.key)).toEqual(["24h", "7d", "30d", "90d", "365d", "all"]);
    expect(windowStartMs("all", NOW)).toBeNull();
  });

  it("keeps only what falls inside", () => {
    const scan = scanOf([
      { timestamp: ago(2), event: "MarketSell", TotalSale: 100 },
      { timestamp: ago(48), event: "MarketSell", TotalSale: 900 },
    ]);
    expect(slice(scan, "24h").totalCredits).toBe(100);
    expect(slice(scan, "7d").totalCredits).toBe(1000);
    expect(slice(scan, "all").totalCredits).toBe(1000);
  });

  it("ignores an event dated in the future", () => {
    // A clock skew on one machine must not put credits in a window before they were earned.
    const scan = scanOf([
      { timestamp: new Date(NOW + 3_600_000).toISOString(), event: "MarketSell", TotalSale: 5 },
    ]);
    expect(slice(scan, "all").totalCredits).toBe(0);
  });
});

describe("every category is on the chart, earned or not", () => {
  it("returns a row for each heading even when it is empty", () => {
    /*
      A quiet window must still list Combat bonds at zero. Dropping the row reads as the panel
      forgetting the category, and the log axis already draws a zero flat on the baseline for exactly
      this case.
    */
    const s = slice(
      scanOf([{ timestamp: ago(1), event: "MarketSell", TotalSale: 10 }]),
      "24h",
    );
    const names = s.income.map((c) => c.category);
    for (const c of ["exobiology", "exploration", "trading", "missions", "combatBonds", "bounties"]) {
      expect(names).toContain(c);
    }
    expect(s.income.find((c) => c.category === "combatBonds")!.credits).toBe(0);
  });

  it("orders them largest first", () => {
    const s = slice(
      scanOf([
        { timestamp: ago(1), event: "MissionCompleted", Reward: 50 },
        { timestamp: ago(1), event: "MarketSell", TotalSale: 500 },
      ]),
      "all",
    );
    expect(s.income[0]!.category).toBe("trading");
  });

  it("does not count a purchase as an earning event", () => {
    // Trading nets to 400 from one sale; the MarketBuy is a cost line, not a second transaction.
    const s = slice(
      scanOf([
        { timestamp: ago(1), event: "MarketSell", TotalSale: 500 },
        { timestamp: ago(1), event: "MarketBuy", TotalCost: 100 },
      ]),
      "all",
    );
    const trading = s.income.find((c) => c.category === "trading")!;
    expect(trading.credits).toBe(400);
    expect(trading.events).toBe(1);
  });
});

describe("played hours, the denominator", () => {
  it("clips a session to the window instead of counting it whole", () => {
    /*
      A five-hour session that began thirty hours ago contributes only its last part to "24 hours".
      Counting it whole inflates the denominator and quietly deflates the rate.
    */
    const h = (from: number, to: number): [number, number] => [NOW - from * 3_600_000, NOW - to * 3_600_000];
    const sessions = [h(30, 25)];
    expect(playedHoursInWindow(sessions, NOW - 24 * 3_600_000, NOW)).toBe(0);
    const straddling = [h(26, 22)];
    expect(playedHoursInWindow(straddling, NOW - 24 * 3_600_000, NOW)).toBeCloseTo(2, 6);
  });

  it("never counts past now", () => {
    expect(playedHoursInWindow([[NOW - 3_600_000, NOW + 5 * 3_600_000]], null, NOW)).toBeCloseTo(1, 6);
  });

  it("ignores a span that runs backwards or will not parse", () => {
    const d = statisticsOf(scanOf([], [{ from: ago(1), to: ago(3) }, { from: "nonsense", to: "also" }]), undefined, "all", NOW);
    expect(d.sessions).toEqual([]);
  });
});

describe("credits per hour", () => {
  it("divides the window's income by the window's play time", () => {
    const s = slice(
      scanOf(
        [{ timestamp: ago(1), event: "MarketSell", TotalSale: 1_000_000 }],
        [{ from: ago(2), to: ago(0) }],
      ),
      "24h",
    );
    expect(s.playedHours).toBeCloseTo(2, 6);
    expect(s.creditsPerHour).toBeCloseTo(500_000, 6);
  });

  it("is null rather than a huge number when almost nothing was played", () => {
    /*
      THE ONE THAT MATTERS HERE. Dividing by a minute of play produces a rate in the billions that
      looks like a real figure. "No answer" is the honest output, and the panel shows a dash.
    */
    const s = slice(
      scanOf(
        [{ timestamp: ago(1), event: "MarketSell", TotalSale: 1_000_000 }],
        [{ from: ago(1), to: ago(0.99) }],
      ),
      "24h",
    );
    expect(s.creditsPerHour).toBeNull();
  });

  it("is null when there was no session at all", () => {
    const s = slice(
      scanOf([{ timestamp: ago(1), event: "MarketSell", TotalSale: 10 }]),
      "24h",
    );
    expect(s.creditsPerHour).toBeNull();
  });
});

describe("activity", () => {
  const planet = (hours: number, body: number, more: Record<string, unknown> = {}) => ({
    timestamp: ago(hours),
    event: "Scan",
    SystemAddress: 1,
    BodyID: body,
    PlanetClass: "Icy body",
    ...more,
  });

  it("counts inside the window", () => {
    const scan = scanOf([planet(1, 1), { timestamp: ago(1), event: "FSDJump", JumpDist: 40.5 }, planet(24 * 40, 2)]);
    expect(slice(scan, "24h").counts).toMatchObject({ bodies: 1, jumps: 1, ly: 40.5 });
    expect(slice(scan, "all").counts.bodies).toBe(2);
  });

  it("counts a body once however often the game writes its scan, and no belt cluster", () => {
    const scan = scanOf([
      planet(2, 1, { WasDiscovered: false }),
      planet(1, 1, { WasDiscovered: false }),
      { timestamp: ago(1), event: "Scan", SystemAddress: 1, BodyID: 3, BodyName: "Somewhere A Belt Cluster 1" },
      { timestamp: ago(1), event: "Scan", SystemAddress: 1, BodyID: 0, StarType: "K" },
    ]);
    const s = slice(scan, "all");
    expect(s.counts).toMatchObject({ bodies: 2, firsts: 1 });
    expect(s.worlds).toEqual(
      expect.arrayContaining([
        { name: "Icy body", star: false, n: 1 },
        { name: "K", star: true, n: 1 },
      ]),
    );
  });

  it("counts a plant when its third sample finishes it, with its name", () => {
    const plant = (ScanType: string) => ({
      timestamp: ago(1),
      event: "ScanOrganic",
      ScanType,
      Species: "$Codex_Ent_Fonticulus_05_Name;",
      Species_Localised: "Fonticulua Fluctus",
    });
    const s = slice(scanOf([plant("Log"), plant("Sample"), plant("Sample"), plant("Analyse")]), "all");
    expect(s.counts.exobio).toBe(1);
    expect(s.species).toEqual([{ name: "Fonticulua Fluctus", genus: "Fonticulua", credits: null, n: 1, firsts: 0 }]);
  });

  it("counts a first footfall once, on the first step onto a body nobody had walked on", () => {
    const step = (hours: number, BodyID: number) => ({ timestamp: ago(hours), event: "Disembark", OnPlanet: true, SystemAddress: 1, BodyID });
    const scan = scanOf([
      planet(5, 1, { WasFootfalled: false }),
      planet(5, 2, { WasFootfalled: true }),
      step(4, 1),
      step(3, 1),
      step(2, 2),
    ]);
    expect(slice(scan, "all").counts.footfalls).toBe(1);
  });

  it("goes by the newest scan before the step, not by the first one", () => {
    const step = (BodyID: number) => ({ timestamp: ago(4), event: "Disembark", OnPlanet: true, SystemAddress: 1, BodyID });
    const scan = scanOf([
      planet(6, 1, {}),
      planet(5, 1, { WasFootfalled: false }),
      planet(6, 2, { WasFootfalled: false }),
      planet(5, 2, { WasFootfalled: true }),
      step(1),
      step(2),
    ]);
    expect(slice(scan, "all").counts).toMatchObject({ bodies: 2, footfalls: 1 });
  });

  it("splits what exobiology paid into its value and the first-footfall bonus", () => {
    const s = slice(
      scanOf([{ timestamp: ago(1), event: "SellOrganicData", BioData: [{ Value: 100, Bonus: 400 }, { Value: 50, Bonus: 0 }] }]),
      "all",
    );
    expect([s.bioBase, s.bioBonus]).toEqual([150, 400]);
  });
});

describe("a trading loss", () => {
  it("is shown as a loss, and does not lower what the other sources earned", () => {
    const s = slice(
      scanOf([
        { timestamp: ago(1), event: "MarketBuy", TotalCost: 900 },
        { timestamp: ago(1), event: "MissionCompleted", Reward: 100 },
      ]),
      "24h",
    );
    expect(s.income.find((c) => c.category === "trading")!.credits).toBe(-900);
    expect(s.totalCredits).toBe(100);
  });
});

describe("days and quarters of an hour", () => {
  const day = new Date(2026, 8, 14);
  const at = (h: number, m: number) => new Date(2026, 8, 14, h, m).toISOString();
  const jump = (h: number, m: number) => ({ timestamp: at(h, m), event: "FSDJump", JumpDist: 10 });

  it("puts each event in the PC's own quarter of the day", () => {
    const d = statisticsOf(scanOf([jump(0, 5), jump(13, 44), jump(13, 45), jump(23, 59)]), undefined, "all", NOW);
    const edges = Array.from({ length: 97 }, (_, i) => day.getTime() + i * 900_000);
    const b = bucketStatistics(d, edges);
    expect(b).toHaveLength(96);
    expect(b.flatMap((q, i) => (q.jumps ? [[i, q.jumps]] : []))).toEqual([
      [0, 1],
      [13 * 4 + 2, 1],
      [13 * 4 + 3, 1],
      [95, 1],
    ]);
  });

  it("spreads a session over the buckets it covers", () => {
    const d = statisticsOf(scanOf([], [{ from: at(22, 0), to: new Date(2026, 8, 15, 1, 0).toISOString() }]), undefined, "all", NOW);
    const b = bucketStatistics(d, bucketEdges(day.getTime(), new Date(2026, 8, 16).getTime(), "day"));
    expect(b.map((x) => x.hours)).toEqual([2, 1]);
  });

  it("starts weeks on Monday and months on the 1st", () => {
    const edges = (unit: "week" | "month") =>
      bucketEdges(new Date(2026, 8, 16, 12).getTime(), new Date(2026, 9, 2).getTime(), unit).map((t) => {
        const x = new Date(t);
        return `${x.getMonth() + 1}/${x.getDate()}`;
      });
    expect(edges("week")).toEqual(["9/14", "9/21", "9/28", "10/5"]);
    expect(edges("month")).toEqual(["9/1", "10/1", "11/1"]);
  });

  it("gives every bucket what the window's own total says", () => {
    const d = statisticsOf(scanOf([jump(1, 0), jump(2, 0), { timestamp: at(3, 0), event: "MarketSell", TotalSale: 70 }]), undefined, "all", NOW);
    const b = bucketStatistics(d, bucketEdges(day.getTime(), day.getTime() + 86_400_000, "hour"));
    expect(b.reduce((s, x) => s + x.jumps, 0)).toBe(2);
    expect(b.reduce((s, x) => s + x.credits, 0)).toBe(70);
  });
});

describe("what the upkeep estimate needs the scan to record", () => {
  /*
    The estimator measures the weekly charge from the gap between two balance readings, which is only
    honest when nothing else touched the account in between. It is handed those moments by the scan,
    and nothing else in the suite exercises that wiring — remove either push and every unit test of
    `estimateCarrierUpkeep` still passes, because they supply the breaks themselves.
  */
  it("marks a bank transfer, because it moves the balance for a reason that is not upkeep", () => {
    const scan = scanOf([
      {
        timestamp: ago(1),
        event: "CarrierBankTransfer",
        CarrierID: 3700000256,
        CarrierBalance: 500,
        PlayerBalance: 900,
        Deposit: 100,
      },
    ]);
    expect(scan.carrierBreaks).toEqual([{ at: ago(1), kind: "transfer", carrierId: 3700000256 }]);
  });

  it("marks a service change, because it changes what the weekly charge is", () => {
    const scan = scanOf([
      {
        timestamp: ago(2),
        event: "CarrierCrewServices",
        CarrierID: 3700000256,
        CrewRole: "Rearm",
        Operation: "Pause",
      },
    ]);
    expect(scan.carrierBreaks).toEqual([{ at: ago(2), kind: "service", carrierId: 3700000256 }]);
  });

  it("does not mark an ordinary carrier reading", () => {
    // CarrierStats is the measurement, not a disturbance to it.
    const scan = scanOf([
      {
        timestamp: ago(3),
        event: "CarrierStats",
        Finance: { CarrierBalance: 1, ReserveBalance: 2, AvailableBalance: -1 },
      },
    ]);
    expect(scan.carrierBreaks).toEqual([]);
  });
});

describe("two carriers", () => {
  it("keeps their accounts apart, because a commander can own a fleet and a squadron carrier", () => {
    /*
      THE ONE THAT MATTERS HERE. Pooled into one series, consecutive readings of *different* accounts
      look like one account falling by the difference between them, and `estimateCarrierUpkeep`
      reports a confident weekly charge that describes neither carrier.
    */
    const scan = scanOf([
      {
        timestamp: ago(48),
        event: "CarrierStats",
        CarrierID: 1,
        Name: "FIRST",
        CarrierType: "FleetCarrier",
        Finance: { CarrierBalance: 900_000_000, ReserveBalance: 0, AvailableBalance: 900_000_000 },
      },
      {
        timestamp: ago(47),
        event: "CarrierStats",
        CarrierID: 2,
        Name: "SECOND",
        CarrierType: "SquadronCarrier",
        Finance: { CarrierBalance: 10_000_000, ReserveBalance: 0, AvailableBalance: 10_000_000 },
      },
    ]);
    const s = statisticsOf(scan, undefined, "all", NOW);
    expect(s.carriers).toHaveLength(2);
    const byName = Object.fromEntries(s.carriers.map((c) => [c.name, c]));
    expect(byName.FIRST!.latest!.balance).toBe(900_000_000);
    expect(byName.SECOND!.latest!.balance).toBe(10_000_000);
    expect(byName.SECOND!.type).toBe("SquadronCarrier");
    // One reading each: neither can have a weekly charge, and neither may borrow the other's.
    expect(byName.FIRST!.upkeep.perWeek).toBeNull();
    expect(byName.SECOND!.upkeep.perWeek).toBeNull();
  });

  it("does not let a service change on one carrier spoil the other's estimate", () => {
    const rows: Record<string, unknown>[] = [];
    for (const [i, bal] of [100_000_000, 92_750_000, 85_500_000].entries()) {
      rows.push({
        timestamp: ago(24 * (21 - i * 7)),
        event: "CarrierStats",
        CarrierID: 1,
        Name: "FIRST",
        Finance: { CarrierBalance: bal, ReserveBalance: 0, AvailableBalance: bal },
      });
    }
    rows.push({
      timestamp: ago(24 * 15),
      event: "CarrierCrewServices",
      CarrierID: 2,
      CrewRole: "Rearm",
      Operation: "Pause",
    });
    const s = statisticsOf(scanOf(rows), undefined, "all", NOW);
    const first = s.carriers.find((c) => c.name === "FIRST")!;
    expect(first.upkeep.perWeek).toBeCloseTo(7_250_000, 0);
  });
});

describe("balances", () => {
  it("reads the carrier's three figures with its name", () => {
    // CarrierStats only fires when the carrier panel is opened, so the newest reading is often old: the panel dates it.
    const scan = scanOf([
      {
        timestamp: ago(24 * 120),
        event: "CarrierStats",
        CarrierID: 3700000256,
        Name: "A CARRIER WITH A NAME",
        Callsign: "Q0Q-00Q",
        CarrierType: "FleetCarrier",
        Finance: { CarrierBalance: 516_270_136, ReserveBalance: 591_393_873, AvailableBalance: -75_123_737 },
      },
    ]);
    const s = statisticsOf(scan, undefined, "all", NOW);
    expect(s.carriers).toHaveLength(1);
    const c = s.carriers[0]!;
    expect(c.balance).toHaveLength(1);
    expect(c.latest).toMatchObject({ balance: 516_270_136, available: -75_123_737 });
    // The identity rides along, so the panel can title the block with the carrier's own name.
    expect(c.name).toBe("A CARRIER WITH A NAME");
    expect(c.callsign).toBe("Q0Q-00Q");
    expect(c.type).toBe("FleetCarrier");
  });

  it("takes both sides from a bank transfer", () => {
    const scan = scanOf([
      {
        timestamp: ago(1),
        event: "CarrierBankTransfer",
        CarrierID: 3700000256,
        CarrierBalance: 500,
        PlayerBalance: 900,
        Deposit: 100,
      },
    ]);
    const s = statisticsOf(scan, undefined, "all", NOW);
    expect(s.carriers[0]!.latest!.balance).toBe(500);
    expect(s.commanderBalance[0]!.credits).toBe(900);
  });

  it("samples the commander's credits from LoadGame", () => {
    const scan = scanOf([{ timestamp: ago(1), event: "LoadGame", Credits: 9_135_472_305 }]);
    expect(statisticsOf(scan, undefined, "all", NOW).commanderBalance).toEqual([
      { at: ago(1), credits: 9_135_472_305 },
    ]);
  });
});

describe("days in a row", () => {
  const at = (month: number, day: number, h: number, m = 0) => new Date(2026, month, day, h, m).getTime();
  const play = (month: number, day: number, h = 20, hours = 1): [number, number] => [at(month, day, h), at(month, day, h + hours)];

  it("finds the run that goes on and the longest, across a clock change", () => {
    // 24 to 27 October 2026 holds the end of summer time in Europe.
    const s = [play(9, 24), play(9, 25), play(9, 26), play(9, 27), play(10, 3), play(10, 5), play(10, 6)];
    const { now, longest } = playStreaks(s, at(10, 6, 23));
    expect([now!.days, now!.from, now!.to]).toEqual([2, at(10, 5, 0), at(10, 6, 0)]);
    expect([longest!.days, longest!.from, longest!.to]).toEqual([4, at(9, 24, 0), at(9, 27, 0)]);
  });

  it("keeps a run through today until today is over", () => {
    const s = [play(10, 5), play(10, 6)];
    expect(playStreaks(s, at(10, 7, 23, 59)).now!.days).toBe(2);
    expect(playStreaks(s, at(10, 8, 0, 1)).now).toBeNull();
    expect(playStreaks(s, at(10, 8, 0, 1)).longest!.days).toBe(2);
  });

  it("counts both days of a night over midnight, once each, and no session without time in it", () => {
    expect(playStreaks([play(10, 5, 22, 4), play(10, 6, 21)], at(10, 6, 23)).now!.days).toBe(2);
    // Ended on the stroke of midnight: the next day was not played.
    expect(playStreaks([play(10, 5, 22, 2)], at(10, 6, 12)).now!.days).toBe(1);
    expect(playStreaks([[at(10, 5, 9), at(10, 5, 9)]], at(10, 5, 12))).toEqual({ now: null, longest: null });
    expect(playStreaks([], at(10, 5, 12))).toEqual({ now: null, longest: null });
  });
});

describe("what a finished species is worth", () => {
  const plant = "$Codex_Ent_Stratum_07_Name;";
  const finish = (hoursAgo: number, body: number, species = plant) => ({ timestamp: ago(hoursAgo), event: "ScanOrganic", ScanType: "Analyse", Species: species, Species_Localised: species, SystemAddress: 5, Body: body });
  const sell = (hoursAgo: number, ...bonus: number[]) => ({ timestamp: ago(hoursAgo), event: "SellOrganicData", BioData: bonus.map((b) => ({ Species: plant, Value: 100, Bonus: b })) });
  const firsts = (lines: Record<string, unknown>[], bodies: string[], fromHours = 1000) => {
    const d = statisticsOf(scanOf(lines), undefined, "all", NOW, (b) => bodies.includes(b));
    return sliceStatistics(d, NOW - fromHours * 3_600_000, NOW).species.map((x) => [x.n, x.firsts]);
  };

  it("goes by the body until it is sold", () => {
    expect(firsts([finish(5, 1), finish(4, 2)], ["5:1"])).toEqual([[2, 1]]);
  });

  it("goes by what was paid once it is sold, whatever the body says", () => {
    expect(firsts([finish(5, 1), sell(3, 0)], ["5:1"])).toEqual([[1, 0]]);
    expect(firsts([finish(5, 1), sell(3, 400)], [])).toEqual([[1, 1]]);
  });

  it("gives the bonus of a sale to the body it belongs to", () => {
    // The older one was walked on, the newer one not: only the newer one is in the last ten hours.
    const lines = [finish(20, 1), finish(5, 2), sell(3, 400, 0)];
    expect(firsts(lines, ["5:2"])).toEqual([[2, 1]]);
    expect(firsts(lines, ["5:2"], 10)).toEqual([[1, 1]]);
  });

  it("leaves what was finished after the sale to its body", () => {
    expect(firsts([finish(5, 1), sell(3, 0), finish(2, 2)], ["5:1", "5:2"])).toEqual([[2, 1]]);
  });

  it("does not mind a sale of something finished in a journal it did not read", () => {
    expect(firsts([sell(6, 400), finish(5, 1)], [])).toEqual([[1, 0]]);
  });
});
