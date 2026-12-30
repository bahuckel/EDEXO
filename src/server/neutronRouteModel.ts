/**
 * The neutron route planner's model: the ship, hops and routes, its constants, the drive's range and the jump
 * checks (split out of neutronRoute.ts, 1.4.4 §4: moves only).
 */
import type { NeutronStar } from "./neutronIndex.js";
import { INJECTIONS, type InjectionSave } from "../shared/jumponium.js";
import { jumpsForLy } from "../shared/jumpRange.js";

export type Pt = { x: number; y: number; z: number };

export interface NeutronShip {
  /** Laden jump range, unboosted (ly), with a full tank. */
  rangeLy: number;
  /**
   * The range by the fuel aboard, as multiples of `rangeLy`: entry i for a tank i / (length - 1) full (the last is 1).
   * A lighter tank jumps further (owner, 2026-10-28: "Spansh … intentionally keeps fuel below the half point so that
   * jump ranges are higher"). Without it, `rangeLy` at every fuel level.
   */
  rangeByFuel?: number[] | null;
  /**
   * Refuel stops may scoop to half a tank (the drawer's switch, off by default): measured 2026-10-28 on Sol → Colonia /
   * Sagittarius A* / Beagle Point, a few jumps fewer at most for nearly twice the scoop stops.
   */
  halfTank?: boolean;
  /**
   * The share of the tank no hop may arrive under (0-0.5; owner, 2026-10-31: a guild mate's tank "was scraping the
   * bottom constantly, which is absolutely excellent for speed, but can make people anxious"). 0 or absent: a jump's
   * fuel on arrival, as before.
   */
  reserve?: number;
  /** Supercharge factor (the game's neutron jet: 4). */
  boost?: number;
  jumpsPerTank: number;
  jumpsNow: number;
  /** FSD health now (0..1) and its wear per supercharge (0..1); both optional. */
  fsdHealth?: number | null;
  wearPerBoost?: number | null;
  /**
   * The drive's own law with the ship's cargo, when its module is known and the range is this ship's (neutronShip.ts
   * `driveLaw`). Fuel is then counted by it; without it, in jumps.
   */
  law?: DriveLaw | null;
  /** The fuel aboard now (t), with `law`; else `jumpsNow` stands for it. */
  fuelNowT?: number | null;
}

/** The tank (t), the most fuel a jump takes (t), fuel (t) for an unboosted jump and the longest jump (ly), by the fuel aboard (t). */
export interface DriveLaw {
  tankT: number;
  perJumpT: number;
  fuelT: (ly: number, fuelAboardT: number) => number;
  rangeLy: (fuelAboardT: number) => number;
}

export interface NeutronHop {
  name: string;
  x: number;
  y: number;
  z: number;
  kind: "start" | "neutron" | "waypoint";
  /** Jumps from the hop before it, and how many of them are supercharged (0 or 1). */
  jumps: number;
  boosted: number;
  distanceLy: number;
  /** Refuel here: the system's own scoopable star, this far from arrival (ls). */
  refuel: boolean;
  /** Scoop to half a tank, not full: the plan counts on the lighter ship's range. */
  refuelHalf?: boolean;
  /** The normal jumps before this hop are more than the tank holds: scoop a K G B F O A M star on the way. */
  scoopOnWay: boolean;
  scoopLs: number | null;
  /** Fuel left after arriving, in jumps. */
  jumpsLeft: number;
  /**
   * The fuel the plan has aboard here, in jumps of the drive's most fuel per jump (fractional): on arrival (before
   * any refuel here) and on leaving (after it). The route being flown re-plots when the tank differs from these by a
   * jump or more (plan 1.3.4 S-9, neutronFuelWatch.ts).
   */
  fuelArrive?: number;
  fuelLeave?: number;
  /**
   * The unboosted range this hop is planned with (ly): the fuel aboard as it leaves sets it, so a part tank reaches
   * past the full tank's ×4 (a tester read 305-317 ly hops on a 74 ly ×4 ship as wrong, 2026-10-28).
   */
  rangeLy?: number;
  /** FSD health after this hop, when known. */
  fsdHealth: number | null;
  /** The neutron star's system address (id64), when the index gives it: its values from Spansh (plan 1.3.3 R-3). */
  address?: number;
  /**
   * A predicted neutron star nobody has logged (server/predictedNeutrons.ts): how likely it is one, 0-1. The flown
   * route checks it against the game's star class when he targets it, and plans again without it when it is not.
   */
  chance?: number;
  /** The neutron star here is not where the ship arrives: star `body`, this far on (secondNeutrons.ts). */
  second?: { ls: number; body: string };
  /** The plan's fuel in tonnes ({@link inTonnes}). */
  fuelT?: HopFuelT;
}

/** Fuel at a hop (t): left on arrival, spent since the hop before, and the most one normal jump spends. */
export interface HopFuelT {
  left: number;
  used: number;
  jump: number;
}

export interface NeutronRoute {
  hops: NeutronHop[];
  jumps: number;
  boosted: number;
  distanceLy: number;
  /** Straight jumps without neutron stars, for comparison. */
  plainJumps: number;
  refuels: number;
  /** Index into hops of the first one with the FSD under 80 %, or null. */
  repairBefore: number | null;
  /** A leg the fuel model could not make safe (it goes on the plain plot), if any. */
  unsafeLegs: number[];
  /** Legs no route could keep the reserve on: planned without it (`NeutronShip.reserve`). */
  reserveDropped?: number[];
}

export const NEIGHBOURS = 32;
/** Places kept for stars the ship can refuel at, with predicted neutron stars about (searchLeg `reserveFuel`). */
export const FUEL_SLOTS = NEIGHBOURS / 4;
/** How far a point is from the straight line between two others (ly). */
export function distToSegment(p: { x: number; y: number; z: number }, a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const len2 = ab.x * ab.x + ab.y * ab.y + ab.z * ab.z;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y + (p.z - a.z) * ab.z) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * ab.x), p.y - (a.y + t * ab.y), p.z - (a.z + t * ab.z));
}
/** A neutron star whose own system has a scoopable star near enough to refuel there. */
export const refuels = (n: NeutronStar) => n.scoopLs != null && n.scoopLs <= MAX_SCOOP_LS;
/** Candidates once each (one star can be in two of the lists). */
export const unique = <T extends { n: NeutronStar }>(list: T[]): T[] => {
  const seen = new Set<number>();
  return list.filter((c) => !seen.has(c.n.i) && seen.add(c.n.i));
};
/** How a leg's search in parts goes: its weight, and the steps after which a part goes on from the nearest state so far. */
export interface PartsPace {
  weight: number;
  steps: number;
}
/**
 * Weighted A* in parts (neutronLegParts.ts). The quick one counts the drive's law pessimistically and always gives a
 * route in under a second or two; the exact one often saves some jumps and scoops, and gets a share of the time. Over a
 * whole leg at once the search ran out of steps on long routes of short-ranged ships (Sol to Beagle Point, 43 ly x4: the
 * plain plot's 1,580 jumps, in parts 600), or finished only at a weight that cost jumps.
 */
export const QUICK_PARTS: PartsPace = { weight: 1.2, steps: 3000 };
export const EXACT_PARTS: PartsPace = { weight: 1.2, steps: 1000 };
/** The search over the whole leg for a way cheaper than the quick one, and its share of the leg's time. */
export const WHOLE_LEG = { weight: 1.2, share: 0.2 };
/** The share of the leg's time after which the exact parts stop; the rest makes the route found shorter. */
export const EXACT_SHARE = 0.6;
/**
 * The whole leg at once, where a part could not get on: closer to the best first; where that runs out in sparse space,
 * greedier, with many more steps (a range that follows the fuel makes every fuel level a state of its own).
 */
export const PASSES: readonly { weight: number; expansions: number }[] = [
  { weight: 2, expansions: 20_000 },
  { weight: 3, expansions: 120_000 },
];
/** The time for a whole plan after its first route (shared out between its legs). */
export const REFINE_MS = 3000;
/** Steps a stretch may take: its time ends it, not these. */
export const REFINE_EXPANSIONS = 500_000;
export const REFUEL_COST = 0.15;
/** A refuel to half a tank costs this much less than to full: the lighter ship's range is worth a little. */
export const HALF_TANK_EDGE = 0.05;
/**
 * Scooping on a stretch of normal jumps costs this many jumps in the comparison: it takes time and the plot may not
 * pass a scoopable star where the tank needs one, so a neutron star with its own scoopable star wins when in reach.
 */
export const ON_WAY_COST = 3;
/**
 * A hop past a supercharge's reach (the supercharge, then the game's plot for the rest) costs this many jumps more in
 * the comparison (owner, 2026-10-28): the game's plot may need more jumps than the count, it is one more plot by hand,
 * and a tester took a 905 ly hop for a broken one. A neutron star in reach wins whenever the counts are close.
 */
export const PAST_REACH_COST = 0.5;
/**
 * A neutron star's scoopable companion is a refuel stop only this close to arrival (ls): the first live plan put one
 * at 47,050 ls, a long supercruise for a tank of fuel (2026-10-13).
 */
export const MAX_SCOOP_LS = 5000;
/**
 * What a neutron star away from arrival costs in the comparison (jumps): half a jump to turn to it, and one more for
 * every 500 ls to fly. So one is taken where it saves a jump and more, and one at arrival wins at the same count.
 */
export const secondStarCost = (n: NeutronStar): number => (n.second ? 0.5 + n.second.ls / 500 : 0);
/**
 * How much shorter a state's range may be and still beat one with less fuel, the same jumps or fewer (0.5 %: under a
 * light year on a ×6 supercharge; the 2 % supercharge margin is four times it).
 */
export const RANGE_SLACK = 0.005;
/**
 * The most reserve a plan keeps (plan 1.3.4 S-7): past half a tank a refuel buys less than a hop, and scooping on the
 * way (which fills to a jump under full whatever the reserve) is all that is left.
 */
export const MAX_RESERVE = 0.5;
/** The tank's share a hop leaves spare when fuel is counted by the drive's law (1 %: the Caspian's 1.3 t). */
export const SPARE_TANK = 0.01;

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** The unboosted range (ly) with `fuel` jumps of fuel in a tank of `tank`: `rangeByFuel` read between its entries. */
export function rangeAt(ship: Pick<NeutronShip, "rangeLy" | "rangeByFuel">, fuel: number, tank: number): number {
  const r = Math.max(1, ship.rangeLy);
  const t = ship.rangeByFuel;
  if (!t || t.length < 2) return r;
  const x = Math.min(1, Math.max(0, fuel / Math.max(1, tank))) * (t.length - 1);
  const i = Math.min(t.length - 2, Math.floor(x));
  const m = t[i]! + (t[i + 1]! - t[i]!) * (x - i);
  return Number.isFinite(m) && m > 0 ? r * m : r;
}

/**
 * The share of a supercharge's reach a plan leaves unused (owner, 2026-10-30: "make our math a bit on the safe side …
 * better a Neutron > Normal > Neutron than Neutron > Neutron, even if it's within range, but only if the jump range is
 * close to the maximum"). A hop within this of the reach is a supercharge and a normal jump: the law matched the
 * tester's 68 supercharges to 0.000 % (docs/perf/_tester-caspian.mts), but the ship flown is not always the ship
 * planned (cargo taken on, a fuel level misread, a module swapped).
 */
export const SUPERCHARGE_MARGIN = 0.02;

/** How far one supercharge is planned to go: its reach, less the margin. */
export function superchargeReach(r: number, boost: number): number {
  return boost * r * (1 - SUPERCHARGE_MARGIN);
}

/**
 * The jumps a hop of `d` ly takes at range `r`. Normal jumps as the game plots them, star to star (`jumpsForLy`); the
 * one after a supercharge may be a full one: the supercharge's margin already leaves room for the star between.
 */
export function jumpsFrom(
  fromNeutron: boolean,
  d: number,
  r: number,
  boost: number,
): { jumps: number; boosted: number } {
  if (d <= 0) return { jumps: 0, boosted: 0 };
  if (!fromNeutron) return { jumps: jumpsForLy(d, r), boosted: 0 };
  const reach = superchargeReach(r, boost);
  if (d <= reach) return { jumps: 1, boosted: 1 };
  return { jumps: 1 + jumpsForLy(d - reach, r), boosted: 1 };
}

/** A hop the game cannot fly in the jumps the plan gives it ({@link hopJumpProblems}). */
export interface HopJumpProblem {
  /** Its index in the hops. */
  index: number;
  name: string;
  /** Straight from the hop before (ly). */
  distanceLy: number;
  jumps: number;
  boosted: number;
  /** The jumps it takes at the range it was planned with (ly), without an injection. */
  needs: number;
  rangeLy: number;
}

/** A hop's range is rounded to 0.1 ly (planNeutronRoute): the check allows the half of it a rounding can take off. */
const RANGE_ROUNDING = 0.05;

/**
 * The plan's own check (owner, 2026-11-30, after a 484 ly stop on ×4 was read as one jump: "some kind of protection
 * against that"): every hop must fit in its jumps. Its supercharge reaches `boost × R` less the margin, each other
 * jump R, R being the range the hop was planned with (its own `rangeLy`, else `rangeLy`), and each FSD injection adds
 * its bonus to one normal jump. A hop has at most one supercharge, and none without a jump. Empty when all fit.
 */
export function hopJumpProblems(
  hops: readonly (Pick<NeutronHop, "name" | "x" | "y" | "z" | "jumps" | "boosted" | "rangeLy"> & {
    inject?: InjectionSave | null;
  })[],
  rangeLy: number,
  boost = 4,
): HopJumpProblem[] {
  const out: HopJumpProblem[] = [];
  for (let i = 1; i < hops.length; i++) {
    const h = hops[i]!;
    const d = dist(hops[i - 1]!, h);
    const r = Math.max(1, h.rangeLy ?? rangeLy);
    const reachR = r + RANGE_ROUNDING;
    const boosted = h.boosted === 1 ? 1 : 0;
    const normal = h.jumps - boosted;
    const bonusPct = h.inject ? (INJECTIONS.find((t) => t.tier === h.inject!.tier)?.bonusPct ?? 0) : 0;
    const injected = h.inject ? Math.min(h.inject.count, Math.max(0, normal)) : 0;
    const reach = (boosted ? superchargeReach(reachR, boost) : 0) + Math.max(0, normal) * reachR + (injected * bonusPct * reachR) / 100;
    const badBoost = h.boosted !== 0 && (h.boosted !== 1 || h.jumps < 1);
    if (!badBoost && d <= reach + 1e-6) continue;
    out.push({
      index: i,
      name: h.name,
      distanceLy: Math.round(d * 10) / 10,
      jumps: h.jumps,
      boosted: h.boosted,
      needs: jumpsFrom(boosted === 1, d, r, boost).jumps,
      rangeLy: Math.round(r * 10) / 10,
    });
  }
  return out;
}

/** The first problem in words, for the drawer: nothing is plotted on a plan that fails its check. */
export function hopJumpProblemText(p: HopJumpProblem, count: number): string {
  const more = count > 1 ? ` (and ${count - 1} more)` : "";
  return (
    `Route check failed: ${p.name} is ${p.distanceLy} ly from the stop before, which takes ${p.needs} ` +
    `${p.needs === 1 ? "jump" : "jumps"} at ${p.rangeLy} ly; the plan gave it ${p.jumps}${more}. ` +
    "Nothing was plotted: please report this."
  );
}

/** Throws when a hop cannot be flown in its jumps ({@link hopJumpProblems}). */
export function assertHopsFit(
  hops: Parameters<typeof hopJumpProblems>[0],
  rangeLy: number,
  boost = 4,
): void {
  const problems = hopJumpProblems(hops, rangeLy, boost);
  if (problems.length) throw new Error(hopJumpProblemText(problems[0]!, problems.length));
}
