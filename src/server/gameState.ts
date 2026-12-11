import type {
  BodyExoState,
  ExplorationScanRecord,
  JournalLine,
  SpeciesEntry,
  AppSnapshot,
  HudPrefsDTO,
  SystemKind,
  PhotoStampPrefs,
} from "../shared/types.js";
import { setLookupMode, type LookupMode } from "./lookupPolicy.js";
import type { StarPredictionMode } from "../shared/starPredictions.js";
import type { JournalHistoryPreset } from "../shared/journalHistoryPreset.js";
import type { ObservationSource } from "../shared/observedFlag.js";
import { explorationRecordIsBeltClusterLike } from "./explorationStellar.js";
import type { StatusDestination } from "./footTravelStatus.js";
import { finalisePredictionsForSystem } from "./predictionAuditLog.js";
import type { NavRouteWaypointDTO } from "./navRouteFuel.js";
import type { JournalMergeCachePayload } from "./journalMergePayload.js";
export { JOURNAL_MERGE_CACHE_FORMAT } from "./journalMergePayload.js";
export type {
  PendingOrganicSample,
  OrganicAnalyseProgress,
  SoldTally,
  JournalMergeCachePayload,
} from "./journalMergePayload.js";
// The fields, documented, in their original order: the journal record, then the session (1.4.4 class refactor).
import { GameStateSessionFields } from "./gameStateFieldsSession.js";
// The event handlers, data sales, scan merging (item 30, 1.3.1) and the cache payload (1.3.2) are functions over the
// store in these modules, and so are the scan indexes, the foot odometer, the body views, the ship's side, footfall,
// the exobiology reads, the surface marks and screen focus, the clamped settings, the resets and the event dispatch
// (1.4.4 class refactor); the members they read are not `private` for that reason.
import * as explorationMerge from "./gameStateExploration.js";
import * as journalPayload from "./gameStatePayload.js";
import * as scanIndexFns from "./gameStateScanIndex.js";
import * as footTravel from "./gameStateFootTravel.js";
import * as bodyViews from "./gameStateBodyViews.js";
import * as ship from "./gameStateShip.js";
import * as footfall from "./gameStateFootfall.js";
import * as exobio from "./gameStateExobio.js";
import * as surface from "./gameStateSurface.js";
import * as prefs from "./gameStatePrefs.js";
import * as reset from "./gameStateReset.js";
import * as journalApply from "./gameStateApply.js";
// tests/genusProgress.test.ts imports upsertFootOrganicLock from here.
export { signsOfLife, upsertFootOrganicLock } from "./gameStateHelpers.js";

/** Recent journal lines (chronological) for foot-catalog naming: find body label on lines *before* each `ScanOrganic` Analyse. */

export class GameStateStore extends GameStateSessionFields {
  /** Has the commander already been to this system, by name? (gameStateFootfall.ts says why the name form.) */
  hasVisitedSystemNamed(systemName: string): boolean {
    return footfall.hasVisitedSystemNamed(this, systemName);
  }

  /** Record a footfall observation: the one place the app folds one in (gameStateFootfall.ts). */
  observeFootfall(bk: string, value: boolean, source: ObservationSource, seenAt: string): void {
    footfall.observeFootfall(this, bk, value, source, seenAt);
  }

  /** Record a mapping observation. Same rules, same reason. */
  observeMapped(bk: string, value: boolean, source: ObservationSource, seenAt: string): void {
    footfall.observeMapped(this, bk, value, source, seenAt);
  }

  systemKind(systemAddress: number): SystemKind | null {
    return footfall.systemKind(this, systemAddress);
  }

  /** Did this commander discover this system? Null when the arrival star has not been scanned (gameStateFootfall.ts). */
  commanderDiscoveredSystem(systemAddress: number): boolean | null {
    return footfall.commanderDiscoveredSystem(this, systemAddress);
  }

  /** No first-footfall bonus anywhere in this system — unless this commander discovered it (gameStateFootfall.ts). */
  noFirstFootfallInSystem(systemAddress: number): boolean {
    return footfall.noFirstFootfallInSystem(this, systemAddress);
  }

  /** Read the signs of life off an arrival line; mark every known body walked if the system has any. */
  notePopulation(line: JournalLine, ts: string): void {
    footfall.notePopulation(this, line, ts);
  }

  /** When the sampling run for this species on this body began (ms epoch), or undefined. */
  organicRunStartedAtMs(bodyKey: string, speciesKey: string): number | undefined {
    return this.organicRunStartedAt.get(`${bodyKey}::${speciesKey}`);
  }

  /** An `Analyse` put back on the body its run was taken on; call it before `apply()` (gameStateExobio.ts). */
  ownBodyForAnalyse(line: JournalLine): JournalLine {
    return exobio.ownBodyForAnalyse(this, line);
  }

  /** Record a sampled plant's position, and remember it across restarts (gameStateSurface.ts). */
  addSurfaceSampleMark(
    bodyKeyStr: string,
    bodyNameNorm: string,
    latDeg: number,
    lonDeg: number,
    label: string,
    atIso: string,
    /** `Status.json` conditions at the plant; absent when the game was not reporting them. */
    conditions?: { temperatureK: number | null; gravityG: number | null; elevationM: number | null },
  ): void {
    surface.addSurfaceSampleMark(this, bodyKeyStr, bodyNameNorm, latDeg, lonDeg, label, atIso, conditions);
  }

  /** Load the radar's memory at boot, so a restart on a planet is not a blank map. */
  loadSurfaceMarksFromDisk(): void {
    surface.loadSurfaceMarksFromDisk(this);
  }

  persistSurfaceMarks(): void {
    surface.persistSurfaceMarks(this);
  }

  /**
   * Read the pending one-shot key without consuming it.
   *
   * Consuming belongs to the broadcast path only ({@link clearPendingUiAutoSelectBodyKey}); when
   * the consume lived inside buildSnapshot, any /api/state poll could swallow the key before the
   * WebSocket clients ever saw it.
   */
  peekPendingUiAutoSelectBodyKey(): string | null {
    return this.pendingUiAutoSelectBodyKey;
  }

  clearPendingUiAutoSelectBodyKey(): void {
    this.pendingUiAutoSelectBodyKey = null;
  }

  /** Take a fresh `Status.json` `Destination`, follow a newly targeted body to its tab; true when it changed. */
  applyStatusDestination(dest: StatusDestination | null): boolean {
    return surface.applyStatusDestination(this, dest);
  }

  /** Queue a one-shot tab focus when the body is already in the focused system's bio list. */
  requestUiAutoSelectBody(systemAddress: number, bodyId: number): void {
    surface.requestUiAutoSelectBody(this, systemAddress, bodyId);
  }

  /** Returns whether the value changed, so callers can skip a pointless snapshot broadcast. */
  setUiSelectedBodyKeyFromClient(key: string | null): boolean {
    return surface.setUiSelectedBodyKeyFromClient(this, key);
  }

  setIncludeExplorationScanDataInDataValue(value: boolean): void {
    this.includeExplorationScanDataInDataValue = value;
  }

  setPranavAntalBonus(value: boolean): void {
    this.pranavAntalBonus = value;
  }

  setSellAtFleetCarrier(value: boolean): void {
    this.sellAtFleetCarrier = value;
  }

  /** Options → Star predictions (owner 2026-12-01, docs/plan-01122026-procgen-checks.md). */
  setStarPredictions(value: StarPredictionMode): void {
    this.starPredictions = value;
  }

  setFeederEnabled(value: boolean): void {
    this.feederEnabled = value;
  }

  setFleetCarrierIsOwn(value: boolean): void {
    this.fleetCarrierIsOwn = value;
  }

  setIncludeBacteriumInSearch(value: boolean): void {
    this.includeBacteriumInSearch = value;
  }

  /** Set the radar radius, clamped. Returns whether it moved, so a no-op writes no file. */
  setMinimapRadiusM(raw: unknown): boolean {
    return prefs.setMinimapRadiusM(this, raw);
  }

  /** Set both poll intervals, clamped; true when either moved, so a no-op costs nothing (gameStatePrefs.ts). */
  setPollRates(statusRaw: unknown, journalRaw: unknown): boolean {
    return prefs.setPollRates(this, statusRaw, journalRaw);
  }

  /** Keep only the known keys, with sane bounds; anything else a client sends is dropped (hudPrefsSanitize.ts). */
  setHudPrefs(raw: unknown): HudPrefsDTO | null {
    return prefs.setHudPrefs(this, raw);
  }

  setEdsmAutoFetchEnabled(value: boolean): void {
    this.edsmAutoFetchEnabled = value;
  }

  setCanonnUploadEnabled(value: boolean): void {
    this.canonnUploadEnabled = value;
  }

  setEddnUploadEnabled(value: boolean): void {
    this.eddnUploadEnabled = value;
  }

  setEdexoApiUploadEnabled(value: boolean): void {
    this.edexoApiUploadEnabled = value;
  }

  /** The store keeps the choice; lookupPolicy.ts is what the look-ups read (they have no store). */
  setLookupMode(value: LookupMode): void {
    this.lookupMode = value;
    this.lookupBackupEnabled = value !== "api-only";
    setLookupMode(value);
  }

  /** The old switch (settings files and the route from before the choice of three, review 2026-12-11 §1.5). */
  setLookupBackupEnabled(value: boolean): void {
    this.setLookupMode(value ? "api-then-others" : "api-only");
  }

  setContributePromptAnsweredIn(version: string | null): void {
    this.contributePromptAnsweredIn = version;
  }

  setEdsmUploadEnabled(value: boolean): void {
    this.edsmUploadEnabled = value;
  }

  setEdsmLiveUploadEnabled(value: boolean): void {
    this.edsmLiveUploadEnabled = value;
  }

  setEdsmUploadProgress(p: import("./edsmCatchUp.js").EdsmCatchUpProgress | null): void {
    this.edsmUploadProgress = p;
  }

  recordCanonnUploadResult(ok: boolean): void {
    if (ok) this.canonnUploadSent++;
    else this.canonnUploadFailed++;
  }

  recordEddnUploadResult(ok: boolean): void {
    if (ok) this.eddnUploadSent++;
    else this.eddnUploadFailed++;
  }

  recordEdexoApiUploadResult(ok: boolean, count: number): void {
    if (ok) this.edexoApiUploadSent += count;
    else this.edexoApiUploadFailed += count;
  }

  setJournalHistoryPreset(value: JournalHistoryPreset): void {
    this.journalHistoryPreset = value;
  }

  /** Whether the index matches the maps right now. Taken before a write, so the write can patch it. */
  scanIndexIsFresh(): boolean {
    return scanIndexFns.scanIndexIsFresh(this);
  }

  /** Patch the index after writes made while it was fresh, instead of rebuilding it (gameStateScanIndex.ts). */
  patchScanIndex(
    wasFresh: boolean,
    ops: ReadonlyArray<{ kind: "live" | "sold"; rec: ExplorationScanRecord; drop?: boolean }>,
  ): void {
    scanIndexFns.patchScanIndex(this, wasFresh, ops);
  }

  /** The sold archive was read after the index was built without it: the next read rebuilds (lazySoldScans.ts). */
  dropScanIndex(): void {
    this.scanIndexMemo = null;
  }

  orbitParentKey(): string {
    return scanIndexFns.orbitParentKey(this);
  }

  /** Moon body id -> its parent planet's body id, for one system. Read-only. */
  orbitParentsInSystem(systemAddress: number): ReadonlyMap<number, number> {
    return scanIndexFns.orbitParentsInSystem(this, systemAddress);
  }

  /** Set (or clear, with null) one moon's parent, keeping the per-system index in step. */
  setOrbitParent(systemAddress: number, bodyId: number, parent: number | null): void {
    scanIndexFns.setOrbitParent(this, systemAddress, bodyId, parent);
  }

  /** This system's live (unsold) scan records. Read-only: the store owns them. */
  liveScansInSystem(systemAddress: number): readonly ExplorationScanRecord[] {
    return scanIndexFns.liveScansInSystem(this, systemAddress);
  }

  /** This system's sold-archive scan records (physics kept after a sale). */
  soldScansInSystem(systemAddress: number): readonly ExplorationScanRecord[] {
    return scanIndexFns.soldScansInSystem(this, systemAddress);
  }

  /**
   * The system's body count by its discovery scan (stars, planets, moons), sold or not; null when he never honked it.
   * The unsold honk first (the live one), else the count kept after a sale (`honkBodyCountBySystem`).
   */
  systemBodyCount(systemAddress: number): number | null {
    return this.fssDiscoveryScanBySystem.get(systemAddress)?.bodyCount ?? this.honkBodyCountBySystem.get(systemAddress) ?? null;
  }

  /** True if merged journal has at least one `Scan` row (any body) for this system. */
  hasJournalExplorationScansForSystem(systemAddress: number): boolean {
    return this.liveScansInSystem(systemAddress).length > 0;
  }

  /**
   * True when journal has at least one merged `Scan` that can populate the system map (belt-cluster rows alone do not).
   * Used to decide whether EDSM body hydration is still useful.
   */
  hasMappableJournalExplorationForSystem(systemAddress: number): boolean {
    return this.liveScansInSystem(systemAddress).some((r) => !explorationRecordIsBeltClusterLike(r));
  }

  /** The scan row to read a body's physics from: live, else the sold archive, else a looked-up system's. */
  physicsExplorationScan(key: string): ExplorationScanRecord | null {
    return scanIndexFns.physicsExplorationScan(this, key);
  }

  hasEdsmExplorationForSystem(systemAddress: number): boolean {
    return scanIndexFns.hasEdsmExplorationForSystem(this, systemAddress);
  }

  /** Commander has journal memory of this system (visited list, any body, or any exploration scan). */
  isKnownJournalSystem(systemAddress: number): boolean {
    return scanIndexFns.isKnownJournalSystem(this, systemAddress);
  }

  /** Replace EDSM-only scan rows for one system (used when journal has no `Scan` data to draw the map). */
  replaceEdsmExplorationForSystem(systemAddress: number, records: ExplorationScanRecord[]): void {
    scanIndexFns.replaceEdsmExplorationForSystem(this, systemAddress, records);
  }

  noteAchievementDone(key: string, ts: string): void {
    exobio.noteAchievementDone(this, key, ts);
  }

  /** The third sample of a variant: it counts for the region it was taken in (gameStateExobio.ts). */
  noteSampledAchievement(line: JournalLine, systemAddress: number, ts: string): void {
    exobio.noteSampledAchievement(this, line, systemAddress, ts);
  }

  setTrackedAchievement(id: string | null): void {
    prefs.setTrackedAchievement(this, id);
  }

  setSystemCardChips(raw: unknown): void {
    prefs.setSystemCardChips(this, raw);
  }

  setPhotoStamp(p: Partial<PhotoStampPrefs>): void {
    prefs.setPhotoStamp(this, p);
  }

  /** The odometer on or off; off resets the odometer only, never the saved run (gameStateFootTravel.ts). */
  setFootTravelOdometerEnabled(value: boolean): void {
    footTravel.setFootTravelOdometerEnabled(this, value);
  }

  /** Start or restart foot odometer for `data/organic_sample_session.json` (typically after a new Sample sequence). */
  beginFootTravelOdometerSession(bodyKey: string, bodyNameNorm: string | null): void {
    footTravel.beginFootTravelOdometerSession(this, bodyKey, bodyNameNorm);
  }

  /** Legacy no-op path — session persists across Embark; prefer explicit {@link wipeOrganicSampleSession}. */
  endFootTravelOdometerSession(): void {
    /* intentional: foot + organic HUD session survives boarding ship */
  }

  /** Integrate lat/lon from Status.json while tracking; a jump over 800 m between fixes is skipped. */
  applyFootTravelSample(latDeg: number, lonDeg: number, planetRadiusM: number, statusBodyName?: string | null): void {
    footTravel.applyFootTravelSample(this, latDeg, lonDeg, planetRadiusM, statusBodyName);
  }

  resetFootTravelRuntime(opts?: { clearPersistedFile?: boolean }): void {
    footTravel.resetFootTravelRuntime(this, opts);
  }

  setExoMapTierThresholds(plusMinCr: number, plusPlusMinCr: number): void {
    prefs.setExoMapTierThresholds(this, plusMinCr, plusPlusMinCr);
  }

  /** Clear journal-derived exobiology: scan progress, pending sell value, first-footfall flags. Does not re-read the journal. */
  resetExobiologyTracking(): void {
    reset.resetExobiologyTracking(this);
  }

  /**
   * Journal file rolled or full re-parse — clears commander session context. User prefs are intentionally preserved
   * (gameStateReset.ts lists them).
   */
  resetAll(): void {
    reset.resetAll(this);
  }

  /**
   * A live journal line: `apply`, then what only the present may do.
   *
   * Leaving a system closes its prediction records. The conditions at each plant live only in the
   * radar's own marks, and a body is not finished with until the commander has gone: hopping to orbit
   * and back down is one visit. Leaving — a jump, a carrier jump, a `Location` somewhere else — is the
   * moment a record can be given its ground truth and sealed. Live lines only (plan 2.4, O-19): a
   * replay walking years of history used to seal a record the commander was still working on, the
   * first time the history left that system on an older visit.
   */
  applyLive(line: JournalLine): void {
    const leaving = this.currentSystemAddress;
    this.apply(line);
    if (leaving !== null && this.currentSystemAddress !== leaving) {
      finalisePredictionsForSystem(leaving, this.surfaceSampleMarks);
    }
  }

  /** Remember a system name from the journal (for the system browser). */
  rememberVisitedSystem(starSystem: string, systemAddress: number): void {
    const n = starSystem.trim();
    if (!n) return;
    this.visitedSystems.set(systemAddress, n);
    this.visitedSystemNames = null;
  }

  setViewingSystemAddress(systemAddress: number | null): void {
    this.viewingSystemAddress = systemAddress;
  }

  /** Read `StarPos` off a journal line, when it carries one. */
  setPositionFromLine(line: JournalLine): void {
    journalApply.setPositionFromLine(this, line);
  }

  /** Commander location after FSD/carrier jump — does not delete other systems’ bodies. */
  resetSystem(starSystem: string, systemAddress: number): void {
    this.rememberVisitedSystem(starSystem, systemAddress);
    this.currentSystem = starSystem;
    this.currentSystemAddress = systemAddress;
  }

  /** True when journal shows three organic analyses for this database row on this body. */
  isOrganicAnalysisCompleteForEntry(bodyStateKey: string, entry: SpeciesEntry): boolean {
    return exobio.isOrganicAnalysisCompleteForEntry(this, bodyStateKey, entry);
  }

  bodyHasFirstFootfall(bodyStateKey: string): boolean {
    return this.firstFootfallBodies.has(bodyStateKey);
  }

  setLocation(starSystem: string, systemAddress: number): void {
    this.rememberVisitedSystem(starSystem, systemAddress);
    this.currentSystem = starSystem;
    this.currentSystemAddress = systemAddress;
  }

  /**
   * Journal `ScanBaryCentre`: the orbit of the `{ Null: BodyID }` node in `Scan.Parents`.
   *
   * **These elements describe the barycentre's own orbit around *its* parent — not the mutual orbit
   * of its children**, which is what this comment used to claim. Measured on Swoilz KI-E b4-9:
   * `ScanBaryCentre` for barycentre 7 reports a semi-major axis of 56.6 ls, and its two children,
   * planets 3 and 4, sit at 56.6 ls from the star. Their orbits *around each other* are 0.097 and
   * 0.144 ls. The number is the distance to the star, unambiguously.
   *
   * The distinction is load-bearing: `starDistanceLs` reads this field to answer how far a body is
   * from its host star when a barycentre stands between them. EDSM drops the event; Spansh keeps it
   * as a `Barycentre` body, which `spanshSystemHydration.ts` turns into this same record.
   *
   * Stored at `bodyId = barycentreSyntheticBodyId(journalNullId)` so rows never collide with real
   * body scans.
   */
  mergeBarycentreJournalLine(line: JournalLine, ts: string): void {
    explorationMerge.mergeBarycentreJournalLine(this, line, ts);
  }

  mergeExplorationScan(line: JournalLine, ts: string): void {
    explorationMerge.mergeExplorationScan(this, line, ts);
  }

  /** One journal line into the store: the event dispatch (gameStateApply.ts). */
  apply(line: JournalLine): void {
    journalApply.apply(this, line);
  }

  listBioBodies(): BodyExoState[] {
    return bodyViews.listBioBodies(this);
  }

  /** A bio body by key: the journal's, else a looked-up system's (the system map reads by key). */
  bioBodyState(key: string): BodyExoState | undefined {
    return bodyViews.bioBodyState(this, key);
  }

  /** True when the journals hold no bio bodies for this system and a Spansh lookup is showing instead. */
  isShowingRemoteSystem(systemAddress: number): boolean {
    return bodyViews.isShowingRemoteSystem(this, systemAddress);
  }

  /** Every body the store holds for a system (the procgen checks' signal counts, server/procgenChecks.ts). */
  bodiesOfSystem(systemAddress: number): BodyExoState[] {
    return bodyViews.bodiesOfSystem(this, systemAddress);
  }

  /** A system's bio bodies from the journals (the scan route, scanRouteView.ts), whichever system is in view. */
  bioBodiesInSystem(systemAddress: number): BodyExoState[] {
    return bodyViews.journalBioBodies(this, systemAddress);
  }

  /** Exo-Candidates overlay: prefer touchdown while on foot, else client-selected tab. */
  resolveExoOverlayFocusBodyKey(): string | null {
    return bodyViews.resolveExoOverlayFocusBodyKey(this);
  }

  /** Live `Status.json` fuel — returns true when main/reserve changed (for snapshot push; gameStateShip.ts). */
  applyLiveShipFuel(mainT: number | null, reserveT: number | null, cargoT?: number | null): boolean {
    return ship.applyLiveShipFuel(this, mainT, reserveT, cargoT);
  }

  /** The next-jump card's target: a jump in progress, the FSDTarget, the route's next hop, the system arrived in. */
  nextJumpTarget(): NonNullable<AppSnapshot["jumpTarget"]> | null {
    return ship.nextJumpTarget(this);
  }

  /** Live `NavRoute.json` — returns true when the plotted route changed (for snapshot push). */
  applyLiveNavRoute(waypoints: NavRouteWaypointDTO[] | null, writtenAt?: string | null): boolean {
    return ship.applyLiveNavRoute(this, waypoints, writtenAt);
  }

  /** A route is plotted in the game that NavRoute.json does not hold (the file disagrees with the last FSDTarget). */
  get navRouteUnsaved(): boolean {
    return !!this.liveNavRouteFile?.length && this.liveNavRoute === null;
  }

  /** The route as used, from the file and the last FSDTarget; true when it changed (for snapshot push). */
  refreshLiveNavRoute(): boolean {
    return ship.refreshLiveNavRoute(this);
  }

  /** Journal replay snapshot for the disk cache (gameStatePayload.ts). */
  serializeJournalMergePayload(): JournalMergeCachePayload {
    return journalPayload.serializeJournalMergePayload(this);
  }

  /**
   * Restores journal-derived state after {@link resetAll}; user prefs are unchanged. False = not this cache format or
   * not a payload: treat it as a cache miss and replay the logs (gameStatePayload.ts says why that matters).
   */
  hydrateJournalMergePayload(data: JournalMergeCachePayload): boolean {
    return journalPayload.hydrateJournalMergePayload(this, data);
  }
}
