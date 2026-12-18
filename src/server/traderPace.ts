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
 * A route's leg at that pace: jumps (ly / laden range, rounded up) x seconds per jump + supercruise to the station +
 * the stop.
 */
import fs from "node:fs";
import { listJournalFilesChronological } from "./journalWatcher.js";

/** Supercruise seconds to a station `ls` from the arrival star: ~35 s at 100 ls, ~75 s at 1,000, ~3 min at 10,000, ~6.5 min at 100,000. */
export function supercruiseSeconds(ls: number | null | undefined): number {
  const d = typeof ls === "number" && Number.isFinite(ls) && ls > 1 ? ls : 1;
  return 7 * d ** 0.35;
}

const EVENTS = new Set(["Docked", "Undocked", "MarketBuy", "MarketSell", "StartJump", "FSDJump", "Shutdown", "LoadGame", "Died", "Resurrect", "CarrierJump", "Loadout"]);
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
  /** Loadout: the ship, its own name, its hold. */
  Ship?: string;
  ShipName?: string;
  CargoCapacity?: number;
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
  sold: boolean;
}

interface Leg {
  from: Visit;
  to: Visit;
  /** jump times */
  starts: number[];
  jumps: Array<{ t: number; ly: number }>;
  broken: boolean;
}

const ms = (t: string) => Date.parse(t);

/** The commander's pace from his journal events, oldest first; null before his first round trip. */
export function paceFromEvents(events: readonly PaceEvent[]): TraderPace | null {
  const visits: Visit[] = [];
  const legs: Leg[] = [];
  let cur: Visit | null = null;
  let leg: Leg | null = null;
  for (const e of events) {
    const t = ms(e.timestamp);
    if (!Number.isFinite(t)) continue;
    switch (e.event) {
      case "Docked": {
        const v: Visit = {
          marketId: Number(e.MarketID),
          station: e.StationName ?? "",
          system: e.StarSystem ?? "",
          ls: typeof e.DistFromStarLS === "number" ? e.DistFromStarLS : null,
          docked: t,
          undocked: null,
          bought: false,
          sold: false,
        };
        if (leg) {
          leg.to = v;
          legs.push(leg);
          leg = null;
        }
        visits.push(v);
        cur = v;
        break;
      }
      case "Undocked":
        if (cur && cur.undocked == null) {
          cur.undocked = t;
          leg = { from: cur, to: cur, starts: [], jumps: [], broken: false };
        }
        cur = null;
        break;
      case "MarketBuy":
        if (cur && Number(e.MarketID) === cur.marketId) cur.bought = true;
        break;
      case "MarketSell":
        if (cur && Number(e.MarketID) === cur.marketId) cur.sold = true;
        break;
      case "StartJump":
        if (leg && e.JumpType === "Hyperspace") leg.starts.push(t);
        break;
      case "FSDJump":
        if (leg) leg.jumps.push({ t, ly: Number(e.JumpDist) || 0 });
        break;
      case "Loadout":
        // a refit or the game's start: neither breaks a leg (LoadGame does)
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
    trips.push({ out, back });
  }
  if (!trips.length) return null;
  const use = trips.slice(-ROUND_TRIPS);

  const perJump: number[] = [];
  const stops: number[] = [];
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
      const stayS = l.to.undocked != null ? Math.min(MAX_STAY_S, (l.to.undocked - l.to.docked) / 1000) : 0;
      stops.push(Math.max(30, legS - jumpingS - supercruiseSeconds(l.to.ls) + stayS));
    }
  }
  const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const last = use[use.length - 1]!;
  return {
    roundTrips: use.length,
    secondsPerJump: perJump.length ? Math.round(avg(perJump) * 10) / 10 : null,
    stopSeconds: Math.round(avg(stops)),
    longestJumpLy: longest > 0 ? Math.round(longest * 100) / 100 : null,
    lastAt: new Date(last.back.to.docked).toISOString(),
    last: {
      from: last.out.from.station,
      to: last.out.to.station,
      minutes: Math.round((last.back.to.docked - last.out.from.undocked!) / 6000) / 10,
    },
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
  const jumps = ly < 0.01 ? 0 : rangeLy && rangeLy > 0 ? Math.ceil(ly / rangeLy) : null;
  if (jumps == null) return null;
  if (jumps > 0 && pace.secondsPerJump == null) return null;
  return jumps * (pace.secondsPerJump ?? 0) + supercruiseSeconds(ls) + pace.stopSeconds;
}

// ---- reading the journal ----

const LINE = new RegExp(`"event":"(${[...EVENTS].join("|")})"`);
const fileCache = new Map<string, { key: string; events: PaceEvent[] }>();

function eventsOf(file: string): PaceEvent[] {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return [];
  }
  const key = `${st.size}:${st.mtimeMs}`;
  const had = fileCache.get(file);
  if (had && had.key === key) return had.events;
  const out: PaceEvent[] = [];
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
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
        ...(typeof o.Ship === "string" ? { Ship: o.Ship } : {}),
        ...(typeof o.ShipName === "string" ? { ShipName: o.ShipName } : {}),
        ...(typeof o.CargoCapacity === "number" ? { CargoCapacity: o.CargoCapacity } : {}),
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
 * The pace and the newest Loadout from the last `days` of the commander's journals (each file read once while it does
 * not change).
 */
export async function readTraderJournal(journalDir: string, days = 90, now = Date.now()): Promise<{ pace: TraderPace | null; loadout: LastLoadout | null }> {
  if (!journalDir) return { pace: null, loadout: null };
  const files = await listJournalFilesChronological(journalDir, { minFileStartUtcMs: now - days * 86_400_000 });
  const events: PaceEvent[] = [];
  for (const f of files) for (const e of eventsOf(f)) events.push(e);
  return { pace: paceFromEvents(events), loadout: lastLoadoutOf(events) };
}
