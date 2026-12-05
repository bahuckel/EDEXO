/**
 * A boxel's metallicity (docs/plan-1.4.5.md §1d; owner 2026-12-05: "start the build"). The arrival stars' temperature
 * factor (real / predicted temperature; shared/stellarScoop.ts boxelTemperatureFactor) is one value per boxel, and it
 * is the same hidden value as the boxel's gas giant helium (rank correlation +0.976). It sets how many bodies its
 * systems hold when they have planets (mass code d: 5.5 at the low end, 17 at the high end), how often they hold a gas
 * giant and whether those are helium-rich; whether a system has planets at all it hardly moves in b-d (in e it does,
 * 44 % to 64 %). So one scanned star
 * of a boxel (his, or one in the EDDN year: data/boxel/boxel-metal.bin) tells all three for its other systems.
 * Mass codes b to e (the codes whose arrival stars show the factor: main-sequence stars the temperature rule covers;
 * e added 2026-12-05 on his "I am currently in an E mass boxel", rho +0.69 with helium, its own value per boxel).
 */
import { METAL_EDGES, METAL_TABLE, type MetalRow } from "./metallicityTable.js";
import type { PlanetMix, PlanetOdds } from "./planetOdds.js";

/** A boxel's metallicity factor as known. */
export interface BoxelMetal {
  factor: number;
  /** How many stars read it. */
  witnesses: number;
  /** His own scans in the boxel, or the EDDN year's (the shipped file). */
  from: "scan" | "eddn";
}

/** How a boxel's metallicity reads in words. */
export type MetalLevel = "poor" | "low" | "average" | "high" | "rich";

/** The table's row for a factor, with the mass code's overall row; null for a code or band not measured. */
export function metalRowOf(code: string, factor: number): { row: MetalRow; all: MetalRow; band: number } | null {
  const t = METAL_TABLE[code];
  const all = t?.all;
  if (!t || !all || !Number.isFinite(factor)) return null;
  let band = -1;
  for (let i = 0; i < METAL_EDGES.length - 1; i++) if (factor >= METAL_EDGES[i]! && factor < METAL_EDGES[i + 1]!) band = i;
  const row = band >= 0 ? t[String(band)] : undefined;
  return row ? { row, all, band } : null;
}

/** The level a factor reads as: by how many bodies a system with planets holds there against the code's average. */
export function metalLevelOf(code: string, factor: number): MetalLevel | null {
  const r = metalRowOf(code, factor);
  if (!r) return null;
  const ratio = r.row[2] / r.all[2];
  return ratio < 0.6 ? "poor" : ratio < 0.85 ? "low" : ratio <= 1.15 ? "average" : ratio <= 1.4 ? "high" : "rich";
}

/**
 * `o` moved by its boxel's metallicity: bodies when planets / when none and the gas giant share by the band's ratio to
 * the mass code's whole, the share with planets too (flat in b-d, it moves in e). `o` as it was where the band
 * is not measured.
 */
const r1 = (x: number) => Math.round(x * 10) / 10;

/** A planets-or-none mixture moved by the boxel's metallicity (bodies when planets / when none); as it was elsewhere. */
export function withMetalMix(mix: PlanetMix, code: string, metal: BoxelMetal): PlanetMix {
  const r = metalRowOf(code, metal.factor);
  if (!r) return mix;
  const { row, all } = r;
  const rWith = all[2] > 0 ? row[2] / all[2] : 1;
  const rWithout = all[3] > 0 ? row[3] / all[3] : 1;
  const rShare = all[1] > 0 ? row[1] / all[1] : 1;
  return {
    ...mix,
    planetShare: Math.round(Math.min(0.99, Math.max(0.01, mix.planetShare * rShare)) * 1000) / 1000,
    withPlanets: r1(mix.withPlanets * rWith),
    without: r1(Math.max(1, mix.without * rWithout)),
  };
}

export function withMetal(o: PlanetOdds, code: string, metal: BoxelMetal): PlanetOdds {
  const r = metalRowOf(code, metal.factor);
  if (!r || o.metal) return o;
  const { row, all } = r;
  const rGg = all[4] > 0 ? row[4] / all[4] : 1;
  const expected = (x: MetalRow) => x[1] * x[2] + (1 - x[1]) * x[3];
  const rBodies = expected(all) > 0 ? expected(row) / expected(all) : 1;
  const mix = o.mix ? withMetalMix(o.mix, code, metal) : undefined;
  return {
    ...o,
    ...(mix ? { mix } : {}),
    bodies: r1(Math.max(1, o.bodies * rBodies)),
    gasGiantShare: Math.round(Math.min(0.99, Math.max(0.001, o.gasGiantShare * rGg)) * 1000) / 1000,
    metal: { ...metal, level: metalLevelOf(code, metal.factor) ?? "average" },
  };
}

/** How often a system there with a gas giant has a helium-rich one, by the boxel's metallicity; null under 4 %. */
export function metalHeliumShare(code: string, factor: number): number | null {
  const r = metalRowOf(code, factor);
  return r && r.row[5] >= 0.04 ? r.row[5] : null;
}

/** The System card's metallicity chip and panel (owner 2026-12-05): the boxel's level and its band against the code. */
export interface SystemMetalDTO {
  /** The boxel's mass code letter. */
  code: string;
  metal: BoxelMetal & { level: MetalLevel };
  /** The factor band the boxel is in. */
  band: { from: number; to: number };
  /** The band's row and the mass code's whole: [systems, share with planets, bodies with / without planets, gas giant share, He-rich share of those]. */
  here: MetalRow;
  all: MetalRow;
}

export function systemMetalOf(code: string, metal: BoxelMetal): SystemMetalDTO | null {
  const r = metalRowOf(code, metal.factor);
  if (!r) return null;
  return {
    code,
    metal: { ...metal, level: metalLevelOf(code, metal.factor) ?? "average" },
    band: { from: METAL_EDGES[r.band]!, to: METAL_EDGES[r.band + 1]! },
    here: r.row,
    all: r.all,
  };
}

/** The chip's word for a level. */
export const METAL_LEVEL_SHORT: Record<MetalLevel, string> = {
  poor: "Metal-poor",
  low: "Low metal",
  average: "Average metal",
  high: "Metal-rich",
  rich: "Very metal-rich",
};

const LEVEL_WORDS: Record<MetalLevel, string> = {
  poor: "metal-poor: its systems with planets hold far fewer bodies, and few gas giants",
  low: "a little metal-poor: fewer bodies and gas giants than most",
  average: "of average metallicity",
  high: "metal-rich: more bodies and gas giants than most",
  rich: "very metal-rich: its systems with planets hold many bodies, gas giants often, helium-rich ones too",
};

/** The hover sentence for a boxel's metallicity. */
export function metalLine(m: BoxelMetal & { level: MetalLevel }): string {
  const read =
    m.from === "scan"
      ? `read off ${m.witnesses === 1 ? "the star you scanned" : `${m.witnesses} stars you scanned`} there`
      : `read off ${m.witnesses === 1 ? "one star" : `${m.witnesses} stars`} scanned there in the EDDN year`;
  return `This boxel is ${LEVEL_WORDS[m.level]} (its stars' temperature, ${read}); the counts above are moved by it.`;
}
