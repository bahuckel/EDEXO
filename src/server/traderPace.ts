/**
 * EDEXO Trader's "per hour" (plan-1.4.8 item 21; owner 2026-12-18: "Profit per trip, shows per hour based on user
 * performance after a roundtrip"): the commander's own pace, measured on the round trips A -> B -> A he flew (bought
 * at A, sold at B, docked at A again), and the time a route would take him at that pace.
 *
 * Measured per leg (undocked at X -> docked at Y), from the journal:
 * - jumping: first StartJump (hyperspace) to the last FSDJump, over the jumps: seconds per jump (charging, the jump,
 *   scooping and aiming between jumps);
 * - the rest of the leg (leaving X, supercruise to Y, docking) plus the stay at Y (trading, refuel): the stop. The
 *   supercruise part grows with the station's distance from its star (SUPERCRUISE): it is taken out, so a stop costs
 *   the commander's own fixed time plus the supercruise to that station.
 * A route's leg at that pace: jumps (`jumpsForLy` at the laden range) x seconds per jump + supercruise to the station
 * + the stop.
 */
import fs from "node:fs";
import { stationBuyPriceOf } from "../shared/colonize/marketPrice.js";
import { jumpsForLy } from "../shared/jumpRange.js";
import { supercruiseSeconds } from "../shared/tradeTime.js";
import { listJournalFilesChronological } from "./journalWatcher.js";

export { supercruiseSeconds };

const EVENTS = new Set([
  "Docked",
  "Undocked",
  "MarketBuy",
  "MarketSell",
  "StartJump",
  "FSDJump",
  "Shutdown",
  "LoadGame",
  "Died",
  "Resurrect",
  "CarrierJump",
  "Loadout",
  // A session that starts docked says so here, not in a Docked event (review 2026-12-18: its first run went missing).
  "Location",
]);
/** A leg longer than this is not a trade run (the commander did something else on the way). */
const MAX_LEG_S = 2 * 3600;
/** A stay longer than this is a break, not a stop. */
const MAX_STAY_S = 30 * 60;
/** The last round trips the pace averages. */
const ROUND_TRIPS = 5;

export interface PaceEvent {
  event: string;
  timestamp: string;
  MarketID?: number;
  StationName?: string;
  StarSystem?: string;
  DistFromStarLS?: number;
  JumpType?: string;
  JumpDist?: number;
  /** Location: docked at a station when the session starts. */
  Docked?: boolean;
  /** Loadout: the ship's own id (a swap changes it, a refit not), the ship, its own name, its hold. */
  ShipID?: number;
  Ship?: string;
  ShipName?: string;
  CargoCapacity?: number;
  /** MarketBuy / MarketSell: what, how much; a sale's price a ton (marketPrice.ts reads it) and its cost (average paid). */
  Type?: string;
  Type_Localised?: string;
  Count?: number;
  soldAt?: number;
  AvgPricePaid?: number;
}

/** One trade run as flown: bought at A, undocked, docked at B and sold there (traderRuns). */
export interface TradeRun {
  /** When he docked at B (ISO). */
  at: string;
  from: { station: string; system: string };
  to: { station: string; system: string };
  /** Undocked at A to docked at B. */
  minutes: number;
  jumps: number;
  ly: number;
  /** What the sales at B made over what the goods cost (the game's average price paid). */
  profit: number;
  goods: Array<{ name: string; tons: number }>;
  perHour: number | null;
  /** Part of a round trip the pace is measured on. */
  round: boolean;
}

export interface TraderPace {
  /** Round trips measured (the last ROUND_TRIPS at most). */
  roundTrips: number;
  secondsPerJump: number | null;
  /** A stop's own time: leaving, docking, trading; the supercruise to the station comes on top. */
  stopSeconds: number;
  /** The longest jump flown on those legs (ly). */
  longestJumpLy: number | null;
  /** When the last one ended (ISO). */
  lastAt: string;
  /** The last one, for the window: stations and minutes. */
  last: { from: string; to: string; minutes: number };
}

interface Visit {
  marketId: number;
  station: string;
  system: string;
  ls: number | null;
  docked: number;
  undocked: number | null;
  bought: boolean;
  /** What was bought here, tons by commodity symbol (lower case); a purchase without a symbol counts as bought only. */
  boughtGoods: Map<string, number>;
  sold: boolean;
  sales: Array<{ key: string; name: string; tons: number; profit: number }>;
}

interface Leg {
  from: Visit;
  to: Visit;
  /** jump times */
  starts: number[];
  jumps: Array<{ t: number; ly: number }>;
  broken: boolean;
  /** The ship it was flown in (Loadout's ShipID), when known. */
  ship: number | null;
}

const ms = (t: string) => Date.parse(t);

/** The commander's pace from his journal events, oldest first; null before his first round trip. */
export function paceFromEvents(events: readonly PaceEvent[]): TraderPace | null {
  return tradeJournal(events).pace;
}

/** His trade runs (bought at A, sold at B), newest first, at most `max`. */
export function tradeRunsFromEvents(events: readonly PaceEvent[], max = 25): TradeRun[] {
  return tradeJournal(events).runs.slice(0, max);
}

function tradeJournal(events: readonly PaceEvent[]): { pace: TraderPace | null; runs: TradeRun[] } {
  const visits: Visit[] = [];
  const legs: Leg[] = [];
  let cur: Visit | null = null;
  let leg: Leg | null = null;
  let ship: number | null = null;
  const visitAt = (e: PaceEvent, t: number): Visit => ({
    marketId: Number(e.MarketID),
    station: e.StationName ?? "",
    system: e.StarSystem ?? "",
    ls: typeof e.DistFromStarLS === "number" ? e.DistFromStarLS : null,
    docked: t,
    undocked: null,
    bought: false,
    boughtGoods: new Map(),
    sold: false,
    sales: [],
  });
  for (const e of events) {
    const t = ms(e.timestamp);
    if (!Number.isFinite(t)) continue;
    switch (e.event) {
      case "Docked": {
        const v = visitAt(e, t);
        if (leg) {
          leg.to = v;
          legs.push(leg);
          leg = null;
        }
        visits.push(v);
        cur = v;
        break;
      }
      case "Location":
        // The session starts here: docked at a station is a visit (its run out counts), anything else none.
        if (leg) leg.broken = true;
        leg = null;
        cur = null;
        if (e.Docked === true && typeof e.MarketID === "number") {
          cur = visitAt(e, t);
          visits.push(cur);
        }
        break;
      case "Undocked":
        if (cur && cur.undocked == null) {
          cur.undocked = t;
          leg = { from: cur, to: cur, starts: [], jumps: [], broken: false, ship };
        }
        cur = null;
        break;
      case "MarketBuy":
        if (cur && Number(e.MarketID) === cur.marketId) {
          cur.bought = true;
          const key = (e.Type ?? "").toLowerCase();
          const tons = Number(e.Count) || 0;
          if (key && tons > 0) cur.boughtGoods.set(key, (cur.boughtGoods.get(key) ?? 0) + tons);
        }
        break;
      case "MarketSell":
        if (cur && Number(e.MarketID) === cur.marketId) {
          cur.sold = true;
          const tons = Number(e.Count) || 0;
          const name = (e.Type_Localised || e.Type || "").trim();
          const soldAt = e.soldAt;
          if (tons > 0 && typeof soldAt === "number")
            cur.sales.push({
              key: (e.Type ?? "").toLowerCase(),
              name,
              tons,
              profit: (soldAt - (typeof e.AvgPricePaid === "number" ? e.AvgPricePaid : soldAt)) * tons,
            });
        }
        break;
      case "StartJump":
        if (leg && e.JumpType === "Hyperspace") leg.starts.push(t);
        break;
      case "FSDJump":
        if (leg) leg.jumps.push({ t, ly: Number(e.JumpDist) || 0 });
        break;
      case "Loadout":
        // A refit or the game's start keeps the ship's id and the leg; another ship (a swap) is not this leg's.
        if (typeof e.ShipID === "number") {
          if (leg && leg.ship != null && leg.ship !== e.ShipID) leg.broken = true;
          ship = e.ShipID;
        }
        break;
      default:
        // A restart, a death or a carrier jump: whatever leg was flying is not a measure.
        if (leg) leg.broken = true;
        cur = null;
    }
  }

  type Trip = { out: Leg; back: Leg };
  const trips: Trip[] = [];
  for (let i = 0; i + 1 < legs.length; i++) {
    const out = legs[i]!;
    const back = legs[i + 1]!;
    if (back.from !== out.to) continue;
    const a = out.from;
    const b = out.to;
    if (!a.bought || !b.sold || back.to.marketId !== a.marketId || a.marketId === b.marketId) continue;
    if (out.broken || back.broken) continue;
    if (!okLeg(out) || !okLeg(back)) continue;
    // One ship both ways (a swap at B is another ship's pace).
    if (out.ship != null && back.ship != null && out.ship !== back.ship) continue;
    trips.push({ out, back });
    // A -> B -> A -> B -> A is two loops, not three: the back leg is not the next loop's way out.
    i++;
  }
  // The runs: every leg bought at its start and sold at its end, newest first.
  const inTrip = new Set<Leg>(trips.flatMap((t) => [t.out, t.back]));
  const runs: TradeRun[] = [];
  for (let i = legs.length - 1; i >= 0; i--) {
    const l = legs[i]!;
    if (l.broken || !okLeg(l) || !l.from.bought || !l.to.sold || l.from.marketId === l.to.marketId) continue;
    const ms = l.to.docked - l.from.undocked!;
    // Only what was bought at A, up to the tons bought there (review 2026-12-18: mined Platinum sold beside 1 t of
    // trade read as trade profit). A's purchases without a symbol: every sale counts, as before.
    const left = new Map(l.from.boughtGoods);
    const sales: Array<{ name: string; tons: number; profit: number }> = [];
    for (const x of l.to.sales) {
      if (!l.from.boughtGoods.size) {
        sales.push(x);
        continue;
      }
      const have = left.get(x.key) ?? 0;
      if (have <= 0) continue;
      const tons = Math.min(have, x.tons);
      left.set(x.key, have - tons);
      sales.push({ name: x.name, tons, profit: (x.profit * tons) / x.tons });
    }
    if (!sales.length) continue;
    const profit = sales.reduce((n, x) => n + x.profit, 0);
    const goods = new Map<string, number>();
    for (const x of sales) goods.set(x.name, (goods.get(x.name) ?? 0) + x.tons);
    runs.push({
      at: new Date(l.to.docked).toISOString(),
      from: { station: l.from.station, system: l.from.system },
      to: { station: l.to.station, system: l.to.system },
      minutes: Math.round(ms / 6000) / 10,
      jumps: l.jumps.length,
      ly: Math.round(l.jumps.reduce((n, j) => n + j.ly, 0) * 100) / 100,
      profit: Math.round(profit),
      goods: [...goods].map(([name, tons]) => ({ name, tons })),
      perHour: ms > 0 ? Math.round((profit * 3_600_000) / ms) : null,
      round: inTrip.has(l),
    });
  }
  if (!trips.length) return { pace: null, runs };
  const use = trips.slice(-ROUND_TRIPS);

  const perJump: number[] = [];
  const stops: number[] = [];
  const capped: number[] = [];
  let longest = 0;
  for (const { out, back } of use) {
    for (const l of [out, back]) {
      const legS = (l.to.docked - l.from.undocked!) / 1000;
      let jumpingS = 0;
      if (l.jumps.length) {
        const first = l.starts.length ? Math.min(l.starts[0]!, l.jumps[0]!.t) : l.jumps[0]!.t;
        jumpingS = (l.jumps[l.jumps.length - 1]!.t - first) / 1000;
        perJump.push(jumpingS / l.jumps.length);
        for (const j of l.jumps) longest = Math.max(longest, j.ly);
      }
      const stayS = l.to.undocked != null ? (l.to.undocked - l.to.docked) / 1000 : 0;
      const stop = (stay: number) => Math.max(30, legS - jumpingS - supercruiseSeconds(l.to.ls) + stay);
      // A stay past MAX_STAY_S is a break: no measure of a stop (it was counted as 30 minutes before); only when every
      // stop was a break does the capped one stand in.
      if (stayS > MAX_STAY_S) capped.push(stop(MAX_STAY_S));
      else stops.push(stop(stayS));
    }
  }
  // The middle, not the mean: one slow leg does not set his pace (the outlier rule).
  const avg = (xs: number[]) => {
    const v = [...xs].sort((x, y) => x - y);
    const m = v.length >> 1;
    return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
  };
  const last = use[use.length - 1]!;
  return {
    pace: {
      roundTrips: use.length,
      secondsPerJump: perJump.length ? Math.round(avg(perJump) * 10) / 10 : null,
      stopSeconds: Math.round(avg(stops.length ? stops : capped)),
      longestJumpLy: longest > 0 ? Math.round(longest * 100) / 100 : null,
      lastAt: new Date(last.back.to.docked).toISOString(),
      last: {
        from: last.out.from.station,
        to: last.out.to.station,
        minutes: Math.round((last.back.to.docked - last.out.from.undocked!) / 6000) / 10,
      },
    },
    runs,
  };
}

function okLeg(l: Leg): boolean {
  if (l.from.undocked == null) return false;
  const s = (l.to.docked - l.from.undocked) / 1000;
  return s > 0 && s <= MAX_LEG_S;
}

/**
 * Seconds one leg takes the commander: `ly` to a station `ls` from its star, with `rangeLy` per jump (laden). Null
 * without a measured pace, or without a jump time when the leg needs jumps.
 */
export function legSeconds(pace: TraderPace | null, ly: number, ls: number | null, rangeLy: number | null): number | null {
  if (!pace) return null;
  const jumps = ly < 0.01 ? 0 : rangeLy && rangeLy > 0 ? jumpsForLy(ly, rangeLy) : null;
  if (jumps == null) return null;
  if (jumps > 0 && pace.secondsPerJump == null) return null;
  return jumps * (pace.secondsPerJump ?? 0) + supercruiseSeconds(ls) + pace.stopSeconds;
}

// ---- reading the journal ----

const LINE = new RegExp(`"event":"(${[...EVENTS].join("|")})"`);
const fileCache = new Map<string, { key: string; events: PaceEvent[] }>();

/** One journal's trade events; read again only when the file changed. Async, a file at a time: a year is ~400 MB. */
async function eventsOf(file: string): Promise<PaceEvent[]> {
  let st: fs.Stats;
  try {
    st = await fs.promises.stat(file);
  } catch {
    return [];
  }
  const key = `${st.size}:${st.mtimeMs}`;
  const had = fileCache.get(file);
  if (had && had.key === key) return had.events;
  const out: PaceEvent[] = [];
  let text = "";
  try {
    text = await fs.promises.readFile(file, "utf8");
  } catch {
    return [];
  }
  for (const line of text.split("\n")) {
    if (!LINE.test(line)) continue;
    try {
      const o = JSON.parse(line) as Record<string, unknown>;
      out.push({
        event: String(o.event),
        timestamp: String(o.timestamp),
        ...(typeof o.MarketID === "number" ? { MarketID: o.MarketID } : {}),
        ...(typeof o.StationName === "string" ? { StationName: o.StationName } : {}),
        ...(typeof o.StarSystem === "string" ? { StarSystem: o.StarSystem } : {}),
        ...(typeof o.DistFromStarLS === "number" ? { DistFromStarLS: o.DistFromStarLS } : {}),
        ...(typeof o.JumpType === "string" ? { JumpType: o.JumpType } : {}),
        ...(typeof o.JumpDist === "number" ? { JumpDist: o.JumpDist } : {}),
        ...(typeof o.Docked === "boolean" ? { Docked: o.Docked } : {}),
        ...(typeof o.ShipID === "number" ? { ShipID: o.ShipID } : {}),
        ...(typeof o.Ship === "string" ? { Ship: o.Ship } : {}),
        ...(typeof o.ShipName === "string" ? { ShipName: o.ShipName } : {}),
        ...(typeof o.CargoCapacity === "number" ? { CargoCapacity: o.CargoCapacity } : {}),
        ...(typeof o.Type === "string" ? { Type: o.Type } : {}),
        ...(typeof o.Type_Localised === "string" ? { Type_Localised: o.Type_Localised } : {}),
        ...(typeof o.Count === "number" ? { Count: o.Count } : {}),
        ...(o.event === "MarketSell" && stationBuyPriceOf(o) != null ? { soldAt: Number(stationBuyPriceOf(o)) } : {}),
        ...(typeof o.AvgPricePaid === "number" ? { AvgPricePaid: o.AvgPricePaid } : {}),
      });
    } catch {
      /* a torn last line */
    }
  }
  fileCache.set(file, { key, events: out });
  return out;
}

export interface LastLoadout {
  ship: string;
  name: string | null;
  cargoT: number | null;
}

/** The newest Loadout in these events (the ship before EDEXO's own state has one: a state saved by an older EDEXO). */
export function lastLoadoutOf(events: readonly PaceEvent[]): LastLoadout | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.event === "Loadout" && e.Ship)
      return { ship: e.Ship.toLowerCase(), name: e.ShipName?.trim() || null, cargoT: typeof e.CargoCapacity === "number" ? e.CargoCapacity : null };
  }
  return null;
}

/**
 * The pace, his runs and the newest Loadout from the last `days` of the commander's journals (each file read once while
 * it does not change). A year: a trader back after months still has his pace.
 */
export async function readTraderJournal(
  journalDir: string,
  days = 365,
  now = Date.now(),
): Promise<{ pace: TraderPace | null; runs: TradeRun[]; loadout: LastLoadout | null }> {
  if (!journalDir) return { pace: null, runs: [], loadout: null };
  const files = await listJournalFilesChronological(journalDir, { minFileStartUtcMs: now - days * 86_400_000 });
  const events: PaceEvent[] = [];
  for (const f of files) for (const e of await eventsOf(f)) events.push(e);
  const j = tradeJournal(events);
  return { pace: j.pace, runs: j.runs.slice(0, 25), loadout: lastLoadoutOf(events) };
}
