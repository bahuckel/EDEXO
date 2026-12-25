/**
 * GameStateStore's journal handlers for what the scanners report: codex entries and geology, notable stellar
 * phenomena, the FSS discovery scan and all-bodies, FSS and DSS signals (split out of gameStateEvents.ts, 1.4.4 §4:
 * moves only).
 */
import type { JournalLine, OrganicGenusLock } from "../shared/types.js";
import { isK10CodexName } from "../shared/greenGasGiant.js";
import { isNspCodexName } from "../shared/nspOutlook.js";
import { regionJoinKey } from "../shared/regionMap.js";
import {
  codexEntryKey,
  codexOrganicLockFromLine,
  codexRegionKeysFromLine,
  codexMapKeyFromLine,
  codexSpeciesFromLine,
} from "../shared/codexLog.js";
import { GEOLOGY_KEY, isLegacyPlantKey } from "../shared/achievements.js";
import { bodyKey } from "../shared/bodyKey.js";
import {
  asGenuses,
  asSignals,
  biologicalCount,
  ensureBody,
  geologicalCount,
  mergeGenusHints,
  mergeScannerSignalHints,
} from "./gameStateHelpers.js";
import type { GameStateStore } from "./gameState.js";
import * as explorationMerge from "./gameStateExploration.js";
import { applyGreenCodex } from "./gameStateEventsSurface.js";
import { findRecentJournalBodyName } from "./gameStateEventsTravel.js";

/** `CodexEntry` — one of apply()'s event handlers. */
export function onCodexEntry(store: GameStateStore, line: JournalLine, ts: string): void {
  const species = codexSpeciesFromLine(line as Parameters<typeof codexSpeciesFromLine>[0]);
  if (species) store.codexLoggedSpecies.add(species);
  for (const k of codexRegionKeysFromLine(line as Parameters<typeof codexRegionKeysFromLine>[0])) {
    store.codexRegionLogged.add(k);
  }
  const mapKey = codexMapKeyFromLine(line as Parameters<typeof codexMapKeyFromLine>[0]);
  if (mapKey) store.codexMapLogged.add(mapKey);
  // Green gas giants: the codex names the body; a K10 anomaly names the system (shared/greenGasGiant.ts).
  if (typeof line.SystemAddress === "number" && Number.isFinite(line.SystemAddress)) {
    const name = typeof line.Name === "string" ? line.Name : "";
    applyGreenCodex(store, line);
    if (isK10CodexName(name)) store.k10Systems.add(line.SystemAddress);
    // A phenomenon named by the codex (same families as the EDAstro NSP list).
    if (isNspCodexName(name)) {
      const label = (typeof line.Name_Localised === "string" && line.Name_Localised.trim()) || "Notable stellar phenomenon";
      noteNsp(store, line.SystemAddress, label);
    }
  }
  {
    const rk = typeof line.Region_Localised === "string" ? regionJoinKey(line.Region_Localised) : "";
    if (rk && typeof line.SystemAddress === "number") store.codexRegionBySystem.set(line.SystemAddress, rk);
    // A legacy plant is never sampled three times: its codex line is what counts.
    const entry = codexEntryKey(typeof line.Name === "string" ? line.Name : "");
    if (rk && entry && isLegacyPlantKey(entry)) store.noteAchievementDone(`${rk}|${entry}`, ts);
  }
  const sightingRegion = typeof line.Region_Localised === "string" ? regionJoinKey(line.Region_Localised) : "";
  if (species && sightingRegion && typeof line.SystemAddress === "number") {
    const k = `${species}|${sightingRegion}|${line.SystemAddress}`;
    const prev = store.codexSightings.get(k);
    if (!prev || ts < prev) store.codexSightings.set(k, ts);
  }

  /*
    The composition scanner confirms a species on a body without a landing, and the owner asked
    for it: some plants grow where a ship will not go down. The line names both halves —
    `Name_Localised` is "Fonticulua Fluctus - Amethyst" and `BodyID`/`SystemAddress` say where —
    so it resolves to the same lock a `ScanOrganic` would build, carrying `source: "codex"` so
    the panel can say which it was.

    `SubCategory` has to be read, not just `Category`: the category is "Biological and
    Geological" and a fumarole would otherwise confirm a plant.
  */
  noteGeologyCodex(store, line, ts);
  const lock = codexOrganicLockFromLine(line as Parameters<typeof codexOrganicLockFromLine>[0]);
  const codexBodyId = line.BodyID as number | undefined;
  if (!lock || typeof codexBodyId !== "number" || !Number.isFinite(codexBodyId)) return;
  const codexSystem = line.SystemAddress as number | undefined;
  if (typeof codexSystem !== "number" || !Number.isFinite(codexSystem)) return;

  const codexStarSystem =
    (typeof line.System === "string" ? line.System.trim() : "") ||
    store.visitedSystems.get(codexSystem) ||
    store.currentSystem ||
    "";
  const codexBody = ensureBody(
    store.bodies,
    codexSystem,
    codexBodyId,
    store.explorationScans.get(bodyKey(codexSystem, codexBodyId))?.bodyName ??
      findRecentJournalBodyName(store, codexSystem, codexBodyId) ??
      `Body ${codexBodyId}`,
    codexStarSystem,
    ts,
  );
  // A comp scan fires more than once for the same plant, and a foot scan of the same species
  // says strictly more. Either way one row per species on this body is enough.
  // A lock copied from a sibling moon is only a hint, and gives way to this body's own scan.
  const sameSpecies = (l: OrganicGenusLock) =>
    l.speciesLocalised.trim().toLowerCase() === lock.speciesLocalised.trim().toLowerCase();
  const codexLock: OrganicGenusLock = { ...lock, at: ts };
  const siblingIdx = codexBody.organicGenusLocks.findIndex((l) => sameSpecies(l) && l.fromSibling);
  const existing = codexBody.organicGenusLocks.find((l) => sameSpecies(l) && !l.fromSibling);
  if (siblingIdx >= 0) codexBody.organicGenusLocks[siblingIdx] = codexLock;
  else if (!existing) codexBody.organicGenusLocks.push(codexLock);
  // Scanned again with the ship: still a comp scan, but the most recent thing scanned.
  else if (existing.source === "codex") existing.at = ts;
  store.organicLocksRevision += 1;
  if (lock.variantLocalised && !codexBody.confirmedVariants.includes(lock.variantLocalised)) {
    codexBody.confirmedVariants.push(lock.variantLocalised);
    store.confirmedVariantsRevision += 1;
  }
  return;
}

/**
 * A surface geology codex line (fumarole, gas vent, geyser, lava spout) with the body it names: the
 * Volcanism field marks that entry "Scanned" on this body (owner, 2026-10-05).
 */
export function noteGeologyCodex(store: GameStateStore, line: JournalLine, ts: string): void {
  const entry = codexEntryKey(typeof line.Name === "string" ? line.Name : "");
  const bodyId = line.BodyID;
  const sys = line.SystemAddress;
  if (!entry || !GEOLOGY_KEY.test(entry) || typeof bodyId !== "number" || typeof sys !== "number") return;
  const b = ensureBody(
    store.bodies,
    sys,
    bodyId,
    store.explorationScans.get(bodyKey(sys, bodyId))?.bodyName ??
      findRecentJournalBodyName(store, sys, bodyId) ??
      `Body ${bodyId}`,
    (typeof line.System === "string" ? line.System.trim() : "") || store.visitedSystems.get(sys) || store.currentSystem || "",
    ts,
  );
  if (!(b.geologyLogged ?? []).includes(entry)) b.geologyLogged = [...(b.geologyLogged ?? []), entry];
}

/** A phenomenon in a system: a name, or "" for the FSS signal before it is named. */
export function noteNsp(store: GameStateStore, systemAddress: number, name: string): void {
  const list = store.nspSeen.get(systemAddress) ?? [];
  if (name && !list.includes(name)) list.push(name);
  if (!name && !list.length) list.push("");
  // A named one replaces the placeholder.
  store.nspSeen.set(systemAddress, list.length > 1 ? list.filter(Boolean) : list);
}

/** `FSSSignalDiscovered` of a notable stellar phenomenon (`$Fixed_Event_Life_…`). */
export function onFssSignalNsp(store: GameStateStore, line: JournalLine): void {
  const addr = line.SystemAddress;
  const name = typeof line.SignalName === "string" ? line.SignalName : "";
  if (typeof addr !== "number" || !Number.isFinite(addr) || !/^\$fixed_event_life_/i.test(name)) return;
  noteNsp(store, addr, "");
}

/** `FSSDiscoveryScan` — one of apply()'s event handlers. */
export function onFSSDiscoveryScan(store: GameStateStore, line: JournalLine): void {
  const addr = line.SystemAddress as number;
  const sysRaw = line.SystemName as string | undefined;
  const bodyCountRaw = line.BodyCount as number | undefined;
  const progressRaw = line.Progress as number | undefined;
  if (typeof addr !== "number" || typeof bodyCountRaw !== "number" || !Number.isFinite(bodyCountRaw))
    return;
  const bodyCount = Math.max(0, Math.floor(bodyCountRaw));
  if (bodyCount <= 0) return;
  let progress = typeof progressRaw === "number" && Number.isFinite(progressRaw) ? progressRaw : 0;
  progress = Math.max(0, Math.min(1, progress));
  const sysTrim = typeof sysRaw === "string" && sysRaw.trim() ? sysRaw.trim() : "";
  const non = line.NonBodyCount;
  store.fssDiscoveryScanBySystem.set(addr, {
    systemName: sysTrim,
    bodyCount,
    progress,
    ...(typeof non === "number" && Number.isFinite(non) && non >= 0 ? { nonBodies: Math.floor(non) } : {}),
  });
  store.honkBodyCountBySystem.set(addr, bodyCount);
  if (sysTrim) store.rememberVisitedSystem(sysTrim, addr);
  return;
}

/** `FSSAllBodiesFound` — one of apply()'s event handlers. */
export function onFSSAllBodiesFound(store: GameStateStore, line: JournalLine): void {
  const addr = line.SystemAddress as number;
  const sysNm = line.SystemName as string | undefined;
  const sysStar = line.StarSystem as string | undefined;
  const sysRaw = (typeof sysNm === "string" && sysNm.trim() ? sysNm : sysStar) as string | undefined;
  const cntRaw = (line as Record<string, unknown>).Count;
  if (typeof addr === "number") {
    store.fssAllBodiesCompleteSystems.add(addr);
    if (typeof cntRaw === "number" && Number.isFinite(cntRaw)) {
      const n = Math.max(0, Math.floor(cntRaw));
      if (n > 0) {
        store.fssAllBodiesFoundCountBySystem.set(addr, n);
        // Kept after a sale like a honk's count: a system finished without a honk has only this one.
        store.honkBodyCountBySystem.set(addr, n);
      }
    }
    if (sysRaw?.trim()) store.rememberVisitedSystem(sysRaw.trim(), addr);
  }
  return;
}

/** `FSSBodySignals` — one of apply()'s event handlers. */
export function onFSSBodySignals(store: GameStateStore, line: JournalLine, ts: string): void {
  const systemAddress = line.SystemAddress as number;
  const bodyId = line.BodyID as number;
  if (typeof systemAddress !== "number" || typeof bodyId !== "number") return;

  const bk = bodyKey(systemAddress, bodyId);
  store.fssBodySignalsBodyKeys.add(bk);

  const inCurrent = store.currentSystemAddress !== null && systemAddress === store.currentSystemAddress;
  if (!inCurrent) return;

  const bodyNameRaw = line.BodyName as string | undefined;
  const bodyName = bodyNameRaw?.trim() ? bodyNameRaw.trim() : `Body ${bodyId}`;
  const hints = asGenuses((line as Record<string, unknown>).Genuses);
  const sigArr = asSignals(line.Signals);
  const n = biologicalCount(sigArr);
  if (n === null && !hints && sigArr.length === 0) return;

  const b = ensureBody(store.bodies, systemAddress, bodyId, bodyName, store.currentSystem ?? "", ts);
  if (n !== null) {
    b.biologicalSignals = n;
    b.ownSignalCount = true;
  }
  const geo = geologicalCount(sigArr);
  if (geo !== null) b.geologicalSignals = geo;
  if (hints) b.genusHints = mergeGenusHints(b.genusHints, hints);
  const mergedHints = mergeScannerSignalHints(b.signalHints ?? null, line.Signals);
  if (mergedHints) b.signalHints = mergedHints;
  explorationMerge.propagateExoAmongSimilarMoons(store, bodyId, systemAddress, ts, "fss_signals");
  return;
}

/** `SAASignalsFound` — one of apply()'s event handlers. */
export function onSAASignalsFound(store: GameStateStore, line: JournalLine, ts: string): void {
  const systemAddress = line.SystemAddress as number;
  const bodyId = line.BodyID as number;
  const bodyName = line.BodyName as string;
  if (
    store.currentSystemAddress === null ||
    systemAddress !== store.currentSystemAddress ||
    typeof bodyId !== "number" ||
    !bodyName
  )
    return;

  const hints = asGenuses(line.Genuses);
  const sigArr = asSignals(line.Signals);
  const n = biologicalCount(sigArr);
  if (n === null && !hints && sigArr.length === 0) return;

  const b = ensureBody(store.bodies, systemAddress, bodyId, bodyName, store.currentSystem ?? "", ts);
  if (n !== null) {
    b.biologicalSignals = n;
    b.ownSignalCount = true;
  }
  const geo = geologicalCount(sigArr);
  if (geo !== null) b.geologicalSignals = geo;
  if (hints) b.genusHints = hints;
  const mergedHints = mergeScannerSignalHints(b.signalHints ?? null, line.Signals);
  if (mergedHints) b.signalHints = mergedHints;
  explorationMerge.propagateExoAmongSimilarMoons(store, bodyId, systemAddress, ts, "saas_signals");
  return;
}

/** `SAAScanComplete` — one of apply()'s event handlers. */
export function onSAAScanComplete(store: GameStateStore, line: JournalLine, ts: string): void {
  const systemAddress = line.SystemAddress as number;
  const bodyId = line.BodyID as number;
  if (typeof systemAddress !== "number" || typeof bodyId !== "number") return;

  const bk = bodyKey(systemAddress, bodyId);
  store.dssMappedBodyKeys.add(bk);
  // Our own DSS: the body is mapped from this moment on, whoever got there first.
  store.observeMapped(bk, true, "journal", (line.timestamp as string) ?? new Date().toISOString());
  // Its system may be sold already: the record is in the archive then.
  const recForMapper = store.explorationScans.get(bk) ?? store.soldExplorationScans.getIfHeld(bk);
  store.dssFirstMapperEligibleByBodyKey.set(bk, recForMapper ? recForMapper.wasMapped !== true : false);
  const probes = line.ProbesUsed as number | undefined;
  const effTarget = line.EfficiencyTarget as number | undefined;
  const efficient =
    typeof probes === "number" &&
    typeof effTarget === "number" &&
    effTarget > 0 &&
    probes > 0 &&
    probes <= effTarget;
  store.dssMappingEfficientByBodyKey.set(bk, efficient);

  const inCurrent = store.currentSystemAddress !== null && systemAddress === store.currentSystemAddress;
  if (inCurrent) {
    const bodyNameRaw = line.BodyName as string | undefined;
    const bodyName = bodyNameRaw?.trim() ? bodyNameRaw.trim() : `Body ${bodyId}`;
    const b = ensureBody(store.bodies, systemAddress, bodyId, bodyName, store.currentSystem ?? "", ts);
    b.dssComplete = true;
    explorationMerge.propagateExoAmongSimilarMoons(store, bodyId, systemAddress, ts, "dss_complete");
  }
  store.requestUiAutoSelectBody(systemAddress, bodyId);
  return;
}
