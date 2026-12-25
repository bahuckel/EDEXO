/**
 * The chances behind shared/systemHolds.ts, from data/boxel/system-odds.json: a logit per mass code and kind of world,
 * in hundredths, over
 * - the main star's group (planetOdds.ts `mixGroupOf`), or the predicted star's weights, or the mass code's own mix;
 * - the boxel's metallicity, in bands: the stars' temperature factor (b to e), the gas giants' helium (a, f, g, h);
 * - the system's dice: its age path with its star's birth mass in thirds; for gas giants the richness roll too;
 * - once honked, the body count in bands, also crossed with the star (and for gas giants with the metallicity), and
 *   with the honk's other number: its rings and belts, which only his own honk tells.
 *
 * Measured on 6.56 million systems scanned whole in the EDDN year, each weighted by how often a honked system of its
 * mass code and body count is scanned whole: small systems are finished more often, so unweighted shares run off.
 * Fitted on systems first seen before July 2026 and judged on the 1.8 million after: biology said 31.9 %, held 32.3 %;
 * the likeliest twentieth said 48.4 %, held 48.5 % (77.2 % and 76.6 % with the body count). A boosted model given everything
 * known, position and region too, does no better than 0.611 against 0.605 (area under the curve, biology).
 * Rings and belts: gas giant 0.920 to 0.934, valuable world 0.834 to 0.845 (the likeliest twentieth holds one in 40 %, not 37).
 *
 * Stratum Tectonicas is Stratum on a high metal content world. No scan names it, so each such world with a signal gets
 * its chance from the lists of 1.1 million mapped ones (0.962, true to a point in every tenth): 4.3 % of the systems. The
 * likeliest twentieth holds it in 21.9 % before the honk, 28.7 % after it.
 */
import type { MassCode } from "../shared/boxelAdvice.js";
import { birthMassThird } from "../shared/bioByAgePath.js";
import { isHeliumMetal, type BoxelMetal } from "../shared/metallicity.js";
import { mixGroupOf, planetDice } from "../shared/planetOdds.js";
import type { HoldKey, HoldShares, SystemHolds } from "../shared/systemHolds.js";
import raw from "../../data/boxel/system-odds.json";

interface Logit {
  i: number;
  s: Record<string, number>;
  m: Record<string, number>;
  p: Record<string, number>;
  r?: number[];
  c?: number[];
  sc?: Record<string, number[]>;
  mc?: Record<string, number[]>;
}
interface KindOdds {
  all: number;
  before: Logit;
  counted: Logit;
  /** On top of `counted`: by body count band and rings-and-belts band. */
  non: number[][];
}
interface OddsFile {
  counts: number[];
  nonBodies: number[];
  factorEdges: number[];
  heliumEdges: number[];
  codes: Record<string, { systems: number; stars: Record<string, number>; odds: Record<HoldKey, KindOdds> }>;
}
const FILE = raw as unknown as OddsFile;
const KEYS: readonly HoldKey[] = ["bio", "landAtm", "valuable", "elw", "ww", "aw", "terra", "gg", "tectonicas"];

/** What is known of the system beyond its address. */
export interface HoldsAt {
  /** Its main star's class as seen (a scan, a route, the index); null: not known. */
  star?: string | null;
  /** The predicted star's groups and their shares (planetOdds.ts `predictedMixWeights`). */
  predicted?: readonly { group: string | null; share: number }[];
  metal?: BoxelMetal | null;
  /** The honk's body count. */
  bodies?: number | null;
  /** The rings and belts the same honk counted (its NonBodyCount). */
  nonBodies?: number | null;
}

const bandOf = (x: number, edges: readonly number[]) => {
  const i = edges.findIndex((e) => x < e);
  return i < 0 ? edges.length : i;
};

/** The metallicity's key in the file: a factor band, 20 + a helium band, or 99 (not known). */
function metalKey(metal: BoxelMetal | null | undefined): string {
  if (!metal || !Number.isFinite(metal.factor)) return "99";
  return String(isHeliumMetal(metal) ? 20 + bandOf(metal.factor, FILE.heliumEdges) : bandOf(metal.factor, FILE.factorEdges));
}

/** The dice's key: 4 x path (0 A, 1 young, 2 old; f to h: 0 A, 3 the rest) + the birth mass third (0: not told). */
function diceKey(code: string, address: bigint): { key: string; richness: number; own: ReturnType<typeof birthMassThird> } {
  const { path, richness } = planetDice(code, address);
  const own = birthMassThird(code as MassCode, address);
  if (!own) return { key: String(path === "A" ? 0 : 12), richness, own };
  const at = own.path === "A" ? 0 : own.path === "young" ? 1 : 2;
  return { key: String(at * 4 + (own.third ? 1 + ["light", "middle", "heavy"].indexOf(own.third) : 0)), richness, own };
}

const r4 = (x: number) => Math.round(x * 10000) / 10000;

/** What a system of mass code `code` at `address` likely holds; null for a mass code not measured. */
export function systemHoldsOf(code: string, address: bigint, at: HoldsAt = {}): SystemHolds | null {
  const t = FILE.codes[code];
  if (!t) return null;
  const seen = at.star ? mixGroupOf(at.star) : null;
  const known = (g: string | null | undefined): g is string => !!g && t.stars[g] != null;
  // The star's groups with their weights: the seen one, else the predicted ones, what they leave as the code's own mix.
  const weights = new Map<string, number>();
  let top: { group: string; share: number } | null = null;
  if (known(seen)) weights.set(seen, 1);
  else {
    let left = 1;
    for (const p of at.predicted ?? []) {
      if (!known(p.group) || !(p.share > 0)) continue;
      weights.set(p.group, (weights.get(p.group) ?? 0) + p.share);
      left -= p.share;
      if (!top || p.share > top.share) top = { group: p.group, share: p.share };
    }
    if (left > 0) for (const [g, share] of Object.entries(t.stars)) weights.set(g, (weights.get(g) ?? 0) + left * share);
  }
  const metal = metalKey(at.metal);
  const dice = diceKey(code, address);
  const count = at.bodies != null && at.bodies > 0 ? bandOf(at.bodies, FILE.counts) : null;
  const non = count != null && at.nonBodies != null && at.nonBodies >= 0 ? bandOf(at.nonBodies, FILE.nonBodies) : null;
  const share = (k: HoldKey): number => {
    const l = count == null ? t.odds[k].before : t.odds[k].counted;
    const base =
      l.i + (l.m[metal] ?? 0) + (l.p[dice.key] ?? 0) + (l.r?.[dice.richness] ?? 0) + (count == null ? 0 : (l.c?.[count] ?? 0) + (l.mc?.[metal]?.[count] ?? 0) + (non == null ? 0 : (t.odds[k].non[count]?.[non] ?? 0)));
    let sum = 0;
    let all = 0;
    for (const [g, w] of weights) {
      const e = base + (l.s[g] ?? 0) + (count == null ? 0 : (l.sc?.[g]?.[count] ?? 0));
      sum += w / (1 + Math.exp(-e / 100));
      all += w;
    }
    return r4(all > 0 ? sum / all : 0);
  };
  const shares = Object.fromEntries(KEYS.map((k) => [k, share(k)])) as HoldShares;
  const average = Object.fromEntries(KEYS.map((k) => [k, r4(t.odds[k].all)])) as HoldShares;
  const star = known(seen) ? seen : top?.group;
  return {
    ...shares,
    average,
    ...(star ? { star } : {}),
    ...(star && !known(seen) ? { predicted: true as const } : {}),
    ...(dice.own ?? {}),
    ...(metal !== "99" ? { metal: true as const } : {}),
    ...(count != null ? { bodies: at.bodies! } : {}),
    ...(non != null ? { nonBodies: at.nonBodies! } : {}),
  };
}
