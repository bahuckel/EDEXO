/**
 * A species' exomastery detail for the app: variety hints, distributions and charts, the body's own detail (split
 * out of exomasteryProfile.ts, 1.4.4 §4: moves only).
 */
import type {
  ExomasteryCompositionGroupDTO,
  ExomasteryCompositionSummaryDTO,
  ExomasteryDetailDTO,
  ExomasteryStatDetailDTO,
  ExomasteryStatDistributionDTO,
  ExomasteryVarietyItemDTO,
  ExplorationScanRecord,
  JournalHostStarObservation,
  PlanetScan,
} from "../shared/types.js";
import { journalPressureToAtm, journalSurfaceGravityToG } from "../shared/journalPhysics.js";
import {
  classifyHostMkPath,
  computeMkAxisStepDistance,
  parseLooseSpectralMk,
  harvardSpectralStepDistance,
  stellarSubclassStepDistance,
  yerkesLuminosityStepDistance,
} from "../shared/stellarProximity.js";
import { exomasteryHabitatTierWeight } from "./exomasteryHabitatTiers.js";
import { loadHistogramEdges } from "./likelihoodData.js";
import { getProjectRoot } from "./paths.js";
import { shouldOmitExomasterySciencePath } from "./exomasteryPathHygiene.js";
import {
  AU_METERS,
  SECONDS_PER_DAY,
  journalSolidPercentFromRaw,
  valueForNumericPath,
  journalPercentNumber,
  crustMaterialValue,
  journalAtmosphereCompositionArray,
  atmoGasValue,
  journalCompositionObject,
  collectJournalMaterialElementNames,
  collectJournalAtmosphereGasNames,
  collectJournalSolidKeys,
  solidValue,
  valueForCategoricalPath,
} from "./exomasteryBodyValues.js";
import {
  modeCategoricalLabel,
  formatPathLabel,
  exomasteryPathTailLower,
  formatExomasteryValueForPath,
  formatExomasteryNum,
  relativePercentDisplay,
} from "./exomasteryFormat.js";
import { inferHostSpectralCohortMode } from "./exomasteryOtherMatch.js";
import type { ExomasteryNumericRollup, ExomasteryProfileV1 } from "./exomasteryProfileFile.js";
import {
  categoricalSimilarity,
  compositionChevron,
  normalizeCategoricalValueForCompare,
  similarityToRollupComposition,
  varietyHintsMemo,
} from "./exomasteryHabitat.js";

export function buildExomasteryVarietyHints(profile: ExomasteryProfileV1): ExomasteryVarietyItemDTO[] {
  const hit = varietyHintsMemo.get(profile);
  if (hit) return hit;
  const built = buildExomasteryVarietyHintsUncached(profile);
  varietyHintsMemo.set(profile, built);
  return built;
}

function buildExomasteryVarietyHintsUncached(profile: ExomasteryProfileV1): ExomasteryVarietyItemDTO[] {
  const rows: { label: string; concentration: number; rank: number }[] = [];
  // Lower-cased, because the loader hands back `rock` where the measured path is `…solidComposition.Rock`.
  const measured = new Map(
    Object.entries(profile.parameterImportance ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );

  /**
   * Ranked by tier-weighted concentration, displayed with the true one. A tightly clustered orbital
   * period is a real fact about the sample and stays in the list, but it must not head a panel the
   * commander reads as "what this species cares about" - the same demotion the scorer applies.
   */
  const addRow = (path: string, label: string, concentration: number) => {
    /**
     * A measured importance can be negative — the species is *less* concentrated on this parameter
     * than the galaxy at large — which is information the panel has no way to draw. Clamped to zero
     * so such a row sinks rather than sorting as if it were strongly negative-tight.
     */
    const m = measured.get(path.toLowerCase());
    /**
     * Measured where the profile has it, the old proxy where it does not.
     *
     * Dropping unmeasured rows instead was tried and rejected: 13 of the 93 shipped profiles carry no
     * `parameterImportance` at all, and it emptied their panel completely. Falling back leaves those
     * rows exactly as they are today and improves every row that has a measurement, which is a change
     * with no case that gets worse.
     */
    const shown = m !== undefined ? Math.max(0, m) * 100 : concentration;
    rows.push({ label, concentration: shown, rank: shown * exomasteryHabitatTierWeight(path) });
  };

  for (const [path, counts] of Object.entries(profile.categorical ?? {})) {
    if (shouldOmitExomasterySciencePath(path)) continue;
    const vals = Object.values(counts).filter((n) => n > 0);
    if (vals.length === 0) continue;
    const total = vals.reduce((a, b) => a + b, 0);
    const mx = Math.max(...vals);
    addRow(path, formatPathLabel(path), (mx / total) * 100);
  }

  /**
   * The profile's own path for a rollup the loader has already split into bare keys.
   *
   * `profile.materials` holds `Iron`, not `body.materials.Iron`, so this used to build
   * `crust.Iron` / `atmosphere.Carbon dioxide` — paths that exist nowhere else in the project. Two
   * things went wrong with that:
   *
   * 1. Measured importance is keyed on the real path, so none of these rows could ever find it.
   * 2. {@link exomasteryHabitatTier} promotes anything matching "atmosphere" *unless* it also says
   *    "composition" — the guard exists precisely to keep per-gas fractions out of the primary
   *    tier — and `atmosphere.Carbon dioxide` slipped through it. Carbon dioxide was heading the
   *    panel for Tussock ignis on a tier weight it was never meant to have.
   */
  const rollupPath = (labelPrefix: string, key: string): string => {
    if (labelPrefix === "Stat") return key;
    if (labelPrefix === "Crust") return `body.materials.${key}`;
    if (labelPrefix === "Atmosphere") return `body.atmosphereComposition.${key}`;
    return `body.solidComposition.${key}`;
  };

  const addNumericTightness = (labelPrefix: string, map: Record<string, ExomasteryNumericRollup>) => {
    for (const [k, r] of Object.entries(map)) {
      const pathKey = rollupPath(labelPrefix, k);
      if (shouldOmitExomasterySciencePath(pathKey)) continue;
      // Only reached when the profile has no measured importance for this path; see the header.
      const mode = r.mode ?? r.mean;
      const span = (r.max - r.min) / (Math.abs(mode) + 1e-9);
      const tight = 1 / (1 + span / 8);
      addRow(pathKey, `${labelPrefix} · ${k}`, tight * 100);
    }
  };
  addNumericTightness("Stat", profile.numerics);
  addNumericTightness("Crust", profile.materials);
  addNumericTightness("Atmosphere", profile.atmosphereComposition);
  addNumericTightness("Solid", profile.solidComposition ?? {});

  rows.sort((a, b) => b.rank - a.rank || b.concentration - a.concentration);
  return rows.map((r, i) => ({
    id: `exo-var-${i}-${r.label.replace(/[^a-z0-9]+/gi, "-").slice(0, 48)}`,
    label: r.label,
    concentrationPercent: Math.round(r.concentration * 10) / 10,
  }));
}

function summarizeCompositionMatch(
  items: { label: string; score: number }[],
): ExomasteryCompositionSummaryDTO {
  if (items.length === 0) {
    return { overallMatchPercent: null, best: null, worst: null };
  }
  const avg = items.reduce((s, x) => s + x.score, 0) / items.length;
  const sorted = [...items].sort((a, b) => a.score - b.score);
  const worst = sorted[0]!;
  const best = sorted[sorted.length - 1]!;
  return {
    overallMatchPercent: Math.round(avg * 10) / 10,
    best: { label: best.label, matchPercent: Math.round(best.score * 10) / 10 },
    worst: { label: worst.label, matchPercent: Math.round(worst.score * 10) / 10 },
  };
}

function statsHaveMkAxis(
  stats: ExomasteryStatDetailDTO[],
  axis: NonNullable<ReturnType<typeof classifyHostMkPath>>,
): boolean {
  return stats.some((s) => s.kind === "categorical" && classifyHostMkPath(s.chartPath ?? "") === axis);
}

function buildSupplementalHostMkRows(
  stats: ExomasteryStatDetailDTO[],
  profile: ExomasteryProfileV1,
  journalHost: JournalHostStarObservation | null | undefined,
  nid: () => string,
): ExomasteryStatDetailDTO[] {
  if (!journalHost) return [];
  const cohort = inferHostSpectralCohortMode(profile);
  const parsedCohort = parseLooseSpectralMk(cohort ?? "");
  const out: ExomasteryStatDetailDTO[] = [];

  const synthetic = (
    chartPath: string,
    label: string,
    typical: string,
    current: string,
    axis: NonNullable<ReturnType<typeof classifyHostMkPath>>,
    steps: number | null,
  ): ExomasteryStatDetailDTO => ({
    id: nid(),
    kind: "categorical",
    chartPath,
    label,
    typicalDisplay: typical,
    currentDisplay: current,
    isMissing: !current || !typical,
    diffPoints: null,
    diffRelativePercent: null,
    chevron: "none",
    compact: false,
    stellarProximitySteps: steps != null ? Math.min(4, steps) : null,
    stellarProximityAxis: axis,
    categoricalCloseness:
      steps === 0 ? "match" : steps === 1 ? "close" : steps != null && steps >= 2 ? "different" : undefined,
  });

  if (
    cohort &&
    !statsHaveMkAxis(stats, "spectral") &&
    journalHost.spectralLetter &&
    parsedCohort.spectralSlot
  ) {
    const st = harvardSpectralStepDistance(parsedCohort.spectralSlot, journalHost.spectralLetter);
    if (st != null) {
      out.push(
        synthetic(
          "host.compare.edsm.spectral_harvard",
          "Host spectral (Harvard · EDSM cohort vs journal)",
          parsedCohort.spectralSlot,
          journalHost.spectralLetter,
          "spectral",
          st,
        ),
      );
    }
  }

  if (!statsHaveMkAxis(stats, "subclass") && parsedCohort.subclass != null && journalHost.subclass != null) {
    const st = stellarSubclassStepDistance(parsedCohort.subclass, journalHost.subclass);
    if (st != null) {
      out.push(
        synthetic(
          "host.compare.edsm.subclass",
          "Host subclass (0–9 · EDSM cohort vs journal)",
          String(parsedCohort.subclass),
          String(journalHost.subclass),
          "subclass",
          st,
        ),
      );
    }
  }

  if (!statsHaveMkAxis(stats, "luminosity") && parsedCohort.luminosity && journalHost.luminosity) {
    const st = yerkesLuminosityStepDistance(parsedCohort.luminosity, journalHost.luminosity);
    if (st != null) {
      out.push(
        synthetic(
          "host.compare.edsm.luminosity_yerkes",
          "Host luminosity (Yerkes · EDSM cohort vs journal)",
          parsedCohort.luminosity,
          journalHost.luminosity,
          "luminosity",
          st,
        ),
      );
    }
  }

  return out;
}

/**
 * Bins for one parameter's chart: this species' own range first, the shared ruler as a fallback.
 *
 * The shared edges are quantiles of the whole corpus, so a species living inside one of them draws a
 * single featureless block — measured, and useless. The display histogram is the same observations
 * cut across the species' own min…max.
 */
function histogramForChart(
  profile: ExomasteryProfileV1,
  path: string,
): { counts: number[]; edges: number[] } | null {
  const own = profile.displayHistograms?.[path];
  if (own && own.counts.length > 1 && own.max > own.min) {
    const step = (own.max - own.min) / own.counts.length;
    const edges = Array.from({ length: own.counts.length - 1 }, (_, i) => own.min + step * (i + 1));
    return { counts: own.counts, edges };
  }
  const shared = loadHistogramEdges(getProjectRoot())?.edges[path];
  const counts = profile.histograms?.[path];
  return shared && counts && counts.length === shared.length + 1 ? { counts, edges: shared } : null;
}

export function buildNumericDistributionDto(
  displayPath: string,
  rollup: ExomasteryNumericRollup,
  current: number | null,
  histogram?: { counts: number[]; edges: number[] } | null,
): ExomasteryStatDistributionDTO | null {
  const mode = rollup.mode ?? rollup.mean;
  if (!Number.isFinite(rollup.min) || !Number.isFinite(rollup.max) || !Number.isFinite(mode)) return null;
  const lo = rollup.min;
  const hi = rollup.max;
  return {
    min: lo,
    max: hi,
    mode,
    current: current != null && Number.isFinite(current) ? current : null,
    displayPath,
    minLabel: formatExomasteryValueForPath(displayPath, lo),
    maxLabel: formatExomasteryValueForPath(displayPath, hi),
    ...(histogram ? { bins: distributionBins(histogram, lo, hi) } : {}),
  };
}

/**
 * Histogram bins clipped to what this species has actually been seen at (B7).
 *
 * The shipped edges are quantiles of the whole corpus, so the outermost bins are unbounded — a
 * species sitting in the top one would otherwise be drawn running off to infinity. Clipping to the
 * profile's own min and max keeps the picture about the species while the counts stay the measured
 * ones. Empty bins are kept: a gap in the middle *is* the finding.
 */
function distributionBins(
  histogram: { counts: number[]; edges: number[] },
  lo: number,
  hi: number,
): { x0: number; x1: number; count: number }[] {
  const { counts, edges } = histogram;
  const out: { x0: number; x1: number; count: number }[] = [];
  for (let i = 0; i < counts.length; i++) {
    const rawLo = i === 0 ? Number.NEGATIVE_INFINITY : edges[i - 1]!;
    const rawHi = i >= edges.length ? Number.POSITIVE_INFINITY : edges[i]!;
    const x0 = Math.max(lo, rawLo);
    const x1 = Math.min(hi, rawHi);
    if (!(x1 > x0)) continue;
    out.push({ x0, x1, count: counts[i] ?? 0 });
  }
  return out;
}

function compositionChartKeyToDistributionPath(chartKey: string): string {
  const k = chartKey.toLowerCase();
  if (k.startsWith("material:")) {
    const rest = chartKey.slice("material:".length);
    return rest.includes(".") ? rest : `body.materials.${rest}`;
  }
  if (k.startsWith("atmosphere:")) {
    const rest = chartKey.slice("atmosphere:".length);
    return rest.includes(".") ? rest : `body.atmosphereComposition.${rest}`;
  }
  if (k.startsWith("solid:")) {
    const rest = chartKey.slice("solid:".length);
    return rest.includes(".") ? rest : `body.solidComposition.${rest}`;
  }
  return chartKey;
}

function buildCompositionDistributionDto(
  chartKey: string,
  rollup: ExomasteryNumericRollup,
  cur: number | null,
  known: boolean,
): ExomasteryStatDistributionDTO | null {
  const mode = rollup.mode ?? rollup.mean;
  if (!Number.isFinite(rollup.min) || !Number.isFinite(rollup.max) || !Number.isFinite(mode)) return null;
  const lo = rollup.min;
  const hi = rollup.max;
  const fmt = (n: number) => `${formatExomasteryNum(n)}%`;
  return {
    min: lo,
    max: hi,
    mode,
    current: known && cur != null && Number.isFinite(cur) ? cur : null,
    displayPath: compositionChartKeyToDistributionPath(chartKey),
    minLabel: fmt(lo),
    maxLabel: fmt(hi),
  };
}

/** Current observation for a feeder profile display path (numerics + composition %). */
export function exomasteryObservationForProfilePath(
  displayPath: string,
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
): { value: number | null; known: boolean } {
  const low = displayPath.toLowerCase();
  // The composition helpers return { v, known }; this function's contract is { value, known }.
  // Returning them unmapped left `value` undefined, so every composition, atmosphere-gas and
  // material row in the exomastery cards read as "no observation" even when one existed.
  if (low.includes("solidcomposition") || low.includes("solid_composition")) {
    const tail = exomasteryPathTailLower(displayPath);
    const { v, known } = solidValue(scan, rec, tail);
    return { value: v, known };
  }
  if (low.includes("atmospherecomposition") || (low.includes("atmosphere") && low.includes("composition"))) {
    const tail = exomasteryPathTailLower(displayPath);
    const { v, known } = atmoGasValue(scan, rec, tail);
    return { value: v, known };
  }
  if (low.includes("materials")) {
    const tail = exomasteryPathTailLower(displayPath);
    const { v, known } = crustMaterialValue(scan, rec, tail);
    return { value: v, known };
  }
  const v = valueForNumericPath(displayPath, scan, rec);
  return { value: v, known: v != null };
}

/** Per-field breakdown for UI modal (numeric + categorical; composition in {@link ExomasteryDetailDTO.compositionGroups}). */
/**
 * Whether {@link buildExomasteryDetail} gives this profile at least one stat on any body: every numeric fact it
 * does not omit and that is not a composition tail becomes one, whatever the body. Read by the lazy detail
 * (lazyMatchDetail.ts) so the push can say "there is a habitat breakdown" without building it.
 */
export function exomasteryDetailAlwaysHasStats(profile: ExomasteryProfileV1): boolean {
  const comp = new Set([
    ...Object.keys(profile.materials).map((k) => k.toLowerCase()),
    ...Object.keys(profile.atmosphereComposition).map((k) => k.toLowerCase()),
    ...Object.keys(profile.solidComposition ?? {}).map((k) => k.toLowerCase()),
  ]);
  return Object.keys(profile.numerics).some(
    (path) => !shouldOmitExomasterySciencePath(path) && !comp.has(exomasteryPathTailLower(path)),
  );
}

export function buildExomasteryDetail(
  profile: ExomasteryProfileV1,
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
  journalHost?: JournalHostStarObservation | null,
): ExomasteryDetailDTO {
  const stats: ExomasteryStatDetailDTO[] = [];
  let idx = 0;
  const nid = () => `xo-${idx++}`;

  const materialKeysLower = new Set(Object.keys(profile.materials).map((k) => k.toLowerCase()));
  const atmoKeysLower = new Set(Object.keys(profile.atmosphereComposition).map((k) => k.toLowerCase()));
  const solidKeysLower = new Set(Object.keys(profile.solidComposition ?? {}).map((k) => k.toLowerCase()));

  const atmosphereClimateStats: ExomasteryStatDetailDTO[] = [];
  const CLIMATE_NUMERIC_TAILS = new Set(["surfacegravity", "surfacetemperature", "surfacepressure"]);

  for (const [path, r] of Object.entries(profile.numerics)) {
    if (shouldOmitExomasterySciencePath(path)) continue;
    const tail = exomasteryPathTailLower(path);
    if (materialKeysLower.has(tail) || atmoKeysLower.has(tail) || solidKeysLower.has(tail)) continue;

    const v = valueForNumericPath(path, scan, rec);
    const mode = r.mode ?? r.mean;
    const missing = v == null || !Number.isFinite(v);
    const relDisp =
      !missing && Number.isFinite(mode) ? relativePercentDisplay(v!, mode) : { pct: null, huge: false };
    const curForDist = missing ? null : v!;
    const distribution = buildNumericDistributionDto(path, r, curForDist, histogramForChart(profile, path));
    const stat: ExomasteryStatDetailDTO = {
      id: nid(),
      kind: "numeric",
      chartPath: path,
      label: formatPathLabel(path),
      typicalDisplay: formatExomasteryValueForPath(path, mode),
      currentDisplay: missing ? "—" : formatExomasteryValueForPath(path, v!),
      isMissing: missing,
      diffPoints: null,
      diffRelativePercent: relDisp.pct,
      diffHuge: relDisp.huge,
      chevron: "none",
      compact: false,
      distribution,
    };
    if (CLIMATE_NUMERIC_TAILS.has(tail)) {
      atmosphereClimateStats.push(stat);
      continue;
    }
    stats.push(stat);
  }

  const makeCompRow = (
    kind: "material" | "atmosphere" | "solid",
    chartKey: string,
    el: string,
    rollup: ExomasteryNumericRollup,
    cur: { v: number | null; known: boolean },
  ): ExomasteryStatDetailDTO => {
    const mode = rollup.mode ?? rollup.mean;
    const missing = !cur.known;
    const curN = cur.known ? (cur.v ?? 0) : NaN;
    const dpp = cur.known && Number.isFinite(mode) ? Math.round(Math.abs(curN - mode) * 10) / 10 : null;
    let relVsTyp: number | null = null;
    let diffHuge = false;
    if (cur.known && Number.isFinite(mode) && Math.abs(mode) > 1e-6) {
      const raw = (Math.abs(curN - mode) / Math.abs(mode)) * 100;
      if (raw > 200) diffHuge = true;
      else relVsTyp = Math.round(raw * 10) / 10;
    }
    const curForComp = cur.known ? (cur.v ?? null) : null;
    return {
      id: nid(),
      kind,
      chartPath: chartKey,
      label: el,
      typicalDisplay: `${formatExomasteryNum(mode)}%`,
      currentDisplay: missing ? "—" : `${formatExomasteryNum(cur.v ?? 0)}%`,
      isMissing: missing,
      diffPoints: dpp,
      diffRelativePercent: relVsTyp,
      diffHuge,
      chevron: compositionChevron(curN, mode, missing),
      compact: true,
      distribution: buildCompositionDistributionDto(chartKey, rollup, curForComp, cur.known),
    };
  };

  const crustRows: ExomasteryStatDetailDTO[] = [];
  const crustScores: { label: string; score: number }[] = [];
  for (const [el, r] of Object.entries(profile.materials)) {
    const cur = crustMaterialValue(scan, rec, el);
    crustRows.push(makeCompRow("material", `material:${el}`, el, r, cur));
    if (cur.known) {
      crustScores.push({
        label: el,
        score: similarityToRollupComposition(cur.v ?? 0, r) * 100,
      });
    }
  }

  const atmoRows: ExomasteryStatDetailDTO[] = [];
  const atmoScores: { label: string; score: number }[] = [];
  for (const [el, r] of Object.entries(profile.atmosphereComposition)) {
    const cur = atmoGasValue(scan, rec, el);
    atmoRows.push(makeCompRow("atmosphere", `atmosphere:${el}`, el, r, cur));
    if (cur.known) {
      atmoScores.push({
        label: el,
        score: similarityToRollupComposition(cur.v ?? 0, r) * 100,
      });
    }
  }

  const solidRows: ExomasteryStatDetailDTO[] = [];
  const solidScores: { label: string; score: number }[] = [];
  for (const [el, r] of Object.entries(profile.solidComposition ?? {})) {
    const cur = solidValue(scan, rec, el);
    solidRows.push(makeCompRow("solid", `solid:${el}`, el, r, cur));
    if (cur.known) {
      solidScores.push({
        label: el,
        score: similarityToRollupComposition(cur.v ?? 0, r) * 100,
      });
    }
  }

  const profMatLower = new Set(Object.keys(profile.materials).map((k) => k.toLowerCase()));
  for (const name of collectJournalMaterialElementNames(scan, rec)) {
    const low = name.toLowerCase();
    if (profMatLower.has(low)) continue;
    const cur = crustMaterialValue(scan, rec, name);
    if (!cur.known) continue;
    crustRows.push({
      id: nid(),
      kind: "material",
      chartPath: `material:journal-extra:${low}`,
      label: name,
      typicalDisplay: "—",
      currentDisplay: `${formatExomasteryNum(cur.v ?? 0)}%`,
      isMissing: false,
      diffPoints: null,
      diffRelativePercent: null,
      diffHuge: false,
      chevron: "none",
      compact: true,
    });
  }

  const profGasLower = new Set(Object.keys(profile.atmosphereComposition).map((k) => k.toLowerCase()));
  for (const name of collectJournalAtmosphereGasNames(scan, rec)) {
    const low = name.toLowerCase();
    if (profGasLower.has(low)) continue;
    const cur = atmoGasValue(scan, rec, name);
    if (!cur.known) continue;
    atmoRows.push({
      id: nid(),
      kind: "atmosphere",
      chartPath: `atmosphere:journal-extra:${low}`,
      label: name,
      typicalDisplay: "—",
      currentDisplay: `${formatExomasteryNum(cur.v ?? 0)}%`,
      isMissing: false,
      diffPoints: null,
      diffRelativePercent: null,
      diffHuge: false,
      chevron: "none",
      compact: true,
    });
  }

  const profSolidLower = new Set(Object.keys(profile.solidComposition ?? {}).map((k) => k.toLowerCase()));
  for (const key of collectJournalSolidKeys(scan, rec)) {
    if (profSolidLower.has(key.toLowerCase())) continue;
    const cur = solidValue(scan, rec, key);
    if (!cur.known) continue;
    solidRows.push({
      id: nid(),
      kind: "solid",
      chartPath: `solid:journal-extra:${key.toLowerCase()}`,
      label: key,
      typicalDisplay: "—",
      currentDisplay: cur.v != null && Number.isFinite(cur.v) ? `${formatExomasteryNum(cur.v)}%` : "—",
      isMissing: false,
      diffPoints: null,
      diffRelativePercent: null,
      diffHuge: false,
      chevron: "none",
      compact: true,
    });
  }

  const byCompDiff = (a: ExomasteryStatDetailDTO, b: ExomasteryStatDetailDTO) =>
    (a.diffPoints ?? 9999) - (b.diffPoints ?? 9999) || a.label.localeCompare(b.label);
  crustRows.sort(byCompDiff);
  atmoRows.sort(byCompDiff);
  solidRows.sort(byCompDiff);

  for (const [path, counts] of Object.entries(profile.categorical ?? {})) {
    if (shouldOmitExomasterySciencePath(path)) continue;
    const modeVal = modeCategoricalLabel(counts);
    if (!modeVal) continue;
    const scanVal = valueForCategoricalPath(path, scan, rec, journalHost);
    const missing = !scanVal;
    const modeDisp = normalizeCategoricalValueForCompare(path, modeVal);
    const curDisp = scanVal ? normalizeCategoricalValueForCompare(path, scanVal) : "—";
    const sim = !missing && scanVal ? categoricalSimilarity(scanVal, modeVal, path) : 0;
    const closeness: "match" | "close" | "different" | undefined =
      !missing && scanVal ? (sim >= 1 ? "match" : sim >= 0.85 ? "close" : "different") : undefined;
    const mkAxis = classifyHostMkPath(path);
    let stellarProximitySteps: number | undefined;
    let stellarProximityAxis: ExomasteryStatDetailDTO["stellarProximityAxis"];
    if (!missing && scanVal && mkAxis) {
      const raw = computeMkAxisStepDistance(mkAxis, modeDisp, curDisp);
      if (raw != null) {
        stellarProximitySteps = Math.min(4, raw);
        stellarProximityAxis = mkAxis;
      }
    }
    stats.push({
      id: nid(),
      kind: "categorical",
      chartPath: path,
      label: formatPathLabel(path),
      typicalDisplay: modeDisp,
      currentDisplay: missing ? "—" : curDisp,
      isMissing: missing,
      diffPoints: null,
      diffRelativePercent: null,
      chevron: "none",
      compact: false,
      categoricalCloseness: closeness,
      ...(stellarProximitySteps != null ? { stellarProximitySteps, stellarProximityAxis } : {}),
    });
  }

  const supplementalMk = buildSupplementalHostMkRows(stats, profile, journalHost, nid);
  if (supplementalMk.length > 0) stats.unshift(...supplementalMk);

  const compositionGroups: ExomasteryCompositionGroupDTO[] = [];
  if (solidRows.length > 0 || crustRows.length > 0) {
    compositionGroups.push({
      id: "crust",
      title: "Crust & surface",
      summary: summarizeCompositionMatch([...solidScores, ...crustScores]),
      rows: [...solidRows, ...crustRows],
    });
  }
  if (atmoRows.length) {
    compositionGroups.push({
      id: "atmosphere",
      title: "Atmosphere composition (gases)",
      summary: summarizeCompositionMatch(atmoScores),
      rows: atmoRows,
    });
  }

  return {
    stats,
    compositionGroups,
    ...(atmosphereClimateStats.length > 0 ? { atmosphereClimateStats } : {}),
  };
}

/**
 * DSS / journal-only breakdown — same duplex/table shape as {@link buildExomasteryDetail},
 * “Typical (mode)” inactive (em dash). Climate block is temp + pressure + atmosphere gases; crust lists all journal materials & solids.
 */
export function buildBodyScanExomasteryDetail(
  scan: PlanetScan,
  rec: ExplorationScanRecord | null | undefined,
): ExomasteryDetailDTO {
  let idx = 0;
  const nid = () => `jr-${idx++}`;
  const row = (
    path: string,
    label: string,
    disp: string,
    missing: boolean,
    kind: ExomasteryStatDetailDTO["kind"] = "numeric",
    compact = false,
  ): ExomasteryStatDetailDTO => ({
    id: nid(),
    kind,
    chartPath: path,
    label,
    typicalDisplay: "—",
    currentDisplay: missing ? "—" : disp,
    isMissing: missing,
    diffPoints: null,
    diffRelativePercent: null,
    diffHuge: false,
    chevron: "none",
    compact,
  });

  const atmosphereClimateStats: ExomasteryStatDetailDTO[] = [];

  const temp = scan.SurfaceTemperature ?? rec?.surfaceTemperature;
  atmosphereClimateStats.push(
    row(
      "journal.climate.surface_temperature",
      "Surface temperature",
      temp != null ? `${temp.toFixed(2)} K` : "—",
      temp == null,
    ),
  );

  const press = scan.SurfacePressure ?? rec?.surfacePressure;
  const atm = press != null ? journalPressureToAtm(press) : null;
  atmosphereClimateStats.push(
    row(
      "journal.climate.surface_pressure",
      "Surface pressure",
      atm != null ? `${atm.toFixed(6)} atm` : "—",
      atm == null,
    ),
  );

  const rawGas = journalAtmosphereCompositionArray(scan, rec);
  if (rawGas) {
    for (const m of rawGas) {
      if (!m || typeof m !== "object") continue;
      const o = m as Record<string, unknown>;
      const name = String(o.Name ?? o.name ?? "").trim();
      const pct = journalPercentNumber(o.Percent ?? o.percent);
      if (!name || pct == null) continue;
      atmosphereClimateStats.push({
        ...row(
          `journal.climate.gas.${name.toLowerCase()}`,
          name,
          `${formatExomasteryNum(pct)}%`,
          false,
          "atmosphere",
          true,
        ),
      });
    }
  }

  const bodyTraitStats: ExomasteryStatDetailDTO[] = [];
  const rawG = scan.SurfaceGravity ?? rec?.surfaceGravity;
  const gEarth = rawG != null && Number.isFinite(rawG) ? journalSurfaceGravityToG(rawG) : null;
  bodyTraitStats.push(
    row(
      "journal.body.surface_gravity",
      "Gravity",
      gEarth != null ? `${gEarth.toFixed(3)} Earth g` : "—",
      gEarth == null,
    ),
  );

  const mass = scan.MassEM ?? rec?.massEM;
  bodyTraitStats.push(
    row(
      "journal.body.mass_em",
      "Earth masses",
      mass != null && Number.isFinite(mass) ? formatExomasteryNum(mass) : "—",
      mass == null || !Number.isFinite(mass),
    ),
  );

  const pClass = scan.PlanetClass ?? rec?.planetClass;
  bodyTraitStats.push(
    row("journal.body.planet_class", "Planet class", (pClass ?? "—").trim() || "—", !pClass?.trim()),
  );

  const atTyp = scan.AtmosphereType ?? rec?.atmosphereType ?? scan.Atmosphere ?? rec?.atmosphere;
  bodyTraitStats.push(
    row("journal.body.atmosphere_type", "Atmosphere type", (atTyp ?? "—").trim() || "—", !atTyp?.trim()),
  );

  const volc = scan.Volcanism ?? rec?.volcanism;
  bodyTraitStats.push(
    row("journal.body.volcanism", "Volcanism type", (volc ?? "—").trim() || "—", !volc?.trim()),
  );

  const bodyType = rec?.bodyType;
  bodyTraitStats.push(
    row("journal.body.body_type", "Type", (bodyType ?? "—").trim() || "—", !bodyType?.trim()),
  );

  const subCls = rec?.subclass;
  bodyTraitStats.push(
    row(
      "journal.body.subclass",
      "Sub type",
      subCls != null && Number.isFinite(subCls) ? String(subCls) : "—",
      subCls == null || !Number.isFinite(subCls),
    ),
  );

  const terra = scan.TerraformState ?? rec?.terraformState;
  bodyTraitStats.push(
    row("journal.body.terraform", "Terraform state", (terra ?? "—").trim() || "—", !terra?.trim()),
  );

  const rad = scan.radius ?? rec?.radius;
  bodyTraitStats.push(
    row(
      "journal.body.radius",
      "Radius",
      rad != null && Number.isFinite(rad) ? `${formatExomasteryNum(rad / 1000)} km` : "—",
      rad == null || !Number.isFinite(rad),
    ),
  );

  const surfaceTraitStats: ExomasteryStatDetailDTO[] = [];
  const tidal = scan.TidalLock ?? rec?.tidalLock;
  surfaceTraitStats.push(
    row(
      "journal.surface.tidal_lock",
      "Tidal lock",
      tidal === true ? "Yes" : tidal === false ? "No" : "—",
      tidal == null,
    ),
  );
  const foot = scan.WasFootfalled;
  if (foot !== undefined) {
    surfaceTraitStats.push(
      row("journal.surface.was_footfalled", "Surface footfall (scan flag)", foot ? "Yes" : "No", false),
    );
  }

  const orbitTraitStats: ExomasteryStatDetailDTO[] = [];
  const sma = scan.SemiMajorAxis ?? rec?.semiMajorAxis;
  orbitTraitStats.push(
    row(
      "journal.orbit.semi_major_axis",
      "Semi-major axis",
      sma != null && Number.isFinite(sma) ? `${formatExomasteryNum(sma / AU_METERS)} AU` : "—",
      sma == null || !Number.isFinite(sma),
    ),
  );
  const op = scan.OrbitalPeriod ?? rec?.orbitalPeriod;
  orbitTraitStats.push(
    row(
      "journal.orbit.orbital_period",
      "Orbital period",
      op != null && Number.isFinite(op) ? `${formatExomasteryNum(op / SECONDS_PER_DAY)} d` : "—",
      op == null || !Number.isFinite(op),
    ),
  );
  const ecc = scan.Eccentricity ?? rec?.eccentricity;
  orbitTraitStats.push(
    row(
      "journal.orbit.eccentricity",
      "Eccentricity",
      ecc != null && Number.isFinite(ecc) ? formatExomasteryNum(ecc) : "—",
      ecc == null || !Number.isFinite(ecc),
    ),
  );
  const inc = scan.OrbitalInclination ?? rec?.orbitalInclination;
  orbitTraitStats.push(
    row(
      "journal.orbit.inclination",
      "Orbital inclination",
      inc != null && Number.isFinite(inc) ? `${formatExomasteryNum(inc)} rad` : "—",
      inc == null || !Number.isFinite(inc),
    ),
  );
  const peri = scan.Periapsis ?? rec?.periapsis;
  orbitTraitStats.push(
    row(
      "journal.orbit.periapsis",
      "Periapsis",
      peri != null && Number.isFinite(peri) ? `${formatExomasteryNum(peri)} rad` : "—",
      peri == null || !Number.isFinite(peri),
    ),
  );
  const an = scan.AscendingNode ?? rec?.ascendingNode;
  orbitTraitStats.push(
    row(
      "journal.orbit.ascending_node",
      "Ascending node",
      an != null && Number.isFinite(an) ? `${formatExomasteryNum(an)} rad` : "—",
      an == null || !Number.isFinite(an),
    ),
  );
  const ma = scan.MeanAnomaly ?? rec?.meanAnomaly;
  orbitTraitStats.push(
    row(
      "journal.orbit.mean_anomaly",
      "Mean anomaly",
      ma != null && Number.isFinite(ma) ? `${formatExomasteryNum(ma)} rad` : "—",
      ma == null || !Number.isFinite(ma),
    ),
  );
  const rp = scan.RotationPeriod ?? rec?.rotationPeriod;
  orbitTraitStats.push(
    row(
      "journal.orbit.rotation_period",
      "Rotation period",
      rp != null && Number.isFinite(rp) ? `${formatExomasteryNum(rp / SECONDS_PER_DAY)} d` : "—",
      rp == null || !Number.isFinite(rp),
    ),
  );
  const ax = scan.AxialTilt ?? rec?.axialTilt;
  orbitTraitStats.push(
    row(
      "journal.orbit.axial_tilt",
      "Axial tilt",
      ax != null && Number.isFinite(ax) ? `${formatExomasteryNum(ax)} rad` : "—",
      ax == null || !Number.isFinite(ax),
    ),
  );
  const distLs = rec?.distanceFromArrivalLs;
  orbitTraitStats.push(
    row(
      "journal.orbit.distance_from_arrival",
      "Distance from arrival",
      distLs != null && Number.isFinite(distLs) ? `${formatExomasteryNum(distLs)} LS` : "—",
      distLs == null || !Number.isFinite(distLs),
    ),
  );

  const miscTraitStats: ExomasteryStatDetailDTO[] = [];
  miscTraitStats.push(
    row(
      "journal.misc.system_address",
      "System address",
      typeof scan.SystemAddress === "number" ? String(scan.SystemAddress) : "—",
      typeof scan.SystemAddress !== "number",
    ),
  );
  miscTraitStats.push(row("journal.misc.body_id", "Body ID", String(scan.BodyID), false));

  const matRows: ExomasteryStatDetailDTO[] = [];
  for (const name of collectJournalMaterialElementNames(scan, rec)) {
    const cur = crustMaterialValue(scan, rec, name);
    if (!cur.known) continue;
    matRows.push({
      ...row(
        `journal.crust.material.${name.toLowerCase()}`,
        name,
        `${formatExomasteryNum(cur.v ?? 0)}%`,
        false,
        "material",
        true,
      ),
    });
  }
  matRows.sort((a, b) => a.label.localeCompare(b.label));

  const solidJRows: ExomasteryStatDetailDTO[] = [];
  const comp = journalCompositionObject(scan, rec);
  if (comp) {
    for (const key of collectJournalSolidKeys(scan, rec)) {
      const rawV = comp[key];
      const v = typeof rawV === "number" && Number.isFinite(rawV) ? rawV : null;
      if (v == null) continue;
      const disp = journalSolidPercentFromRaw(key, v);
      solidJRows.push({
        ...row(
          `journal.crust.solid.${key.toLowerCase()}`,
          key,
          `${formatExomasteryNum(disp)}%`,
          false,
          "solid",
          true,
        ),
      });
    }
  }
  solidJRows.sort((a, b) => a.label.localeCompare(b.label));

  const crustCombined = [...solidJRows, ...matRows];
  const emptySummary: ExomasteryCompositionSummaryDTO = {
    overallMatchPercent: null,
    best: null,
    worst: null,
  };
  const compositionGroups: ExomasteryCompositionGroupDTO[] =
    crustCombined.length > 0
      ? [{ id: "crust", title: "Crust & surface", summary: emptySummary, rows: crustCombined }]
      : [];

  return {
    stats: [...bodyTraitStats, ...surfaceTraitStats, ...orbitTraitStats, ...miscTraitStats],
    compositionGroups,
    atmosphereClimateStats,
  };
}
