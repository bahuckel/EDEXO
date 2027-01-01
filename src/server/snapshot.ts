import { exoFilterView } from "../shared/exoFilter.js";
import { getColonizeHud } from "./colonize/hudSummary";
import { commanderIdHash, setOwnCommander } from "./sharedExomastery.js";
import type { LanLink } from "../shared/lanLinks.js";
import type { SessionLogDTO } from "../shared/types.js";
import { existsSync, statSync } from "node:fs";
import { loadSpatialCatalogue } from "./spatialCatalogue.js";
import type { AppSnapshot, BodyComputed, JournalBootProgressDTO } from "../shared/types.js";
import { getProjectRoot } from "./paths.js";
import { ownerToolsOn } from "./ownerTools.js";
import { INARA_NOT_HERE } from "../shared/dto/inara.js";
import { perfTime } from "./perf.js";
import { buildShipProximity } from "./shipProximity.js";
import { regionForSystem, regionIndexForSystem } from "./regionMapData.js";
import type { GameStateStore } from "./gameState.js";
import { shownSpeciesMatches } from "./matchSpecies.js";
import { explorationDataValueBreakdown } from "./explorationDataEstimate.js";
import {
  buildPrimaryStarsHeader,
  buildSystemMapSnapshot,
  explorationRecordsForSystem,
  bodyHasJournalExoEvidence,
  type ExoMatchRun,
} from "./systemMap.js";
import { starRoles } from "./systemMapParts.js";
import { ownFindsNewestFirst } from "./ownFinds.js";
import { buildExoMinimapDto, buildExoOrganicOverlayDto } from "./exoOrganicTracker.js";
import { timingFromSamples } from "../shared/systemTriage.js";
import { exoOutlierTally } from "./exoOutlierLog.js";
import { edsmUploadLedgerSummary } from "./edsmUploadLedger.js";
import { edsmCredentialsStatus, edsmSwitches } from "./edsmCredentials.js";
import { autoScanOnlyBodies } from "./autoScanOnly.js";
import {
  firstFootfallLookupFor,
  buildJournalSystems,
  resolveViewingSystemName,
  buildRemoteView,
  buildDScanBodiesSnapshot,
  buildLiveShipFuelRangeDTO,
  buildNotableBodiesForFocusedSystem,
} from "./snapshotSystemInfo.js";
import { bodyKey } from "../shared/bodyKey.js";
import { hudReadDistance } from "./shipInSystem.js";
import { edexoApiAvailable, ownerLocalEdexoApiUp } from "./edexoApiAddress.js";
import { contributePromptDue } from "./uploadSettingsOptions.js";
import { currentFronts } from "./edexoApiFronts.js";
import { edexoApiFirst } from "./lookupPolicy.js";
import { hyperspaceJumpView } from "./hyperspaceJump.js";
import { shipDamageShown } from "../shared/shipDamage.js";
import { hudVessels } from "../shared/hudVessels.js";
import { ownCarrierJump } from "../shared/ownAssets.js";
// The unsold exobiology's value moved to organicValue.ts (item 30); the live strip is still importable from here.
export { organicLiveSummary } from "./organicValue.js";
import {
  buildOrganicPendingLines,
  FLEET_CARRIER_SALE_FACTOR,
  organicDataValuation,
  OWN_FLEET_CARRIER_SALE_FACTOR,
} from "./organicValue.js";
// One body's candidates live in bodyComputeCore.ts and bodyDecorations.ts (item 30); what others ask for here stays importable.
export { sharedExomasterySummary } from "./bodyComputeCore.js";
export { explainLowChanceCodexFirst, setCodexFirstLowChanceKept } from "./bodyDecorations.js";
import { buildSharedExomasterySummary, computeAutoScanOnlyBody, computeBody } from "./bodyComputeCore.js";
import { sweepColourOutliers, syncRarity, trackedAchievementForSnapshot } from "./bodyDecorations.js";
// The species database moved to speciesDb.ts (item 30); still importable from here.
export { loadSpeciesDatabase, getCachedPrices, getCachedSpeciesDatabase, clearEncyclopediaPayloadCache, buildEncyclopediaPayload, findSpeciesEntryForEncyclopedia } from "./speciesDb.js";
import { getCachedPrices, getCachedSpeciesDatabase, loadSpeciesDatabase } from "./speciesDb.js";
export { PRESENCE_FLOOR_PCT, demoteBelowPresenceFloor, GENUS_SHARE_FLOOR_PCT } from "./presenceFloors.js";

/**
 * Attach the first-footfall verdict to the next-jump card.
 *
 * Skipped once `arrived` is true: the commander is there, the journal's own `WasDiscovered` on the
 * arrival star is the better source, and a guess from EDSM would overwrite a fact with an opinion.
 */
function withFirstFootfall(
  jt: NonNullable<AppSnapshot["jumpTarget"]> | null,
  store: {
    hasVisitedSystemNamed: (name: string) => boolean;
    commanderDiscoveredSystem: (systemAddress: number) => boolean | null;
  },
): NonNullable<AppSnapshot["jumpTarget"]> | null {
  if (!jt || jt.arrived || !jt.starSystem) return jt;
  const lookup = firstFootfallLookupFor(store);
  lookup.request([jt.starSystem]);
  return {
    ...jt,
    likelyFirstFootfall: lookup.verdict(jt.starSystem),
    firstFootfallBy: lookup.answeredBy(jt.starSystem),
    // The Next jump card's "Discovered by you" (owner, 2026-10-06): your journals say you were first.
    discoveredByYou: jt.systemAddress ? store.commanderDiscoveredSystem(jt.systemAddress) === true : false,
  };
}

/**
 * The region under the system being looked at.
 *
 * Cheap: one `Map` lookup for the coordinates and one run-length walk across a 2 048-entry row. It
 * runs once per snapshot, not once per body, which is the difference between free and the kind of
 * cost that ends up in a CPU profile.
 */
function regionForFocusedSystem(
  store: GameStateStore,
  focusAddr: number | null,
  projectRoot: string,
): { name: string; index: number } | null {
  if (focusAddr == null) return null;
  const pos = store.systemPositions.get(focusAddr);
  if (!pos) return null;
  const index = regionIndexForSystem(projectRoot, pos.x, pos.z);
  if (index == null || index <= 0) return null;
  const name = regionForSystem(projectRoot, pos.x, pos.y, pos.z);
  return name ? { name, index } : null;
}

export function buildSnapshot(
  store: GameStateStore,
  journalPath: string | null,
  journalDir: string,
  bindHost: string,
  port: number,
  lanLinks: LanLink[],
  journalFileCount: number,
  journalBoot: JournalBootProgressDTO | null = null,
  sessionLog: SessionLogDTO | null = null,
): AppSnapshot {
  const bootLoading = journalBoot != null;
  const db = getCachedSpeciesDatabase();
  // Whose shared-exomastery files are this commander's own backups (§S), before any body is computed.
  setOwnCommander({ name: store.commanderName, fid: commanderIdHash(store.commanderFid) });
  if (!bootLoading) syncRarity(store, db);
  /*
    Not while the history replays (plan 2.3, Opus 20): every progress push walked every scan and every
    sample of a store that changes between pushes, so the memo never held — for totals the boot screen
    covers. Zero until the replay is done.
  */
  const { credits: organicDataValueCredits, pendingSamples: organicPendingSampleCount } = bootLoading
    ? { credits: 0, pendingSamples: 0 }
    : organicDataValuation(store, getCachedPrices());
  // One walk of every scan, not two: the total is the breakdown's own total (code review §E).
  const exploreRaw = bootLoading
    ? { totalCredits: 0, fssScanCount: 0, fssValueCredits: 0, dssScanCount: 0, dssValueCredits: 0 }
    : explorationDataValueBreakdown(store);
  // Sold at a fleet carrier, the carrier keeps 25 % (the Data value toggle; owner, 2026-10-03).
  const carrier = !store.sellAtFleetCarrier
    ? 1
    : store.fleetCarrierIsOwn
      ? OWN_FLEET_CARRIER_SALE_FACTOR
      : FLEET_CARRIER_SALE_FACTOR;
  const exploreBreakdown = {
    ...exploreRaw,
    fssValueCredits: Math.round(exploreRaw.fssValueCredits * carrier),
    dssValueCredits: Math.round(exploreRaw.dssValueCredits * carrier),
    totalCredits:
      Math.round(exploreRaw.fssValueCredits * carrier) + Math.round(exploreRaw.dssValueCredits * carrier),
  };
  const explorationScanDataValueCredits = exploreBreakdown.totalCredits;
  const organicPendingLines = bootLoading ? [] : buildOrganicPendingLines(store, db, getCachedPrices());
  // Logged colours anywhere in the journals, not only in the system in view (see the function).
  if (!bootLoading) perfTime("snap.colourSweep", () => sweepColourOutliers(store, db));
  const bodies: BodyComputed[] = bootLoading
    ? []
    : perfTime("snap.bodies", () =>
        store
          .listBioBodies()
          .sort((a, b) => a.bodyId - b.bodyId)
          .map((b) => computeBody(b, db, getCachedPrices(), store)),
      );

  /*
    The map's species for a body are the tab's (buildSystemMapSnapshot `tabRuns`): only where the map would have run
    the chain itself — a body with life whose scan names a planet class — and before the AutoScan-only rows
    below, which the map does not list.
  */
  const tabRuns = new Map<string, ExoMatchRun>();
  for (const c of bodies) {
    const scan = c.mergedScan;
    if (!scan?.PlanetClass?.trim() || !bodyHasJournalExoEvidence(c.state)) continue;
    tabRuns.set(bodyKey(c.state.systemAddress, c.state.bodyId), {
      exo: c.state,
      scan,
      matches: c.matches,
      shown: shownSpeciesMatches(c.matches),
      listed: shownSpeciesMatches(exoFilterView(c, store.exoFilter).shown),
      approximateMatchingUsed: c.approximateMatchingUsed,
    });
  }

  const focusAddr = store.viewingSystemAddress ?? store.currentSystemAddress;
  const fssAllBodiesFoundNoBio = bootLoading
    ? false
    : focusAddr != null && store.fssAllBodiesCompleteSystems.has(focusAddr) && bodies.length === 0;
  // Landable bodies the ship only AutoScanned: their biology is unknown until the FSS (autoScanOnly.ts).
  if (!bootLoading && focusAddr != null && !store.isShowingRemoteSystem(focusAddr)) {
    for (const b of autoScanOnlyBodies(store, focusAddr)) {
      bodies.push(computeAutoScanOnlyBody(b, store, db));
    }
  }

  const journalSystems = bootLoading ? [] : perfTime("snap.journalSystems", () => buildJournalSystems(store));
  const viewingSystemName = bootLoading ? null : resolveViewingSystemName(store, store.viewingSystemAddress);
  const dScanNameFallback =
    bootLoading || focusAddr == null ? null : resolveViewingSystemName(store, focusAddr);

  const projectRoot = getProjectRoot();
  const systemMap =
    bootLoading || focusAddr == null
      ? null
      : perfTime("snap.systemMap", () =>
          buildSystemMapSnapshot(
            store,
            focusAddr,
            db,
            starRoles(),
            getCachedPrices(),
            loadSpatialCatalogue(projectRoot),
            tabRuns,
          ),
        );
  const dScanBodies = bootLoading
    ? null
    : buildDScanBodiesSnapshot(store, focusAddr, dScanNameFallback, systemMap);

  // Sold rows count here too — see `explorationRecordsForSystem`. The star header is what the system
  // map button hangs off, so losing it to a sale takes the map with it.
  const recsForPrimary =
    !bootLoading && focusAddr != null ? explorationRecordsForSystem(store, focusAddr, { fill: true }) : [];
  const primaryStarsHeader =
    !bootLoading && recsForPrimary.length > 0
      ? buildPrimaryStarsHeader(recsForPrimary, starRoles())
      : null;

  const edsmMapSupplementForViewingSystem =
    !bootLoading &&
    focusAddr != null &&
    store.hasEdsmExplorationForSystem(focusAddr) &&
    !store.hasJournalExplorationScansForSystem(focusAddr);

  const footScannedEntries = bootLoading
    ? []
    : perfTime("snap.footCatalog", () => ownFindsNewestFirst(store, projectRoot));

  const notableBodies = bootLoading
    ? []
    : perfTime("snap.notable", () => buildNotableBodiesForFocusedSystem(store, dScanNameFallback));
  const uiAutoSelectBodyKey = bootLoading ? null : store.peekPendingUiAutoSelectBodyKey();
  const exoOverlayFocusBodyKey =
    bootLoading || focusAddr == null ? null : store.resolveExoOverlayFocusBodyKey();
  let exoOverlayFocusBody: BodyComputed | null = null;
  if (!bootLoading && exoOverlayFocusBodyKey && focusAddr != null) {
    const raw = store.bodies.get(exoOverlayFocusBodyKey);
    if (
      raw &&
      raw.systemAddress === focusAddr &&
      !bodies.some((b) => b.state.key === exoOverlayFocusBodyKey)
    ) {
      exoOverlayFocusBody = computeBody(raw, db, getCachedPrices(), store);
    }
  }

  let journalDirConfiguredOk = false;
  try {
    journalDirConfiguredOk = existsSync(journalDir) && statSync(journalDir).isDirectory();
  } catch {
    journalDirConfiguredOk = false;
  }

  return {
    journalPath,
    journalFileCount,
    journalDir,
    journalDirConfiguredOk,
    journalHistoryPreset: store.journalHistoryPreset,
    edsmMapSupplementForViewingSystem,
    journalBoot,
    mode: bindHost === "0.0.0.0" ? "server" : "client",
    bindHost,
    port,
    lanLinks,
    commanderName: store.commanderName,
    currentSystem: store.currentSystem,
    currentSystemAddress: store.currentSystemAddress,
    currentRegion: regionForFocusedSystem(store, focusAddr, projectRoot),
    shipRegion:
      store.currentSystemAddress === focusAddr
        ? regionForFocusedSystem(store, focusAddr, projectRoot)
        : regionForFocusedSystem(store, store.currentSystemAddress, projectRoot),
    currentSystemKind: focusAddr != null ? store.systemKind(focusAddr) : null,
    viewingSystemAddress: store.viewingSystemAddress,
    viewingSystemName,
    remoteView: bootLoading ? null : buildRemoteView(store),
    sharedExomastery: bootLoading ? null : buildSharedExomasterySummary(db),
    shipProximity: bootLoading
      ? null
      : buildShipProximity(store.currentBodyKey, focusAddr, recsForPrimary, bodies, notableBodies),
    journalSystems,
    bodies,
    speciesCount: db.species.length,
    lastJournalEventIso: store.lastEventIso,
    organicDataValueCredits,
    colonizeHud: getColonizeHud(),
    shipDamage: shipDamageShown(store.shipDamage),
    hudVessels: bootLoading ? null : hudVessels(store),
    carrierJump: ownCarrierJump(store.ownAssets),
    organicPendingSampleCount,
    organicPendingLines,
    fssAllBodiesFoundNoBio,
    exoFilter: store.exoFilter,
    bodySort: store.bodySort,
    hudPrefs: store.hudPrefs,
    trackedAchievement: bootLoading ? null : trackedAchievementForSnapshot(store, bodies),
    sessionLog,
    canonnUpload: {
      enabled: store.canonnUploadEnabled,
      sent: store.canonnUploadSent,
      failed: store.canonnUploadFailed,
    },
    eddnUpload: {
      enabled: store.eddnUploadEnabled,
      sent: store.eddnUploadSent,
      failed: store.eddnUploadFailed,
    },
    inaraUpload: store.inaraUploadStatus?.() ?? INARA_NOT_HERE,
    // Greyed out while the service is not answering (edexoApiAvailable): shown off, the stored switch kept.
    edexoApiUpload: {
      enabled: store.edexoApiUploadEnabled && edexoApiAvailable(),
      down: !edexoApiAvailable(),
      switchOn: store.edexoApiUploadEnabled,
      sent: store.edexoApiUploadSent,
      failed: store.edexoApiUploadFailed,
      pending: store.edexoApiPending(),
    },
    // Where look-ups go now (owner 2026-12-10: "Lookups should show EDEXO-API"; lookupPolicy.ts).
    lookups: {
      primary: edexoApiFirst() ? "edexo-api" : "spansh",
      local: ownerLocalEdexoApiUp(),
      mode: store.lookupMode,
      edsm: store.edsmLookupsEnabled,
      ...(edexoApiAvailable() ? { fronts: { ...currentFronts() } } : {}),
    },
    // Once per update, only while both sendings are off (owner 2026-12-10).
    contributePromptDue: contributePromptDue(store),
    edsmAutoFetch: {
      enabled: edsmSwitches().autoFetch,
      ...edsmCredentialsStatus(),
    },
    edsmUpload: {
      enabled: edsmSwitches().upload,
      live: edsmSwitches().live,
      progress: store.edsmUploadProgress,
      ledger: edsmUploadLedgerSummary(),
    },
    includeExplorationScanDataInDataValue: store.includeExplorationScanDataInDataValue,
    pranavAntalBonus: store.pranavAntalBonus,
    sellAtFleetCarrier: store.sellAtFleetCarrier,
    fleetCarrierIsOwn: store.fleetCarrierIsOwn,
    starPredictions: store.starPredictions,
    feederEnabled: store.feederEnabled,
    explorationScanDataValueCredits,
    explorationFssScanCount: exploreBreakdown.fssScanCount,
    onSiteTiming: timingFromSamples(store.landingMinutesSamples, store.samplingMinutesSamples),
    exoOutliers: exoOutlierTally(),
    explorationFssValueCredits: exploreBreakdown.fssValueCredits,
    explorationHonkValueCredits: Math.round(
      ("honkValueCredits" in exploreRaw ? exploreRaw.honkValueCredits : 0) * carrier,
    ),
    explorationDssScanCount: exploreBreakdown.dssScanCount,
    explorationDssValueCredits: exploreBreakdown.dssValueCredits,
    notableBodies,
    exoMapTierPlusMinCr: store.exoMapTierPlusMinCr,
    exoMapTierPlusPlusMinCr: store.exoMapTierPlusPlusMinCr,
    dScanBodies,
    primaryStarsHeader,
    systemMap,
    footScannedEntries,
    uiAutoSelectBodyKey,
    uiAutoSelectByHand: uiAutoSelectBodyKey != null && store.pendingUiAutoSelectByHand,
    uiSelectedBodyKey: bootLoading ? null : store.uiSelectedBodyKey,
    exoOverlayFocusBodyKey,
    exoOverlayFocusBody,
    statusDestination: bootLoading ? null : store.statusDestination,
    targetLeads: store.targetLeads,
    hudReadDistance: !bootLoading && hudReadDistance(store),
    jumpTarget: bootLoading ? null : withFirstFootfall(store.nextJumpTarget(), store),
    hyperspaceJump: bootLoading ? null : hyperspaceJumpView(store),
    boxelCopied: store.boxelCopied,
    boxelsRevision: store.boxelsRevision,
    ...(ownerToolsOn(getProjectRoot()) ? { ownerTools: true as const, photoMode: store.photoMode } : {}),
    focusedSystemUndiscovered:
      !bootLoading && focusAddr != null && store.commanderDiscoveredSystem(focusAddr) === true,
    remainingJumpsInRoute: bootLoading ? null : store.remainingJumpsInRoute,
    navRouteUnsaved: !bootLoading && store.navRouteUnsaved,
    liveShipFuelRange: bootLoading ? null : buildLiveShipFuelRangeDTO(store, starRoles()),
    photoStamp: store.photoStamp,
    systemCardChips: store.systemCardChips,
    exoOrganicOverlay: bootLoading ? null : buildExoOrganicOverlayDto(store, getCachedPrices()),
    /*
      The radar rides on the snapshot separately from the sample session.

      It used to live only inside `exoOrganicOverlay`, which is null until a species is being
      tracked — so landing on a planet and looking at the overlay showed nothing, which is what the
      owner reported. Where the ship is parked and which plants are already taken is a question
      about the body underfoot, and it has an answer the moment the game reports a surface position.
    */
    exoMinimap: bootLoading
      ? null
      : buildExoMinimapDto(
          store,
          store.exoOrganicTracker?.bodyKey ?? store.overlayTouchdownBodyKey,
          store.exoOrganicTracker ? Math.max(0, Math.round(store.exoOrganicTracker.minSampleDistanceM)) : 0,
        ),
  };
}

loadSpeciesDatabase();
