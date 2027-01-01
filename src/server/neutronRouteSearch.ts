/**
 * The neutron route: how one leg is planned (planLeg) and the whole route through its waypoints. The search itself is in
 * neutronLegSearch.ts, a leg in parts and its shorter stretches in neutronLegParts.ts, the tank model and the search
 * state in neutronSearchParts.ts, the candidate picks in neutronLegCandidates.ts.
 */
import type { NeutronStar } from "./neutronIndex.js";
import type { PlannerIndex } from "./predictedNeutrons.js";
import {
  assertHopsFit,
  dist,
  EXACT_PARTS,
  EXACT_SHARE,
  jumpsFrom,
  marginOf,
  PASSES,
  QUICK_PARTS,
  REFINE_EXPANSIONS,
  MS_PER_LY,
  REFINE_MS,
  type NeutronHop,
  type NeutronRoute,
  type NeutronShip,
  type Pt,
  MAX_SCOOP_LS,
  SWEEP,
  WHOLE_LEG,
} from "./neutronRouteModel.js";
import { FSD_WARN } from "../shared/fsdWear.js";
import { jumpsForLy } from "../shared/jumpRange.js";
import { type Leg, type LegEnd, type LegStart, type Node, tankModel } from "./neutronSearchParts.js";
import { searchLeg } from "./neutronLegSearch.js";
import { beamLeg, MAP_FROM_LY } from "./neutronLegBeam.js";
import { CLOSE_READING, type MapReading } from "./neutronDensity.js";
import { legInParts, legLists, shorterStretches } from "./neutronLegParts.js";

/**
 * The fuel along a route found on the pessimistic model, recounted on the drive's law: what each hop really burns
 * and what is left, as the route being flown checks it (NeutronHop `fuelArrive`). The hops and their jumps stay.
 * Returns the fuel leaving the last node: the next leg starts from it.
 */
export function replayOnLaw(nodes: Node[], ship: NeutronShip): number {
  const { tank, perU, sureRange, burn, unspent } = tankModel(ship);
  for (let k = 1; k < nodes.length; k++) {
    const prev = nodes[k - 1]!;
    const n = nodes[k]!;
    const d = dist(prev.pos, n.pos);
    const left = prev.fuel;
    const r = sureRange(left, prev.over);
    const used = burn(n, d, left, r);
    const arrive = n.onWay ? Math.max(0, tank - perU) : Math.max(0, left - used);
    const most = n.onWay ? tank : arrive + (prev.over ?? 0) + unspent(n, d, left);
    n.arrive = arrive;
    n.fuel = n.refuel ? (n.half ? Math.max(arrive, Math.ceil(tank / 2)) : tank) : arrive;
    n.over = Math.max(0, most - n.fuel);
  }
  return nodes[nodes.length - 1]!.fuel;
}

/**
 * One leg, from a point (a neutron star or not) to a point, with `fuel` jumps in the tank. Null when no safe way. The
 * whole leg in one sweep first (neutronLegBeam.ts), made shorter stretch by stretch; the searches in parts where the
 * sweep gets nowhere, and beside it on a leg short enough to leave the time: near a lone way in or out they find now
 * and then what the sweep passed by.
 */
export async function planLeg(
  index: Parameters<typeof beamLeg>[0] & Pick<PlannerIndex, "addAlong" | "predicted">,
  from: LegStart,
  to: LegEnd,
  ship: NeutronShip,
  fuel: number,
  budgetMs = Math.max(REFINE_MS, dist(from.pos, to) * MS_PER_LY),
  /** Aborted: the search stops at its next yield and the plan rejects (the page that asked has gone). */
  signal?: AbortSignal,
): Promise<{ nodes: Node[]; fuel: number } | null> {
  const began = Date.now();
  // Two sweeps where the leg goes by the map of the stars and has the time, each with its own reading of it.
  const ly = dist(from.pos, to);
  const twice = ly >= MAP_FROM_LY && budgetMs >= ly * MS_PER_LY;
  const sweep = (share: number, reading?: MapReading) =>
    beamLeg(index, from, to, withoutHalf(ship), fuel, Date.now() + budgetMs * share, signal, reading);
  let swept = budgetMs > 0 ? await sweep(twice ? SWEEP.each : SWEEP.share) : null;
  if (twice) {
    const other = await sweep(SWEEP.each, CLOSE_READING);
    if (other && (!swept || other.g < swept.g - 1e-9)) swept = other;
  }
  const short = Date.now() - began < budgetMs * SWEEP.short;
  // The predicted neutron stars along the way found: on a long leg that is often far from the straight line.
  await index.addAlong?.(swept ? swept.nodes.map((n) => n.pos) : [from.pos, to], signal);
  if (!swept) return legByParts(index, from, to, ship, fuel, budgetMs, signal);
  const until = short ? began + budgetMs / 2 : Math.max(began + budgetMs, Date.now() + budgetMs / 3);
  const best = await shorterStretches(index, swept, to, ship, until, signal);
  if (!short) return best;
  const other = await legByParts(index, from, to, ship, fuel, Math.max(1, began + budgetMs - Date.now()), signal);
  return other && other.g < best.g - 1e-9 ? other : best;
}

/** The first route scoops to a full tank; half a tank only where a stretch gets cheaper by it (shorterStretches). */
const withoutHalf = (ship: NeutronShip): NeutronShip => (ship.halfTank ? { ...ship, halfTank: false } : ship);

/** One leg by the searches in parts: a quick route, looks for a cheaper one, and the best made shorter in the time left. */
async function legByParts(
  index: Parameters<typeof searchLeg>[0],
  from: LegStart,
  to: LegEnd,
  ship: NeutronShip,
  fuel: number,
  budgetMs: number,
  signal?: AbortSignal,
): Promise<Leg | null> {
  const began = Date.now();
  const first = withoutHalf(ship);
  const law = ship.law;
  /*
    On the drive's law a supercharge burns what its distance takes, so every hop leaves a slightly different tank and a
    search keeps many branches alive. Pessimistic both ways (every supercharge at the drive's most fuel a jump, every
    jump at a full tank's range) it is quick, and the route is replayed on the law: the real tank holds at least that.
  */
  const safe = law ? { ...first, law: { ...law, fuelT: () => law.perJumpT, rangeLy: () => law.rangeLy(law.tankT) } } : first;
  let best = await legInParts(index, from, to, safe, fuel, QUICK_PARTS, Infinity, signal);
  // The next leg starts from the replayed tank, not the pessimistic one.
  if (best && law) best = { ...best, fuel: replayOnLaw(best.nodes, ship) };
  if (best && budgetMs > 0) {
    // One look for a cheaper way over the whole leg: where it is found at all, it is found soon.
    const { weight, share } = WHOLE_LEG;
    const whole = await searchLeg(index, from, to, ship, fuel, weight, REFINE_EXPANSIONS, legLists(), best.g, Date.now() + budgetMs * share, signal);
    if (whole && whole.g < best.g - 1e-9) best = whole;
  }
  if (!best || (law && budgetMs > 0)) {
    const exact = await legInParts(index, from, to, first, fuel, EXACT_PARTS, best ? began + budgetMs * EXACT_SHARE : Infinity, signal);
    if (exact && (!best || exact.g < best.g - 1e-9)) best = exact;
  }
  best ??= await legInOne(index, from, to, first, law ? safe : null, fuel, signal);
  if (!best) return null;
  // The first route's time counts, but at least a third of the budget goes to making it shorter.
  return shorterStretches(index, best, to, ship, Math.max(began + budgetMs, Date.now() + budgetMs / 3), signal);
}

/** The whole leg in one search, for where a part could not get on: closer to the best first, then greedier. */
async function legInOne(
  index: Parameters<typeof searchLeg>[0],
  from: LegStart,
  to: LegEnd,
  ship: NeutronShip,
  /** The ship counted pessimistically, where it has the drive's law. */
  safe: NeutronShip | null,
  fuel: number,
  signal?: AbortSignal,
): Promise<Leg | null> {
  const lists = legLists();
  for (const counted of safe ? [safe, ship] : [ship])
    for (const pass of PASSES) {
      const leg = await searchLeg(index, from, to, counted, fuel, pass.weight, pass.expansions, lists, Infinity, Infinity, signal);
      if (leg) return counted === safe ? { ...leg, fuel: replayOnLaw(leg.nodes, ship) } : leg;
    }
  return null;
}

/** The whole route through the waypoints in order (the first is where the ship starts). */
export async function planNeutronRoute(
  index: PlannerIndex,
  waypoints: { name: string; x: number; y: number; z: number; address?: number }[],
  ship: NeutronShip,
  /** Time for all legs together (ms), by their lengths if not given: a re-plot in flight wants the next stop soon more than a jump less. */
  refineMs?: number,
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
  let from: LegStart = { pos: first, star: neutronAt(first) };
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
    const legs = waypoints.length - 1;
    const ms = refineMs != null ? refineMs / legs : Math.max(REFINE_MS / legs, dist(from.pos, to) * MS_PER_LY);
    let leg = await planLeg(index, from, end, ship, fuel, ms, signal);
    // No way leaves a jump of fuel there: reached as before (the next leg says how it goes on).
    if (!leg && goesOn) leg = await planLeg(index, from, to, ship, fuel, ms, signal);
    // No way keeps the reserve (the tank already under it, no scoopable neutron star in reach): without it, said.
    if (!leg && ship.reserve) {
      leg = await planLeg(index, from, to, { ...ship, reserve: 0 }, fuel, ms, signal);
      if (leg) reserveDropped.push(w);
    }
    if (!leg) {
      // No fuel-safe neutron way: the plain plot, flagged.
      unsafeLegs.push(w);
      // With less than a jump of fuel the range is next to nothing: the way is counted as flown once scooped.
      const legRange = Math.max(fuelModel.sureRange(fuel, from.over), fuelModel.sureRange(tank));
      const legLy = dist(from.pos, to);
      const j = jumpsFrom(from.star != null, legLy, legRange, ship.boost ?? 4, marginOf(ship));
      if (j.boosted && health != null && wear != null) health = Math.max(0, health - wear);
      // More jumps than the fuel aboard: scooped on the way, so the tank is about full after (not empty).
      const used = fuelModel.burn(j, legLy, fuel, legRange);
      const onWay = used > fuel + 1e-9;
      const over = !ship.law ? undefined : onWay ? 1 : (from.over ?? 0) + fuelModel.unspent(j, legLy, fuel);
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
      from = { pos: to, star: neutronAt(to), over };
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
    let leaving = head;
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
        rangeLy: Math.round(fuelModel.sureRange(leaving.fuel, leaving.over) * 10) / 10,
        fsdHealth: health,
        ...(isEnd ? (to.address ? { address: to.address } : {}) : index.addressOf ? { address: index.addressOf(n.star!.i) } : {}),
        ...(!isEnd && n.star?.routeOnly ? { routeOnly: true } : {}),
        ...(!isEnd && n.star?.chance != null ? { chance: Math.round(n.star.chance * 1000) / 1000 } : {}),
      });
      prevPos = n.pos;
      leaving = n;
    }
    fuel = leg.fuel;
    from = { pos: to, star: neutronAt(to), over: leg.nodes[leg.nodes.length - 1]!.over };
  }
  // A supercharge at a star the ship does not arrive at: the stop says which one.
  for (const [i, h] of hops.entries()) {
    const second = hops[i + 1]?.boosted ? neutronAt(h)?.second : null;
    if (second) h.second = second;
  }
  const repairBefore = hops.findIndex((h) => h.fsdHealth != null && h.fsdHealth < FSD_WARN);
  // A hop the game cannot fly in its jumps is a planner fault: refused here, not shown (owner, 2026-11-30).
  assertHopsFit(hops, r, ship.boost ?? 4, marginOf(ship));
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
    ...(ship.law ? { margin: marginOf(ship) } : {}),
  };
}
