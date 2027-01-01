/*
  Emptying the store of everything the journal put there (gameState.ts), as a function over the store; the class keeps
  a one-line method that calls it.
*/
import { emptyFsdFuel } from "../shared/fsdFuel.js";
import { newFsdWear } from "../shared/fsdWear.js";
import { newOwnAssets } from "../shared/ownAssets.js";
import { newJumponium } from "../shared/jumponium.js";
import { newEngineering } from "../shared/engineeringState.js";
import { newShipDamage } from "../shared/shipDamage.js";
import { emptyJumpRange } from "../shared/jumpRange.js";
import { CACHED_MAPS, CACHED_SETS } from "./gameStatePayload.js";
import type { GameStateStore } from "./gameState.js";

/**
 * What {@link resetAll} empties that is about this very moment and in no journal copy: the live files' word (the tank, the
 * route), the scans EDSM gave, the sample under way, what the screens have open. A new journal means a new session and
 * starts without them; when only the history is exchanged under the running app ({@link keepLive}) they stay.
 */
const LIVE = [
  "edsmExplorationByKey",
  "viewingSystemAddress",
  "scExitAt",
  "pendingUiAutoSelectBodyKey",
  "pendingUiAutoSelectByHand",
  "uiSelectedBodyKey",
  "uiSelectedByHand",
  "targetLeads",
  "jetConeBoost",
  "liveStatusFuelMainT",
  "liveStatusFuelReserveT",
  "lastFuelMainT",
  "lastFuelAt",
  "lastLiveShipFuelPushKey",
  "liveNavRoute",
  "liveNavRouteFile",
  "liveNavRouteFileAtMs",
  "rejectedNavRouteKey",
  "lastLiveNavRoutePushKey",
  "hyperspaceJump",
  "footSessionBodyKey",
  "exoOrganicTracker",
  "organicRunDone",
  "exoOrganicLastFix",
] as const satisfies readonly (keyof GameStateStore)[];

/** The live fields as they are now; the function returned puts them back. */
export function keepLive(s: GameStateStore): () => void {
  const store = s as unknown as Record<string, unknown>;
  const kept = LIVE.map((k) => [k, store[k] instanceof Map ? new Map(store[k]) : store[k]] as const);
  return () => {
    for (const [k, v] of kept) {
      const here = store[k];
      if (here instanceof Map && v instanceof Map) {
        here.clear();
        for (const [a, b] of v) here.set(a, b);
      } else store[k] = v;
    }
  };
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
  s.bodies.clear();
  s.soldExplorationScans.clear();
  s.soldScanLists.clear();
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
  s.visitedAddressByName = null;
  s.lastEventIso = null;
  s.aboard = null;
  s.greenCodexMatcher.clear();
  s.nspSeen.clear();
  s.landingMinutesSamples.length = 0;
  s.samplingMinutesSamples.length = 0;
  s.scExitAt = null;
  s.organicRunDone = null;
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
  s.uiSelectedByHand = false;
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
