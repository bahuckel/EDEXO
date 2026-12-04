/**
 * What every encyclopedia spawn-condition card shares (split out of speciesSpawnConditionCards.ts, 1.4.4 §4): the
 * card's shape, the inputs one build reads (CardRun), and the bands and checks the cards compare with.
 */
import type {
  EstimatedSurfaceTempBand,
  PlanetScan,
  SpeciesCriterion,
  SpeciesEntry,
  SpeciesMatchContext,
} from "./types.js";
import { gameTemperatureCeilingK, type CeilingBody } from "./gameLimits.js";
import { normalizeScanAtmosphereForMatch, atmosphereListKey } from "./scanAtmosphereMatch.js";
import { reportsVolcanism } from "./volcanismText.js";

export const OPEN_LO = -1e15;
export const OPEN_HI = 1e15;

/** A kelvin figure for a caption: whole numbers as they are, anything else to one decimal. */
export const fmtK = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/**
 * Genera that require active volcanism in game, enforced even where a species row omits `volcanismIncludes`. One list
 * for the matcher and the encyclopedia cards (review 2026-11-07 B16: each kept its own). The genus files' own
 * `planet_requirements.volcanism_required` also names bark-mound and sinuous-tubers; their species rows carry
 * `volcanismActiveRequired` already, so adding them here changes nothing (measured 2026-11-25: hold-out D identical).
 */
export const GENUS_DATA_DIR_REQUIRING_VOLCANISM: ReadonlySet<string> = new Set<string>(["brain-tree"]);

export type EncyclopediaSpawnTier = "blue" | "red" | "yellow" | "neutral";

export interface EncyclopediaSpawnConditionCard {
  id: string;
  label: string;
  lines: string[];
  caption: string;
  tier: EncyclopediaSpawnTier;
}

export function speciesTempBand(c: SpeciesCriterion, body?: CeilingBody | null): { lo: number; hi: number } | null {
  const st = c.surfaceTemperatureK;
  if (!st) return null;
  if (st.min === undefined && st.max === undefined) return null;
  return { lo: st.min ?? OPEN_LO, hi: gameTemperatureCeilingK(st.max, body) ?? OPEN_HI };
}

export function speciesPressureBand(c: SpeciesCriterion): { lo: number; hi: number } | null {
  const sp = c.surfacePressure;
  if (!sp) return null;
  if (sp.min === undefined && sp.max === undefined) return null;
  return { lo: sp.min ?? OPEN_LO, hi: sp.max ?? OPEN_HI };
}

export function speciesNeedsTemperatureGate(c: SpeciesCriterion): boolean {
  return speciesTempBand(c) !== null;
}

export interface PlanetTemperatureBand {
  minK: number;
  maxK: number;
}

export function tempBandsOverlap(planet: PlanetTemperatureBand, speciesBand: { lo: number; hi: number }): boolean {
  return planet.minK <= speciesBand.hi && speciesBand.lo <= planet.maxK;
}

/** The shared reading (shared/volcanismText.ts), as the matcher's gate uses it (plan-1.4.4 §9c: the cards had their own). */
export function journalReportsAnyVolcanism(scan: PlanetScan): boolean {
  return reportsVolcanism(scan.Volcanism == null ? null : String(scan.Volcanism));
}

export function volcanoCaption(raw: unknown): string {
  const v = raw != null ? String(raw).trim() : "";
  return v ? v.slice(0, 72) + (v.length > 72 ? "…" : "") : "Active volcanism";
}

export function inRange(v: number, min?: number, max?: number): boolean {
  if (min !== undefined && v < min) return false;
  if (max !== undefined && v > max) return false;
  return true;
}

export function planetTemperatureBandFromSnapshot(
  est: EstimatedSurfaceTempBand | null,
): PlanetTemperatureBand | null {
  if (!est) return null;
  return { minK: est.minK, maxK: est.maxK };
}

export function formatSpeciesTempRequirement(band: { lo: number; hi: number }): string {
  const openLo = band.lo <= OPEN_LO / 2;
  const openHi = band.hi >= OPEN_HI / 2;
  if (openLo && !openHi) return `≤ ${band.hi} K`;
  if (!openLo && openHi) return `≥ ${band.lo} K`;
  if (openLo && openHi) return "Any temperature (open-ended)";
  return `${band.lo}–${band.hi} K`;
}

export function atmospheresMatchSpeciesList(scan: PlanetScan, allowed: string[]): boolean {
  const atmoNorm = normalizeScanAtmosphereForMatch(scan);
  const vacuumAllowed = allowed.some((a) => !(a ?? "").trim());
  if (!atmoNorm && !vacuumAllowed) return false;
  return (
    (atmoNorm === "" && vacuumAllowed) ||
    (atmoNorm !== "" &&
      allowed.some((a) => {
        if (!a?.trim()) return false;
        if (a === atmoNorm) return true;
        if (a.toLowerCase() === atmoNorm.toLowerCase()) return true;
        return atmosphereListKey(a) === atmosphereListKey(atmoNorm);
      }))
  );
}

export function linkedTempCapApplies(scan: PlanetScan | null, c: SpeciesCriterion): boolean {
  if (!scan) return false;
  const linkedAtmo = c.whenAtmosphereLinkedAtmosphereAnyOf;
  const linkedAny = !!(linkedAtmo?.length ?? false);
  if (linkedAny) {
    const allowed = linkedAtmo!;
    return atmospheresMatchSpeciesList(scan, allowed);
  }
  return !!c.atmosphereTypeAnyOf?.length;
}

/** One build of the cards: the species, the body, and the list each card builder appends to, in order. */
export interface CardRun {
  entry: SpeciesEntry;
  scan: PlanetScan | null;
  ctx: SpeciesMatchContext | null | undefined;
  /** The species' criteria (`entry.criteria`). */
  c: SpeciesCriterion;
  /** A bacterium row: some cards stay hidden for them. */
  bac: boolean;
  /** The body's temperature band: the journal's own reading, else the estimate. */
  planetBand: PlanetTemperatureBand | null;
  /** The estimate's middle, for the temperature caption. */
  midK: number | undefined;
  out: EncyclopediaSpawnConditionCard[];
}
