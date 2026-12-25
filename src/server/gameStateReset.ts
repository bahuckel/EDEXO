/*
  The store's resets: the exobiology tracking, and everything the journal put there (gameState.ts), as functions over
  the store (1.4.4 class refactor: moved out of GameStateStore unchanged, in the same order; the class keeps one-line
  methods that call these).
*/
import { getProjectRoot } from "./paths.js";
import { clearPersistedOrganicSampleSession } from "./organicSampleSessionFile.js";
import { emptyFsdFuel } from "../shared/fsdFuel.js";
import { newFsdWear } from "../shared/fsdWear.js";
import { newOwnAssets } from "../shared/ownAssets.js";
import { newJumponium } from "../shared/jumponium.js";
import { newEngineering } from "../shared/engineeringState.js";
import { newShipDamage } from "../shared/shipDamage.js";
import { emptyJumpRange } from "../shared/jumpRange.js";
import { CACHED_MAPS, CACHED_SETS } from "./gameStatePayload.js";
import type { GameStateStore } from "./gameState.js";

/** Clear journal-derived exobiology: scan progress, pending sell value, first-footfall flags. Does not re-read the journal. */
export function resetExobiologyTracking(s: GameStateStore): void {
  s.organicAnalyseByKey.clear();
  s.pendingOrganicSales = [];
  s.firstFootfallBodies.clear();
  s.codexLoggedSpecies.clear();
  s.codexRegionLogged.clear();
  s.codexMapLogged.clear();
  s.codexSightings.clear();
  s.achievementDone.clear();
  s.codexRegionBySystem.clear();
  s.greenCodexBodies.clear();
  s.greenCodexMatcher.clear();
  s.k10Systems.clear();
  s.nspSeen.clear();
  s.landingMinutesSamples.length = 0;
  s.samplingMinutesSamples.length = 0;
  s.scExitAt = null;
  s.organicRunStartedAt.clear();
  s.bodyDetailedFootfallState.clear();
  s.bodyFootfallFlag.clear();
  s.bodyMappedFlag.clear();
  s.exoOrganicTracker = null;
  s.exoOrganicLastFix = null;
  clearPersistedOrganicSampleSession(getProjectRoot());
  s.footSessionBodyKey = null;
}

/**
 * Journal file rolled or full re-parse — clears commander session context.
 * `exoFilter`, `includeExplorationScanDataInDataValue`, exo map tier thresholds, and
 * DSS physical slack percents are user prefs and are intentionally preserved.
 */
export function resetAll(s: GameStateStore): void {
  s.timesEmptied += 1;
  s.organicLocksRevision += 1;
  // The journal Maps and Sets the cache carries, from its one table (gameStatePayload.ts CACHED_MAPS / CACHED_SETS).
  for (const k of CACHED_MAPS) s[k].clear();
  for (const k of CACHED_SETS) s[k].clear();
  s.bodyKeysBySystem = null;
  s.confirmedVariantsRevision += 1;
  s.explorationScansRevision += 1;
  s.edsmExplorationByKey.clear();
  s.commanderName = null;
  s.commanderFid = null;
  s.currentSystem = null;
  s.currentSystemAddress = null;
  s.commanderPos = null;
  s.viewingSystemAddress = null;
  s.systemVisitedAt.clear();
  s.systemStarClass.clear();
  s.targetedSystems.clear();
  s.visitedSystemNames = null;
  s.lastEventIso = null;
  s.aboard = null;
  s.greenCodexMatcher.clear();
  s.nspSeen.clear();
  s.landingMinutesSamples.length = 0;
  s.samplingMinutesSamples.length = 0;
  s.scExitAt = null;
  s.pendingOrganicSales = [];
  s.fssAllBodiesFoundCountBySystem.clear();
  s.soldExplorationBySystem.clear();
  s.soldOrganicBySystem.clear();
  s.fssDiscoveryScanBySystem.clear();
  s.honkBodyCountBySystem.clear();
  s.orbitParentRevision += 1;
  s.footJournalContextBuffer.length = 0;
  s.pendingUiAutoSelectBodyKey = null;
  s.pendingUiAutoSelectByHand = false;
  s.uiSelectedBodyKey = null;
  s.uiBodyOrder = [];
  s.targetLeads = false;
  s.overlayTouchdownBodyKey = null;
  s.currentBodyKey = null;
  s.shipFlight = "unknown";
  s.shipEventMs = 0;
  s.mainStarWasDiscoveredBySystem.clear();
  s.mainStarSourceRankBySystem.clear();
  s.systemPositions.clear();
  s.remainingJumpsInRoute = null;
  s.loadoutMaxJumpRangeLy = null;
  s.loadoutShipType = null;
  s.loadoutShipName = null;
  s.loadoutCargoCapacityT = null;
  s.loadoutFuelMainCapacityT = null;
  s.loadoutFuelReserveCapacityT = null;
  s.lastFsdJumpFuelUsedT = null;
  s.lastFsdJumpDistLy = null;
  s.jetConeBoost = null;
  s.jumpRange = emptyJumpRange();
  s.fsdFuel = emptyFsdFuel();
  s.fsdWear = newFsdWear();
  s.shipDamage = newShipDamage();
  s.ownAssets = newOwnAssets();
  s.jumponium = newJumponium();
  s.engineering = newEngineering();
  s.liveStatusFuelMainT = null;
  s.liveStatusFuelReserveT = null;
  s.lastFuelMainT = null;
  s.lastFuelAt = null;
  s.lastLiveShipFuelPushKey = null;
  s.liveNavRoute = null;
  s.liveNavRouteFile = null;
  s.liveNavRouteFileAtMs = null;
  s.rejectedNavRouteKey = null;
  s.lastLiveNavRoutePushKey = null;
  s.fsdTarget = null;
  s.lastJumpTarget = null;
  s.hyperspaceJump = null;
  s.footSessionBodyKey = null;
  s.exoOrganicTracker = null;
  s.exoOrganicLastFix = null;
}
