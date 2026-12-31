/** One leg's search: weighted A* over (neutron star, fuel aboard). planLeg (neutronRouteSearch.ts) says how it is used. */
import type { NeutronIndex, NeutronStar } from "./neutronIndex.js";
import { dist, type NeutronShip, type Pt } from "./neutronRouteModel.js";
import {
  handBack,
  handBackDue,
  Heap,
  type Kept,
  type Leg,
  type LegEnd,
  type Node,
  pathTo,
  pushStartStates,
  reachedPairs,
  tankModel,
} from "./neutronSearchParts.js";
import { legCandidates, type Picked } from "./neutronLegCandidates.js";
import { legHops, type HopTaker } from "./neutronLegHops.js";

/** A leg's neighbour lists, shared by its passes: the refining passes' per star, the first passes' per star and range. */
export type LegLists = { kept: Map<string, Kept>; first: Map<string, Picked> };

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
  const model = tankModel(ship);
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
  const { dominated, remember, overtaken } = reachedPairs(ship, model.rangeWith);
  const hops = legHops(ship, to, model);
  const candidates = legCandidates({ index, to, lists: lists.kept, firstLists: lists.first, boost, maxR, minR, bound });
  const taker: HopTaker = {
    candidates,
    end: (goal) => {
      if (goal.g < bound - 1e-9) open.push(goal);
    },
    wants: (n, key, g, left) => {
      if (g + least(n) >= bound - 1e-9 || dominated(key, g, left)) return false;
      remember(key, g, left);
      return true;
    },
    put: (next) => {
      next.f = next.g + h(next.pos);
      open.push(next);
    },
  };
  pushStartStates(open, from, fuel, model.tank, ship, h);
  let expansions = 0;
  let far: Node | null = null;
  let farLeft = Infinity;
  while (open.size && expansions < maxExpansions) {
    const u = open.pop()!;
    if (u.key === "goal") return { nodes: pathTo(u), fuel: u.fuel, g: u.g };
    if (overtaken(u)) continue;
    if ((expansions++ & 3) === 0) {
      const now = Date.now();
      if (now > deadline) break;
      if (handBackDue(now)) await handBack(signal);
    }
    const left = dist(u.pos, to);
    if (u.star != null && left < farLeft) {
      farLeft = left;
      far = u;
    }
    hops(u, left, taker);
  }
  if (searched) {
    searched.far = far;
    searched.spent = open.size === 0;
  }
  return null;
}

