/**
 * GameStateStore's journal handlers on foot: ScanOrganic, embark and disembark, being aboard, death (split out of
 * gameStateEvents.ts, 1.4.4 §4: moves only).
 */
import type { JournalLine, OrganicGenusLock } from "../shared/types.js";
import {
  displayLabelFromOrganicLine,
  nextOrganicProgressCount,
  speciesKeyFromOrganicJournal,
} from "./organicTracking.js";
import { getProjectRoot } from "./paths.js";
import {
  journalLineCarriesPlanetMetrics,
  planetScanFromExplorationRecord,
  recordFootScanned,
} from "./footScannedCatalog.js";
import { wipeOrganicSampleSession } from "./organicSampleSessionFile.js";
import { bodyKey } from "../shared/bodyKey.js";
import { ensureBody, upsertFootOrganicLock } from "./gameStateHelpers.js";
import type { GameStateStore } from "./gameState.js";
import { endUnfinishedRuns } from "./gameStateExobio.js";
import * as explorationSales from "./gameStateSales.js";
import * as explorationMerge from "./gameStateExploration.js";
import { findRecentJournalBodyName, findRecentJournalStarSystem } from "./gameStateEventsTravel.js";

/** `ScanOrganic` — one of apply()'s event handlers. */
export function onScanOrganic(store: GameStateStore, written: JournalLine, ts: string): void {
  const line = store.ownBodyForAnalyse(written);
  const systemAddress = line.SystemAddress as number;
  const bodyId = line.Body as number;
  const variant = (line.Variant_Localised as string | undefined)?.trim() ?? "";
  const genusLoc = (line.Genus_Localised as string | undefined)?.trim() ?? "";
  const genusSym = (line.Genus as string | undefined)?.trim() ?? "";
  const speciesLoc = (line.Species_Localised as string | undefined)?.trim() ?? "";
  const speciesSym = (line.Species as string | undefined)?.trim() ?? "";
  if (typeof bodyId !== "number" || typeof systemAddress !== "number" || (!variant && !speciesLoc))
    return;

  const bk = bodyKey(systemAddress, bodyId);
  if (store.exoOrganicTracker && store.exoOrganicTracker.bodyKey !== bk) {
    wipeOrganicSampleSession(store, getProjectRoot());
  }
  if (!store.exoOrganicTracker && store.footSessionBodyKey && store.footSessionBodyKey !== bk) {
    wipeOrganicSampleSession(store, getProjectRoot());
  }

  const lock: OrganicGenusLock = {
    genusLocalised: genusLoc,
    genusSymbol: genusSym,
    speciesLocalised: speciesLoc,
    speciesSymbol: speciesSym,
    variantLocalised: variant,
  };

  const speciesKey = speciesKeyFromOrganicJournal(line);
  const fullKey = `${bk}::${speciesKey}`;

  /**
   * The sampling run: first sample of a species on a body to the analyse that completes it.
   *
   * Keyed per species per body, because a commander taking two genera on one landing runs two
   * of these and they interleave.
   */
  const runScanType = typeof line.ScanType === "string" ? line.ScanType : "";
  const organicAt = Date.parse(ts);
  if (Number.isFinite(organicAt)) {
    if (runScanType === "Log" || runScanType === "Sample") {
      // As the live tracker counts: another plant ends the run in progress, a second Log within a run changes nothing,
      // and one after both samples begins the next run.
      endUnfinishedRuns(store, fullKey);
      const anew = runScanType === "Log" && store.organicAnalyseByKey.get(fullKey)?.count === 2;
      if (anew) store.organicAnalyseByKey.delete(fullKey);
      if (anew || !store.organicRunStartedAt.has(fullKey)) store.organicRunStartedAt.set(fullKey, organicAt);
    } else if (runScanType === "Analyse") {
      const startedAt = store.organicRunStartedAt.get(fullKey);
      if (startedAt != null) {
        const minutes = (organicAt - startedAt) / 60_000;
        if (minutes > 0 && minutes < 90) store.samplingMinutesSamples.push(minutes);
        store.organicRunDone = { key: fullKey, startedAt, endedAt: organicAt };
      }
      store.organicRunStartedAt.delete(fullKey);
    }
  }

  if (journalLineCarriesPlanetMetrics(line)) {
    const lineBodyName =
      typeof line.BodyName === "string" && line.BodyName.trim()
        ? line.BodyName.trim()
        : (findRecentJournalBodyName(store, systemAddress, bodyId) ??
          store.explorationScans.get(bk)?.bodyName ??
          `Body ${bodyId}`);
    explorationMerge.mergeExplorationScan(store, { ...line, BodyID: bodyId, BodyName: lineBodyName } as JournalLine, ts);
  }

  const prevProg = store.organicAnalyseByKey.get(fullKey) ?? { count: 0, label: "" };

  const nextCountRaw = nextOrganicProgressCount(prevProg.count, line);
  if (nextCountRaw !== null) {
    const label = displayLabelFromOrganicLine(line);
    const nextCount = Math.max(prevProg.count, nextCountRaw);
    const nextLabel = label || prevProg.label;
    store.organicAnalyseByKey.set(fullKey, { count: nextCount, label: nextLabel });
    if (nextCount >= 3 && prevProg.count < 3) store.noteSampledAchievement(line, systemAddress, ts);
    if (nextCount >= 3 && !store.pendingOrganicSales.some((p) => p.fullKey === fullKey)) {
      store.pendingOrganicSales.push({
        fullKey,
        bodyKey: bk,
        speciesKey,
        label: nextLabel,
      });
    }
  }

  const scanType = (line.ScanType as string | undefined)?.trim();
  /*
   * `Log` counts, and used to be dropped.
   *
   * All three ScanOrganic types name the species — every one of this commander's 1,166 lines
   * carries `Species_Localised` — so all three are first-hand proof the species was on that
   * body. Only `Analyse` and `Sample` were recorded, which silently lost every species that
   * was logged and then left alone: 85 of 352 observations, because skipping a low-value plant
   * after logging it is a normal way to play, not an incomplete action.
   */
  const isOrganicConfirmation = scanType === "Analyse" || scanType === "Sample" || scanType === "Log";
  if (isOrganicConfirmation && (genusLoc || genusSym)) {
    const rec = store.explorationScans.get(bk);
    const exo = store.bodies.get(bk);
    const baseScan = exo?.scan ?? (rec ? planetScanFromExplorationRecord(rec) : null);
    if (baseScan?.PlanetClass?.trim()) {
      const fromPriorJournal = findRecentJournalBodyName(store, systemAddress, bodyId);
      const lineBodyName =
        typeof line.BodyName === "string" && line.BodyName.trim() ? line.BodyName.trim() : "";
      const bodyName = fromPriorJournal || lineBodyName || rec?.bodyName || `Body ${bodyId}`;
      const starSystem =
        (line.StarSystem as string | undefined)?.trim() ||
        findRecentJournalStarSystem(store, systemAddress) ||
        rec?.starSystem ||
        store.visitedSystems.get(systemAddress) ||
        "";
      try {
        recordFootScanned(getProjectRoot(), {
          systemAddress,
          bodyId,
          bodyName,
          starSystem,
          scan: baseScan,
          lock,
          ts,
          confirmationSource:
            scanType === "Analyse" ? "analyse" : scanType === "Sample" ? "sample" : "log",
        });
      } catch {
        /* non-fatal: catalog file may be read-only */
      }
    }
  }

  const nameHint =
    (line.BodyName as string) ||
    store.explorationScans.get(bk)?.bodyName ||
    findRecentJournalBodyName(store, systemAddress, bodyId) ||
    `Body ${bodyId}`;
  const recForStar = store.explorationScans.get(bk);
  const starSystem =
    (line.StarSystem as string | undefined)?.trim() ||
    findRecentJournalStarSystem(store, systemAddress) ||
    recForStar?.starSystem ||
    store.visitedSystems.get(systemAddress) ||
    store.currentSystem ||
    "";

  const b = ensureBody(store.bodies, systemAddress, bodyId, nameHint, starSystem, ts);

  if (genusLoc || genusSym) {
    upsertFootOrganicLock(b.organicGenusLocks, lock, scanType ?? "", ts);
    store.organicLocksRevision += 1;
  }

  if (variant && !b.confirmedVariants.includes(variant)) {
    b.confirmedVariants.push(variant);
    store.confirmedVariantsRevision += 1;
  }
  explorationMerge.propagateExoAmongSimilarMoons(store, bodyId, systemAddress, ts, "organic");
  return;
}

/** `Disembark` / `Disembarked` — one of apply()'s event handlers. */
export function onDisembarkEtc(store: GameStateStore, line: JournalLine): void {
  const onPlanet = line.OnPlanet === true;
  const onStation = line.OnStation === true;
  const bodyId = line.BodyID as number | undefined;
  const systemAddress = line.SystemAddress as number | undefined;
  if (onPlanet && !onStation && typeof bodyId === "number" && typeof systemAddress === "number") {
    const bk = bodyKey(systemAddress, bodyId);
    const detailedSaidUnfootfalled = store.bodyDetailedFootfallState.get(bk) === false;
    /**
     * Kept for a field the journal does not currently write.
     *
     * Audited 2026-09-08 against 244 journals: `Disembark` carries `Body`, `BodyID`, `ID`,
     * `MarketID`, `Multicrew`, `OnPlanet`, `OnStation`, `SRV`, `StarSystem`, `StationName`,
     * `StationType`, `SystemAddress`, `Taxi`, `event` and `timestamp` — and nothing resembling
     * a first-footfall flag, in any casing, across 1,029 events. This half has never fired.
     *
     * Left in place rather than deleted because it costs nothing and would start working if
     * Frontier ever adds the field. Documented because two other reads of never-written fields
     * turned out to be real bugs — `WasDiscovered` on `FSDJump` and the missing `Log` scan type
     * — and the next reader needs to know this one is *known* dead rather than assumed live.
     *
     * The line above carries the feature on its own, and correctly: of 253 planet bodies this
     * commander has disembarked on, 87 had a scan saying not-footfalled, which is exactly the
     * 87 in `firstFootfallBodies`. Of the remainder, 158 were landed on before `WasFootfalled`
     * existed in the journal at all (first seen 2025-09-29), so they are unknowable rather than
     * missed.
     */
    const journalFirstFootfall = line.firstfootfall === true || line.FirstFootfall === true;
    if (detailedSaidUnfootfalled || journalFirstFootfall) {
      store.firstFootfallBodies.add(bk);
    }
    // Read the eligibility above *before* recording this: standing on the body makes it
    // footfalled from now on, and folding that in first would erase the `false` this
    // commander's own ×5 bonus depends on.
    store.observeFootfall(bk, true, "journal", (line.timestamp as string) ?? new Date().toISOString());
  }
  return;
}

/**
 * Where the commander is, for {@link onDied}: the SRV (or the Nomad), on foot, the ship, or another's (a taxi, multicrew). Read on
 * every line, before apply()'s early returns.
 */
export function noteAboard(store: GameStateStore, event: string, line: JournalLine): void {
  const l = line as Record<string, unknown>;
  if (event === "LaunchSRV" || event === "LaunchVessel") {
    if (l.PlayerControlled !== false) store.aboard = "srv";
  } else if (event === "DockSRV" || event === "SRVDestroyed") store.aboard = "ship";
  else if (event === "Disembark") store.aboard = "foot";
  else if (event === "Embark") store.aboard = l.SRV === true ? "srv" : l.Taxi === true || l.Multicrew === true ? "other" : "ship";
  else if (event === "Location")
    store.aboard = l.OnFoot === true ? "foot" : l.InSRV === true ? "srv" : l.Taxi === true || l.Multicrew === true ? "other" : "ship";
}

/** `Died` — one of apply()'s event handlers. */
export function onDied(store: GameStateStore): void {
  /*
    Unsold cartographic data is kept in the ship and lost only with it: a death in the SRV or on foot keeps it (owner,
    2026-11-11; review 2026-11-10 A13). The physics stays in the archive either way, and the bodies are not marked
    sold: scanning them again earns the data back. Exobiology is lost in every death (below).
  */
  const shipLost = store.aboard === "ship" || store.aboard === null;
  store.aboard = null;
  if (shipLost)
    explorationSales.clearExplorationDataForSystems(store, new Set([...store.explorationScans.values()].map((r) => r.systemAddress)), false);
  store.organicAnalyseByKey.clear();
  // The finished plants nobody was paid for are to be sampled again: seen on their bodies, no longer analysed.
  for (const p of store.pendingOrganicSales) {
    const label = p.label.toLowerCase();
    for (const lock of store.bodies.edit(p.bodyKey)?.organicGenusLocks ?? []) {
      const species = lock.speciesLocalised.trim().toLowerCase();
      if (!lock.analysed || !species || !label.includes(species)) continue;
      delete lock.analysed;
      delete lock.samples;
      store.organicLocksRevision += 1;
    }
  }
  // A run begun before the death is over: the next plant of that species there is a new one, timed from its own start.
  store.organicRunStartedAt.clear();
  store.pendingOrganicSales = [];
  store.exoOrganicLastFix = null;
  wipeOrganicSampleSession(store, getProjectRoot());
  return;
}
