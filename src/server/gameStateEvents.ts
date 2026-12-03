/*
  The journal event handlers of GameStateStore (split out of gameState.ts, discuss item 30, 1.3.1): one function per
  event over the store, called from GameStateStore.apply. Commander and load, jumps and targets, codex and geology,
  FSS and DSS signals, touchdown and liftoff, Scan and ScanOrganic, embark and disembark, death.
*/

export {
  appendFootJournalContext,
  findRecentJournalBodyName,
  findRecentJournalStarSystem,
  leaveBody,
  onCommander,
  onFSDJumpEtc,
  onFSDTarget,
  onLoadGame,
  onLoadout,
  onLocation,
  onSupercruiseExit,
} from "./gameStateEventsTravel.js";
export {
  noteGeologyCodex,
  noteNsp,
  onCodexEntry,
  onFSSAllBodiesFound,
  onFSSBodySignals,
  onFSSDiscoveryScan,
  onFssSignalNsp,
  onSAAScanComplete,
  onSAASignalsFound,
} from "./gameStateEventsSignals.js";
export { applyGreenCodex, onLiftoff, onScan, onScanBaryCentre, onTouchdown } from "./gameStateEventsSurface.js";
export { noteAboard, onDied, onDisembarkEtc, onEmbarkEtc, onScanOrganic } from "./gameStateEventsOrganic.js";
