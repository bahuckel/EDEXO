/**
 * The hops of a leg's searches: from a state (a neutron star, or the leg's start, with the fuel aboard) to the leg's
 * end and to the neutron stars its candidates name, with what each costs and leaves in the tank. One set of rules for
 * the search in parts (neutronLegSearch.ts) and the sweep over the whole leg (neutronLegBeam.ts).
 */
import type { NeutronStar } from "./neutronIndex.js";
import {
  dist,
  HALF_TANK_EDGE,
  jumpsFrom,
  marginOf,
  MISS_COST,
  ON_WAY_COST,
  PAST_REACH_COST,
  REFUEL_COST,
  refuels,
  secondStarCost,
  superchargeReach,
  type NeutronShip,
} from "./neutronRouteModel.js";
import type { Picked } from "./neutronLegCandidates.js";
import { type LegEnd, type Node, tankModel } from "./neutronSearchParts.js";

/** What a search does with the hops from a state. */
export interface HopTaker {
  /** The stars to try from it, `left` ly from the end, with the range and the supercharge's reach at its fuel. */
  candidates: (u: Node, left: number, r: number, reach: number, isNeutron: boolean) => Picked;
  /** The leg's end, reached at the cost in it. */
  end: (goal: Node) => void;
  /** Whether a star reached at this cost, leaving with this fuel, is worth a state (asked before one is made). */
  wants: (n: NeutronStar, key: string, g: number, fuel: number, over?: number) => boolean;
  /** A star reached; its `f` is the search's to set. */
  put: (next: Node) => void;
}

/** The hops from a state, for one ship and one leg's end. */
export function legHops(ship: NeutronShip, to: LegEnd, model = tankModel(ship)) {
  const boost = ship.boost ?? 4;
  const margin = marginOf(ship);
  const { tank, perU, sureRange, boostBurn, burn, unspent, keep } = model;
  return (u: Node, left: number, taker: HopTaker): void => {
    const isNeutron = u.star != null;
    // The range with the most fuel that can be aboard here: the hop's first jump, the longest of them (the conservative count).
    const r = sureRange(u.fuel, u.over);
    const reach = superchargeReach(r, boost, margin);
    // A predicted neutron star costs its chance of being none, so a surer one is taken over a likelier miss.
    const maybe = (1 - (u.star?.chance ?? 1)) * MISS_COST;
    const cost = (j: { jumps: number; boosted: number }) => j.jumps + j.boosted * maybe;
    /*
      Fuel for a hop: its supercharged jump comes out of the tank; normal jumps beyond what the tank holds are only
      possible scooping on the way (the game's plot passes ordinary K G B F O A M stars, a third of all systems),
      and leave the tank about full. A hop that is all supercharge must fit the fuel aboard.
    */
    const afterHop = (
      j: { jumps: number; boosted: number },
      d: number,
      need = keep,
    ): { fuel: number; over?: number; onWay: boolean } | null => {
      const used = burn(j, d, u.fuel, r);
      if (used + need <= u.fuel + 1e-9)
        return { fuel: Math.max(0, u.fuel - used), over: ship.law ? (u.over ?? 0) + unspent(j, d, u.fuel) : undefined, onWay: false };
      // Reaching a scoopable star on the way takes a jump of fuel itself, on top of the supercharge.
      if (j.jumps - j.boosted >= 2 && u.fuel >= (j.boosted ? boostBurn(d, u.fuel, r) : 0) + perU)
        return { fuel: tank - 1, over: ship.law ? 1 : undefined, onWay: true };
      return null;
    };
    // The end itself.
    const toEnd = jumpsFrom(isNeutron, left, r, boost, margin);
    const endFuel = afterHop(toEnd, left, Math.max(keep, to.arriveWith ?? 0));
    if (endFuel) {
      const g = u.g + cost(toEnd) + (endFuel.onWay ? ON_WAY_COST : 0);
      taker.end({
        key: "goal",
        star: null,
        pos: to,
        g,
        f: g,
        fuel: endFuel.fuel,
        arrive: endFuel.fuel,
        over: endFuel.over,
        prev: u,
        jumps: toEnd.jumps,
        boosted: toEnd.boosted,
        refuel: false,
        onWay: endFuel.onWay,
      });
    }
    const { stars: next, anyNear } = taker.candidates(u, left, r, reach, isNeutron);
    // A hop past reach costs more only where one in reach goes on: in sparse space every hop is past reach, and the
    // cost on each ran the search out of steps (Sol to Beagle Point, 60 ly x4: the plain plot).
    const pastReach = isNeutron && anyNear ? PAST_REACH_COST : 0;
    for (const n of next) {
      const d = dist(u.pos, n);
      const j = jumpsFrom(isNeutron, d, r, boost, margin);
      const arrive = afterHop(j, d);
      if (!arrive) continue;
      const key = `n${n.i}`;
      const base =
        u.g + cost(j) + (arrive.onWay ? ON_WAY_COST : 0) + (j.boosted && j.jumps > 1 ? pastReach : 0) + secondStarCost(n);
      const go = (fuel: number, g: number, refuel: boolean, half?: boolean) => {
        const over = ship.law ? Math.max(0, arrive.fuel + (arrive.over ?? 0) - fuel) : undefined;
        if (!taker.wants(n, key, g, fuel, over)) return;
        taker.put({
          key,
          star: n,
          pos: n,
          g,
          f: g,
          fuel,
          arrive: arrive.fuel,
          over,
          prev: u,
          jumps: j.jumps,
          boosted: j.boosted,
          refuel,
          half,
          onWay: arrive.onWay,
        });
      };
      // Arrive as is (with fuel for at least one more jump), or scoop the system's own star and leave full.
      if (arrive.fuel >= perU - 1e-9) go(arrive.fuel, base, false);
      if (refuels(n) && arrive.fuel < tank) {
        go(tank, base + REFUEL_COST, true);
        /*
          Half a tank: fewer jumps before the next scoop, each of them longer (only where the range follows the fuel).
          A shade cheaper than full: at the same count the weighted search went down the full tank's branch first and
          never came back (a supercharge and a normal jump a hop where half a tank made one).
        */
        const half = Math.ceil(tank / 2);
        if (ship.halfTank && ship.rangeByFuel && half > arrive.fuel && half < tank)
          go(half, base + REFUEL_COST - HALF_TANK_EDGE, true, true);
      }
    }
  };
}
