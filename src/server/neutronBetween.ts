/**
 * Every jump of a stretch between two stops of a neutron route: the plan counts the normal jumps between them
 * ("10 jumps, 782 ly", read as one jump of 782 ly), the drawer lists each with a star to jump to.
 *
 * - Planned (`betweenStops`): the plan's number of jumps, spread along the straight line; round each of those places
 *   EDEXO-API is asked for the systems it knows, and of these the way is taken on which every jump is within its reach
 *   and as few as possible have no system. Only systems somebody has been to or plotted through are known: where none
 *   fits, the jump stays without a name, at its place on the line, and the list counts it with the next one.
 * - Flown (`betweenFromPlot`): the game's own plot to the next stop (NavRoute.json), which is what is flown.
 */
import type { BetweenAnswerDTO, BetweenAskDTO, BetweenStopDTO } from "../shared/dto/neutron.js";
import { INJECTIONS } from "../shared/jumponium.js";
import { NEXT_JUMP_SHARE } from "../shared/jumpRange.js";
import { scoopableStarType } from "../shared/stellarScoop.js";
import { sharedEdexoApi, type EdexoApiClient } from "./edexoApiClient.js";
import { edexoApiFirst } from "./lookupPolicy.js";
import type { NavRouteWaypointDTO } from "./navRouteFuel.js";
import { dist, superchargeReach, type Pt } from "./neutronRouteModel.js";

/** Jumps worked out per request; a longer stretch is asked for on from there (`more`). */
export const BETWEEN_PART = 40;
export const MAX_BETWEEN_JUMPS = 2_000;
/** Systems asked for round each place, and how far round it (ly): under 100 systems cost the service the least. */
const NEAR_LIMIT = 60;
const NEAR_LY = { least: 8, most: 40 } as const;
/** Two requests at a time, this far apart (ms), whoever asks: the service lets 10 a second through. */
const AT_ONCE = 2;
const APART_MS = 120;
let nextAt = 0;
/** A jump without a system weighs more than any way round it; a star that cannot be scooped, where one is needed. */
const COST_UNKNOWN = 100;
const COST_NO_SCOOP = 1;

interface Place extends Pt {
  name: string | null;
  star: string | null;
}

/** How far each jump goes at most (ly), and how far it is counted with (the game jumps from star to star). */
interface Jump {
  reach: number;
  covers: number;
}

function jumpsOf(ask: BetweenAskDTO, r: number): Jump[] {
  const bonus = ask.inject ? 1 + (INJECTIONS.find((t) => t.tier === ask.inject!.tier)?.bonusPct ?? 0) / 100 : 1;
  const boosted = ask.boosted ? 1 : 0;
  return Array.from({ length: ask.jumps }, (_, j) => {
    if (j < boosted) return { reach: superchargeReach(r, ask.boost), covers: superchargeReach(r, ask.boost) };
    const reach = r * (j - boosted < (ask.inject?.count ?? 0) ? bonus : 1);
    return { reach, covers: j === boosted ? reach : reach * NEXT_JUMP_SHARE };
  });
}

/** The class letter of a main star as EDEXO-API says it ("K (Yellow-Orange) Star"); null for the others and unknown. */
const starLetter = (mainStar: unknown): string | null =>
  typeof mainStar === "string" ? (/^([A-Z]{1,2}) \(/.exec(mainStar)?.[1] ?? (mainStar === "Neutron Star" ? "N" : null)) : null;

function placesOf(answer: unknown): Place[] {
  const systems = (answer as { systems?: unknown } | null)?.systems;
  if (!Array.isArray(systems)) return [];
  const out: Place[] = [];
  for (const s of systems as Record<string, unknown>[]) {
    const [x, y, z] = [s.x, s.y, s.z];
    if (typeof s.name !== "string" || !s.name || typeof x !== "number" || typeof y !== "number" || typeof z !== "number") continue;
    out.push({ name: s.name, x, y, z, star: starLetter(s.mainStar) });
  }
  return out;
}

/** The cheapest way through the layers, one place of each; every jump within its reach and nearer to the end. */
function wayThrough(ask: BetweenAskDTO, layers: Place[][], jumps: Jump[]): Place[] {
  const rest = jumps.slice(layers.length + 1).reduce((sum, j) => sum + j.covers, 0);
  const cost = (p: Place) => (p.name == null ? COST_UNKNOWN : ask.scoop && !(p.star && scoopableStarType(p.star)) ? COST_NO_SCOOP : 0);
  let from: { p: Pt; toGo: number; cost: number; way: Place[] }[] = [{ p: ask.from, toGo: dist(ask.from, ask.to), cost: 0, way: [] }];
  layers.forEach((layer, k) => {
    const reach = jumps[k]!.reach + 1e-6;
    from = layer.flatMap((p) => {
      const toGo = dist(p, ask.to);
      let best: (typeof from)[number] | null = null;
      for (const f of from) {
        const d = dist(f.p, p);
        if (d > reach || toGo >= f.toGo) continue;
        const c = f.cost + cost(p) + (0.1 * d * d) / (reach * reach);
        if (!best || c < best.cost) best = { p, toGo, cost: c, way: [...f.way, p] };
      }
      return best ? [best] : [];
    });
  });
  // The jump after the last place: to the stop itself, or on with the rest of the stretch.
  const last = jumps[layers.length]!;
  const ends = from.filter((f) => f.toGo <= (rest > 0 ? last.covers + rest : last.reach) + 1e-6);
  return ends.sort((a, b) => a.cost - b.cost)[0]?.way ?? layers.map((l) => l[l.length - 1]!);
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The next free place for a request, shared by every list that is loading: another window, the route flown and a plan. */
function myTurn(apartMs: number): Promise<void> {
  const now = performance.now();
  const at = Math.max(now, nextAt);
  nextAt = at + apartMs;
  return pause(at - now);
}

/** The stops between two stops of a plan, BETWEEN_PART at most; `more` asks for the ones after them. */
export async function betweenStops(
  ask: BetweenAskDTO,
  opts: { api?: Pick<EdexoApiClient, "getJson" | "usable">; allowed?: () => boolean; signal?: AbortSignal; apartMs?: number } = {},
): Promise<BetweenAnswerDTO> {
  const api = opts.api ?? sharedEdexoApi();
  const allowed = opts.allowed ?? edexoApiFirst;
  const d = dist(ask.from, ask.to);
  // At least the range the stretch takes: a route of Spansh's, or an older one, says none.
  const least = d / jumpsOf(ask, 1).reduce((sum, j) => sum + j.covers, 0);
  const r = Math.max(ask.rangeLy ?? 0, least);
  const jumps = jumpsOf(ask, r);
  const total = jumps.reduce((sum, j) => sum + j.covers, 0);
  const n = Math.min(BETWEEN_PART, ask.jumps - 1);
  let gone = 0;
  const onLine: Place[] = jumps.slice(0, n).map((j) => {
    gone += j.covers / total;
    return { name: null, star: null, x: ask.from.x + (ask.to.x - ask.from.x) * gone, y: ask.from.y + (ask.to.y - ask.from.y) * gone, z: ask.from.z + (ask.to.z - ask.from.z) * gone };
  });
  const near = Math.min(NEAR_LY.most, Math.max(NEAR_LY.least, r / 2));
  const layers: Place[][] = onLine.map((p) => [p]);
  let next = 0;
  let asked = true;
  const worker = async () => {
    while (next < n && asked) {
      const k = next++;
      const p = onLine[k]!;
      if (!opts.signal?.aborted && allowed() && api.usable) await myTurn(opts.apartMs ?? APART_MS);
      if (opts.signal?.aborted || !allowed() || !api.usable) return void (asked = false);
      const answer = await api.getJson(`/v1/near?x=${p.x.toFixed(2)}&y=${p.y.toFixed(2)}&z=${p.z.toFixed(2)}&r=${near.toFixed(1)}&limit=${NEAR_LIMIT}`);
      if (answer === undefined) return void (asked = false);
      // The stop itself is no star on the way to it; the place on the line stays last, for want of a system.
      layers[k] = [...placesOf(answer).filter((s) => s.name !== ask.to.name), p];
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));

  const way = wayThrough(ask, layers, jumps);
  let at: Pt = ask.from;
  const stops: BetweenStopDTO[] = way.map((p) => {
    const ly = Math.round(dist(at, p) * 100) / 100;
    at = p;
    return { name: p.name, x: p.x, y: p.y, z: p.z, ly, ...(p.star ? { star: p.star, scoop: scoopableStarType(p.star) } : {}) };
  });
  const left = ask.jumps - n;
  const { inject } = ask;
  const used = inject ? Math.min(inject.count, n - (ask.boosted ? 1 : 0)) : 0;
  const more: BetweenAskDTO | null =
    left > 1 ? { ...ask, from: { x: at.x, y: at.y, z: at.z }, jumps: left, boosted: false, inject: inject && inject.count > used ? { ...inject, count: inject.count - used } : null } : null;
  return { stops, more, asked };
}

const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null);

/** A request's body, checked; null when it is none. */
export function parseBetweenAsk(raw: unknown): BetweenAskDTO | null {
  const b = (raw ?? {}) as Record<string, unknown>;
  const point = (v: unknown): Pt | null => {
    const p = (v ?? {}) as Record<string, unknown>;
    const [x, y, z] = [num(p.x, -100_000, 100_000), num(p.y, -100_000, 100_000), num(p.z, -100_000, 100_000)];
    return x == null || y == null || z == null ? null : { x, y, z };
  };
  const [from, to] = [point(b.from), point(b.to)];
  const jumps = num(b.jumps, 2, MAX_BETWEEN_JUMPS);
  if (!from || !to || jumps == null || !Number.isInteger(jumps) || dist(from, to) <= 0) return null;
  const i = (b.inject ?? null) as Record<string, unknown> | null;
  const tier = INJECTIONS.find((t) => t.tier === i?.tier)?.tier;
  const count = num(i?.count, 1, jumps);
  return {
    from,
    to: { ...to, name: String((b.to as Record<string, unknown>).name ?? "").slice(0, 80) },
    jumps,
    boosted: b.boosted === true,
    rangeLy: num(b.rangeLy, 1, 500),
    boost: b.boost === 6 ? 6 : 4,
    scoop: b.scoop === true,
    inject: tier && count != null ? { tier, count: Math.floor(count) } : null,
  };
}

type Stop = Pt & { name: string; address?: number };
const isAt = (w: NavRouteWaypointDTO, s: Stop): boolean => (s.address != null ? w.systemAddress === s.address : w.starSystem.toLowerCase() === s.name.toLowerCase());

/**
 * The stars of the game's plotted route on the way to a stop: from the stop before it, or from where the route was
 * plotted when that is on the way. Null when the game has no route to that stop.
 */
export function betweenFromPlot(route: readonly NavRouteWaypointDTO[] | null, from: Stop, to: Stop): BetweenStopDTO[] | null {
  const end = route?.findIndex((w) => isAt(w, to)) ?? -1;
  if (!route || end < 1) return null;
  const start = Math.max(0, route.slice(0, end).findIndex((w) => isAt(w, from)));
  return route.slice(start + 1, end).map((w, i) => {
    const [px, py, pz] = route[start + i]!.starPos;
    const [x, y, z] = w.starPos;
    const star = w.starClass?.split("_")[0] || null;
    return { name: w.starSystem, x, y, z, ly: Math.round(Math.hypot(x - px, y - py, z - pz) * 100) / 100, ...(star ? { star, scoop: scoopableStarType(w.starClass!) } : {}) };
  });
}
