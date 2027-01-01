/**
 * A whole leg in one sweep: jump by jump, the best few dozen states after every jump go on together, never more than a
 * handful from one place, so several ways through the galaxy stay in the race until one of them is the shortest. The
 * searches in parts (neutronLegParts.ts) follow one way and mend it: a stretch at a time never moves a route into the
 * next arm. The time grows with the leg's jumps alone, however far it is.
 */
import type { NeutronIndex } from "./neutronIndex.js";
import { dist, marginOf, superchargeReach, type NeutronShip, type Pt } from "./neutronRouteModel.js";
import { handBack, handBackDue, Heap, type Leg, type LegEnd, type LegStart, type Node, pathTo, pushStartStates, reachedPairs, tankModel } from "./neutronSearchParts.js";
import { legCandidates } from "./neutronLegCandidates.js";
import { legHops, type HopTaker } from "./neutronLegHops.js";
import { lookAhead, type MapReading } from "./neutronDensity.js";

/** The states that go on after each jump: as many as the time allows, between these. */
const WIDTH = { least: 40, most: 200 };
/** Of these a cube of so many ly has at most this share, so the race is not one crowd round the best. */
const CUBE_LY = 250;
const CUBE_SHARE = 1 / 20;
/** What an empty tank counts for against a full one, in jumps: the refuel stop it needs soon. */
const EMPTY_COST = 0.3;
/** From this length on a leg looks ahead by the map of the galaxy's neutron stars; a shorter one sees its end. */
export const MAP_FROM_LY = 4000;

/**
 * The leg with the fewest jumps the sweep finds; null where none of its states gets there. `until`:
 * the time it aims to be done by (it narrows, and never stops half way). `reading`: how a long leg reads the map.
 */
export async function beamLeg(
  index: Pick<NeutronIndex, "within"> & Partial<Pick<NeutronIndex, "eachToward" | "starCounts">>,
  from: LegStart,
  to: LegEnd,
  ship: NeutronShip,
  fuel: number,
  until: number,
  signal?: AbortSignal,
  reading?: MapReading,
): Promise<Leg | null> {
  const boost = ship.boost ?? 4;
  const model = tankModel(ship);
  const { tank, rangeWith } = model;
  const ranges = ship.rangeByFuel?.length ? ship.rangeByFuel : [1];
  const maxR = Math.max(1, ship.rangeLy) * Math.max(1, ...ranges);
  const minR = Math.max(1, ship.rangeLy) * Math.min(1, ...ranges);
  const least = (p: Pt) => dist(p, to) / (boost * maxR);
  const far = dist(from.pos, to) >= MAP_FROM_LY;
  const counts = far ? await index.starCounts?.(signal) : undefined;
  // A tank is half full on the way, on average.
  const halfway = rangeWith(tank / 2);
  const ahead = counts ? await lookAhead(counts, from.pos, to, superchargeReach(halfway, boost, marginOf(ship)), halfway, signal, reading) : null;
  const jumpsLeft = ahead?.jumpsLeft ?? least;

  const { dominated, remember, overtaken } = reachedPairs(ship, model.sureRange);
  // Any bound but Infinity: the picks kept per star, for every fuel it is reached with.
  const candidates = legCandidates({ index, to, aim: ahead?.aim, lists: new Map(), boost, maxR, minR, bound: Number.MAX_VALUE });
  const hops = legHops(ship, to, model);
  /** The states by the whole jumps they took. A hop is a jump at least: none lands among the ones it came from. */
  const after: (Node[] | undefined)[] = [];
  const put = (n: Node) => {
    n.f = n.g + jumpsLeft(n.pos) + EMPTY_COST * (1 - n.fuel / tank);
    (after[Math.floor(n.g + 1e-6)] ??= []).push(n);
  };
  let goal: Node | null = null;
  const most = () => goal?.g ?? Infinity;
  const taker: HopTaker = {
    candidates,
    end: (end) => {
      if (end.g < most() - 1e-9) goal = end;
    },
    wants: (n, key, g, left, over) => {
      if (g + least(n) >= most() - 1e-9 || dominated(key, g, left, over)) return false;
      remember(key, g, left, over);
      return true;
    },
    put,
  };
  const starts = new Heap();
  pushStartStates(starts, from, fuel, tank, ship, () => 0);
  for (let s = starts.pop(); s; s = starts.pop()) put(s);

  const began = Date.now();
  let expanded = 0;
  for (let jumps = 0; jumps < after.length && jumps + 1 < most() - 1e-9; jumps++) {
    const states = after[jumps];
    if (!states) continue;
    after[jumps] = undefined;
    states.sort((a, b) => a.f - b.f);
    // An even share of the time left for each jump still to go, at what a state took so far.
    const now = Date.now();
    const share = expanded < WIDTH.most ? Infinity : ((until - now) * expanded) / Math.max(1, now - began) / Math.max(1, states[0]!.f - jumps);
    const width = Math.round(Math.max(WIDTH.least, Math.min(WIDTH.most, share)));
    const perCube = Math.ceil(width * CUBE_SHARE);
    const cubes = new Map<string, number>();
    let taken = 0;
    for (const u of states) {
      if (taken >= width) break;
      if (u.g + least(u.pos) >= most() - 1e-9 || overtaken(u)) continue;
      const cube = `${Math.floor(u.pos.x / CUBE_LY)},${Math.floor(u.pos.y / CUBE_LY)},${Math.floor(u.pos.z / CUBE_LY)}`;
      const had = cubes.get(cube) ?? 0;
      if (had >= perCube) continue;
      cubes.set(cube, had + 1);
      taken++;
      if ((expanded++ & 3) === 0 && handBackDue()) await handBack(signal);
      hops(u, dist(u.pos, to), taker);
    }
  }
  const end = goal as Node | null;
  return end && { nodes: pathTo(end), fuel: end.fuel, g: end.g };
}
