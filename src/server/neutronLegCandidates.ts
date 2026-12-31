/**
 * The neutron stars a leg's search tries next from a state (split out of searchLeg in neutronRouteSearch.ts, 1.4.4
 * §4): the first passes' picks, the refining passes' kept lists, and the pick that keeps the ones a supercharge
 * reaches.
 */
import type { NeutronIndex, NeutronStar } from "./neutronIndex.js";
import { jumpsForLy } from "../shared/jumpRange.js";
import { FUEL_SLOTS, NEIGHBOURS, dist, refuels, unique, type Pt } from "./neutronRouteModel.js";
import { TopByGain, type Cand, type Kept, type LegEnd, type Node } from "./neutronSearchParts.js";

/** What the candidate picks read from the leg's search. */
export interface CandidateEnv {
  index: Pick<NeutronIndex, "within"> & Partial<Pick<NeutronIndex, "eachToward">>;
  to: LegEnd;
  /** Where to make for from a point, when that is not the leg's end itself (neutronDensity.ts, a long leg's sweep). */
  aim?: (p: Pt) => Pt;
  /** The refining passes' kept lists, per star, shared by every pass of the leg. */
  lists: Map<string, Kept>;
  /**
   * The first passes' picks, per star and range ({@link firstPickKey}), shared by the first passes of the leg: the same
   * star, range and leg end give the same picks, and a star is expanded again with other fuel and in the next pass
   * (on the owner's 22,500 ly route 69,000 look-ups for 11,600 stars, 3.4 of the first passes' 4.6 s; 1.4.7).
   * Absent: worked out on every expansion, as before.
   */
  firstLists?: Map<string, Picked>;
  boost: number;
  /** The range at the fuel that gives the longest, and at the fuel that gives the shortest (ly). */
  maxR: number;
  minR: number;
  /** Only a route cheaper than this is wanted (a refining pass); Infinity for the first passes. */
  bound: number;
}

/**
 * A state's picks as the search reads them: the neutron stars to try, and whether any of them is in a supercharge's
 * reach. The stars alone (not their gain and distance): the first passes keep one of these per star and range.
 */
export type Picked = { stars: NeutronStar[]; anyNear: boolean };
const picked = (p: { cands: Cand[]; anyNear: boolean }): Picked => ({ stars: p.cands.map((c) => c.n), anyNear: p.anyNear });

/**
 * The first passes' picks from a star depend on the star (its place, the leg's end), the range the fuel aboard gives
 * (the reach, the hop, the least gain) and nothing else: one entry per star and range. Fuel counted in whole jumps
 * gives a range per jump of fuel at most; the drive's law one per fuel level reached, still one per state.
 */
export const firstPickKey = (key: string, r: number): string => `${key}|${r}`;

/**
 * From a place without a supercharge, the neutron stars that make the way to the end shortest: the normal jumps to each
 * and the supercharges from there on. By the distance gained alone a star two jumps to the side was passed over for one
 * seven jumps ahead (GitHub issue 5: 19 jumps where 16 do). Looked for in widening rings, as far as a star further out
 * could still beat the ones found.
 */
export function cheapestStarts(index: CandidateEnv["index"], at: Pt, to: Pt, r: number, boost: number, own?: number): Cand[] {
  const left = dist(at, to);
  const onward = (ly: number) => ly / (boost * r);
  let found: { c: Cand; jumps: number }[] = [];
  const most = Math.min(left, boost * r * 2);
  for (let radius = r; ; radius = Math.min(most, radius * 1.6)) {
    found = [];
    for (const n of index.within(at, radius)) {
      if (n.i === own) continue;
      const d = dist(at, n);
      const goes = dist(n, to);
      found.push({ c: { n, gain: left - goes, d }, jumps: jumpsForLy(d, r) + onward(goes) });
    }
    if (radius >= most) break;
    found.sort((a, b) => a.jumps - b.jumps);
    // Straight ahead at the ring's edge is the best any star outside it can do.
    const enough = found[NEIGHBOURS / 2 - 1];
    if (enough && enough.jumps <= radius / r + onward(left - radius)) break;
  }
  found.sort((a, b) => a.jumps - b.jumps || a.c.d - b.c.d);
  return found.slice(0, NEIGHBOURS / 2).map((f) => f.c);
}

/** The candidate picker of one leg's search: from a state, the neutron stars to try next. */
export function legCandidates(env: CandidateEnv) {
  const { index, to: end, aim, lists, boost, maxR, minR, bound, firstLists } = env;
  /*
    With predicted neutron stars in the index (server/predictedNeutrons.ts, `predicted`), the best 32 by gain fill
    with them, and none is a refuel stop (their scoopable stars are not known): a part tank then found no fuel-safe
    neutron way and went by the plain plot (a 60 ly ×4 ship with half a tank, 269 jumps against 137 without them).
    So some places stay for the stars the ship can scoop at. Plans without predicted stars pick as before.
  */
  const reserveFuel = ((index as { predicted?: number }).predicted ?? 0) > 0;
  /*
    Neutron stars that bring the end nearer, the best by distance gained; further out when none is in reach (the
    bubble has 2 within 240 ly of Sol), the extra distance in normal jumps. Kept per star and range: a star is
    expanded again with other fuel, and building the list (thousands of stars near the core) was most of a plan's time.
  */
  const candidates = (u: Node, leftToEnd: number, r: number, reach: number, isNeutron: boolean): Picked => {
    const to = aim ? aim(u.pos) : end;
    const left = to === end ? leftToEnd : dist(u.pos, to);
    if (bound === Infinity && firstLists && isNeutron && u.key !== "start") {
      const k = firstPickKey(u.key, r);
      const hit = firstLists.get(k);
      if (hit) return hit;
      const got = picked(firstCandidates(u, to, left, r, reach, isNeutron));
      firstLists.set(k, got);
      return got;
    }
    const got = bound === Infinity ? firstCandidates(u, to, left, r, reach, isNeutron) : keptCandidates(u, to, left, r, reach, isNeutron);
    if (isNeutron && u.key !== "start") return picked(got);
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
      if (u.key === "start" && refuels(n)) scoop.push(c);
    }
    close.sort((a, b) => a.d - b.d);
    scoop.sort((a, b) => a.d - b.d);
    const extra = close.slice(0, NEIGHBOURS / 4);
    if (!isNeutron)
      for (const c of cheapestStarts(index, u.pos, to, r, boost, u.star?.i)) if (!have.has(c.n.i) && !extra.some((e) => e.n.i === c.n.i)) extra.push(c);
    for (const c of scoop.slice(0, NEIGHBOURS / 4)) if (!extra.includes(c)) extra.push(c);
    return picked(extra.length ? { ...got, cands: [...got.cands, ...extra] } : got);
  };
  /*
    The first passes pick neighbours as plans always did, from the stars in reach at this fuel, so their route is the
    one a plan had before the refining passes, which can then only improve on it.
  */
  const firstCandidates = (u: Node, to: Pt, left: number, r: number, reach: number, isNeutron: boolean) => {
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
  const keptCandidates = (u: Node, to: Pt, left: number, r: number, reach: number, isNeutron: boolean) => {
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
  return candidates;
}
