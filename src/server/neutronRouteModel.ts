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
/**
 * Weighted A*: a route a few jumps from the best, found in milliseconds instead of minutes. Measured 2026-10-13: 1.6
 * ran out of its 60,000 expansions in sparse space (a supercharge gains far less than 4R there), 5 fell back to the
 * plain plot, 2 found the best routes where it finished but not across sparse space, 3 always finished but once
 * took scooping on the way over neutron refuels (20 jumps for 11). So 2 first, 3 after.
 *
 * The greedier pass got 120,000 steps in 1.4.7 (owner, 2026-12-13: "Double neutron step limit"). With a range that
 * follows the fuel and no drive law every fuel level is its own state, and on the owner's route (Dryoea Flyao PO-E
 * c26-228 to Vegnae RS-U d2-445, 91 ly ×4) both passes ran out at 60,000: the plain plot, 247 jumps. At 120,000: 96
 * jumps, 81 supercharged, no unsafe leg, 4.5 s (research-13122026/neutron-route). The search is
 * deterministic, so a plan that finished under 60,000 finds the same route; only plans that failed change, and a leg
 * with no route at all takes longer before the plain plot (the 1.4.7 search is 2-3× faster than 1.4.6's).
 */
export const PASSES: readonly { weight: number; expansions: number }[] = [
  // Closer to the best (Sol → Colonia 121 jumps, takes neutron refuels over scooping on the way) …
  { weight: 2, expansions: 20_000 },
  // … and, where that runs out in sparse space, greedier.
  { weight: 3, expansions: 120_000 },
];
/**
 * Then towards the fewest jumps (owner, 2026-10-28: "should be the fastest route, A* or similar"): the first route
 * was 117 jumps Sol to Colonia (60 ly x4) where plain A* finds 104, in four minutes. Passes at lower weights look for
 * a cheaper route, skipping any state that cannot beat the best so far, each in its share of a time budget; the
 * best found wins. Which weight finds it differs from route to route, and a lower one is not always slower
 * (measured 2026-10-28, docs/perf/_neutron-optimal.mts: Colonia 60 ly x4 106 jumps at 1.2 in 0.3 s, 105 at 1.1;
 * Colonia 93 ly x6 48 at 1.1 in 0.2 s, where 1.2 ran 30 s; Sagittarius A* 135 at 1.3), so each gets its turn.
 * Plain A* (1) did not finish in 30 s on any of the six test routes.
 */
export const REFINE_WEIGHTS: readonly number[] = [1.5, 1.3, 1.2, 1.1];
/*
  On the drive's law, the first passes before the fallback stop sooner (plan 1.3.5): on the test routes the exact pass
  finds its route within 8,800 steps (Beagle Point keeping 25 %, Caspian ×6), on the owner's ×4 ship it never does and
  ran its 20,000 (0.8 s), then the pessimistic weight-2 pass its 20,000 (0.9 s) before weight 3 found the route.
*/
export const LAW_FIRST_EXPANSIONS = 12_000;
/** The time for the refining passes of a whole plan (shared out between its legs). */
export const REFINE_MS = 3000;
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
