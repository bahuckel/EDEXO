/**
 * What a body's candidate rows carry beyond the match: other-match cards, genus certainty and likelihoods, codex
 * and colour novelty, rarity, the colour sweep, low-chance reasons, achievements (split out of bodyCompute.ts,
 * 1.4.4 §4: moves only).
 */
import { getCachedSpeciesDatabase, tagRarity } from "./speciesDb.js";
import { codexFirstCheck, codexFirstDataDate } from "./codexFirst.js";
import { colourRarity } from "./codexVariantCounts.js";
import { eddnLedgerStatus } from "./eddnLedger.js";
import { edastroBioRegionIds } from "./edastroNsp.js";
import { ownCodexBackupKeys } from "./sharedExomastery.js";
import type {
  BodyComputed,
  GenusCertaintyDTO,
  BodyExoState,
  ExplorationScanRecord,
  PlanetScan,
  SpeciesDatabase,
  SpeciesEntry,
  SpeciesMatch,
  SpeciesMatchContext,
  TrackedAchievementDTO,
} from "../shared/types.js";
import { getProjectRoot } from "./paths.js";
import type { GameStateStore } from "./gameState.js";
import { buildSpeciesMatchContext } from "./speciesMatchContext.js";
import { bumpMatchCacheEpoch } from "./matchCacheEpoch.js";
import { achievementAdvanceFor, trackedAchievementSummary, trackedSet } from "./achievements.js";
import { journalHostObservationFromSpeciesContext } from "./journalHostObservation.js";
import { mergeScanForExomastery } from "./footScannedCatalog.js";
import { buildOtherMatchDetailDecks, otherMatchHasSimilarity } from "./exomasteryOtherMatch.js";
import { buildOtherMatchDetailCards, exomasteryOtherMatchCardDeckScore } from "./exomasteryProfile.js";
import { shortBodyLabel } from "../shared/systemMapLabels.js";
import { collectOwnOrganicLockSpeciesIds } from "./organicLocks.js";
import { loadGenusCooccurrenceTable } from "./genusCooccurrenceTable.js";
import { codexHasSpecies, codexNewColoursInRegion, codexSpeciesKey, gameOrderSpeciesName } from "../shared/codexLog.js";
import { predictedColourFor, profileForBody } from "./colourProfiles.js";
import { genusLikelihoods, type GenusLikelihood } from "../shared/genusCooccurrence.js";
import { recordColourOutliersForBody } from "./exoOutlierLog.js";
import { syncRaritySightings } from "./speciesRarityData.js";
import { floorKeptReason } from "./presenceFloors.js";
import { bodyKey } from "../shared/bodyKey.js";
import { computeBodyCache } from "./bodyComputeCore.js";

/**
 * Options → Notify me, "[CODEX FIRST] at 1 % or less" (owner, 2026-10-09): on, such a row stays in the
 * list with a red tint and a [?]; off, it goes to the unlikely list. The bootstrap hands in the notices
 * setting; on until it does.
 */
export let codexFirstLowChanceKept: () => boolean = () => true;
export function setCodexFirstLowChanceKept(read: () => boolean): void {
  codexFirstLowChanceKept = read;
  computeBodyCache.clear();
}

export function attachOtherMatchCardScores(
  matches: SpeciesMatch[],
  scanForExo: PlanetScan | null,
  explorationRec: ExplorationScanRecord | null | undefined,
  root: string,
  journalHost: ReturnType<typeof journalHostObservationFromSpeciesContext>,
  decks: CandidateDecks,
  ctx: SpeciesMatchContext | null = null,
): void {
  if (!scanForExo) {
    for (const m of matches) {
      m.exomasteryOtherMatchCardScore = null;
    }
    return;
  }
  for (const m of matches) {
    if (!m.exomasteryProfilePresent) {
      m.exomasteryOtherMatchCardScore = null;
      continue;
    }
    const prof = profileForBody(root, m.entry, ctx, scanForExo).profile;
    if (!prof) {
      m.exomasteryOtherMatchCardScore = null;
      continue;
    }
    const both = buildOtherMatchDetailDecks(prof, scanForExo, explorationRec ?? undefined, journalHost);
    decks.set(m.entry.id, both);
    m.exomasteryOtherMatchCardScore = exomasteryOtherMatchCardDeckScore(both.withoutSimilarity);
  }
}

/** The decks {@link attachOtherMatchCardScores} built, for the cards attached after the similarity is known. */
export type CandidateDecks = Map<string, ReturnType<typeof buildOtherMatchDetailDecks>>;

export function attachOtherMatchDetailCardsToMatches(
  matches: SpeciesMatch[],
  scanForExo: PlanetScan | null,
  explorationRec: ExplorationScanRecord | null | undefined,
  root: string,
  journalHost: ReturnType<typeof journalHostObservationFromSpeciesContext>,
  decks: CandidateDecks,
  ctx: SpeciesMatchContext | null = null,
): SpeciesMatch[] {
  if (!scanForExo) {
    return matches.map((m) => ({ ...m, otherMatchDetailCards: null }));
  }
  return matches.map((m) => {
    if (!m.exomasteryProfilePresent) return { ...m, otherMatchDetailCards: null };
    const both = decks.get(m.entry.id);
    if (both) {
      const sim = otherMatchHasSimilarity(m.exomasterySimilarityPercent ?? null);
      return { ...m, otherMatchDetailCards: sim ? both.withSimilarity : both.withoutSimilarity };
    }
    // A row added after the scores were taken (none today): built as it always was.
    const prof = profileForBody(root, m.entry, ctx, scanForExo).profile;
    if (!prof) return { ...m, otherMatchDetailCards: null };
    return {
      ...m,
      otherMatchDetailCards: buildOtherMatchDetailCards(
        prof,
        scanForExo,
        explorationRec ?? undefined,
        m.exomasterySimilarityPercent ?? null,
        journalHost,
      ),
    };
  });
}

/**
 * Rarity is dynamic (owner, 2026-09-27): the commander's codex entries newer than the EDSM dump add to
 * the counts, so tiers and region verdicts can move. Only when they did are the tags redone and the
 * cached matches dropped.
 */
export function syncRarity(store: GameStateStore, db: SpeciesDatabase): void {
  const root = getProjectRoot();
  if (!syncRaritySightings(root, store.codexSightings, db.species)) return;
  tagRarity(db, root);
  computeBodyCache.clear();
  bumpMatchCacheEpoch();
}

export function resolveStarForBodyTab(b: BodyExoState, store: GameStateStore): string {
  const fromBody = b.starSystem?.trim();
  if (fromBody) return fromBody;
  const fromVisit = store.visitedSystems.get(b.systemAddress)?.trim();
  if (fromVisit) return fromVisit;
  return (store.currentSystem ?? "").trim();
}

export function bodyTabLabel(b: BodyExoState, store: GameStateStore): string {
  const sk = bodyKey(b.systemAddress, b.bodyId);
  const rec = store.explorationScans.get(sk);
  const star = resolveStarForBodyTab(b, store);
  const fromRec = rec?.bodyName?.trim();
  const fromState = b.bodyName?.trim();
  const isGeneric = (s: string) => /^body\s+\d+$/i.test(s);

  let full = "";
  if (fromRec && !isGeneric(fromRec)) full = fromRec;
  else if (fromState && !isGeneric(fromState)) full = fromState;
  else if (fromRec) full = fromRec;
  else if (fromState) full = fromState;

  if (!full) return `Body ${b.bodyId}`;
  if (isGeneric(full)) return full;
  return shortBodyLabel(full, star);
}

/**
 * Compare candidate genera with the biological signal count the game already told us.
 *
 * One genus per signal, no genus twice, so an equal count means every candidate genus is present —
 * a decision the commander can act on without flying there, which is the whole point of the app.
 * Fewer candidates than signals cannot happen in the game and is therefore proof that one of our
 * gates is wrong; measured across the journal cache that fires on 15 of 1,096 bodies.
 *
 * Species marked `predictionUnsupported` are excluded from the count: they were never predicted, so
 * letting them satisfy the signal count would manufacture a certainty nobody earned. Candidates in
 * the unlikely tier are excluded for the same reason — a verdict has to be about the list the
 * commander is actually shown, or "certain" means nothing.
 */
export function genusCertaintyForBodyForTests(
  b: BodyExoState,
  matches: SpeciesMatch[],
): GenusCertaintyDTO | null {
  return genusCertaintyForBody(b, matches);
}

export function genusCertaintyForBody(b: BodyExoState, matches: SpeciesMatch[]): GenusCertaintyDTO | null {
  const signalCount = b.biologicalSignals;
  if (signalCount == null || !Number.isFinite(signalCount) || signalCount <= 0) return null;

  const byDir = new Map<string, string>();
  /** Genera with at least one row that earned its place, rather than being put back to fill the count. */
  const earned = new Set<string>();
  for (const m of matches) {
    if (m.entry.predictionUnsupported || m.unlikely) continue;
    const dir = m.entry.genusDataDir;
    if (!dir) continue;
    if (!m.restoredForSignalCount) earned.add(dir);
    if (byDir.has(dir)) continue;
    byDir.set(dir, m.entry.genus?.trim() || dir);
  }
  const genera = [...byDir.values()].sort((x, y) => x.localeCompare(y));
  const candidateGenera = genera.length;
  if (candidateGenera === 0) return null;

  /*
    A count met only by putting demoted rows back is not a certainty. Tegnae HT-Z d13-1 1 a (owner,
    2026-09-25): one signal, nothing passing the gates, so Anemone — never recorded under an F star —
    was put back and the line read "confirmed from the signal count alone". The plant was Bark Mounds,
    which the data did not have yet.
  */
  const restoredGenera = [...byDir.entries()]
    .filter(([dir]) => !earned.has(dir))
    .map(([, name]) => name)
    .sort((x, y) => x.localeCompare(y));
  const status =
    candidateGenera === signalCount
      ? restoredGenera.length
        ? "bestGuess"
        : "certain"
      : candidateGenera < signalCount
        ? "underCovered"
        : "ambiguous";
  return {
    status,
    signalCount,
    candidateGenera,
    genera,
    ...(status === "bestGuess" ? { restoredGenera } : {}),
  };
}

/**
 * Candidate genera in likelihood order, when there is a signal count to solve against.
 *
 * The list the matcher produces is unordered at genus level — alphabetical, which is to say
 * arbitrary. This orders it by how the corpus says the candidates are distributed, subject to the
 * constraint that exactly `signalCount` of them are present. Ordering only: the probabilities are
 * not calibrated and nothing renders them.
 *
 * Genera already confirmed on foot are passed in as known, so the solver conditions on them instead
 * of ranking them.
 */
export function genusLikelihoodsForBody(
  b: BodyExoState,
  matches: SpeciesMatch[],
  db: SpeciesDatabase,
  root: string,
): GenusLikelihood[] | null {
  const signalCount = b.biologicalSignals;
  if (signalCount == null || !Number.isFinite(signalCount) || signalCount <= 0) return null;
  const table = loadGenusCooccurrenceTable(root);
  if (!table) return null;

  const candidates = [
    ...new Set(
      matches.filter((m) => !m.unlikely && !m.entry.predictionUnsupported).map((m) => m.entry.genusDataDir),
    ),
  ].filter(Boolean);
  if (candidates.length === 0) return null;

  const confirmedIds = new Set(collectOwnOrganicLockSpeciesIds(b.organicGenusLocks, db));
  const known = [
    ...new Set(db.species.filter((e) => confirmedIds.has(e.id)).map((e) => e.genusDataDir)),
  ].filter((g) => candidates.includes(g));

  return genusLikelihoods(table, candidates, signalCount, known)?.likelihoods ?? null;
}

/**
 * Mark the candidates this commander has never logged in the codex (B4).
 *
 * Silent until the journals have been merged by a build that collects `CodexEntry` — with an empty
 * set the honest answer is "we do not know", and badging every candidate as new would be the loudest
 * possible way to be wrong.
 */
export function attachCodexNovelty(matches: SpeciesMatch[], store: GameStateStore): void {
  if (store.codexLoggedSpecies.size === 0) return;
  for (const m of matches) {
    m.notInCodex = !codexHasSpecies(store.codexLoggedSpecies, m.entry.displayName);
  }
}

/**
 * The colour each species was actually logged in on this body ("Stratum Tectonicas - Green" gives
 * "Green"), and the ones that are not what the app predicted: flagged on the row and returned for the
 * outliers file (owner, 2026-09-26).
 */
export function attachConfirmedColours(
  matches: SpeciesMatch[],
  b: BodyExoState,
  ctx: SpeciesMatchContext | null,
  scan: PlanetScan | null,
): { speciesId: string; speciesName: string; predicted: string; logged: string }[] {
  const misses: { speciesId: string; speciesName: string; predicted: string; logged: string }[] = [];
  if (!b.confirmedVariants?.length) return misses;
  const byKey = new Map<string, string>();
  for (const v of b.confirmedVariants) {
    const dash = v.indexOf(" - ");
    if (dash > 0) byKey.set(codexSpeciesKey(v.slice(0, dash)), v.slice(dash + 3).trim());
  }
  for (const m of matches) {
    const c = byKey.get(codexSpeciesKey(gameOrderSpeciesName(m.entry.displayName)));
    if (!c) continue;
    m.confirmedColour = c;
    const predicted = colourPredictionMissed(m.entry, c, ctx, scan);
    if (!predicted) continue;
    m.colourMismatchPredicted = predicted;
    misses.push({ speciesId: m.entry.id, speciesName: m.entry.displayName, predicted, logged: c });
  }
  return misses;
}

/**
 * What the app predicted for this species here, when that was not the colour logged; null when the
 * prediction was right or there was none. "(unknown)" is no prediction; "Cyan or Orange" is right
 * when either is logged.
 */
export function colourPredictionMissed(
  entry: SpeciesEntry,
  logged: string,
  ctx: SpeciesMatchContext | null,
  scan: PlanetScan | null,
): string | null {
  const predicted = predictedColourFor(entry, ctx, scan);
  if (!predicted || predicted.startsWith("(")) return null;
  const options = predicted.split(" or ").map((x) => x.trim().toLowerCase());
  return options.includes(logged.trim().toLowerCase()) ? null : predicted;
}

/**
 * Every logged colour in the journals, checked against the prediction (owner, 2026-09-26: "run
 * through my journals and add colours to outliers … needed for the codex").
 *
 * The snapshot only computes the bodies of the system in view, so a colour logged anywhere else
 * never reached the outliers file. This walks every body with a logged variant, once: a body is
 * checked again only when it gains a variant. Bodies go system by system, because the per-system
 * scan index is rebuilt whenever the system changes. The file's own once-per-(body, species) key
 * keeps a re-run from writing anything twice.
 */
const colourSweepSeen = new Map<string, number>();

/** The store revision each store was last swept at: no new confirmed colour, no pass over every body. */
const colourSweptAt = new WeakMap<GameStateStore, number>();

export function sweepColourOutliers(store: GameStateStore, db: SpeciesDatabase): number {
  // ~2 ms a snapshot on his journals for a pass that almost never finds anything (2026-10-01).
  if (colourSweptAt.get(store) === store.confirmedVariantsRevision) return 0;
  colourSweptAt.set(store, store.confirmedVariantsRevision);
  const pending = [...store.bodies.values()]
    .filter((b) => (b.confirmedVariants?.length ?? 0) > (colourSweepSeen.get(b.key) ?? 0))
    .sort((a, b) => a.systemAddress - b.systemAddress);
  if (!pending.length) return 0;
  const byName = new Map(db.species.map((e) => [codexSpeciesKey(gameOrderSpeciesName(e.displayName)), e]));
  let written = 0;
  for (const b of pending) {
    colourSweepSeen.set(b.key, b.confirmedVariants!.length);
    const scan = mergeScanForExomastery(
      b.scan,
      store.physicsExplorationScan(bodyKey(b.systemAddress, b.bodyId)),
    );
    if (!scan) continue;
    const ctx = buildSpeciesMatchContext(b, store);
    const misses: { speciesId: string; speciesName: string; predicted: string; logged: string }[] = [];
    for (const v of b.confirmedVariants!) {
      const dash = v.indexOf(" - ");
      if (dash <= 0) continue;
      const entry = byName.get(codexSpeciesKey(v.slice(0, dash)));
      const logged = v.slice(dash + 3).trim();
      if (!entry || !logged) continue;
      const predicted = colourPredictionMissed(entry, logged, ctx, scan);
      if (predicted) misses.push({ speciesId: entry.id, speciesName: entry.displayName, predicted, logged });
    }
    if (misses.length) {
      written += recordColourOutliersForBody({
        body: b,
        misses,
        colourStarType: ctx.colourStarType ?? ctx.parentStarType ?? null,
        candidates: misses.map((m) => m.speciesId),
      });
    }
  }
  return written;
}

/** Test seam. */
export function resetColourSweepForTests(store?: GameStateStore): void {
  colourSweepSeen.clear();
  if (store) colourSweptAt.delete(store);
}

/**
 * [CODEX]: the colour this body would grow is not yet in the commander's codex for this region
 * (owner, 2026-09-26 — per colour, as the game's CODEX tab keeps it). The colour is the same label the
 * species row shows, so the mark and the row never disagree. Silent until the journals have been
 * merged by a build that collects the per-region record, and when the region is unknown.
 */
export function attachCodexRegionNovelty(
  matches: SpeciesMatch[],
  store: GameStateStore,
  ctx: SpeciesMatchContext | null,
  scan: PlanetScan | null,
): void {
  const edastroBio = edastroBioRegionIds();
  // Your own codex backup (shared-exomastery, same FID) counts as logged: journals lost, codex not.
  const backup = ownCodexBackupKeys();
  const logged = backup.size ? new Set([...store.codexRegionLogged, ...backup]) : store.codexRegionLogged;
  if (logged.size === 0) return;
  const region = ctx?.regionName?.trim();
  if (!region) return;
  for (const m of matches) {
    const label = m.confirmedColour ?? m.predictedColour ?? predictedColourFor(m.entry, ctx, scan);
    const fresh = codexNewColoursInRegion(logged, region, m.entry.displayName, label);
    if (fresh) {
      m.codexNew = true;
      m.codexNewColours = fresh;
      m.codexRegion = region;
      // Nobody else has it here either (EDSM's dump, and EDAstro's when downloaded): the commander
      // would be the first (owner, 2026-09-30 / 2026-10-01).
      const first = codexFirstCheck(getProjectRoot(), region, m.entry.displayName, label, edastroBio);
      if (first) {
        m.codexFirst = true;
        m.codexFirstColours = first.colours;
        const asOf = codexFirstDataDate(getProjectRoot());
        if (asOf) m.codexFirstAsOf = asOf;
        if (first.edastro && edastroBio) {
          // The local date, like the EDSM dump's (codex_region_extract.py: date.today()).
          const d = new Date(edastroBio.fetchedAtMs);
          m.codexFirstEdastroAsOf = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          if (first.edastroSpeciesOnly) m.codexFirstEdastroSpeciesOnly = true;
        }
        const ledger = eddnLedgerStatus();
        if (ledger.found && ledger.checkedAt) m.codexFirstEddnAsOf = ledger.checkedAt.slice(0, 10);
      }
    }
  }
}

/**
 * How rare the colour each row would grow here is (1.2.19, plan F2): systems it has been logged in, galaxy-wide and in
 * this region, from EDAstro's codex. The colour is the row's own label, as [CODEX] reads it.
 */
export function attachColourRarity(matches: SpeciesMatch[], ctx: SpeciesMatchContext | null): void {
  const root = getProjectRoot();
  const region = ctx?.regionName?.trim() || null;
  for (const m of matches) {
    // predictedColour is set on every row just before (computeBodyUncached).
    const rarity = colourRarity(root, m.entry.displayName, m.confirmedColour ?? m.predictedColour, region);
    if (rarity.length) m.colourRarity = rarity;
  }
}

/**
 * A [CODEX FIRST] row in the list at 1 % or less (owner, 2026-10-09: "has a slightly red background
 * and a [?] explaining why they are seeing this, even with a very low chance"). Nothing keeps a row
 * for being a first: it stands on the same rules as every row, and the [?] says which one. With the
 * Options switch off it goes to the unlikely list instead, unless it was sampled here.
 */
export function explainLowChanceCodexFirst(matches: SpeciesMatch[]): void {
  const keep = codexFirstLowChanceKept();
  for (const m of matches) {
    if (m.unlikely || !m.codexNew || !m.codexFirst) continue;
    const pct = m.presenceProbabilityPercent;
    if (pct == null || !Number.isFinite(pct) || Math.round(pct) > 1) continue;
    const k = floorKeptReason(m);
    if (!keep && k?.why !== "sampled" && m.organicAnalysisComplete !== true) {
      m.unlikely = true;
      m.unlikelyReasons = [
        ...(m.unlikelyReasons ?? []),
        {
          field: "Chance here",
          detail: `${pct.toFixed(1)} % — a first codex entry, but Options → Notify me keeps those at 1 % or less out of the list.`,
        },
      ];
      continue;
    }
    m.lowChanceWhy = lowChanceWhy(m, k, pct);
  }
}

export function lowChanceWhy(m: SpeciesMatch, k: { why: string; pct: number } | null, pct: number): string {
  const genus = m.entry.genus || m.entry.genusDataDir;
  const why =
    k?.why === "sampled"
      ? "You have sampled it on this body."
      : k?.why === "approximate"
        ? "Some of the body's values are missing, so its match is approximate and the 1 % floor does not judge it."
        : k?.why === "best"
          ? "Every candidate on this body is under 1 %; the list keeps the best of them rather than none."
          : k?.why === "passed"
            ? `It cleared the 1 % floor at ${k.pct.toFixed(1)} %; how often its genus grows on bodies like this one then brought it down.`
            : k?.why === "genusShare"
              ? `The DSS found ${genus} here, and this is ${k.pct.toFixed(1)} % of it — over the 1 % the list needs once the genus is known. The chance beside it is for the body as a whole.`
              : k?.why === "genusBest"
                ? `The DSS found ${genus} here, and this is the likeliest ${genus} the list has.`
                : k?.why === "twin"
                  ? `A similar moon's DSS found ${genus}; the likeliest ${genus} here stays listed until this body is mapped.`
                  : k?.why === "count"
                    ? `The body has more signals than genera over 1 %, and each signal is a genus: the likeliest ${genus} stays listed.`
                    : "It can grow on this body; the model has little to go on.";
  return (
    `Shown at ${pct < 0.05 ? "under 0.1" : pct.toFixed(1)} %: ${why} ` +
    `It is a [CODEX FIRST]: nobody has logged it in this region yet, so it is worth a look. ` +
    `Options → Notify me can keep these out of the list.`
  );
}

// The colour predicted for a species on this body, now beside the colour profiles it picks (colourProfiles.ts).
export { predictedColourFor };

/**
 * The tracked achievement (owner, 2026-09-27): mark the rows whose plant, here, would advance it —
 * the colour the row shows, in the body's region, not yet done. Same colour label as [CODEX].
 */
export function attachAchievementAdvance(
  matches: SpeciesMatch[],
  store: GameStateStore,
  ctx: SpeciesMatchContext | null,
  scan: PlanetScan | null,
): void {
  if (!store.trackedAchievementId) return;
  const root = getProjectRoot();
  const tracked = trackedSet(root, store, getCachedSpeciesDatabase().species);
  if (!tracked) return;
  for (const m of matches) {
    if (m.unlikely) continue;
    const label = m.confirmedColour ?? m.predictedColour ?? predictedColourFor(m.entry, ctx, scan);
    const adv = achievementAdvanceFor(
      root,
      store,
      getCachedSpeciesDatabase().species,
      tracked,
      m.entry.id,
      ctx?.regionName,
      label,
    );
    if (adv) m.achievementAdvance = adv;
  }
}

/** The tracked achievement for the app bar and the HUD, with what in the system in view advances it. */
export function trackedAchievementForSnapshot(
  store: GameStateStore,
  bodies: readonly BodyComputed[],
): TrackedAchievementDTO | null {
  const summary = trackedAchievementSummary(getProjectRoot(), store, getCachedSpeciesDatabase().species);
  if (!summary) return null;
  const here: TrackedAchievementDTO["here"] = [];
  for (const b of bodies) {
    for (const m of b.matches) {
      const a = m.achievementAdvance;
      if (!a || m.unlikely) continue;
      here.push({
        bodyKey: b.state.key,
        body: b.tabLabel || b.state.bodyName,
        species: m.entry.displayName,
        colours: a.variants.map((v) => v.split(" - ")[1] ?? v),
      });
    }
  }
  return { ...summary, here };
}
