/**
 * One body's candidates, the same way on every surface (code review 2026-10-10, B1/B3/B18).
 *
 * The body tab ran the full chain: the context built from the whole system, the matcher, then the
 * ranking, the genus split, the 1 % floors, the genus prior, the veto and the measured odds. The other
 * surfaces each kept a shorter copy: the first-discovery backlog built its own context with four
 * fields (no position, so the position rules could not fire; no companion bodies, so Crystalline
 * Shards were dropped from every row) and stopped after the veto, and the system map stopped there
 * too, so it listed rows the tab hid below the floors. A body now gets one answer wherever it is shown.
 *
 * The stages are separate because the body tab decorates the matcher's rows (photos, prices, the foot
 * catalog's additions) before ranking them; everything else runs them back to back.
 */
import type {
  BodyExoState,
  ExplorationScanRecord,
  JournalHostStarObservation,
  PlanetScan,
  SpeciesDatabase,
  SpeciesMatch,
  SpeciesMatchContext,
} from "../shared/types.js";
import type { GameStateStore } from "./gameState.js";
import { bodyKey } from "../shared/bodyKey.js";
import { mergeScanForExomastery } from "./footScannedCatalog.js";
import { buildSpeciesMatchContext, systemExplorationScanIndex } from "./speciesMatchContext.js";
import { applySpeciesSplit, splitStarsFrom, type SplitInputs } from "./speciesSplit.js";
import { journalHostObservationFromSpeciesContext } from "./journalHostObservation.js";
import { matchDatabaseToScan, type MatchDatabaseRun } from "./matchSpecies.js";
import { loadSpatialCatalogue } from "./spatialCatalogue.js";
import type { SpatialCatalogue } from "../shared/spatialGates.js";
import { attachPresenceProbability, demoteBelowPresenceFloor, markSampledDespiteUnlikely, settleSampledChances } from "./presenceFloors.js";
import { applyGenusBodySplit } from "./genusBodySplit.js";
import { applyGenusPrior, rescueByGenusPrior, vetoUnseenGenera } from "./genusPrior.js";
import { applyMeasuredOdds } from "./measuredOdds.js";
import { orderConchaPair } from "./conchaOrder.js";
import { recalBodyFacts, recalibrateChances } from "./chanceRecalibration.js";
import { applyTakeoverPower } from "./takeoverPower.js";
import { collectResolvedOrganicLockSpeciesIds } from "./organicLocks.js";
import { ownGenusEvidence } from "../shared/genusEvidence.js";
import { isBacteriumSpeciesEntry } from "../shared/speciesBacterium.js";

/** What the matcher and the passes after it read about the body. */
export interface CandidateInputs {
  /** The journal scan with the exploration record's physics filled in; null when neither names a class. */
  scan: PlanetScan | null;
  /** The physics record (sold or not), the ranking's second source. */
  rec: ExplorationScanRecord | null;
  ctx: SpeciesMatchContext;
  journalHost: JournalHostStarObservation | null;
}

export function candidateInputs(b: BodyExoState, store: GameStateStore): CandidateInputs {
  // Physics, not value: a sold system keeps its gravity, materials, composition and host star.
  const rec = store.physicsExplorationScan(bodyKey(b.systemAddress, b.bodyId));
  const ctx = buildSpeciesMatchContext(b, store);
  return {
    scan: mergeScanForExomastery(b.scan, rec),
    rec,
    ctx,
    journalHost: journalHostObservationFromSpeciesContext(ctx),
  };
}

export interface CandidateOptions {
  includeBacterium: boolean;
  /** The position rules' catalogue; loaded from the project when not given. */
  spatialCatalogue?: SpatialCatalogue | null;
}

/** The matcher with every option the body tab gives it. Needs `inputs.scan`. */
export function matchCandidates(
  b: BodyExoState,
  inputs: CandidateInputs & { scan: PlanetScan },
  db: SpeciesDatabase,
  root: string,
  opts: CandidateOptions,
): MatchDatabaseRun {
  return matchDatabaseToScan(db, inputs.scan, ownGenusEvidence(b), b.organicGenusLocks, {
    includeBacterium: opts.includeBacterium,
    matchContext: inputs.ctx,
    spatialCatalogue: opts.spatialCatalogue === undefined ? loadSpatialCatalogue(root) : opts.spatialCatalogue,
    biologicalSignals: b.biologicalSignals,
  });
}

/** A genus left out of the shown rows that still counts towards the body's signals (bodyDecorations.ts). */
export interface HiddenGenus {
  /** Its data folder, as `SpeciesEntry.genusDataDir` ("bacterium"). */
  dir: string;
  /** Its display name ("Bacterium"). */
  name: string;
}

/**
 * With Bacterium left out of the search (the owner's switch; off in a new profile), its rows that could still grow here:
 * they pass the gates on their own (not put back to fill the count). Before a DSS only.
 *
 * Judged as if it were on: with it left out, a body whose other candidate genera numbered its signals was called
 * "certain", and was wrong 66-73 % of the time (Bacterium took a slot; with it on: 0.04 %). The signal-count verdict
 * and the genus chances count it; its rows stay hidden.
 */
export function hiddenBacteriumRows(
  b: BodyExoState,
  inputs: CandidateInputs & { scan: PlanetScan },
  db: SpeciesDatabase,
  root: string,
): SpeciesMatch[] {
  if (b.genusHints?.length || !b.biologicalSignals) return [];
  const only: SpeciesDatabase = { ...db, species: db.species.filter(isBacteriumSpeciesEntry) };
  if (!only.species.length) return [];
  const { matches } = matchCandidates(b, inputs, only, root, { includeBacterium: true });
  return (matches as SpeciesMatch[]).filter((m) => !m.unlikely && !m.entry.predictionUnsupported && !m.restoredForSignalCount);
}

/** The genus of {@link hiddenBacteriumRows}, or null when none could grow here. */
export function hiddenGenusOf(rows: readonly SpeciesMatch[]): HiddenGenus | null {
  const row = rows[0];
  return row ? { dir: row.entry.genusDataDir, name: row.entry.genus?.trim() || row.entry.genusDataDir } : null;
}

/** The fitted tables' inputs for a body (speciesSplit.ts): its scan and record, the system's stars, where it is. */
export function splitInputsFor(
  b: BodyExoState,
  inputs: CandidateInputs & { scan: PlanetScan },
  store: GameStateStore,
  root: string,
): SplitInputs {
  return {
    scan: inputs.scan,
    rec: inputs.rec,
    stars: splitStarsFrom(systemExplorationScanIndex(store, b.systemAddress)),
    coords: store.systemPositions.get(b.systemAddress) ?? store.remoteSystems.get(b.systemAddress)?.coords ?? null,
    signals: b.biologicalSignals ?? null,
    catalogue: loadSpatialCatalogue(root),
    root,
  };
}

/** The ranking model, the floors and every pass that decides which rows are shown; see {@link rankCandidates}. */
function rankAndFloor(
  matches: SpeciesMatch[],
  b: BodyExoState,
  inputs: CandidateInputs,
  store: GameStateStore,
  db: SpeciesDatabase,
  root: string,
): Set<string> {
  const { scan, rec, ctx, journalHost } = inputs;
  const locked = () => new Set(collectResolvedOrganicLockSpeciesIds(b.organicGenusLocks, db));
  attachPresenceProbability(matches, b, scan, rec, journalHost, root, store, ctx.systemMainStarClass ?? null);
  // Which species of a genus, where the ranking model cannot tell them apart (Phase A.6).
  applyGenusBodySplit(matches, scan, ctx.regionName ?? null, root, locked());
  // After the ranking, because the floor is a rule about the ranking's own output.
  demoteBelowPresenceFloor(matches, b, db);
  /*
    Before a DSS (Phase A.8, owner 2026-10-02): the dump's genus frequencies on bodies like this one
    re-weight the chances of what the floor left, and hide only a genus such bodies almost never carry.
  */
  applyGenusPrior(matches, b, scan, ctx, root);
  /*
    The floor judged the model's own number, before the prior above could lift a genus the model under-reads: a row
    it hid comes back when nothing else of its genus is shown and bodies like this carry the genus most of the time
    (owner, 2026-10-16: Tussock divisa, 0.4 % on 5-signal ammonia bodies that carry Tussock 91 % of the time).
  */
  rescueByGenusPrior(matches, b, scan, ctx, root);
  vetoUnseenGenera(matches, b, scan, ctx, root, locked());
  /*
    The measured odds once more, over the genus prior (code review 2026-10-10, B8): the prior blends a
    genus's mass with the dump's cell share, which re-diluted Recepta's measured rate. The first pass,
    inside attachPresenceProbability, is what the 1 % floors judged; this one is what is shown.
  */
  if (scan) applyMeasuredOdds(matches.filter((m) => !m.unlikely), scan, !!b.genusHints?.length, ctx.systemMainStarClass ?? null);
  /*
    Which species of the genus, from the fitted tables, for the eight genera where they order better
    than the model (speciesSplit.ts; owner, 2026-10-10). The genus keeps its chance.
  */
  const split = scan
    ? applySpeciesSplit(matches, splitInputsFor(b, { ...inputs, scan }, store, root))
    : new Set<string>();
  capNamedGeneraAfterDss(matches, b);
  // Order only, after every floor: Concha labiata or renibus leads by gravity (conchaOrder.ts), unless
  // the tables have ordered Concha already.
  if (!split.has("Concha")) orderConchaPair(matches, scan);
  return split;
}

/**
 * Everything after the matcher that decides which rows are shown and at what chance, in order.
 * Mutates `matches` (flags and percentages) as each pass always has.
 * Returns the genera the fitted tables re-split (for the rows' "why this chance").
 *
 * `hiddenRows` ({@link hiddenBacteriumRows}, with Bacterium left out of the search) never reach the list; the chances
 * are worked out as if they were in it.
 */
export function rankCandidates(
  matches: SpeciesMatch[],
  b: BodyExoState,
  inputs: CandidateInputs,
  store: GameStateStore,
  db: SpeciesDatabase,
  root: string,
  hiddenRows: readonly SpeciesMatch[] = [],
): Set<string> {
  const { scan, ctx } = inputs;
  // Copies, taken before anything is ranked: the same passes over the list as it would be with the hidden rows.
  const asIfOn = hiddenRows.length ? [...matches, ...hiddenRows].map((m) => ({ ...m })) : null;
  if (asIfOn) rankAndFloor(asIfOn, b, inputs, store, db, root);
  const split = rankAndFloor(matches, b, inputs, store, db, root);
  markSampledDespiteUnlikely(matches, b, db);
  // On the chances as shown: the maps were fitted on them (chanceRecalibration.ts; owner, 2026-11-02 and 2026-11-26).
  recalibrateChances(matches, !!b.genusHints?.length, root, recalBodyFacts(scan, b.biologicalSignals));
  /*
    Before a DSS too, one genus's species add up to at most 100 % (review 2026-11-10 A6: Tussock read 174.7 % on a
    7-signal body). After the map, so the floors and the fitted map see the numbers they were measured on.
  */
  if (!b.genusHints?.length) capGenusTotals(matches);
  // More candidate genera than signals: each one's chance against the others (takeoverPower.ts).
  applyTakeoverPower(matches, b, scan, ctx, db, root, asIfOn);
  settleSampledChances(matches, b, db);
  return split;
}

/**
 * After a DSS each named genus is on the body once, so its listed species share one genus: their chances add up to at
 * most 100 % (1.2.19). The signal multiplier (presenceFloors.ts) scales a genus to signals × its share, and on a
 * 2-signal body two Cactoida read 64 % and 76 %; measured on the held-back samples, rows said 65-80 % after a DSS came
 * true about 54 %. Order and the floors are untouched (a scaled row only moves down, never below what it was hidden at).
 */
export function capNamedGeneraAfterDss(matches: SpeciesMatch[], b: Pick<BodyExoState, "genusHints">): void {
  if (b.genusHints?.length) capGenusTotals(matches);
}

/** The shown rows of each genus scaled down together to 100 % where they add up to more; others untouched. */
export function capGenusTotals(matches: SpeciesMatch[]): void {
  const total = new Map<string, number>();
  for (const m of matches) {
    const p = m.presenceProbabilityPercent;
    if (m.unlikely || typeof p !== "number" || !Number.isFinite(p)) continue;
    total.set(m.entry.genus, (total.get(m.entry.genus) ?? 0) + p);
  }
  for (const m of matches) {
    const t = total.get(m.entry.genus);
    if (m.unlikely || t == null || t <= 100 || typeof m.presenceProbabilityPercent !== "number") continue;
    m.presenceProbabilityPercent = Math.round(((m.presenceProbabilityPercent * 100) / t) * 10) / 10;
  }
}

export interface CandidateRun {
  inputs: CandidateInputs & { scan: PlanetScan };
  run: MatchDatabaseRun;
  /** `run.matches`, ranked and floored. */
  matches: SpeciesMatch[];
}

/**
 * The whole chain for a surface that shows names, chances and prices but no photos: the backlog and
 * the system map. Null when the body has no planet class to match on.
 */
export function runCandidatePipeline(
  b: BodyExoState,
  store: GameStateStore,
  db: SpeciesDatabase,
  root: string,
  opts: CandidateOptions,
): CandidateRun | null {
  const inputs = candidateInputs(b, store);
  if (!inputs.scan?.PlanetClass?.trim()) return null;
  const withScan = inputs as CandidateInputs & { scan: PlanetScan };
  const run = matchCandidates(b, withScan, db, root, opts);
  // The matcher's rows before the tab's decoration; no pass below reads a photo or a price.
  const matches = run.matches as SpeciesMatch[];
  rankCandidates(matches, b, withScan, store, db, root, opts.includeBacterium ? [] : hiddenBacteriumRows(b, withScan, db, root));
  return { inputs: withScan, run, matches };
}
