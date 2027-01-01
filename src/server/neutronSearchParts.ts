/**
 * The pieces one leg's search is built from (split out of neutronRouteSearch.ts, 1.4.4 §4): the tank model, the
 * search state and its heap, the best-by-gain list, the pairs already reached per star, and the leg's first states.
 */
import type { NeutronStar } from "./neutronIndex.js";
import {
  HALF_TANK_EDGE,
  MAX_RESERVE,
  MAX_SCOOP_LS,
  type NeutronShip,
  type Pt,
  RANGE_SLACK,
  REFUEL_COST,
  SPARE_TANK,
  rangeAt,
} from "./neutronRouteModel.js";

/**
 * The tank as the search counts it: in units of a `tank`-th of it (whole jumps a tank), what a hop burns in them, and
 * the range by them. Without the law a jump burns one unit and `rangeByFuel` gives the range; with it a supercharge
 * burns what its distance takes and the law gives the range.
 */
export function tankModel(ship: NeutronShip) {
  const tank = Math.max(1, Math.floor(ship.jumpsPerTank));
  const law = ship.law && ship.law.tankT > 0 && ship.law.perJumpT > 0 ? ship.law : null;
  const unitT = law ? law.tankT / tank : 1;
  // A jump's most fuel, in units: 1 without the law.
  const perU = law ? Math.min(1, law.perJumpT / unitT) : 1;
  const boost = ship.boost ?? 4;
  const rangeWith = law
    ? (fuel: number) => Math.max(1, law.rangeLy(fuel * unitT))
    : (fuel: number) => rangeAt(ship, fuel, tank);
  /** The supercharge's own burn (units), its distance capped at its reach `boost * r`. */
  const boostBurn = (d: number, fuel: number, r: number) =>
    law ? Math.min(perU, law.fuelT(Math.min(d, boost * r) / boost, fuel * unitT) / unitT) : 1;
  /** What a hop of `j` jumps over `d` ly burns (units), leaving with `fuel`; `r` is the range it was planned on. */
  const burn = (j: { jumps: number; boosted: number }, d: number, fuel: number, r: number) =>
    j.boosted ? boostBurn(d, fuel, r) + (j.jumps - 1) * perU : j.jumps * perU;
  /*
    Normal jumps are counted at the most fuel each, so the tank never runs dry; what they really leave makes the ship
    heavier than that, and its next supercharge shorter. The least they can burn is the way in jumps of the same length
    (a longer jump costs more than a shorter one saves), behind a supercharge as long as the lightest tank gives it, at
    the mass the last of them ends with: the rest may still be aboard (Node `over`).
  */
  const unspent = (j: { jumps: number; boosted: number }, d: number, fuel: number) => {
    const n = j.jumps - j.boosted;
    if (!law || n < 1) return 0;
    const each = Math.max(0, d - (j.boosted ? boost * rangeWith(fuel) : 0)) / n;
    return n * Math.max(0, perU - law.fuelT(each, Math.max(0, fuel - j.jumps * perU) * unitT) / unitT);
  };
  /** The range (ly) to plan on with `fuel` aboard and maybe `over` more. */
  const sureRange = (fuel: number, over = 0) => rangeWith(over > 0 ? Math.min(tank, fuel + over) : fuel);
  const start =
    law && ship.fuelNowT != null && ship.fuelNowT >= 0
      ? Math.min(tank, ship.fuelNowT / unitT)
      : Math.max(0, Math.floor(ship.jumpsNow));
  /** Whole jumps of fuel left, for the table. */
  const jumpsLeft = (fuel: number) => Math.max(0, Math.floor(fuel / perU + 1e-9));
  /*
    Counted exactly, a plan arrived at a refuel star with 0.1 t (counted in whole jumps, the rounding had left tonnes
    spare): a hop keeps this share of the tank (units), for a jump that spends a little more than the law.
  */
  const spare = law ? SPARE_TANK * tank : 0;
  // A hop arrives with this much at least (units): the spare, or the reserve where one is asked for.
  const keep = Math.max(spare, Math.min(MAX_RESERVE, Math.max(0, ship.reserve ?? 0)) * tank);
  /** The fuel in jumps of the most fuel per jump, to the hundredth (NeutronHop `fuelArrive`). */
  const inJumps = (fuel: number) => Math.round((fuel / perU) * 100) / 100;
  return { tank, perU, rangeWith, sureRange, boostBurn, burn, unspent, start, jumpsLeft, keep, inJumps };
}

export interface Node {
  key: string;
  star: NeutronStar | null;
  pos: Pt;
  g: number;
  f: number;
  /** The fuel on leaving (after a refuel here), and on arrival before it. */
  fuel: number;
  arrive: number;
  /** How much more than `fuel` may be aboard (tankModel `unspent`), on the drive's law; absent: none. */
  over?: number;
  prev: Node | null;
  jumps: number;
  boosted: number;
  refuel: boolean;
  /** Scooped to half a tank (`refuel` and less than full). */
  half?: boolean;
  onWay: boolean;
}

/** From the first state to this one. */
export function pathTo(end: Node): Node[] {
  const path: Node[] = [];
  for (let n: Node | null = end; n; n = n.prev) path.push(n);
  return path.reverse();
}

/** Before in the heap: lower f, and with `deeper` at equal f the state with more g, which reaches a goal sooner. */
const before = (x: Node, y: Node, deeper: boolean) =>
  x.f < y.f - 1e-9 || (deeper && x.f <= y.f + 1e-9 && x.g > y.g);

/** A small binary heap on f. */
export class Heap {
  private a: Node[] = [];
  constructor(private readonly deeper = false) {}
  get size() {
    return this.a.length;
  }
  push(n: Node) {
    const a = this.a;
    a.push(n);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!before(a[i]!, a[p]!, this.deeper)) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }
  pop(): Node | undefined {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length && last) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && before(a[l]!, a[m]!, this.deeper)) m = l;
        if (r < a.length && before(a[r]!, a[m]!, this.deeper)) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

/** The `size` items with the largest gain seen so far, in no order. */
export class TopByGain<T extends { gain: number }> {
  readonly items: T[] = [];
  private min = 0;
  constructor(private readonly size: number) {}
  get count() {
    return this.items.length;
  }
  clear() {
    this.items.length = 0;
  }
  /** The gain an item needs to be kept: none while there is room. */
  floor() {
    return this.items.length < this.size ? -Infinity : this.items[this.min]!.gain;
  }
  /** Whether an item with this gain would be kept. */
  takes(gain: number) {
    return this.items.length < this.size || gain > this.items[this.min]!.gain;
  }
  add(c: T) {
    const a = this.items;
    if (a.length < this.size) {
      a.push(c);
      if (a.length === this.size) this.min = this.lowest();
      return;
    }
    if (c.gain <= a[this.min]!.gain) return;
    a[this.min] = c;
    this.min = this.lowest();
  }
  private lowest() {
    let m = 0;
    for (let i = 1; i < this.items.length; i++) if (this.items[i]!.gain < this.items[m]!.gain) m = i;
    return m;
  }
}

export type Cand = { n: NeutronStar; gain: number; d: number };
/** A star's neighbours as the refining passes keep them, best gain first. */
export type Kept = { stars: NeutronStar[]; gain: Float64Array; d: Float64Array };
export type Leg = { nodes: Node[]; fuel: number; g: number };

/**
 * Where a leg ends. A waypoint with legs after it is reached with a jump of fuel (`arriveWith`, units) unless the next
 * leg can scoop there: a leg reaching it dry, unflagged, made the next one "unsafe" (review 2026-11-10 B6).
 */
export type LegEnd = Pt & { arriveWith?: number };
/** Where a leg starts: a neutron star or not, and how much more fuel than planned may be aboard (Node `over`). */
export type LegStart = { pos: Pt; star: NeutronStar | null; over?: number };

/** A search hands the server's event loop back this often (ms): the HUD and status keep flowing during a plan. */
const YIELD_MS = 15;
/** When a search last did. One clock for all of them: a plan is many short searches, each over before its own would be up. */
let handedBack = 0;
/** Whether it is time to ({@link handBack}): asked every few steps. */
export const handBackDue = (now = Date.now()): boolean => now - handedBack >= YIELD_MS;
/** Lets the event loop run once. An aborted plan rejects here: that is when a closed request's abort can have arrived. */
export async function handBack(signal?: AbortSignal): Promise<void> {
  await new Promise((r) => setImmediate(r));
  handedBack = Date.now();
  signal?.throwIfAborted();
}

/** The (jumps so far, fuel) pairs a leg's search has reached per star, and the test a new state must pass. */
export function reachedPairs(ship: NeutronShip, rangeWith: (fuel: number, over?: number) => number) {
  /*
    Per star, the (jumps so far, fuel) pairs already reached: a new one is kept only if no pair dominates it. More fuel
    is more jumps to come, less fuel a longer range: a pair dominates with fewer jumps, at least the fuel and at least
    the range (the same fuel, once the range follows the fuel).
  */
  type Pair = { g: number; fuel: number; over?: number };
  const reached = new Map<string, Pair[]>();
  /*
    With the drive's law fuel is counted in tonnes, and more fuel is always a heavier ship and a shorter range: no state
    ever beat another, and a plan across the galaxy kept them all (Sol to Beagle Point, 15.8 s for its first route,
    plan 1.3.4 S-3). Within RANGE_SLACK of the range the one with more fuel wins: the heavier, the safer of the two.
  */
  const slack = ship.law ? RANGE_SLACK : 0;
  const near = (a: Pair, b: Pair) => rangeWith(a.fuel, a.over) >= rangeWith(b.fuel, b.over) * (1 - slack) - 1e-9;
  const better = (p: Pair, q: Pair) => p.g <= q.g + 1e-9 && p.fuel >= q.fuel && near(p, q);
  const dominated = (key: string, g: number, fuel: number, over?: number) =>
    (reached.get(key) ?? []).some((p) => better(p, { g, fuel, over }));
  const remember = (key: string, g: number, fuel: number, over?: number) => {
    const made = { g, fuel, over };
    const list = (reached.get(key) ?? []).filter((p) => !better(made, p));
    list.push(made);
    reached.set(key, list);
  };
  /** A state from the open list that a cheaper one at its star, with its fuel at least, has overtaken since. */
  const overtaken = (u: Node) =>
    u.key !== "start" && (reached.get(u.key) ?? []).some((p) => p.g < u.g - 1e-9 && p.fuel >= u.fuel && near(p, u));
  return { dominated, remember, overtaken };
}

/** Puts a leg's first states on the open list: the start as it is, and scooped there where it can be. */
export function pushStartStates(
  open: Heap,
  from: LegStart,
  fuel: number,
  tank: number,
  ship: NeutronShip,
  h: (p: Pt) => number,
): void {
  const start: Node = {
    key: "start",
    star: from.star,
    pos: from.pos,
    g: 0,
    f: h(from.pos),
    fuel,
    arrive: fuel,
    over: from.over,
    prev: null,
    jumps: 0,
    boosted: 0,
    refuel: false,
    onWay: false,
  };
  open.push(start);
  /*
    Or scoop first, where the leg starts at a neutron star with its own scoopable star (plan 1.3.4 S-9): a re-plot
    made on a refuel stop, with less fuel than the plan had there, still says "scoop here" rather than going on dry.
  */
  const startScoop = from.star?.scoopLs;
  if (startScoop != null && startScoop <= MAX_SCOOP_LS && fuel < tank - 1e-9) {
    open.push({ ...start, fuel: tank, over: 0, g: REFUEL_COST, f: REFUEL_COST + h(from.pos), refuel: true });
    const half = Math.ceil(tank / 2);
    if (ship.halfTank && ship.rangeByFuel && half > fuel && half < tank)
      open.push({
        ...start,
        fuel: half,
        over: Math.max(0, fuel + (from.over ?? 0) - half),
        g: REFUEL_COST - HALF_TANK_EDGE,
        f: REFUEL_COST - HALF_TANK_EDGE + h(from.pos),
        refuel: true,
        half: true,
      });
  }
}
