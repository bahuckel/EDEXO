/**
 * The neutron route search: one leg and the whole route (split out of neutronRoute.ts, 1.4.4 §4: moves only). The
 * tank model, the search state and the leg's first states are in neutronSearchParts.ts, the candidate picks in
 * neutronLegCandidates.ts (1.4.4 §4).
 */
import type { NeutronIndex, NeutronStar } from "./neutronIndex.js";
import {
  assertHopsFit,
  dist,
  HALF_TANK_EDGE,
  jumpsFrom,
  LAW_FIRST_EXPANSIONS,
  ON_WAY_COST,
  PASSES,
  PAST_REACH_COST,
  REFINE_EXPANSIONS,
  REFINE_MS,
  REFINE_WEIGHTS,
  REFUEL_COST,
  refuels,
  superchargeReach,
  type NeutronHop,
  type NeutronRoute,
  type NeutronShip,
  type Pt,
  MAX_SCOOP_LS,
} from "./neutronRouteModel.js";
import { FSD_WARN } from "../shared/fsdWear.js";
import { jumpsForLy } from "../shared/jumpRange.js";
import {
  Heap,
  type Kept,
  type Leg,
  type LegEnd,
  type Node,
  pushStartStates,
  reachedPairs,
  tankModel,
} from "./neutronSearchParts.js";
import { legCandidates, type Picked } from "./neutronLegCandidates.js";

/** A leg's neighbour lists, shared by its passes: the refining passes' per star, the first passes' per star and range. */
type LegLists = { kept: Map<string, Kept>; first: Map<string, Picked> };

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
  // The neighbours of a star are the same in every pass: read once (the first passes' per star and range).
  const lists: LegLists = { kept: new Map<string, Kept>(), first: new Map<string, Picked>() };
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
    60,000 steps out wherever the first one had (one plan keeping 25 % took 11 s), and on the
    test routes the first one always found the route (docs/perf/_neutron-time.mts, unchanged).
  */
  for (const pass of law ? PASSES.slice(0, 1) : PASSES) {
    best = await searchLeg(index, from, to, first, fuel, pass.weight, law ? Math.min(pass.expansions, LAW_FIRST_EXPANSIONS) : pass.expansions, lists, Infinity, Infinity, signal);
    if (best) break;
  }
  /*
    No route on the drive's law (plan 1.3.5): a supercharge burns what its distance takes, so every hop leaves a
    slightly different tank and short supercharges keep more branches alive. On a ×4 ship with a 5-jump tank the passes
    ran out of steps before the end: such a ship on the way to Colonia got the game's plot (262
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
  lists: LegLists,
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
        u.g + cost(j, d) + (arrive.onWay ? ON_WAY_COST : 0) + (j.boosted && j.jumps > 1 ? pastReach : 0);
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
    plainJumps += jumpsForLy(dist(from.pos, to), r);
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
