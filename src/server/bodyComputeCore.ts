/**
 * Computing one body for the app: the shared exomastery summary, ambiguity, the per-body cache and computeBody
 * (1.4.4 §4).
 */
import { getCachedSpeciesDatabase, onSpeciesReload, speciesGeneration } from "./speciesDb.js";
import { geologyForBody } from "./geology.js";
import { eddnLedgerStatus } from "./eddnLedger.js";
import { unknownPlantSlots } from "../shared/unknownPlants.js";
import { edastroBioRegionIds } from "./edastroNsp.js";
import { speciesProvenance } from "./speciesProvenance.js";
import {
  loadSharedExomastery,
  sharedExomasteryDir,
  sharedFindsWithOwnership,
  sharedGateAlerts,
  sharedSignature,
} from "./sharedExomastery.js";
import type { SharedExomasteryDTO } from "../shared/types.js";
import { UNOBSERVED } from "../shared/observedFlag.js";
import type {
  BodyComputed,
  BodyExoState,
  ExplorationScanRecord,
  SpeciesDatabase,
  SpeciesEntry,
  SpeciesMatch,
} from "../shared/types.js";
import { getProjectRoot } from "./paths.js";
import type { GameStateStore } from "./gameState.js";
import { speciesMatchesCriteria } from "./matchSpecies.js";
import { buildSpeciesMatchContext } from "./speciesMatchContext.js";
import { candidateInputs, genusFactsFor, matchCandidates, rankCandidates, splitInputsFor } from "./candidatePipeline.js";
import { explainChances } from "./chanceWhy.js";
import { resolveSpeciesPhoto } from "./speciesPhotos.js";
import { photosTaken } from "./photosTaken.js";
import { photoWantedFor } from "./photoWanted.js";
import { ownerToolsOn } from "./ownerTools.js";
import { lookupPrice, type PriceIndex } from "./priceList.js";
import { exoMarkerBasis } from "./systemMap.js";
import { computeExoPayoutRangeFromMatches, payoutCandidates, resolveOrganicSlotCount } from "./exoPayoutRange.js";
import {
  augmentMatchesWithFootCatalog,
  footScannedCatalogSignature,
  resolveEntryForCatalogRow,
  needsFootCatalogAugment,
} from "./footScannedCatalog.js";
import { applyExomasterySimilarityPercent, markExomasteryZeroHabitatMatches } from "./exomasteryGenusFinalize.js";
import { attachLazyDetail } from "./lazyMatchDetail.js";
import {
  buildBodyScanExomasteryDetail,
  buildExomasteryDetail,
  buildExomasteryVarietyHints,
  exomasteryDetailAlwaysHasStats,
  type ExomasteryProfileV1,
  exomasteryHabitatQualityPercent,
  feederProfileBodyCount,
  hasExomasteryProfileFile,
  resolveExomasteryExportBasename,
} from "./exomasteryProfile.js";
import { collectOwnOrganicLockSpeciesIds, collectResolvedOrganicLockSpeciesIds } from "./organicLocks.js";
import { predictedColourFor, profileForBody } from "./colourProfiles.js";
import { computeExoDataAlertsForBody } from "./exoDataConsistencyAlerts.js";
import { recordExoOutliersForBody } from "./exoOutlierLog.js";
import { recordPredictionForBody } from "./predictionAuditLog.js";
import { collectionFocusCached } from "./collectionFocus.js";
import { regionalRarity } from "./speciesRarityData.js";
import { bodyKey } from "../shared/bodyKey.js";
import {
  type CandidateDecks,
  attachAchievementAdvance,
  attachCodexNovelty,
  attachCodexRegionNovelty,
  attachColourRarity,
  attachConfirmedColours,
  attachOtherMatchCardScores,
  attachOtherMatchDetailCardsToMatches,
  bodyTabLabel,
  codexFirstLowChanceKept,
  explainLowChanceCodexFirst,
  genusCertaintyForBody,
  genusLikelihoodsForBody,
} from "./bodyDecorations.js";

let sharedSummaryMemo: { key: string; value: SharedExomasteryDTO } | null = null;

/** The launcher's line about the shared folder (GET /api/exomastery/shared). */
export function sharedExomasterySummary(): SharedExomasteryDTO {
  return buildSharedExomasterySummary(getCachedSpeciesDatabase());
}

/**
 * What the launcher and the mail icon show about the shared-exomastery folder. The gate check walks
 * every shared find, so it runs once per change of the folder (or of the species data), not per push.
 */
export function buildSharedExomasterySummary(db: SpeciesDatabase): SharedExomasteryDTO {
  const key = `${sharedSignature()}#${speciesGeneration()}`;
  if (sharedSummaryMemo?.key === key) return sharedSummaryMemo.value;
  const s = loadSharedExomastery();
  const withOwner = sharedFindsWithOwnership(s);
  const commanders = new Set<string>();
  for (const { others } of withOwner) for (const c of others) commanders.add(c.fid ?? c.name ?? "?");
  const value: SharedExomasteryDTO = {
    folder: sharedExomasteryDir(),
    files: s.files,
    finds: withOwner.filter((x) => x.others.length > 0).length,
    ownBackupFinds: withOwner.filter((x) => x.own).length,
    commanders: commanders.size,
    alerts: sharedGateAlerts(db, resolveEntryForCatalogRow, (entry, scan, band, range) =>
      speciesMatchesCriteria(entry, scan, band, range, null),
    ),
  };
  sharedSummaryMemo = { key, value };
  return value;
}

export function ambiguityForBody(b: BodyExoState): string | null {
  const sig = b.biologicalSignals;
  const genusN = b.genusHints?.length ?? 0;
  const lines: string[] = [];

  /* Empty DSS genus hint is shown in the planetary DSS Genus pill; keep ambiguity for other cases only. */

  if (b.genusHints && sig !== null && genusN > sig) {
    lines.push(
      `DSS lists ${genusN} distinct genera while only ${sig} biological signal(s) are present — the extra genera may be misleading or share overlapping sites.`,
    );
  }

  if (lines.length === 0) return null;
  return lines.join(" ");
}

/**
 * Per-body results, keyed on everything {@link computeBodyUncached} reads.
 *
 * Matching and the exomastery card work dominate the snapshot build — 81 ms of an 83 ms build for
 * a two-body system — and it was redone from scratch on every push even when the body had not
 * changed. Only the entry for a body whose inputs actually moved is recomputed.
 */
export const computeBodyCache = new Map<string, { signature: string; value: BodyComputed }>();
// A reload of the species database or prices drops it (speciesDb.ts).
onSpeciesReload(() => computeBodyCache.clear());

/** Bounded so bodies from systems left behind cannot accumulate for a whole session. */
const COMPUTE_BODY_CACHE_MAX = 256;

/**
 * Which species he has finished on this body: "unsold" while its samples wait for a sale, "sold" after it. The ledger of
 * unsold ones forgets a plant at its sale; the body's own mark (`analysed`) stays.
 */
function finishedOn(b: BodyExoState, store: GameStateStore, db: SpeciesDatabase): (entry: SpeciesEntry) => "unsold" | "sold" | null {
  const analysed = new Set(collectOwnOrganicLockSpeciesIds((b.organicGenusLocks ?? []).filter((l) => l.analysed), db));
  return (entry) => (store.isOrganicAnalysisCompleteForEntry(b.key, entry) ? "unsold" : analysed.has(entry.id) ? "sold" : null);
}

/** Organic sample/analyse progress for this body only — feeds `isOrganicAnalysisCompleteForEntry`. */
export function organicProgressSignature(store: GameStateStore, bodyKey: string): string {
  const prefix = `${bodyKey}::`;
  const parts: string[] = [];
  for (const [k, v] of store.organicAnalyseByKey) {
    if (k.startsWith(prefix)) parts.push(`${k}=${v.count}:${v.label}`);
  }
  return parts.sort().join(",");
}

export function computeBodyCacheSignature(
  b: BodyExoState,
  store: GameStateStore,
  explorationRec: ExplorationScanRecord | null,
  root: string,
  db: SpeciesDatabase,
): string {
  return JSON.stringify({
    body: b,
    rec: explorationRec,
    ctx: buildSpeciesMatchContext(b, store),
    tab: bodyTabLabel(b, store),
    firstFootfall: store.firstFootfallBodies.has(b.key),
    wasFootfalled: store.bodyDetailedFootfallState.get(b.key) ?? null,
    // The age is part of what is drawn, so the signature has to move when the observation does —
    // otherwise a body keeps showing a stale rung from cache.
    footfallSeenAt: store.bodyFootfallFlag.get(b.key)?.seenAt ?? null,
    mappedFlag: (() => {
      const m = store.bodyMappedFlag.get(b.key);
      return m ? `${String(m.value)}:${m.seenAt ?? ""}` : null;
    })(),
    organic: organicProgressSignature(store, b.key),
    species: speciesGeneration(),
    footCatalog: footScannedCatalogSignature(root),
    // A new CodexEntry changes the "new to you" and [CODEX] marks without touching the body.
    codex: `${store.codexLoggedSpecies.size}/${store.codexRegionLogged.size}`,
    codexFirstLow: codexFirstLowChanceKept(),
    // [CODEX FIRST] also reads EDAstro's plants: a download mid-session re-marks the bodies.
    edastroBio: edastroBioRegionIds()?.fetchedAtMs ?? 0,
    // …and the EDDN collector's ledger, when one answers (eddnLedger.ts).
    eddnLedger: (() => {
      const l = eddnLedgerStatus();
      return l.found ? `${l.plantRows}/${l.checkedAt?.slice(0, 10) ?? ""}` : 0;
    })(),
    // The tracked achievement's marks move with what is tracked and with every completion.
    achievement: `${store.trackedAchievementId ?? ""}/${store.achievementDone.size}`,
    shared: sharedSignature(),
    /*
      1.2.19 review: three inputs read from outside the body. The "worth sampling" marks follow every body's samples
      (collectionFocus); the first-footfall answer follows the system (populated, colony); the species split reads the
      system's stars (their classes and distances from arrival) — a new star scan re-ranks a cached body.
    */
    focus: [...collectionFocusCached(store, db, root).keys()].sort().join(","),
    system: `${store.systemKind(b.systemAddress) ?? ""}/${store.noFirstFootfallInSystem(b.systemAddress)}`,
    stars: store
      .liveScansInSystem(b.systemAddress)
      .filter((r) => !!r.starType)
      .map((r) => `${r.bodyId}:${r.starType}:${Math.round(r.distanceFromArrivalLs ?? -1)}`)
      .sort()
      .join(","),
  });
}

export function computeBody(
  b: BodyExoState,
  db: SpeciesDatabase,
  prices: PriceIndex,
  store: GameStateStore,
): BodyComputed {
  return cachedBody(b.key, b, db, store, () => computeBodyUncached(b, db, prices, store));
}

/** The body's result kept under `key`, worked out again when something it is built from has changed. */
function cachedBody(
  key: string,
  b: BodyExoState,
  db: SpeciesDatabase,
  store: GameStateStore,
  compute: () => BodyComputed,
): BodyComputed {
  // Physics, not value: a sold system keeps its gravity, materials, composition and host star.
  const explorationRec = store.physicsExplorationScan(bodyKey(b.systemAddress, b.bodyId));
  const signature = computeBodyCacheSignature(b, store, explorationRec, getProjectRoot(), db);
  const cached = computeBodyCache.get(key);
  if (cached && cached.signature === signature) return cached.value;

  const value = compute();
  if (computeBodyCache.size >= COMPUTE_BODY_CACHE_MAX) computeBodyCache.clear();
  computeBodyCache.set(key, { signature, value });
  return value;
}

/** What the journal and his own landing say of the first footfall. */
function footfallOf(b: BodyExoState, store: GameStateStore): NonNullable<BodyComputed["footfallFacts"]> {
  const kind = store.noFirstFootfallInSystem(b.systemAddress) ? store.systemKind(b.systemAddress) : null;
  return {
    journalWasFootfalled: store.bodyDetailedFootfallState.get(b.key) ?? null,
    commanderFirstFootfall: store.firstFootfallBodies.has(b.key),
    ...(kind && kind !== "empty" ? { noFootfallSystemKind: kind } : {}),
  };
}

/**
 * A body the ship only AutoScanned (autoScanOnly.ts): its stats and nothing else (replacing
 * a "fake one bio signal" rule, which listed Sinuous Tubers on a body nobody knew had life, and hid two
 * of a system's three such bodies). Every landable one gets
 * its tab; no candidates, no price, no unknown-plant slots until the FSS says how many signals there
 * are. The candidate panel says so instead.
 */
export function computeAutoScanOnlyBody(
  b: BodyExoState,
  store: GameStateStore,
  db: SpeciesDatabase = getCachedSpeciesDatabase(),
): BodyComputed {
  const value = cachedBody(`${b.key}#autoscan`, b, db, store, () => {
    const inputs = candidateInputs(b, store);
    const { rec, scan, ctx } = inputs;
    // Matched only for the estimated temperature: none of what follows it in a full run (ranking, cards, payout) is
    // shown for these bodies, and it took nine tenths of the time.
    const run = scan?.PlanetClass?.trim()
      ? matchCandidates(b, { ...inputs, scan }, db, getProjectRoot())
      : null;
    return {
      state: b,
      mergedScan: scan,
      bodyScanDetail: run && scan ? buildBodyScanExomasteryDetail(scan, rec) : null,
      tabLabel: bodyTabLabel(b, store),
      matches: [],
      genusFilterActive: run ? run.genusFilterActive : !!b.genusHints?.length,
      genusCertainty: null,
      genusLikelihoods: null,
      ambiguityNote: null,
      estimatedSurfaceTempK: run?.estimatedSurfaceTempK ?? null,
      speciesMatchContext: ctx,
      approximateMatchingUsed: run?.approximateMatchingUsed ?? false,
      ...(run ? { exoMarkerBasis: exoMarkerBasis(b) } : {}),
      geology: geologyForBody({ body: b, scan, region: ctx?.regionName, codexLogged: store.codexMapLogged }),
      exoPayoutRange: null,
      footfallFacts: footfallOf(b, store),
      exoDataAlerts: [],
      dssGenusOrphanHints: [],
      unknownPlants: [],
    };
  });
  return { ...value, state: b };
}

export function computeBodyUncached(
  b: BodyExoState,
  db: SpeciesDatabase,
  prices: PriceIndex,
  store: GameStateStore,
): BodyComputed {
  const genusFilterActive = !!(b.genusHints && b.genusHints.length > 0);
  const root = getProjectRoot();
  // The same context, scan and passes as the backlog and the system map (candidatePipeline.ts).
  const inputs = candidateInputs(b, store);
  const { rec: explorationRec, scan: mergedScan, ctx: speciesMatchCtx, journalHost } = inputs;

  if (!mergedScan?.PlanetClass?.trim()) {
    const { alerts: exoDataAlerts, dssGenusOrphanHints } = computeExoDataAlertsForBody({
      body: b,
      mergedScan,
      matches: [],
      speciesMatchCtx,
      db,
    });
    return {
      state: b,
      mergedScan,
      bodyScanDetail: null,
      tabLabel: bodyTabLabel(b, store),
      matches: [],
      genusFilterActive,
      genusCertainty: null,
      genusLikelihoods: null,
      ambiguityNote:
        b.biologicalSignals || genusFilterActive
          ? "Awaiting a detailed surface scan in the journal for this body — landable planet stats are required for matching."
          : null,
      estimatedSurfaceTempK: null,
      speciesMatchContext: speciesMatchCtx,
      approximateMatchingUsed: false,
      geology: geologyForBody({
        body: b,
        scan: mergedScan,
        region: speciesMatchCtx?.regionName,
        codexLogged: store.codexMapLogged,
      }),
      exoPayoutRange: null,
      footfallFacts: footfallOf(b, store),
      exoDataAlerts,
      dssGenusOrphanHints,
    };
  }

  const {
    matches: raw,
    genusFilterActive: gfa,
    estimatedSurfaceTempK,
    approximateMatchingUsed,
  } = matchCandidates(b, { ...inputs, scan: mergedScan }, db, root);
  const scanForExo = mergedScan;
  const bodyScanDetail = buildBodyScanExomasteryDetail(mergedScan, explorationRec);

  /*
    Which species on this body are known only from a composition scan.
    A foot scan says strictly more — it also proves the commander could reach it — so a species with
    both is simply confirmed, and the badge is for the ones the ship named from orbit.
  */
  const compScanOnly = new Set(
    collectResolvedOrganicLockSpeciesIds(
      (b.organicGenusLocks ?? []).filter((l) => !l.fromSibling && l.source === "codex"),
      db,
    ),
  );
  for (const id of collectResolvedOrganicLockSpeciesIds(
    (b.organicGenusLocks ?? []).filter(
      (l) => !l.fromSibling && l.source !== "codex" && l.source !== "spansh",
    ),
    db,
  )) {
    compScanOnly.delete(id);
  }
  /*
    Who logged each species here (owner, 2026-09-25): this commander's journal — a foot scan or the
    composition scanner — or other commanders, via Spansh, for a system looked up remotely.
  */
  const loggedByYou = new Set(
    collectResolvedOrganicLockSpeciesIds(
      (b.organicGenusLocks ?? []).filter((l) => !l.fromSibling && l.source !== "spansh"),
      db,
    ),
  );
  const loggedByOthers = new Set(
    collectResolvedOrganicLockSpeciesIds(
      (b.organicGenusLocks ?? []).filter((l) => !l.fromSibling && l.source === "spansh"),
      db,
    ),
  );
  /** Candidates whose habitat detail is attached last, built when read: species id → its profile. */
  const lazyDetails = new Map<string, ExomasteryProfileV1>();
  const finished = finishedOn(b, store, db);
  let matches: SpeciesMatch[] = raw.map((m) => {
    const done = finished(m.entry);
    const { photoUrl, photoNote, photoUrls, photoVariants, photoCreditByUrl } = resolveSpeciesPhoto(
      m.entry,
      root,
    );
    const priceCredits = lookupPrice(prices, m.entry.displayName, m.entry.id);
    const hasFile = hasExomasteryProfileFile(root, m.entry);
    // The predicted colour's habitat where it has its own profile (colourProfiles.ts), else the species'.
    const { profile, colour: profileColour } = profileForBody(root, m.entry, speciesMatchCtx, scanForExo);
    const hq =
      profile && scanForExo
        ? exomasteryHabitatQualityPercent(profile, scanForExo, explorationRec ?? undefined, journalHost)
        : null;
    return {
      ...m,
      photoUrl,
      photoNote,
      photoUrls,
      ...(photoVariants.length ? { photoVariants } : {}),
      ...(photoCreditByUrl ? { photoCreditByUrl } : {}),
      priceCredits,
      organicAnalysisComplete: done !== null,
      ...(done === "sold" ? { organicSold: true } : {}),
      ...(compScanOnly.has(m.entry.id) ? { confirmedByCompositionScan: true } : {}),
      ...(loggedByYou.has(m.entry.id)
        ? { loggedBy: "you" as const }
        : loggedByOthers.has(m.entry.id)
          ? { loggedBy: "others" as const }
          : {}),
      ...(hasFile
        ? {
            exomasteryProfilePresent: true,
            exomasteryHabitatQuality: hq ?? null,
            exomasteryProfileSampleCount: profile ? feederProfileBodyCount(profile) : null,
            ...(profileColour ? { exomasteryProfileColour: profileColour } : {}),
            exomasterySimilarityPercent: null,
            exomasteryVarietyHints: profile ? buildExomasteryVarietyHints(profile) : null,
            exomasteryExportBasename: resolveExomasteryExportBasename(root, m.entry),
            // The habitat detail is attached at the end of this function, built when read (lazyMatchDetail.ts).
            ...(profile && scanForExo && exomasteryDetailAlwaysHasStats(profile)
              ? (lazyDetails.set(m.entry.id, profile), {})
              : {
                  exomasteryDetail:
                    profile && scanForExo
                      ? buildExomasteryDetail(profile, scanForExo, explorationRec, journalHost)
                      : null,
                }),
          }
        : {}),
    };
  });
  matches = markExomasteryZeroHabitatMatches(matches);
  if (needsFootCatalogAugment(b, matches)) {
    matches = augmentMatchesWithFootCatalog(
      matches,
      b,
      db,
      prices,
      root,
      (entry) => finished(entry) !== null,
      explorationRec,
      journalHost,
      speciesMatchCtx,
    );
    matches = markExomasteryZeroHabitatMatches(matches);
  }
  // Ranking, genus split, floors, genus prior, veto, measured odds, Concha order (candidatePipeline.ts).
  const splitGenera = rankCandidates(matches, b, inputs, store, db, root);
  // The facts behind each shown row's number, for its [?] (plan 1.7): read only, body tab only.
  explainChances(matches, b, inputs, root, {
    splitGenera,
    splitInputs: splitGenera.size ? splitInputsFor(b, { ...inputs, scan: mergedScan }, store, root) : null,
    genusFacts: genusFactsFor(b, inputs, store, root),
  });
  /*
    The collection marker: species where both the corpus and this commander are short of bodies.

    **After the demotion, and only on rows the panel still offers.** A demoted candidate is one the
    app has decided will not grow here, so marking it "worth sampling" would send the commander to
    fetch something that is not there — the marker is advice about where to spend a landing, not a
    note about the species in the abstract. Read rather than computed, so a body being scrolled past
    costs one map lookup. See `collectionFocus.ts` for why none of it is ever shipped.
  */
  {
    const focus = collectionFocusCached(store, db, root);
    if (focus.size > 0) {
      for (const m of matches) {
        if (m.unlikely) continue;
        const r = focus.get(m.entry.id);
        if (!r) continue;
        m.collectionFocus = true;
        m.collectionFocusNote = {
          ownScans: r.ownScans,
          corpusBodies: r.corpusBodies,
          remaining: r.remaining,
        };
      }
    }
  }
  /*
   * Who says this species is here, unioned from the two stores at the moment of rendering.
   *
   * Deliberately after the matcher has finished. Provenance describes the *evidence* for a row, not
   * whether the row belongs — feeding it back into scoring would let the commander's own scan
   * quietly re-weight a prediction, which is the circularity the whole gate ladder avoids.
   */
  for (const m of matches) {
    m.provenance = speciesProvenance(root, b.systemAddress, b.bodyId, m.entry);
    // Another commander's shared file has it on this very body (§S).
    if (m.provenance.sharedBy?.length && !m.loggedBy) m.loggedBy = "others";
  }
  // The [PHOTO] mark, in the owner's build with Photo mode on; not on a plant photographed already.
  if (store.photoMode && ownerToolsOn(root)) {
    const taken = photosTaken();
    for (const m of matches) {
      const wanted = taken.has(m.entry.id) ? null : photoWantedFor(m.entry, root);
      if (wanted) m.photoWanted = wanted;
    }
  }
  attachConfirmedColours(matches, b, speciesMatchCtx, scanForExo);
  for (const m of matches) m.predictedColour = predictedColourFor(m.entry, speciesMatchCtx, scanForExo);
  attachCodexNovelty(matches, store);
  attachCodexRegionNovelty(matches, store, speciesMatchCtx, scanForExo);
  attachColourRarity(matches, speciesMatchCtx);
  explainLowChanceCodexFirst(matches);
  attachAchievementAdvance(matches, store, speciesMatchCtx, scanForExo);
  // Rarity where the body is (owner, 2026-09-27): a species can be common here and rare elsewhere.
  if (speciesMatchCtx?.regionName) {
    for (const m of matches) {
      const r = regionalRarity(getProjectRoot(), speciesMatchCtx.regionName, m.entry.id);
      if (r) m.regionRarity = r;
    }
  }
  const decks: CandidateDecks = new Map();
  attachOtherMatchCardScores(matches, scanForExo, explorationRec, root, journalHost, decks, speciesMatchCtx);
  applyExomasterySimilarityPercent(matches);
  if (matches.length > 0 && scanForExo) {
    matches = attachOtherMatchDetailCardsToMatches(matches, scanForExo, decks);
  }
  // `approximateMatchingUsed` (an on-foot scan named a species the gates rejected) is no longer
  // appended here: the owner moved that sentence behind the candidate list's [?] (2026-09-25).
  const note = ambiguityForBody(b);

  const { count: slots, source: slotSource } = resolveOrganicSlotCount(b);
  const footfall = footfallOf(b, store);
  const mult: 1 | 5 = footfall.commanderFirstFootfall ? 5 : 1;
  // Payout is about what is likely here and what was found here, not about everything listed.
  const payout = payoutCandidates(matches, b, db);
  const exoPayoutRange =
    slots > 0 && slotSource !== "none"
      ? computeExoPayoutRangeFromMatches(
          payout.rows,
          prices,
          slots,
          slotSource,
          mult,
          footfall.journalWasFootfalled,
          mult === 5,
          store.bodyFootfallFlag.get(b.key) ?? UNOBSERVED,
          store.bodyMappedFlag.get(b.key) ?? UNOBSERVED,
          payout.found,
        )
      : null;
  if (exoPayoutRange && footfall.noFootfallSystemKind) exoPayoutRange.noFootfallSystemKind = footfall.noFootfallSystemKind;

  // Evidence for the next gate fix: a species the commander confirmed here that we never offered.
  // Writes once per (body, species) and never throws.
  recordExoOutliersForBody({ body: b, matches, db });

  // And the other half of the same question: what was offered *before* the answer arrived, so a
  // suggestion that turned out wrong can be argued with rather than only counted.
  recordPredictionForBody({ body: b, matches, db });

  const { alerts: exoDataAlerts, dssGenusOrphanHints } = computeExoDataAlertsForBody({
    body: b,
    mergedScan,
    matches,
    speciesMatchCtx,
    db,
  });

  // Last, so no later copy of a row builds it (lazyMatchDetail.ts).
  if (scanForExo) {
    for (const m of matches) {
      const profile = lazyDetails.get(m.entry.id);
      if (!profile || Object.prototype.hasOwnProperty.call(m, "exomasteryDetail")) continue;
      attachLazyDetail(
        m,
        () => buildExomasteryDetail(profile, scanForExo, explorationRec, journalHost),
        true,
      );
    }
  }

  return {
    state: b,
    mergedScan,
    bodyScanDetail,
    tabLabel: bodyTabLabel(b, store),
    matches,
    genusFilterActive: gfa,
    ambiguityNote: note,
    genusCertainty: genusCertaintyForBody(b, matches),
    genusLikelihoods: genusLikelihoodsForBody(b, matches, db, root),
    estimatedSurfaceTempK,
    speciesMatchContext: speciesMatchCtx,
    approximateMatchingUsed,
    exoMarkerBasis: exoMarkerBasis(b),
    geology: geologyForBody({
      body: b,
      scan: mergedScan,
      region: speciesMatchCtx?.regionName,
      codexLogged: store.codexMapLogged,
    }),
    exoPayoutRange,
    ...(exoPayoutRange ? {} : { footfallFacts: footfall }),
    exoDataAlerts,
    dssGenusOrphanHints,
    unknownPlants: unknownPlantSlots({
      signals: b.biologicalSignals,
      matches,
      genusHints: b.genusHints,
      orphanHints: dssGenusOrphanHints,
    }),
  };
}
