/**
 * Predicted first-discovery Wolf-Rayet stars across the galaxy. Wolf-Rayets are mass code h stars, and every sector has
 * one h boxel ("Sector AA-A h"). The shipped list of them (server/hBoxels.ts) says how far each goes, which numbers are
 * already known (no first discovery there) and whether the boxel is a living or a dead one; from that every other number
 * has its star (shared/stellarTypes.ts `hStarOdds`) and its place (shared/stellarPlacement.ts). A number's share is how
 * sure its star is times the chance that it is a system at all (`hGone`: in a sector explored to its end the numbers
 * left are gaps).
 *
 * The game's galaxy map tells the star's class to whoever targets the system or plots a route to it, and the journal and
 * NavRoute.json repeat it: {@link checkWolfRayets}. From then on EDSM and Spansh are asked whether they have the system
 * (server/systemLogged.ts): the shipped list is as old as its build and has nothing that is on EDSM alone.
 */
import type { Vec3 } from "../shared/boxelOrder.js";
import { boxelFrame, predictBoxelPlacement, type BoxelFrame, type BoxelPlacement } from "../shared/stellarPlacement.js";
import { hExplored, hGone, hStarOdds } from "../shared/stellarTypes.js";
import type { SystemLogged } from "../shared/dto/systemLogged.js";
import type { PredictedWolfRayet, WolfRayetCheck, WolfRayetSector } from "../shared/dto/wolfRayets.js";
import { someoneLogged } from "../shared/systemLoggedWords.js";
import { nebulaNumbersIn } from "./nebulaNumbers.js";
import { developerNumbersIn } from "./developerPopulatedSystems.js";
import { cubeTouchesBubble } from "../shared/bubble.js";
import { clearHBoxels, hBoxels, hKindOfVerdict, hNumberKnown, type HBoxel } from "./hBoxels.js";
import { runSliced, runSync } from "./sliced.js";
import { loadSpatialCatalogue } from "./spatialCatalogue.js";

/** One h boxel as the list and the checks read it. */
interface Sector {
  box: HBoxel;
  frame: BoxelFrame;
  /** Numbers that are no system of the dice's: nebulae and Frontier's own systems. */
  skip: ReadonlySet<number>;
  explored: number;
  /** Where its systems are, up to the highest number asked so far. */
  placed?: { upTo: number; placement: BoxelPlacement };
}

/** An unknown number whose star should be a Wolf-Rayet, before its place is worked out. */
export type WolfRayetName = Omit<PredictedWolfRayet, "pos" | "distanceLy" | "seen" | "logged">;

/** Listed from this share up. */
const LISTED_FROM = 0.1;

interface Galaxy {
  root: string;
  list: WolfRayetName[] | null;
  sectors: Map<string, Sector>;
}
let cache: Galaxy | null = null;
/** The list on its way in slices ({@link prepareWolfRayets}). */
let pending: { root: string; done: Promise<void> } | null = null;

const isWolfRayet = (starClass: string) => /^W/i.test(starClass.trim());
const addressOf = (s: Sector, n: number) => s.frame.base | (BigInt(n) << s.frame.shift);

/** Where the sector's systems are and their dice stand, 0 to `upTo`. */
function placementOf(s: Sector, upTo: number): BoxelPlacement {
  if (!s.placed || s.placed.upTo < upTo)
    s.placed = { upTo, placement: predictBoxelPlacement(s.frame, upTo, undefined, hKindOfVerdict(s.box.verdict)!)! };
  return s.placed.placement;
}

/** The sector's unknown Wolf-Rayets. `placed`: with where their dice stand, which moves the star of one in 130. */
function namesIn(s: Sector, placed: BoxelPlacement | null): WolfRayetName[] {
  const out: WolfRayetName[] = [];
  for (let n = 0; n <= s.box.highest; n++) {
    if (hNumberKnown(s.box, n) || s.skip.has(n)) continue;
    const address = addressOf(s, n);
    const h = hStarOdds(address, s.box.verdict, null, placed?.after.get(n) ?? null);
    const w = h.odds.find((o) => o.key === "W")?.share ?? 0;
    const share = Math.round(w * (1 - hGone(h.gone, s.explored)) * 1000) / 1000;
    if (share < LISTED_FROM) continue;
    out.push({ name: `${s.box.sector} AA-A h${n}`, address: String(address), share, sub: h.sub ?? null, birthMass: h.birthMass });
  }
  return out;
}

/** Every unknown h system that should be a Wolf-Rayet, from the shipped file; null without it. */
export function predictedWolfRayets(root: string): WolfRayetName[] | null {
  if (cache?.root !== root) cache = runSync(galaxySteps(root));
  return cache.list;
}

/**
 * The list made ready without holding up the server: the first time, every number of some 4,800 sectors has its star
 * rolled, more than half a second in one go. Callers that come meanwhile wait for the same pass.
 */
export function prepareWolfRayets(root: string): Promise<void> {
  if (cache?.root === root) return Promise.resolve();
  if (pending?.root === root) return pending.done;
  const run = {
    root,
    done: runSliced(galaxySteps(root))
      .then((made) => {
        // Cleared or made in one go meanwhile: this pass is not kept.
        if (pending === run && cache?.root !== root) cache = made;
      })
      .finally(() => {
        if (pending === run) pending = null;
      }),
  };
  pending = run;
  return run.done;
}

/** Every sector's list, with a pause point after each. */
function* galaxySteps(root: string): Generator<void, Galaxy> {
  const boxels = hBoxels(root);
  const list: WolfRayetName[] | null = boxels ? [] : null;
  const sectors = new Map<string, Sector>();
  const catalogue = boxels ? loadSpatialCatalogue(root) : null;
  for (const [sector, box] of boxels?.bySector ?? []) {
    const frame = boxelFrame(box.base);
    // The Bubble is not predicted (shared/bubble.ts), nor a boxel whose known systems do not say what it is.
    if (!frame || frame.code !== "h" || cubeTouchesBubble(frame.origin, frame.cubeLy) || !hKindOfVerdict(box.verdict)) continue;
    let known = 0;
    for (let n = 0; n <= box.highest; n++) if (hNumberKnown(box, n)) known++;
    const skip = new Set([...nebulaNumbersIn(catalogue, `${box.sector} AA-A h`), ...developerNumbersIn(frame.base)]);
    const s: Sector = { box, frame, skip, explored: hExplored(known, box.highest, box.verdict) };
    sectors.set(sector, s);
    list!.push(...namesIn(s, null));
    yield;
  }
  return { root, list, sectors };
}

/** A main star the game has told: a target, a hop of a plotted route or a visit. */
export interface SeenStar {
  name: string;
  starClass: string;
}

const sectorOf = (name: string): { sector: Sector; n: number } | null => {
  const m = /^(.*) AA-A h(\d+)$/i.exec(name);
  const sector = m ? cache?.sectors.get(m[1]!.toLowerCase()) : undefined;
  return m && sector ? { sector, n: Number(m[2]) } : null;
};
/** A system number past this is not placed for a check: no h boxel goes anywhere near it. */
const MAX_NUMBER = 5000;

/** Of the systems whose star he knows, those told a Wolf-Rayet, and whether it was one. The right ones first, then by name. */
export function checkWolfRayets(root: string, seen: Iterable<SeenStar>): WolfRayetCheck[] {
  if (!predictedWolfRayets(root)) return [];
  const out = new Map<string, WolfRayetCheck>();
  for (const s of seen) {
    const at = s.starClass ? sectorOf(s.name) : null;
    if (!at || at.n > MAX_NUMBER || at.sector.skip.has(at.n)) continue;
    const address = addressOf(at.sector, at.n);
    const after = placementOf(at.sector, Math.max(at.n, at.sector.box.highest)).after.get(at.n) ?? null;
    if (hStarOdds(address, at.sector.box.verdict, null, after).odds[0]?.key !== "W") continue;
    out.set(s.name.toLowerCase(), { name: s.name, address: String(address), starClass: s.starClass, right: isWolfRayet(s.starClass) });
  }
  return [...out.values()].sort((a, b) => Number(b.right) - Number(a.right) || a.name.localeCompare(b.name, "en", { numeric: true }));
}

export interface WolfRayetsAsked {
  perSector?: number;
  seen?: Iterable<SeenStar>;
  visited?: (address: number) => boolean;
  logged?: (address: string) => SystemLogged | undefined;
  plotted?: (address: number) => boolean;
}

/** From `from` to the nearest point of a boxel: no system of it is closer. */
const toCube = (from: Vec3, f: BoxelFrame): number =>
  Math.hypot(...f.origin.map((o, i) => Math.max(o - from[i]!, 0, from[i]! - (o + f.cubeLy))));

/**
 * The nearest sectors to `from` with predicted Wolf-Rayets of `minShare` or more (`limit` sectors by their nearest one,
 * each with its `perSector` nearest), and how many such systems the galaxy holds. `seen`: stars he knows; one that is no
 * Wolf-Rayet leaves the list, one that is comes first in its sector. `visited`: systems he has been to, off the list.
 * `logged`: what EDSM and Spansh say of a seen one. One of them having it is no first discovery: it is not counted, and
 * it is listed only while he has it `plotted`, to say so.
 */
export function nearestWolfRayets(
  root: string,
  from: Vec3,
  minShare: number,
  limit: number,
  { perSector = 4, seen = [], visited, logged, plotted }: WolfRayetsAsked = {},
): { total: number; sectors: WolfRayetSector[] } | null {
  const all = predictedWolfRayets(root);
  if (!all) return null;
  const classOf = new Map<string, string>();
  for (const s of seen) if (s.starClass && / AA-A h\d+$/i.test(s.name)) classOf.set(s.name.toLowerCase(), s.starClass);
  const taken = (s: WolfRayetName): boolean => classOf.has(s.name.toLowerCase()) && someoneLogged(logged?.(s.address));
  const listed = (s: WolfRayetName): boolean => {
    const told = classOf.size ? classOf.get(s.name.toLowerCase()) : undefined;
    return (told ? isWolfRayet(told) : s.share >= minShare) && !visited?.(Number(s.address)) && (!taken(s) || !!plotted?.(Number(s.address)));
  };
  const total = all.reduce((n, s) => n + (listed(s) && !taken(s) ? 1 : 0), 0);
  // Placing a sector takes a moment, so only those are that can still hold one of the nearest.
  const near = [...cache!.sectors.values()].map((s) => ({ s, atLeast: toCube(from, s.frame) })).sort((a, b) => a.atLeast - b.atLeast);
  const sectors: WolfRayetSector[] = [];
  for (const { s, atLeast } of near) {
    if (sectors.length >= limit && atLeast > sectors[limit - 1]!.distanceLy) break;
    const placement = placementOf(s, s.box.highest);
    const systems = namesIn(s, placement)
      .filter(listed)
      .map((w): PredictedWolfRayet => {
        const pos = placement.positions.get(Number(w.name.slice(w.name.lastIndexOf("h") + 1)))!;
        const told = classOf.get(w.name.toLowerCase());
        const distanceLy = Math.round(Math.hypot(pos[0] - from[0], pos[1] - from[1], pos[2] - from[2]));
        return { ...w, pos, distanceLy, ...(told ? { share: 1, sub: told, seen: told } : {}) };
      })
      .sort((a, b) => a.distanceLy - b.distanceLy);
    if (!systems.length) continue;
    sectors.push({
      sector: s.box.sector,
      distanceLy: systems[0]!.distanceLy,
      count: systems.filter((w) => !taken(w)).length,
      systems: systems.sort((a, b) => Number(!!b.seen) - Number(!!a.seen)).slice(0, perSector),
    });
    sectors.sort((a, b) => a.distanceLy - b.distanceLy || b.count - a.count);
  }
  return { total, sectors: sectors.slice(0, limit) };
}

export function clearWolfRayets(): void {
  cache = null;
  pending = null;
  clearHBoxels();
}
