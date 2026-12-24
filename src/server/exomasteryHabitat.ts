/**
 * How well a body fits a species' exomastery profile: the habitat quality score and its boosts (split out of
 * exomasteryProfile.ts, 1.4.4 §4: moves only).
 */
import type {
  ExomasteryVarietyItemDTO,
  ExplorationScanRecord,
  JournalHostStarObservation,
  PlanetScan,
} from "../shared/types.js";
import { spectralKeysFromJournalStarType } from "../shared/starSpectralKeys.js";
import { foldSpelling } from "../shared/spelling.js";
import { planetClassKey } from "../shared/planetClassKey.js";
import { hostStarClassKey, hostStarClassSimilarity } from "../shared/hostStarClass.js";
import {
  classifyHostMkPath,
  computeMkAxisStepDistance,
  harvardSpectralSlot,
  harvardSpectralStepDistance,
} from "../shared/stellarProximity.js";
import { cellIsUsable, type AtmosphereBandCell, type PercentileBand } from "../feeder/atmosphereBands.js";
import { exomasteryHabitatTierWeight } from "./exomasteryHabitatTiers.js";
import { shouldOmitExomasterySciencePath } from "./exomasteryPathHygiene.js";
import {
  valueForNumericPath,
  normalizeAtmosphereType,
  crustMaterialValue,
  atmoGasValue,
  solidValue,
  valueForCategoricalPath,
} from "./exomasteryBodyValues.js";
import { modeCategoricalLabel, exomasteryPathTailLower } from "./exomasteryFormat.js";
import { stripAtmosphereDensity } from "../shared/atmosphereText.js";
import type { ExomasteryNumericRollup, ExomasteryProfileV1 } from "./exomasteryProfileFile.js";

function similarityToRollup(v: number, r: ExomasteryNumericRollup): number {
  const mode = r.mode ?? r.mean;
  const span = Math.max(r.max - r.min, Math.abs(mode) * 0.02, 1e-9);
  const d = Math.abs(v - mode);
  return Math.max(0, Math.min(1, 1 - d / span));
}

/**
 * The same shape as {@link similarityToRollup} with both of its estimators replaced.
 *
 * `mode` is the densest 0.1 K bucket over every body of the species — Tussock virgam's holds 4 of
 * 579 samples — and `max − min` is one outlier wide: Osseus discus reads 80–641 K because fourteen
 * methane bodies sit under 626 water ones. A span that wide makes every temperature look close to
 * the centre, so the term stops discriminating and the candidate survives on a parameter that should
 * have ruled it out.
 *
 * p50 and p1–p99 of the cell for *this body's atmosphere* are the same two quantities measured
 * where the question is actually asked.
 */
function similarityToBand(v: number, band: PercentileBand): number {
  const centre = band.p50;
  const halfWidth = Math.max((band.p99 - band.p1) / 2, Math.abs(centre) * 0.02, 1e-9);
  const d = Math.abs(v - centre);
  // Full credit at the centre, zero two half-widths out — so a body inside p1–p99 always scores > 0.
  return Math.max(0, Math.min(1, 1 - d / (2 * halfWidth)));
}

/** Crust / atmosphere / solid %: ≤1 percentage point from modal → full credit; then distance-scaled. */
export function similarityToRollupComposition(v: number, r: ExomasteryNumericRollup): number {
  const mode = r.mode ?? r.mean;
  const d = Math.abs(v - mode);
  if (d <= 1) return 1;
  const span = Math.max(r.max - r.min, Math.abs(mode) * 0.02, 1e-9);
  return Math.max(0, Math.min(1, 1 - d / span));
}

export function normalizeCategoricalValueForCompare(path: string, val: string): string {
  const low = path.toLowerCase();
  const t = val.trim();
  if (low.includes("atmosphere") && !low.includes("composition")) {
    if (/^no atmosphere$/i.test(t) || /^none$/i.test(t)) return "No atmosphere";
  }
  return t;
}

/** Collapse thin vs thick atmospheric labels and CO₂ spellings for categorical matching. */
function normalizeAtmosphereCompareKey(path: string, val: string): string {
  if (!path.toLowerCase().includes("atmosphere") || path.toLowerCase().includes("composition")) {
    return normalizeCategoricalValueForCompare(path, val).toLowerCase().trim();
  }
  let t = stripAtmosphereDensity(normalizeCategoricalValueForCompare(path, val).toLowerCase().trim());
  t = t.replace(/\s+atmosphere$/, "");
  t = t.replace(/\bco2\b/g, "carbon dioxide");
  t = t.trim();
  /** Ammonia is the gas; "thin"/"thick" only describe pressure (handled separately via pressure stat). */
  if (t === "ammonia" || /^ammonia(\s|$)/.test(t)) t = "ammonia";
  /*
    Letters only, one spelling of sulphur. The journal writes `SulphurDioxide` and `ArgonRich`, the
    profiles "Thin Sulphur dioxide" and "Thin Argon-rich": compared with their spaces and hyphens,
    sulphur dioxide and every "-rich" atmosphere never matched, and that axis of the habitat score read
    0 on all of them (code review B7, 2026-09-27). "-rich" stays: Argon and Argon-rich are different.
  */
  return foldSpelling(t).replace(/[^a-z]/g, "");
}

/** Atmosphere *type* compare key for EDSM/CSV rows (thin/thick stripped; ammonia normalized). */
export function exomasteryAtmosphereTypeCompareKey(val: string): string {
  return normalizeAtmosphereCompareKey("body.atmosphere", val);
}

export function categoricalSimilarity(scanVal: string, profileMode: string, path?: string): number {
  if (!path) {
    const a = scanVal.toLowerCase().trim();
    const b = profileMode.toLowerCase().trim();
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.includes(b) || b.includes(a)) return 0.85;
    return 0;
  }
  const low = path.toLowerCase();
  if (low.includes("atmosphere") && !low.includes("composition")) {
    const a = normalizeAtmosphereCompareKey(path, scanVal);
    const b = normalizeAtmosphereCompareKey(path, profileMode);
    if (!a || !b) return 0;
    if (a === b) return 1;
    if (a.includes(b) || b.includes(a)) return 0.85;
    return 0;
  }
  if (low.includes("subtype") || low.includes("planetclass")) {
    // "High metal content body" in the journal, "High metal content world" in the profiles.
    const a = planetClassKey(scanVal);
    return a && a === planetClassKey(profileMode) ? 1 : 0;
  }
  if (
    /(\bhost\b.*\bstar\b)|(\bexo\.host)|(\bfeeder\b.*host.*star)|(primary[_.\s]*stellar)|(stellar.*spectral.*host)/i.test(
      low,
    )
  ) {
    const mkAxis = classifyHostMkPath(low);
    if (mkAxis && path) {
      const d = computeMkAxisStepDistance(mkAxis, profileMode, scanVal);
      if (d != null) {
        if (d === 0) return 1;
        if (d === 1) return 0.9;
        if (d === 2) return 0.75;
        if (d === 3) return 0.55;
        return 0.35;
      }
    }
    // Journal letters against EDSM labels: `F` against `F6`, `D` against `White Dwarf (DA) Star`.
    // Both sides are reduced to a class key first, because the fallback below is a substring test
    // and a single letter is a substring of almost any label.
    const classA = hostStarClassKey(scanVal);
    const classB = hostStarClassKey(profileMode);
    if (classA && classB) return hostStarClassSimilarity(classA, classB);

    const ka = spectralKeysFromJournalStarType(scanVal.trim());
    const kb = spectralKeysFromJournalStarType(profileMode.trim());
    if (ka.length && kb.length) {
      const a = ka.includes("TTS") ? "TTS" : ka[0]!;
      const b = kb.includes("TTS") ? "TTS" : kb[0]!;
      if (a === b) return 1;
      const ca = harvardSpectralSlot(a);
      const cb = harvardSpectralSlot(b);
      const hd = harvardSpectralStepDistance(ca, cb);
      if (hd != null) {
        if (hd === 0) return 1;
        if (hd === 1) return 0.9;
        if (hd === 2) return 0.75;
        if (hd === 3) return 0.55;
        return 0.35;
      }
      if (a.charAt(0) === b.charAt(0)) return 0.9;
      return 0;
    }
  }
  const a0 = normalizeCategoricalValueForCompare(path, scanVal);
  const b0 = normalizeCategoricalValueForCompare(path, profileMode);
  const a = a0.toLowerCase().trim();
  const b = b0.toLowerCase().trim();
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.85;
  return 0;
}

function categoricalImportance(counts: Record<string, number>): number {
  const vals = Object.values(counts).filter((n) => n > 0);
  if (vals.length === 0) return 0.08;
  const total = vals.reduce((a, b) => a + b, 0);
  const mx = Math.max(...vals);
  return Math.max(0.06, mx / total);
}

function rollupImportance(r: ExomasteryNumericRollup): number {
  const c = r.count;
  const mc = r.modeCount;
  if (typeof c === "number" && c > 0 && typeof mc === "number" && mc > 0) {
    return Math.max(0.06, mc / c);
  }
  const mode = r.mode ?? r.mean;
  const span = (r.max - r.min) / (Math.abs(mode) + 1e-9);
  return Math.max(0.06, 1 / (1 + span));
}

export function compositionChevron(
  current: number,
  mode: number,
  isMissing: boolean,
): "up" | "down" | "dash" | "none" {
  if (isMissing || !Number.isFinite(current) || !Number.isFinite(mode)) return "none";
  const d = Math.abs(current - mode);
  if (d <= 1) return "dash";
  return current > mode ? "up" : "down";
}

/**
 * The band cell for this body's atmosphere.
 *
 * Matched through the same normalisation the categorical scorer uses, because the two sides spell it
 * differently: EDSM writes "Thin Carbon dioxide" and the journal writes "CarbonDioxide". Null when
 * the profile predates the bands, the body has no atmosphere reading, or the cell is too thin to
 * describe a range — every one of which falls back to the pooled rollup rather than to nothing.
 */
function bandCellForScan(
  profile: ExomasteryProfileV1,
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
): AtmosphereBandCell | null {
  const bands = profile.atmosphereBands;
  if (!bands) return null;
  const atmo = normalizeAtmosphereType(scan, rec);
  if (!atmo) return null;
  const want = exomasteryAtmosphereTypeCompareKey(atmo);
  if (!want) return null;
  for (const [key, cell] of Object.entries(bands)) {
    if (exomasteryAtmosphereTypeCompareKey(key) !== want) continue;
    return cellIsUsable(cell) ? cell : null;
  }
  return null;
}

/** Which band a numeric path should be scored against, when one is available. */
function bandForNumericPath(path: string, cell: AtmosphereBandCell | null): PercentileBand | null {
  if (!cell) return null;
  const low = path.toLowerCase();
  if (low.includes("surfacetemperature") || low.includes("surfacetemp")) return cell.surfaceTemperatureK;
  if (low.includes("surfacepressure")) return cell.surfacePressureAtm;
  /*
    Size and mass belong to the atmosphere cell too — see `AtmosphereBandCell`. Matched on the exact
    tail rather than `includes`, because the loop that calls this walks every numeric path and
    `body.solidComposition.Metal` must not be mistaken for a mass.

    `?? null` because a profile built before these fields existed has them undefined, and the caller
    reads null as "no cell for this path" and falls back to the pooled rollup — the old behaviour,
    unchanged, until that profile is rebuilt.
  */
  const tail = low.startsWith("body.") ? low.slice(5) : low;
  if (tail === "gravity") return cell.gravityG ?? null;
  if (tail === "radius") return cell.radiusKm ?? null;
  if (tail === "earthmasses") return cell.earthMasses ?? null;
  return null;
}

interface HabitatFacts {
  numerics: { path: string; r: ExomasteryNumericRollup }[];
  categories: { path: string; mode: string; importance: number }[];
}
/** What a profile's scoring needs that no body changes, worked out once: profiles are loaded once and never changed. */
const habitatFacts = new WeakMap<ExomasteryProfileV1, HabitatFacts>();

function habitatFactsOf(profile: ExomasteryProfileV1): HabitatFacts {
  const hit = habitatFacts.get(profile);
  if (hit) return hit;
  // A share with its own table (crust, atmosphere, solids) is scored from that one alone.
  const shares = new Set(
    [profile.materials, profile.atmosphereComposition, profile.solidComposition ?? {}].flatMap((t) => Object.keys(t).map((k) => k.toLowerCase())),
  );
  const facts: HabitatFacts = {
    numerics: Object.entries(profile.numerics)
      .filter(([path]) => !shouldOmitExomasterySciencePath(path) && !shares.has(exomasteryPathTailLower(path)))
      .map(([path, r]) => ({ path, r })),
    categories: Object.entries(profile.categorical ?? {}).flatMap(([path, counts]) => {
      const mode = shouldOmitExomasterySciencePath(path) ? null : modeCategoricalLabel(counts);
      return mode ? [{ path, mode, importance: categoricalImportance(counts) }] : [];
    }),
  };
  habitatFacts.set(profile, facts);
  return facts;
}

function collectWeightedHabitatScores(
  profile: ExomasteryProfileV1,
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
  journalHost?: JournalHostStarObservation | null,
): { score: number; importance: number }[] {
  const out: { score: number; importance: number }[] = [];

  const facts = habitatFactsOf(profile);

  /**
   * Measured importance scaled by the parameter's tier. Sample concentration says how *consistent* a
   * parameter is across the feeder sample, not how much it decides where a species grows; the tier
   * supplies the part concentration cannot know. See {@link exomasteryHabitatTierWeight}.
   */
  const push = (path: string, score: number, importance: number) => {
    out.push({ score, importance: importance * exomasteryHabitatTierWeight(path) });
  };

  const bandCell = bandCellForScan(profile, scan, rec);

  for (const { path, r } of facts.numerics) {
    const v = valueForNumericPath(path, scan, rec);
    if (v == null) continue;
    // Temperature and pressure are scored against the cell for this body's atmosphere when there is
    // one; everything else, and every thin cell, still uses the pooled rollup.
    const band = bandForNumericPath(path, bandCell);
    push(path, band ? similarityToBand(v, band) : similarityToRollup(v, r), rollupImportance(r));
  }
  for (const [el, r] of Object.entries(profile.materials)) {
    const { v, known } = crustMaterialValue(scan, rec, el);
    if (!known) continue;
    push(`materials.${el}`, similarityToRollupComposition(v ?? 0, r), rollupImportance(r));
  }
  for (const [el, r] of Object.entries(profile.atmosphereComposition)) {
    const { v, known } = atmoGasValue(scan, rec, el);
    if (!known) continue;
    push(`atmosphereComposition.${el}`, similarityToRollupComposition(v ?? 0, r), rollupImportance(r));
  }
  for (const [el, r] of Object.entries(profile.solidComposition ?? {})) {
    const { v, known } = solidValue(scan, rec, el);
    if (!known) continue;
    push(`solidComposition.${el}`, similarityToRollupComposition(v ?? 0, r), rollupImportance(r));
  }
  for (const { path, mode, importance } of facts.categories) {
    const scanVal = valueForCategoricalPath(path, scan, rec, journalHost);
    if (!scanVal) continue;
    /**
     * Compared against the mode, not against the whole distribution.
     *
     * Expected similarity across every observed value is the more obvious model and it measured
     * worse: top-1 ranking fell from 108 of 405 species to 91, and putting a floor under the tail
     * (10 %, 20 %) recovered only half of that. Averaging over the tail flattens a sharp match into
     * a middling one, and ranking is a comparison between candidates — it needs the sharpness.
     */
    push(path, categoricalSimilarity(scanVal, mode, path), importance);
  }
  return out;
}

/** Small additive boosts on raw 0–1 habitat blend: tight solids / crust lines with presence.
 * Strict gate fields (planet class, atmosphere, temp, pressure) are **not** boosted here — they are already
 * enforced by `speciesMatchesCriteria` from genus JSON; boosting from `MatchReason` duplicated that signal
 * and kept weak exomastery fits from filtering (everything looked “non‑zero”).
 */
function computeHabitatExtraBoosts(
  profile: ExomasteryProfileV1,
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
): number {
  let add = 0;
  let solidBonus = 0;
  for (const [el, rollup] of Object.entries(profile.solidComposition ?? {})) {
    const { v, known } = solidValue(scan, rec, el);
    if (!known) continue;
    const sim = similarityToRollupComposition(v ?? 0, rollup);
    if (sim >= 0.88) solidBonus += 0.014;
  }
  add += Math.min(0.042, solidBonus);

  let crustBonus = 0;
  for (const [el, rollup] of Object.entries(profile.materials)) {
    const cur = crustMaterialValue(scan, rec, el);
    if (!cur.known) continue;
    const bodyPct = cur.v ?? 0;
    if (bodyPct <= 0.01) continue;
    const sim = similarityToRollupComposition(bodyPct, rollup);
    if (sim >= 0.82) crustBonus += 0.0055;
  }
  add += Math.min(0.033, crustBonus);

  return Math.min(0.18, add);
}

/**
 * 0–100 weighted habitat match vs feeder profile (importance from mode concentration in exomastery data).
 * Not the similarity percentage — see {@link applyExomasterySimilarityPercent}.
 */
export function exomasteryHabitatQualityPercent(
  profile: ExomasteryProfileV1,
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
  journalHost?: JournalHostStarObservation | null,
): number | null {
  const fields = collectWeightedHabitatScores(profile, scan, rec, journalHost);
  if (fields.length === 0) return null;
  const num = fields.reduce((s, f) => s + f.importance * f.score, 0);
  const den = fields.reduce((s, f) => s + f.importance, 0);
  if (den <= 0) return null;
  let q = num / den;
  q += computeHabitatExtraBoosts(profile, scan, rec);
  q = Math.max(0, Math.min(1, q));
  return Math.round(q * 1000) / 10;
}

/**
 * Top dimensions with the strongest central tendency in the feeder sample (spawn-variation hints).
 *
 * **The number shown is {@link ExomasteryProfileV1.parameterImportance} when the profile carries
 * it**, which is concentration measured against the corpus background and normalised by maximum
 * entropy (§25). The fallback below is the old magnitude proxy, `1 / (1 + span / 8)`, and §5.2b is
 * why it is only a fallback: it scores **argument of periapsis at 0.80** — a parameter that is
 * uniformly distributed and means nothing — because a small mean makes any span look tight.
 *
 * §21b.2 fixed the panel's *ordering* with tier weights. This fixes the *number*, which was still the
 * discredited one. Display only; the scorer has never read this function.
 */
/*
  The hints read the profile alone, and every candidate of every body asked for them anew (~4 % of a first view,
  profiled 2026-10-14). One answer per loaded profile; a reloaded profile is a new object, so it is asked again.
  Read-only to its callers: the rows carry it into the match as is.
*/
export const varietyHintsMemo = new WeakMap<ExomasteryProfileV1, ExomasteryVarietyItemDTO[]>();
