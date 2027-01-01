/**
 * Around a neutron route: the order of its stops, and the jumponium that shortens it (split out of
 * neutronRoute.ts, 1.4.4 §4: moves only).
 */
import {
  INJECTIONS,
  injectionsToSaveJump,
  jumpElement,
  type InjectionSave,
  type InjectionTier,
  type JumpElement,
} from "../shared/jumponium.js";
import {
  type HopFuelT,
  type NeutronHop,
  type NeutronRoute,
  type Pt,
  assertHopsFit,
  dist,
  superchargeReach,
} from "./neutronRouteModel.js";

/** The hops with their fuel in tonnes, from the most a jump spends (t); as they are where that is unknown. */
export function inTonnes<T extends Pick<NeutronHop, "fuelArrive" | "fuelLeave" | "scoopOnWay">>(hops: T[], perJumpT: number | null | undefined): (T & { fuelT?: HopFuelT })[] {
  if (!perJumpT || !(perJumpT > 0)) return hops;
  const t = (jumps: number) => Math.round(jumps * perJumpT * 10) / 10;
  return hops.map((h, i) => {
    if (h.fuelArrive == null) return h;
    const before = hops[i - 1]?.fuelLeave;
    // Scooped on the way: what was spent since the hop before is not the difference.
    const used = before == null || h.scoopOnWay ? 0 : Math.max(0, before - h.fuelArrive);
    return { ...h, fuelT: { left: t(h.fuelArrive), used: t(used), jump: t(1) } };
  });
}

/** Waypoints in the shortest straight-line order, the first and the last kept (up to 8 in between: every order). */
export function optimiseOrder<T extends Pt>(points: T[]): T[] {
  if (points.length <= 3) return points;
  const mid = points.slice(1, -1);
  if (mid.length > 8) return points;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  let bestOrder = mid;
  let bestLen = Infinity;
  const perm = (arr: T[], k: number) => {
    if (k === arr.length) {
      let len = dist(first, arr[0]!);
      for (let i = 1; i < arr.length; i++) len += dist(arr[i - 1]!, arr[i]!);
      len += dist(arr[arr.length - 1]!, last);
      if (len < bestLen) {
        bestLen = len;
        bestOrder = [...arr];
      }
      return;
    }
    for (let i = k; i < arr.length; i++) {
      [arr[k], arr[i]] = [arr[i]!, arr[k]!];
      perm(arr, k + 1);
      [arr[k], arr[i]] = [arr[i]!, arr[k]!];
    }
  };
  perm([...mid], 0);
  return [first, ...bestOrder, last];
}

/**
 * Per hop, the FSD injections that would take a jump off its normal jumps (shared/jumponium.ts): after a supercharge
 * the rest of the hop is normal jumps (`jumps - 1` of them past 4R), else all of it. A hop that scoops on the way keeps
 * the two normal jumps it needs a star between (neutronRouteSearch.ts `afterHop`).
 */
export function routeInjections(hops: readonly NeutronHop[], rangeLy: number, boost = 4): InjectionSave[][] {
  return hops.map((h, i) => {
    if (i === 0 || h.jumps < 2) return [];
    if (h.scoopOnWay && h.jumps - h.boosted <= 2) return [];
    const d = dist(hops[i - 1]!, h);
    // The range the hop was planned with (a part tank reaches further), as the plan's check counts it.
    const r = h.rangeLy ?? rangeLy;
    const normalLy = h.boosted ? d - superchargeReach(r, boost) : d;
    return injectionsToSaveJump(normalLy, h.jumps - h.boosted, r);
  });
}

/** A hop planned with an FSD injection ("Use Jumponium", owner 2026-10-13): what it takes, one jump fewer. */
export type JumpHop = NeutronHop & { inject: InjectionSave | null };

export interface JumponiumPlan {
  /** Jumps the injections take off the route. */
  saved: number;
  /** Injections of each tier the route uses. */
  used: Record<InjectionTier, number>;
  /** The materials they take, by element. */
  needs: Partial<Record<JumpElement, number>>;
  /** Hops where an injection would take a jump off but the materials held do not cover it (0 without a stock). */
  short: number;
}

/**
 * The route flown with FSD injections: on every hop where one takes a jump off, the cheapest way by material rarity
 * (the recipe's grades summed: basic 5, standard 11, premium 16 an injection), and that jump taken off. Fuel stays as
 * planned (one jump fewer only leaves more in the tank).
 *
 * With `stock` (the materials held, from the journals) only what they make (owner, 2026-10-15: "fix jumponium use when
 * not available"): the hops whose cheapest way costs least go first, each taking the cheapest tier the materials left
 * still cover, so the most jumps are saved; a hop nothing covers keeps its jumps and counts in `short`. Without a stock
 * (no Materials line read yet) every hop is planned, as before.
 */
export function applyJumponium(
  route: NeutronRoute,
  rangeLy: number,
  boost = 4,
  recipe: (t: InjectionTier) => Partial<Record<JumpElement, number>> = (t) => INJECTIONS.find((i) => i.tier === t)!.recipe,
  stock: Partial<Record<JumpElement, number>> | null = null,
): { route: Omit<NeutronRoute, "hops"> & { hops: JumpHop[] }; plan: JumponiumPlan } {
  const options = routeInjections(route.hops, rangeLy, boost);
  const cost = (t: InjectionTier) =>
    (Object.entries(recipe(t)) as [JumpElement, number][]).reduce((a, [k, q]) => a + jumpElement(k).grade * q, 0);
  const price = (o: InjectionSave) => o.count * cost(o.tier);
  const left: Partial<Record<JumpElement, number>> | null = stock ? { ...stock } : null;
  const fits = (o: InjectionSave) =>
    !left ||
    (Object.entries(recipe(o.tier)) as [JumpElement, number][]).every(([k, q]) => (left[k] ?? 0) >= q * o.count);
  const chosen = new Map<number, InjectionSave>();
  let short = 0;
  const order = options
    .map((opts, i) => ({ i, opts: [...opts].sort((x, y) => price(x) - price(y)) }))
    .filter((x) => x.opts.length)
    .sort((x, y) => price(x.opts[0]!) - price(y.opts[0]!) || x.i - y.i);
  for (const { i, opts } of order) {
    const best = opts.find(fits);
    if (!best) {
      short++;
      continue;
    }
    chosen.set(i, best);
    if (left)
      for (const [k, q] of Object.entries(recipe(best.tier)) as [JumpElement, number][]) left[k] = (left[k] ?? 0) - q * best.count;
  }
  const used: Record<InjectionTier, number> = { basic: 0, standard: 0, premium: 0 };
  const needs: Partial<Record<JumpElement, number>> = {};
  let saved = 0;
  /*
    The fuel the route being flown checks against (plan 1.3.4 S-9): each injected hop burns a jump less, so the tank
    has that much more until the next scoop fills it (a refuel, or scooping on the way).
  */
  let more = 0;
  const withFuel = (h: JumpHop, injected: boolean): JumpHop => {
    if (h.scoopOnWay) more = 0;
    else if (injected) more++;
    if (!more || h.fuelArrive == null || h.fuelLeave == null) {
      if (h.refuel) more = 0;
      return h;
    }
    const arrive = h.fuelArrive + more;
    const leave = h.refuel ? Math.max(h.fuelLeave, arrive) : h.fuelLeave + more;
    if (h.refuel) more = 0;
    return { ...h, fuelArrive: arrive, fuelLeave: leave };
  };
  const hops: JumpHop[] = route.hops.map((h, i) => {
    const best = chosen.get(i);
    if (!best) return withFuel({ ...h, inject: null }, false);
    used[best.tier] += best.count;
    for (const [k, q] of Object.entries(recipe(best.tier)) as [JumpElement, number][]) needs[k] = (needs[k] ?? 0) + q * best.count;
    saved++;
    return withFuel({ ...h, jumps: h.jumps - 1, inject: best }, true);
  });
  // The jump an injection takes off must be one its bonus covers (the plan's own check, as in planNeutronRoute).
  assertHopsFit(hops, rangeLy, boost, route.margin);
  return { route: { ...route, hops, jumps: route.jumps - saved }, plan: { saved, used, needs, short } };
}
