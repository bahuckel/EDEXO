/**
 * A leg planned in parts. Across the galaxy a search over the whole leg either runs out of steps or finishes only by
 * being greedy; the same steps spent part by part always get on, and each part can look for the fewest jumps. A route is
 * then made shorter stretch by stretch: between two stops with a full tank, any cheaper way fits in its place.
 */
import type { NeutronStar } from "./neutronIndex.js";
import { dist, REFINE_EXPANSIONS, REFUEL_COST, type NeutronShip, type PartsPace, type Pt } from "./neutronRouteModel.js";
import { searchLeg, type LegLists, type Searched } from "./neutronLegSearch.js";
import type { Leg, LegEnd, Node } from "./neutronSearchParts.js";

type Index = Parameters<typeof searchLeg>[0];
type From = { pos: Pt; star: NeutronStar | null };

export const legLists = (): LegLists => ({ kept: new Map(), first: new Map() });

/** From the first state to this one. */
function pathTo(end: Node): Node[] {
  const path: Node[] = [];
  for (let n: Node | null = end; n; n = n.prev) path.push(n);
  return path.reverse();
}

/**
 * One leg, in parts: a part that runs out of steps keeps the first half of its way to the state nearest the end (the
 * second half is where it was still looking) and the next goes on from there. Null where a part cannot get on, or past
 * `until`: the caller has other ways.
 */
export async function legInParts(
  index: Index,
  from: From,
  to: LegEnd,
  ship: NeutronShip,
  fuel: number,
  pace: PartsPace,
  until = Infinity,
  signal?: AbortSignal,
): Promise<Leg | null> {
  const lists = legLists();
  let nodes: Node[] = [];
  let at = from;
  let have = fuel;
  for (;;) {
    if (Date.now() > until) return null;
    const searched: Searched = { far: null, spent: false };
    const leg = await searchLeg(index, at, to, ship, have, pace.weight, pace.steps, lists, Infinity, Infinity, signal, searched);
    let part = leg?.nodes;
    if (!part) {
      if (searched.spent || !searched.far) return null;
      const path = pathTo(searched.far);
      const left = dist(at.pos, to);
      // Half of it, or as much more as it takes to be nearer: a part never ends where it began.
      let n = Math.max(2, Math.ceil(path.length / 2));
      while (n <= path.length && dist(path[n - 1]!.pos, to) >= left) n++;
      if (n > path.length) return null;
      part = path.slice(0, n);
    }
    nodes = nodes.length ? joined(nodes, part) : part;
    const end = nodes[nodes.length - 1]!;
    if (leg) return { nodes, fuel: end.fuel, g: end.g };
    at = { pos: end.pos, star: end.star };
    have = end.fuel;
  }
}

/** Two parts as one: the second starts where the first ended, and may scoop there where the first did not. */
function joined(nodes: Node[], part: Node[]): Node[] {
  const [head, ...rest] = part;
  const joint = nodes[nodes.length - 1]!;
  const g = joint.g;
  const met = head!.refuel ? { ...joint, g: g + head!.g, fuel: head!.fuel, refuel: true, half: head!.half } : joint;
  return [...nodes.slice(0, -1), met, ...rest.map((n) => ({ ...n, g: n.g + g }))];
}

/** The rounds: from each stop with a full tank to the one so many further on, at this weight. */
const ROUNDS: readonly { stops: number; weight: number }[] = [
  { stops: 3, weight: 1.4 },
  { stops: 6, weight: 1.4 },
  // What a short route has time left for.
  { stops: 6, weight: 1.2 },
  { stops: 12, weight: 1.1 },
];
/** The rounds the time is shared out between; the ones after get what is left. */
const SHARED = 2;

/**
 * The route with cheaper stretches where the time finds any. A stretch starts with the fuel the route has there and ends
 * at a stop that fills the tank (or at the leg's end), so the rest of the route is flown as it was.
 */
export async function shorterStretches(index: Index, leg: Leg, to: LegEnd, ship: NeutronShip, deadline: number, signal?: AbortSignal): Promise<Leg> {
  let { nodes, fuel } = leg;
  const isStop = (n: Node, i: number) => i === 0 || i === nodes.length - 1 || (n.refuel && !n.half);
  for (const [round, { stops: span, weight }] of ROUNDS.entries()) {
    const step = Math.max(1, Math.floor(span / 2));
    for (let s = 0; ; s += step) {
      const now = Date.now();
      if (now >= deadline) return { nodes, fuel, g: nodes[nodes.length - 1]!.g };
      const stops = nodes.flatMap((n, i) => (isStop(n, i) ? [i] : []));
      if (s >= stops.length - 1) break;
      const a = stops[s]!;
      const b = stops[Math.min(stops.length - 1, s + span)]!;
      const last = b === nodes.length - 1;
      const start = nodes[a]!;
      const end = nodes[b]!;
      const toGo = ROUNDS.slice(round + 1, Math.max(round + 1, SHARED)).reduce(
        (sum, r) => sum + Math.ceil((stops.length - 1) / Math.floor(r.stops / 2)),
        Math.ceil((stops.length - 1 - s) / step),
      );
      // Many finish early: twice an even share each, and never more than half of what is left.
      const until = now + (deadline - now) * Math.min(0.5, 2 / toGo);
      const searched: Searched = { far: null, spent: false };
      const bound = end.g - start.g - (last ? 0 : REFUEL_COST);
      const goal: LegEnd = last ? to : { x: end.pos.x, y: end.pos.y, z: end.pos.z };
      const found = await searchLeg(index, start, goal, ship, start.fuel, weight, REFINE_EXPANSIONS, legLists(), bound, until, signal, searched);
      if (!found && searched.spent && a === 0 && last) return { nodes, fuel, g: end.g };
      if (!found || found.g >= bound - 1e-9) continue;
      // The leg may scoop where it starts; every other stretch starts at a stop with its tank full.
      const head = found.nodes[0]!.refuel ? found.nodes[0]! : start;
      const way = found.nodes.slice(1).map((n) => ({ ...n, g: n.g + start.g }));
      const reached = way[way.length - 1]!;
      const less = bound - found.g;
      if (last) fuel = found.fuel;
      else way[way.length - 1] = { ...end, g: end.g - less, arrive: reached.arrive, jumps: reached.jumps, boosted: reached.boosted, onWay: reached.onWay };
      nodes = [...nodes.slice(0, a), head, ...way, ...nodes.slice(b + 1).map((n) => ({ ...n, g: n.g - less }))];
    }
  }
  return { nodes, fuel, g: nodes[nodes.length - 1]!.g };
}
