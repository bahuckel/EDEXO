/**
 * How long the scan route takes (owner 2026-12-19: "do the things that are worth it" — minutes on the route, learnt
 * from his own journals, and a live pace). Two parts, because they behave differently:
 * - travel: supercruise from one stop to the next, EDEXO's curve (shared/tradeTime.ts supercruiseSeconds: mostly
 *   acceleration, so it grows far slower than the distance);
 * - work at a stop: mapping a body, landing, each species sampled, lifting off — each measured from his journals
 *   (server/scanPace.ts), with how many measurements back it; the defaults stand until enough are seen.
 * The live pace compares how long his stops in this system really took with what this model said for them.
 */
import { supercruiseSeconds } from "./tradeTime.js";

export interface ScanWorkModel {
  /** Mapping one body with the DSS, once there (probes, the scan). */
  dssS: number;
  /** One species: from its first sample (Log) to the third (Analyse), the walking or driving between included. */
  speciesS: number;
  /** Down to the surface: from orbital cruise (ApproachBody) to touchdown. */
  landS: number;
  /** Back up: from lift-off to supercruise. */
  liftS: number;
  /** How many measurements each rests on (0: the default). */
  n: { dss: number; species: number; land: number; lift: number };
}

/** Until his journals have shown enough of a kind. */
export const DEFAULT_WORK: ScanWorkModel = { dssS: 90, speciesS: 300, landS: 120, liftS: 60, n: { dss: 0, species: 0, land: 0, lift: 0 } };

/** Supercruise seconds from one body to another `ls` away. */
export function travelSeconds(ls: number): number {
  return supercruiseSeconds(Math.max(1, ls));
}

/**
 * The work at one stop: mapping (a DSS target), and for biology the landing, each species left and the lift-off. A bio
 * stop with its species count unknown counts one species.
 */
export function stopWorkSeconds(target: "dss" | "bio" | "both" | "codex" | null, speciesLeft: number | null, m: ScanWorkModel): number {
  if (!target) return 0;
  const dss = target === "dss" || target === "both" ? m.dssS : 0;
  if (target === "dss") return dss;
  const species = Math.max(1, speciesLeft ?? 1);
  return dss + m.landS + species * m.speciesS + m.liftS;
}

/** A piece of work the journal saw done in this system since arriving: a body mapped, a species analysed. */
export interface ScanDone {
  bodyId: number;
  atMs: number;
  kind: "dss" | "species";
}

/** His pace against the model: median of actual ÷ planned over the legs between finished stops. */
export interface ScanPace {
  ratio: number;
  legs: number;
}

/** A leg longer than this is a break, not a stop. */
const MAX_LEG_MS = 2 * 3600_000;

/**
 * His pace in this system: each body finished (its last DSS or Analyse event) is a stop; a leg is the time from the
 * stop before to it, against the model's travel between the two and the work the journal saw done there. The median
 * keeps one odd leg (a repair, a body mapped on the side) from deciding it; it needs two legs. Null below that.
 */
export function paceOf(
  done: readonly ScanDone[],
  posOf: (bodyId: number) => { x: number; y: number; z: number } | null | undefined,
  m: ScanWorkModel,
): ScanPace | null {
  const byBody = new Map<number, { at: number; dss: boolean; species: number }>();
  for (const d of done) {
    const b = byBody.get(d.bodyId) ?? { at: 0, dss: false, species: 0 };
    b.at = Math.max(b.at, d.atMs);
    if (d.kind === "dss") b.dss = true;
    else b.species++;
    byBody.set(d.bodyId, b);
  }
  const stops = [...byBody.entries()].sort((a, b) => a[1].at - b[1].at);
  const ratios: number[] = [];
  for (let i = 1; i < stops.length; i++) {
    const [idA, a] = stops[i - 1]!;
    const [idB, b] = stops[i]!;
    const actual = b.at - a.at;
    if (actual <= 0 || actual > MAX_LEG_MS) continue;
    const pa = posOf(idA);
    const pb = posOf(idB);
    if (!pa || !pb) continue;
    const ls = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
    const work = (b.dss ? m.dssS : 0) + (b.species ? m.landS + b.species * m.speciesS + m.liftS : 0);
    const planned = (ls > 0.5 ? travelSeconds(ls) : 0) + work;
    if (planned <= 0) continue;
    ratios.push(actual / 1000 / planned);
  }
  if (ratios.length < 2) return null;
  ratios.sort((x, y) => x - y);
  const mid = ratios.length / 2;
  const med = ratios.length % 2 ? ratios[Math.floor(mid)]! : (ratios[mid - 1]! + ratios[mid]!) / 2;
  return { ratio: Math.max(0.25, Math.min(6, med)), legs: ratios.length };
}

/**
 * The planetary system a body belongs to, from its name without the system's ("AB 1 c" → "AB 1", "2 a" → "2", "A" →
 * "A"): everything up to the first single lower-case letter. Frontier names bodies strictly by what they orbit, so the
 * name holds the family even where the journal's Parents skip an unscanned barycentre. A named body ("Earth") is its own.
 */
export function planetarySystemOf(short: string): string {
  const tokens = short.trim().split(/\s+/);
  const i = tokens.findIndex((t) => /^[a-z]$/.test(t));
  return (i > 0 ? tokens.slice(0, i) : tokens).join(" ");
}
