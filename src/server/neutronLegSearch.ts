/** One leg's search: weighted A* over (neutron star, fuel aboard). planLeg (neutronRouteSearch.ts) says how it is used. */
import type { NeutronIndex, NeutronStar } from "./neutronIndex.js";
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
  type Pt,
} from "./neutronRouteModel.js";
import { Heap, type Kept, type Leg, type LegEnd, type Node, pushStartStates, reachedPairs, tankModel } from "./neutronSearchParts.js";
import { legCandidates, type Picked } from "./neutronLegCandidates.js";

/** A leg's neighbour lists, shared by its passes: the refining passes' per star, the first passes' per star and range. */
export type LegLists = { kept: Map<string, Kept>; first: Map<string, Picked> };

/** A search hands the server's event loop back this often (ms): the HUD and status keep flowing during a plan. */
const YIELD_MS = 15;
/** When a search last did. One clock for all of them: a plan is many short searches, each over before its own would be up. */
let handedBack = 0;

/** Filled in by a search that found no route: what it came to, for the search in parts (neutronLegParts.ts). */
export interface Searched {
  /** The state nearest to the leg's end it went on from, at a neutron star. */
  far: Node | null;
  /** Every state was looked at: more steps would find nothing either. */
  spent: boolean;
}

export async function searchLeg(
  index: Pick<NeutronIndex, "within"> & Partial<Pick<NeutronIndex, "eachToward">>,
  from: { pos: Pt; star: NeutronStar | null },
  /** `arriveWith`: the fuel (units) the leg must reach its end with (a waypoint with legs after it, LegEnd). */
  to: LegEnd,
  ship: NeutronShip,
  fuel: number,
  weight: number,
  maxExpansions: number,
  lists: LegLists,
  /** Only a route cheaper than this is wanted (a refining pass). */
  bound = Infinity,
  deadline = Infinity,
  signal?: AbortSignal,
  searched?: Searched,
): Promise<Leg | null> {
  const boost = ship.boost ?? 4;
  const { tank, perU, rangeWith, boostBurn, burn, keep } = tankModel(ship);
  const ranges = ship.rangeByFuel?.length ? ship.rangeByFuel : [1];
  const maxR = Math.max(1, ship.rangeLy) * Math.max(1, ...ranges);
  const minR = Math.max(1, ship.rangeLy) * Math.min(1, ...ranges);
  /*
    Jumps still needed, at least: a supercharge at the longest range any fuel gives, every jump. Never more than the
    true count, so weight 1 finds the fewest, and a state whose g plus this reaches the bound cannot beat it.
  */
  const least = (p: Pt) => dist(p, to) / (boost * maxR);
  // The first passes go by the full tank's reach, as before the range followed the fuel (greedier: they must finish
  // across sparse space); the refining ones by the bound above.
  const h = bound === Infinity ? (p: Pt) => (weight * dist(p, to)) / (boost * Math.max(1, ship.rangeLy)) : (p: Pt) => weight * least(p);
  // The first passes order states as they always did, so their route is the one plans had before the refining
  // passes (which can only improve on it); the refining ones go deeper first on a tie, a plateau of equal counts.
  const open = new Heap(bound !== Infinity);
  const { reached, near, dominated, remember } = reachedPairs(ship, rangeWith);
  const candidates = legCandidates({ index, to, lists: lists.kept, firstLists: lists.first, boost, maxR, minR, bound });
  pushStartStates(open, from, fuel, tank, ship, h);
  let expansions = 0;
  let far: Node | null = null;
  let farLeft = Infinity;
  while (open.size && expansions < maxExpansions) {
    const u = open.pop()!;
    if (u.key === "goal") {
      const out: Node[] = [];
      for (let n: Node | null = u; n; n = n.prev) out.push(n);
      return { nodes: out.reverse(), fuel: u.fuel, g: u.g };
    }
    if (
      u.key !== "start" &&
      (reached.get(u.key) ?? []).some(
        (p) => p.g < u.g - 1e-9 && p.fuel >= u.fuel && near(p.fuel, u.fuel),
      )
    )
      continue;
    if ((expansions++ & 3) === 0) {
      const now = Date.now();
      if (now > deadline) break;
      if (now - handedBack >= YIELD_MS) {
        await new Promise((r) => setImmediate(r));
        handedBack = Date.now();
        // Looked at after the yield: that is when a closed request's abort can have arrived.
        signal?.throwIfAborted();
      }
    }
    const isNeutron = u.star != null;
    const left = dist(u.pos, to);
    if (isNeutron && left < farLeft) {
      farLeft = left;
      far = u;
    }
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
    // The end itself.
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
    const toEnd = jumpsFrom(isNeutron, left, r, boost);
    const endFuel = afterHop(toEnd, left, Math.max(keep, to.arriveWith ?? 0));
    const endG = endFuel ? u.g + cost(toEnd, left) + (endFuel.onWay ? ON_WAY_COST : 0) : Infinity;
    if (endFuel && endG < bound - 1e-9) {
      const g = endG;
      open.push({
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
    const { stars: next, anyNear } = candidates(u, left, r, reach, isNeutron);
    // A hop past reach costs more only where one in reach goes on: in sparse space every hop is past reach, and the
    // cost on each ran the search out of steps (Sol to Beagle Point, 60 ly x4: the plain plot).
    const pastReach = isNeutron && anyNear ? PAST_REACH_COST : 0;
    for (const n of next) {
      const d = dist(u.pos, n);
      const j = jumpsFrom(isNeutron, d, r, boost);
      const arrive = afterHop(j, d);
      if (!arrive) continue;
      const key = `n${n.i}`;
      // Arrive as is (with fuel for at least one more jump), or scoop the system's own star and leave full.
      const base =
        u.g + cost(j, d) + (arrive.onWay ? ON_WAY_COST : 0) + (j.boosted && j.jumps > 1 ? pastReach : 0) + secondStarCost(n);
      const options: { fuel: number; g: number; refuel: boolean; half?: boolean }[] = [];
      if (arrive.fuel >= perU - 1e-9) options.push({ fuel: arrive.fuel, g: base, refuel: false });
      if (refuels(n) && arrive.fuel < tank) {
        options.push({ fuel: tank, g: base + REFUEL_COST, refuel: true });
        /*
          Half a tank: fewer jumps before the next scoop, each of them longer (only where the range follows the fuel).
          A shade cheaper than full: at the same count the weighted search went down the full tank's branch first and
          never came back (a supercharge and a normal jump a hop where half a tank made one).
        */
        const half = Math.ceil(tank / 2);
        if (ship.halfTank && ship.rangeByFuel && half > arrive.fuel && half < tank)
          options.push({ fuel: half, g: base + REFUEL_COST - HALF_TANK_EDGE, refuel: true, half: true });
      }
      for (const o of options) {
        if (o.g + least(n) >= bound - 1e-9 || dominated(key, o.g, o.fuel)) continue;
        remember(key, o.g, o.fuel);
        open.push({
          key,
          star: n,
          pos: n,
          g: o.g,
          f: o.g + h(n),
          fuel: o.fuel,
          arrive: arrive.fuel,
          prev: u,
          jumps: j.jumps,
          boosted: j.boosted,
          refuel: o.refuel,
          half: o.half,
          onWay: arrive.onWay,
        });
      }
    }
  }
  if (searched) {
    searched.far = far;
    searched.spent = open.size === 0;
  }
  return null;
}

