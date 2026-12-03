/**
 * The neutron route search: the tank model, the open list, one leg and the whole route (split out of
 * neutronRoute.ts, 1.4.4 §4: moves only).
 */
import type { NeutronIndex, NeutronStar } from "./neutronIndex.js";
import {
  FSD_WARN,
  FUEL_SLOTS,
  HALF_TANK_EDGE,
  LAW_FIRST_EXPANSIONS,
  MAX_RESERVE,
  MAX_SCOOP_LS,
  NEIGHBOURS,
  type NeutronHop,
  type NeutronRoute,
  type NeutronShip,
  ON_WAY_COST,
  PASSES,
  PAST_REACH_COST,
  type Pt,
  RANGE_SLACK,
  REFINE_EXPANSIONS,
  REFINE_MS,
  REFINE_WEIGHTS,
  REFUEL_COST,
  SPARE_TANK,
  assertHopsFit,
  dist,
  jumpsFrom,
  rangeAt,
  refuels,
  superchargeReach,
  unique,
} from "./neutronRouteModel.js";

/**
 * The tank as the search counts it: in units of a `tank`-th of it (whole jumps a tank), what a hop burns in them, and
 * the range by them. Without the law a jump burns one unit and `rangeByFuel` gives the range; with it a supercharge
 * burns what its distance takes and the law gives the range.
 */
function tankModel(ship: NeutronShip) {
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
  return { tank, perU, rangeWith, boostBurn, burn, start, jumpsLeft, keep, inJumps };
}

interface Node {
  key: string;
  star: NeutronStar | null;
  pos: Pt;
  g: number;
  f: number;
  /** The fuel on leaving (after a refuel here), and on arrival before it. */
  fuel: number;
  arrive: number;
  prev: Node | null;
  jumps: number;
  boosted: number;
  refuel: boolean;
  /** Scooped to half a tank (`refuel` and less than full). */
  half?: boolean;
  onWay: boolean;
}

/** Before in the heap: lower f, and with `deeper` at equal f the state with more g, which reaches a goal sooner. */
const before = (x: Node, y: Node, deeper: boolean) =>
  x.f < y.f - 1e-9 || (deeper && x.f <= y.f + 1e-9 && x.g > y.g);

/** A small binary heap on f. */
class Heap {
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
class TopByGain<T extends { gain: number }> {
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

type Cand = { n: NeutronStar; gain: number; d: number };
/** A star's neighbours as the refining passes keep them, best gain first. */
type Kept = { stars: NeutronStar[]; gain: Float64Array; d: Float64Array };
type Leg = { nodes: Node[]; fuel: number; g: number };

/**
 * The fuel along a route found on the pessimistic model, recounted on the drive's law: what each hop really burns
 * and what is left, as the route being flown checks it (NeutronHop `fuelArrive`). The hops and their jumps stay.
 * Returns the fuel leaving the last node: the next leg starts from it (code review 2026-11-02).
 */
export function replayOnLaw(nodes: Node[], ship: NeutronShip): number {
  const { tank, perU, rangeWith, burn } = tankModel(ship);
  for (let k = 1; k < nodes.length; k++) {
    const prev = nodes[k - 1]!;
    const n = nodes[k]!;
    const d = dist(prev.pos, n.pos);
    const left = prev.fuel;
    const used = burn({ jumps: n.jumps, boosted: n.boosted }, d, left, rangeWith(left));
    const arrive = n.onWay ? Math.max(0, tank - perU) : Math.max(0, left - used);
    n.arrive = arrive;
    n.fuel = n.refuel ? (n.half ? Math.max(arrive, Math.ceil(tank / 2)) : tank) : arrive;
  }
  return nodes[nodes.length - 1]!.fuel;
}

/** One leg, from a point (a neutron star or not) to a point, with `fuel` jumps in the tank. Null when no safe way. */
/**
 * Where a leg ends. A waypoint with legs after it is reached with a jump of fuel (`arriveWith`, units) unless the next
 * leg can scoop there: a leg reaching it dry, unflagged, made the next one "unsafe" (review 2026-11-10 B6).
 */
type LegEnd = Pt & { arriveWith?: number };

export async function planLeg(
  index: Pick<NeutronIndex, "within"> & Partial<Pick<NeutronIndex, "eachToward">>,
  from: { pos: Pt; star: NeutronStar | null },
  to: LegEnd,
  ship: NeutronShip,
  fuel: number,
  budgetMs = REFINE_MS,
  /** Aborted: the search stops at its next yield and the plan rejects (the page that asked has gone). */
  signal?: AbortSignal,
): Promise<{ nodes: Node[]; fuel: number } | null> {
  // The neighbours of a star are the same in every pass: read once.
  const lists = new Map<string, Kept>();
  const began = Date.now();
  let best: Leg | null = null;
  /*
    The first route scoops to a full tank: the refining passes take a half tank only where it makes the route
    cheaper. Offered half tanks from the start, the greedy first passes took them where they cost jumps, and the
    switch made a route worse (owner's Mandalay, Sagittarius-Carina arm to Colonia: 94 jumps for 93, 7 more stops).
  */
  const first = ship.halfTank ? { ...ship, halfTank: false } : ship;
  const law = ship.law;
  /*
    On the law only the first, closer pass runs exact before the pessimistic one below: the greedier exact pass ran its
    60,000 steps out wherever the first one had (a plan from Lyaisa AU-R d4-1964 keeping 25 % took 11 s), and on the
    test routes the first one always found the route (docs/perf/_neutron-time.mts, unchanged).
  */
  for (const pass of law ? PASSES.slice(0, 1) : PASSES) {
    best = await searchLeg(index, from, to, first, fuel, pass.weight, law ? Math.min(pass.expansions, LAW_FIRST_EXPANSIONS) : pass.expansions, lists, Infinity, Infinity, signal);
    if (best) break;
  }
  /*
    No route on the drive's law (plan 1.3.5): a supercharge burns what its distance takes, so every hop leaves a
    slightly different tank and short supercharges keep more branches alive. On a ×4 ship with a 5-jump tank the passes
    ran out of steps before the end: the owner's own ship, Lyaisa AU-R d4-1964 to Colonia, got the game's plot (262
    jumps, none supercharged). Then the search runs pessimistic both ways, every supercharge at the drive's most fuel a
    jump and every jump at a full tank's range (the most fuel alone assumed a lighter ship than the real one, which
    reaches less far), and the route found is replayed on the law: the fuel the plan expects at each stop, and each
    hop's range, as the ship will have them. The real tank always holds at least the pessimistic one.
  */
  if (!best && law) {
    const safe = { ...first, law: { ...law, fuelT: () => law.perJumpT, rangeLy: () => law.rangeLy(law.tankT) } };
    for (const [k, pass] of PASSES.entries()) {
      // The last, greediest pass keeps its full count: it is the one that finds the route.
      const steps = k < PASSES.length - 1 ? Math.min(pass.expansions, LAW_FIRST_EXPANSIONS) : pass.expansions;
      best = await searchLeg(index, from, to, safe, fuel, pass.weight, steps, lists, Infinity, Infinity, signal);
      if (best) break;
    }
    // The next leg starts from the replayed tank, not the pessimistic one.
    if (best) best = { ...best, fuel: replayOnLaw(best.nodes, ship) };
    // Nothing even so: the greedier exact pass, as before.
    for (const pass of best ? [] : PASSES.slice(1)) {
      best = await searchLeg(index, from, to, first, fuel, pass.weight, pass.expansions, lists, Infinity, Infinity, signal);
      if (best) break;
    }
  }
  if (!best) return null;
  /*
    The budget counts the first route's time too, the refining passes getting what is left and never less than a
    third: from the Sagittarius-Carina arm to Colonia the first route alone took 4 s, and the plan 7 (owner,
    2026-10-28 test round). Where the first route comes quickly (Sol to Colonia, under a second) nothing changes.
  */
  const deadline = Math.max(began + budgetMs, Date.now() + budgetMs / 3);
  for (let k = 0; k < REFINE_WEIGHTS.length; k++) {
    const now = Date.now();
    if (now >= deadline) break;
    // Its share of what is left: a pass stuck on a plateau must not starve the next weight.
    const until = now + (deadline - now) / (REFINE_WEIGHTS.length - k);
    const leg = await searchLeg(index, from, to, ship, fuel, REFINE_WEIGHTS[k]!, REFINE_EXPANSIONS, lists, best.g, until, signal);
    // Null: out of time or steps, or nothing cheaper exists.
    if (leg && leg.g < best.g - 1e-9) best = leg;
  }
  return best;
}

/** A search hands the server's event loop back this often (ms): the HUD and status keep flowing during a plan. */
const YIELD_MS = 15;

async function searchLeg(
  index: Pick<NeutronIndex, "within"> & Partial<Pick<NeutronIndex, "eachToward">>,
  from: { pos: Pt; star: NeutronStar | null },
  /** `arriveWith`: the fuel (units) the leg must reach its end with (a waypoint with legs after it, LegEnd). */
  to: LegEnd,
  ship: NeutronShip,
  fuel: number,
  weight: number,
  maxExpansions: number,
  lists: Map<string, Kept>,
  /** Only a route cheaper than this is wanted (a refining pass). */
  bound = Infinity,
  deadline = Infinity,
  signal?: AbortSignal,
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
  /*
    With predicted neutron stars in the index (server/predictedNeutrons.ts, `predicted`), the best 32 by gain fill
    with them, and none is a refuel stop (their scoopable stars are not known): a part tank then found no fuel-safe
    neutron way and went by the plain plot (a 60 ly ×4 ship with half a tank, 269 jumps against 137 without them).
    So some places stay for the stars the ship can scoop at. Plans without predicted stars pick as before.
  */
  const reserveFuel = ((index as { predicted?: number }).predicted ?? 0) > 0;
  // The first passes go by the full tank's reach, as before the range followed the fuel (greedier: they must finish
  // across sparse space); the refining ones by the bound above.
  const h = bound === Infinity ? (p: Pt) => (weight * dist(p, to)) / (boost * Math.max(1, ship.rangeLy)) : (p: Pt) => weight * least(p);
  // The first passes order states as they always did, so their route is the one plans had before the refining
  // passes (which can only improve on it); the refining ones go deeper first on a tie, a plateau of equal counts.
  const open = new Heap(bound !== Infinity);
  /*
    Per star, the (jumps so far, fuel) pairs already reached: a new one is kept only if no pair dominates it. More fuel
    is more jumps to come, less fuel a longer range: a pair dominates with fewer jumps, at least the fuel and at least
    the range (the same fuel, once the range follows the fuel).
  */
  const reached = new Map<string, { g: number; fuel: number }[]>();
  /*
    With the drive's law fuel is counted in tonnes, and more fuel is always a heavier ship and a shorter range: no state
    ever beat another, and a plan across the galaxy kept them all (Sol to Beagle Point, 15.8 s for its first route,
    plan 1.3.4 S-3). Within RANGE_SLACK of the range the one with more fuel wins: the heavier, the safer of the two.
  */
  const slack = ship.law ? RANGE_SLACK : 0;
  const near = (a: number, b: number) => rangeWith(a) >= rangeWith(b) * (1 - slack) - 1e-9;
  const better = (p: { g: number; fuel: number }, g: number, f: number) => p.g <= g + 1e-9 && p.fuel >= f && near(p.fuel, f);
  const dominated = (key: string, g: number, f: number) => (reached.get(key) ?? []).some((p) => better(p, g, f));
  const remember = (key: string, g: number, f: number) => {
    const list = (reached.get(key) ?? []).filter((p) => !better({ g, fuel: f }, p.g, p.fuel));
    list.push({ g, fuel: f });
    reached.set(key, list);
  };
  /*
    Neutron stars that bring the end nearer, the best by distance gained; further out when none is in reach (the
    bubble has 2 within 240 ly of Sol), the extra distance in normal jumps. Kept per star and range: a star is
    expanded again with other fuel, and building the list (thousands of stars near the core) was most of a plan's time.
  */
  const candidates = (u: Node, left: number, r: number, reach: number, isNeutron: boolean) => {
    const got = bound === Infinity ? firstCandidates(u, left, r, reach, isNeutron) : keptCandidates(u, left, r, reach, isNeutron);
    if (isNeutron && u.key !== "start") return got;
    /*
      Where no supercharge starts (a leg's start off a neutron star), the neutron stars a normal jump away go on
      whatever they gain: one next to the start brings the end no nearer by itself, and the gain rule left it out for
      one five jumps on (a guild mate, 2026-11-08: "instead of the neutron right next to the system I refueled at").
      And from a leg's start, the scoopable ones in one hop, behind too: a ship that missed a refuel, at a neutron
      star with fuel for one supercharge, could only go on dry, and the re-plot found no way at all (same report).
    */
    const have = new Set(got.cands.map((c) => c.n.i));
    const close: Cand[] = [];
    const scoop: Cand[] = [];
    const hop = isNeutron ? reach : r;
    for (const n of index.within(u.pos, hop)) {
      if (have.has(n.i) || n.i === u.star?.i) continue;
      const c = { n, gain: left - dist(n, to), d: dist(u.pos, n) };
      if (!isNeutron) close.push(c);
      if (u.key === "start" && n.scoopLs != null && n.scoopLs <= MAX_SCOOP_LS) scoop.push(c);
    }
    close.sort((a, b) => a.d - b.d);
    scoop.sort((a, b) => a.d - b.d);
    const extra = close.slice(0, NEIGHBOURS / 4);
    for (const c of scoop.slice(0, NEIGHBOURS / 4)) if (!extra.includes(c)) extra.push(c);
    return extra.length ? { ...got, cands: [...got.cands, ...extra] } : got;
  };
  /*
    The first passes pick neighbours as plans always did, from the stars in reach at this fuel, so their route is the
    one a plan had before the refining passes, which can then only improve on it.
  */
  const firstCandidates = (u: Node, left: number, r: number, reach: number, isNeutron: boolean) => {
    const hop = isNeutron ? reach : r;
    if (index.eachToward) {
      /*
        The same picks, without reading every star in reach: pick() takes the best 32 by gain in reach and the best
        32 further out, so only those are kept, and the walk skips what cannot beat them. Reading and sorting all of
        them took a plan from the Sagittarius-Carina arm to Colonia over 6 s before the time budget began (owner's
        route, 2026-10-28; docs/perf/_nr-bench.mts).
      */
      const min = r * 0.5;
      const inHop = new TopByGain<Cand>(NEIGHBOURS);
      const out = new TopByGain<Cand>(NEIGHBOURS);
      const fuelStops = new TopByGain<Cand>(reserveFuel ? FUEL_SLOTS : 0);
      for (const radius of [reach, reach * 2, reach * 4, Math.max(reach * 4, 1500)]) {
        inHop.clear();
        out.clear();
        fuelStops.clear();
        index.eachToward(
          u.pos,
          radius,
          to,
          (n, gain, d) => {
            if (gain <= min || n.i === u.star?.i) return;
            const c = { n, gain, d };
            (d <= hop ? inHop : out).add(c);
            if (reserveFuel && d <= hop && refuels(n)) fuelStops.add(c);
          },
          (near) =>
            Math.max(min, near <= hop ? Math.min(inHop.floor(), out.floor(), reserveFuel ? fuelStops.floor() : Infinity) : out.floor()),
        );
        if (inHop.count + out.count >= 8) break;
      }
      return pick(unique([...inHop.items, ...out.items, ...fuelStops.items]).sort((a, b) => b.gain - a.gain), r, hop);
    }
    let all: Cand[] = [];
    for (const radius of [reach, reach * 2, reach * 4, Math.max(reach * 4, 1500)]) {
      all = [];
      for (const n of index.within(u.pos, radius)) {
        const gain = left - dist(n, to);
        if (gain > r * 0.5 && n.i !== u.star?.i) all.push({ n, gain, d: dist(u.pos, n) });
      }
      if (all.length >= 8) break;
    }
    all.sort((a, b) => b.gain - a.gain);
    return pick(all, r, hop);
  };
  const keptCandidates = (u: Node, left: number, r: number, reach: number, isNeutron: boolean) => {
    let all = lists.get(u.key);
    if (!all) {
      /*
        Read once per star at the longest range any fuel gives (a star is expanded again with other fuel), keeping
        only the best by gain: overall, and among the ones in reach at any fuel. Near the core a supercharge reaches
        thousands of neutron stars, and sorting them all on every expansion was most of a plan's time.
      */
      const most = boost * maxR;
      const sure = (isNeutron ? boost : 1) * minR;
      const best = new TopByGain<Cand>(NEIGHBOURS * 1.5);
      const inReach = new TopByGain<Cand>(NEIGHBOURS);
      const fuelStops = new TopByGain<Cand>(reserveFuel ? FUEL_SLOTS : 0);
      for (const radius of [most, most * 2, most * 4, Math.max(most * 4, 1500)]) {
        best.clear();
        inReach.clear();
        fuelStops.clear();
        const visit = (n: NeutronStar, gain: number, d: number) => {
          if (n.i === u.star?.i) return;
          const near = d <= sure;
          const fuelStop = reserveFuel && near && refuels(n) && fuelStops.takes(gain);
          if (!best.takes(gain) && !(near && inReach.takes(gain)) && !fuelStop) return;
          const c = { n, gain, d };
          best.add(c);
          if (near) inReach.add(c);
          if (fuelStop) fuelStops.add(c);
        };
        if (index.eachToward)
          index.eachToward(u.pos, radius, to, visit, (near) =>
            near <= sure
              ? Math.min(best.floor(), inReach.floor(), reserveFuel ? fuelStops.floor() : Infinity)
              : best.floor(),
          );
        else
          for (const n of index.within(u.pos, radius)) {
            const gain = left - dist(n, to);
            if (gain > 0) visit(n, gain, dist(u.pos, n));
          }
        // Further out only where too few make progress (the best kept hold them if there are 8), as before.
        if (best.items.filter((c) => c.gain > minR * 0.5).length >= 8) break;
      }
      const seen = new Set<number>();
      const merged = [...best.items, ...inReach.items, ...fuelStops.items].filter((c) => !seen.has(c.n.i) && seen.add(c.n.i));
      merged.sort((a, b) => b.gain - a.gain);
      // Kept compact for the whole leg (tens of thousands of stars on a long one): the stars and two number arrays.
      all = {
        stars: merged.map((c) => c.n),
        gain: Float64Array.from(merged, (c) => c.gain),
        d: Float64Array.from(merged, (c) => c.d),
      };
      lists.set(u.key, all);
    }
    const out: Cand[] = [];
    for (let k = 0; k < all.stars.length; k++) out.push({ n: all.stars[k]!, gain: all.gain[k]!, d: all.d[k]! });
    return pick(out, r, isNeutron ? reach : r);
  };
  /*
    The ones a supercharge reaches stay, however far the search looked: ranked by gain alone, a crowd further out
    took all 32 places, and the plan went by hops of one supercharge and the game's plot for the rest (a tester's
    Caspian, 2026-10-28: "the next in line was 905 ly away", where a neutron star in reach went on).
  */
  const pick = (all: Cand[], r: number, hop: number) => {
    const near: Cand[] = [];
    const far: Cand[] = [];
    for (const c of all) {
      if (c.gain <= r * 0.5) break;
      if (c.d <= hop) {
        if (near.length < NEIGHBOURS) near.push(c);
      } else if (far.length < NEIGHBOURS) far.push(c);
      if (near.length >= NEIGHBOURS && far.length >= NEIGHBOURS / 4) break;
    }
    // With predicted neutron stars about (none of them a refuel stop), the ones the ship can scoop at stay in.
    if (reserveFuel) {
      let kept = 0;
      for (const c of all)
        if (kept < FUEL_SLOTS && c.d <= hop && c.gain > r * 0.5 && refuels(c.n) && !near.includes(c)) {
          near.push(c);
          kept++;
        }
    }
    return {
      cands: [...near, ...far.slice(0, Math.max(NEIGHBOURS / 4, NEIGHBOURS - near.length))],
      anyNear: near.length > 0,
    };
  };
  const start: Node = {
    key: "start",
    star: from.star,
    pos: from.pos,
    g: 0,
    f: h(from.pos),
    fuel,
    arrive: fuel,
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
    open.push({ ...start, fuel: tank, g: REFUEL_COST, f: REFUEL_COST + h(from.pos), refuel: true });
    const half = Math.ceil(tank / 2);
    if (ship.halfTank && ship.rangeByFuel && half > fuel && half < tank)
      open.push({
        ...start,
        fuel: half,
        g: REFUEL_COST - HALF_TANK_EDGE,
        f: REFUEL_COST - HALF_TANK_EDGE + h(from.pos),
        refuel: true,
        half: true,
      });
  }
  let expansions = 0;
  let lastYield = Date.now();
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
    expansions++;
    if ((expansions & 63) === 0) {
      const now = Date.now();
      if (now > deadline) break;
      if (now - lastYield >= YIELD_MS) {
        await new Promise((r) => setImmediate(r));
        lastYield = Date.now();
        // Looked at after the yield: that is when a closed request's abort can have arrived (review 2026-11-10 B13).
        signal?.throwIfAborted();
      }
    }
    const isNeutron = u.star != null;
    const left = dist(u.pos, to);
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
      // Reaching a scoopable star on the way takes a jump of fuel itself, on top of the supercharge (review 1.2.16).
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
    const { cands, anyNear } = candidates(u, left, r, reach, isNeutron);
    // A hop past reach costs more only where one in reach goes on: in sparse space every hop is past reach, and the
    // cost on each ran the search out of steps (Sol to Beagle Point, 60 ly x4: the plain plot).
    const pastReach = isNeutron && anyNear ? PAST_REACH_COST : 0;
    for (const { n } of cands) {
      const d = dist(u.pos, n);
      const j = jumpsFrom(isNeutron, d, r, boost);
      const arrive = afterHop(j, d);
      if (!arrive) continue;
      const key = `n${n.i}`;
      // Arrive as is (with fuel for at least one more jump), or scoop the system's own star and leave full.
      const base =
        u.g + cost(j, d) + (arrive.onWay ? ON_WAY_COST : 0) + (j.boosted && j.jumps > 1 ? pastReach : 0);
      const options: { fuel: number; g: number; refuel: boolean; half?: boolean }[] = [];
      if (arrive.fuel >= perU - 1e-9) options.push({ fuel: arrive.fuel, g: base, refuel: false });
      if (n.scoopLs != null && n.scoopLs <= MAX_SCOOP_LS && arrive.fuel < tank) {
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
  lastLegStats = { expansions, open: open.size };
  return null;
}

/** For probes: how far the last failed leg got. */
export let lastLegStats: { expansions: number; open: number } | null = null;

/** The whole route through the waypoints in order (the first is where the ship starts). */
export async function planNeutronRoute(
  index: Pick<NeutronIndex, "within" | "nameOf"> & Partial<Pick<NeutronIndex, "eachToward" | "addressOf">>,
  waypoints: { name: string; x: number; y: number; z: number; address?: number }[],
  ship: NeutronShip,
  /** Time for the refining passes (ms): a re-plot in flight wants the next stop soon more than a jump less. */
  refineMs = REFINE_MS,
  /** Aborted: the plan rejects at the search's next yield instead of running on for nobody. */
  signal?: AbortSignal,
): Promise<NeutronRoute> {
  const r = Math.max(1, ship.rangeLy);
  const hops: NeutronHop[] = [];
  const first = waypoints[0]!;
  let health = ship.fsdHealth ?? null;
  const wear = ship.wearPerBoost ?? null;
  hops.push({
    name: first.name,
    x: first.x,
    y: first.y,
    z: first.z,
    kind: "start",
    jumps: 0,
    boosted: 0,
    distanceLy: 0,
    refuel: false,
    scoopOnWay: false,
    scoopLs: null,
    jumpsLeft: ship.jumpsNow,
    fsdHealth: health,
  });
  const fuelModel = tankModel(ship);
  let fuel = fuelModel.start;
  hops[0]!.fuelArrive = hops[0]!.fuelLeave = fuelModel.inJumps(fuel);
  /*
    A leg that starts at a neutron star (the ship sits at one, or a stop is one) supercharges there: without it the
    first hop was planned as normal jumps (review 1.2.16).
  */
  const neutronAt = (p: Pt): NeutronStar | null => {
    let best: NeutronStar | null = null;
    for (const n of index.within(p, 0.25)) if (!best || dist(n, p) < dist(best, p)) best = n;
    return best;
  };
  const tank = fuelModel.tank;
  let from: { pos: Pt; star: NeutronStar | null } = { pos: first, star: neutronAt(first) };
  const unsafeLegs: number[] = [];
  const reserveDropped: number[] = [];
  let plainJumps = 0;
  for (let w = 1; w < waypoints.length; w++) {
    signal?.throwIfAborted();
    const to = waypoints[w]!;
    plainJumps += Math.ceil(dist(from.pos, to) / r - 1e-9);
    const scoopThere = neutronAt(to)?.scoopLs;
    const goesOn = w < waypoints.length - 1 && !(scoopThere != null && scoopThere <= MAX_SCOOP_LS);
    const end: LegEnd = goesOn ? { ...to, arriveWith: fuelModel.perU } : to;
    let leg = await planLeg(index, from, end, ship, fuel, refineMs / (waypoints.length - 1), signal);
    // No way leaves a jump of fuel there: reached as before (the next leg says how it goes on).
    if (!leg && goesOn) leg = await planLeg(index, from, to, ship, fuel, refineMs / (waypoints.length - 1), signal);
    // No way keeps the reserve (the tank already under it, no scoopable neutron star in reach): without it, said.
    if (!leg && ship.reserve) {
      leg = await planLeg(index, from, to, { ...ship, reserve: 0 }, fuel, refineMs / (waypoints.length - 1), signal);
      if (leg) reserveDropped.push(w);
    }
    if (!leg) {
      // No fuel-safe neutron way: the plain plot, flagged.
      unsafeLegs.push(w);
      const legRange = fuelModel.rangeWith(fuel);
      const legLy = dist(from.pos, to);
      const j = jumpsFrom(from.star != null, legLy, legRange, ship.boost ?? 4);
      if (j.boosted && health != null && wear != null) health -= wear;
      // More jumps than the fuel aboard: scooped on the way, so the tank is about full after (not empty).
      const used = fuelModel.burn(j, legLy, fuel, legRange);
      const onWay = used > fuel + 1e-9;
      fuel = onWay ? Math.max(0, tank - 1) : fuel - used;
      hops.push({
        name: to.name,
        ...(to.address ? { address: to.address } : {}),
        x: to.x,
        y: to.y,
        z: to.z,
        kind: "waypoint",
        jumps: j.jumps,
        boosted: j.boosted,
        distanceLy: Math.round(dist(from.pos, to)),
        refuel: false,
        scoopOnWay: onWay,
        scoopLs: null,
        jumpsLeft: fuelModel.jumpsLeft(fuel),
        fuelArrive: fuelModel.inJumps(fuel),
        fuelLeave: fuelModel.inJumps(fuel),
        rangeLy: Math.round(legRange * 10) / 10,
        fsdHealth: health,
      });
      from = { pos: to, star: neutronAt(to) };
      continue;
    }
    // The leg scoops where it starts (searchLeg's second start): that stop, the start or the last leg's end, says so.
    const head = leg.nodes[0]!;
    if (head.refuel) {
      const at = hops[hops.length - 1]!;
      at.refuel = true;
      if (head.half) at.refuelHalf = true;
      at.scoopLs = from.star?.scoopLs ?? null;
      at.jumpsLeft = fuelModel.jumpsLeft(head.fuel);
      at.fuelLeave = fuelModel.inJumps(head.fuel);
    }
    let prevPos = from.pos;
    // The fuel aboard as each hop leaves: the leg's start, then what the hop before arrived with (or scooped to).
    let leaving = head.fuel;
    for (const n of leg.nodes.slice(1)) {
      if (n.boosted && health != null && wear != null) health = Math.max(0, health - wear * n.boosted);
      const isEnd = n.key === "goal";
      hops.push({
        name: isEnd ? to.name : index.nameOf(n.star!.i),
        x: n.pos.x,
        y: n.pos.y,
        z: n.pos.z,
        kind: isEnd ? "waypoint" : "neutron",
        jumps: n.jumps,
        boosted: n.boosted,
        distanceLy: Math.round(dist(prevPos, n.pos)),
        refuel: n.refuel,
        ...(n.half ? { refuelHalf: true } : {}),
        scoopOnWay: n.onWay,
        scoopLs: n.star?.scoopLs ?? null,
        jumpsLeft: fuelModel.jumpsLeft(n.fuel),
        fuelArrive: fuelModel.inJumps(n.arrive),
        fuelLeave: fuelModel.inJumps(n.fuel),
        rangeLy: Math.round(fuelModel.rangeWith(leaving) * 10) / 10,
        fsdHealth: health,
        ...(isEnd ? (to.address ? { address: to.address } : {}) : index.addressOf ? { address: index.addressOf(n.star!.i) } : {}),
        ...(!isEnd && n.star?.chance != null ? { chance: Math.round(n.star.chance * 1000) / 1000 } : {}),
      });
      prevPos = n.pos;
      leaving = n.fuel;
    }
    fuel = leg.fuel;
    from = { pos: to, star: neutronAt(to) };
  }
  const repairBefore = hops.findIndex((h) => h.fsdHealth != null && h.fsdHealth < FSD_WARN);
  // A hop the game cannot fly in its jumps is a planner fault: refused here, not shown (owner, 2026-11-30).
  assertHopsFit(hops, r, ship.boost ?? 4);
  return {
    hops,
    jumps: hops.reduce((a, h) => a + h.jumps, 0),
    boosted: hops.reduce((a, h) => a + h.boosted, 0),
    distanceLy: hops.reduce((a, h) => a + h.distanceLy, 0),
    plainJumps,
    refuels: hops.filter((h) => h.refuel).length,
    repairBefore: repairBefore >= 0 ? repairBefore : null,
    unsafeLegs,
    ...(reserveDropped.length ? { reserveDropped } : {}),
  };
}
