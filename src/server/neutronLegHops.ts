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
  wants: (n: NeutronStar, key: string, g: number, fuel: number) => boolean;
  /** A star reached; its `f` is the search's to set. */
  put: (next: Node) => void;
}

/** The hops from a state, for one ship and one leg's end. */
export function legHops(ship: NeutronShip, to: LegEnd, model = tankModel(ship)) {
  const boost = ship.boost ?? 4;
  const { tank, perU, rangeWith, boostBurn, burn, keep } = model;
  return (u: Node, left: number, taker: HopTaker): void => {
    const isNeutron = u.star != null;
    // The range with the fuel aboard here: the hop's first jump, the longest of them (the conservative count).
    const r = rangeWith(u.fuel);
    const reach = superchargeReach(r, boost);
    /*
      A predicted neutron star (server/predictedNeutrons.ts) supercharges only as often as it is one: a hop from it
      costs what it would as a neutron star that often, and the plain jumps the rest of the time, so a surer star is
      taken over a likelier miss.
    */
    const sure = u.star?.chance ?? 1;
    const cost = (j: { jumps: number; boosted: number }, d: number) =>
      sure < 1 && j.boosted ? sure * j.jumps + (1 - sure) * jumpsFrom(false, d, r, boost).jumps : j.jumps;
    /*
      Fuel for a hop: its supercharged jump comes out of the tank; normal jumps beyond what the tank holds are only
      possible scooping on the way (the game's plot passes ordinary K G B F O A M stars, a third of all systems),
      and leave the tank about full. A hop that is all supercharge must fit the fuel aboard.
    */
    const afterHop = (
      j: { jumps: number; boosted: number },
      d: number,
      need = keep,
    ): { fuel: number; onWay: boolean } | null => {
      const used = burn(j, d, u.fuel, r);
      if (used + need <= u.fuel + 1e-9) return { fuel: Math.max(0, u.fuel - used), onWay: false };
      // Reaching a scoopable star on the way takes a jump of fuel itself, on top of the supercharge.
      if (j.jumps - j.boosted >= 2 && u.fuel >= (j.boosted ? boostBurn(d, u.fuel, r) : 0) + perU)
        return { fuel: tank - 1, onWay: true };
      return null;
    };
    // The end itself.
    const toEnd = jumpsFrom(isNeutron, left, r, boost);
    const endFuel = afterHop(toEnd, left, Math.max(keep, to.arriveWith ?? 0));
    if (endFuel) {
      const g = u.g + cost(toEnd, left) + (endFuel.onWay ? ON_WAY_COST : 0);
      taker.end({
        key: "goal",
        star: null,
        pos: to,
        g,
        f: g,
        fuel: endFuel.fuel,
        arrive: endFuel.fuel,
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
      const j = jumpsFrom(isNeutron, d, r, boost);
      const arrive = afterHop(j, d);
      if (!arrive) continue;
      const key = `n${n.i}`;
      const base =
        u.g + cost(j, d) + (arrive.onWay ? ON_WAY_COST : 0) + (j.boosted && j.jumps > 1 ? pastReach : 0) + secondStarCost(n);
      const go = (fuel: number, g: number, refuel: boolean, half?: boolean) => {
        if (!taker.wants(n, key, g, fuel)) return;
        taker.put({
          key,
          star: n,
          pos: n,
          g,
          f: g,
          fuel,
          arrive: arrive.fuel,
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
