/**
 * GameStateStore's journal handlers at a body: touchdown and liftoff, barycentres, green codex entries and Scan
 * (split out of gameStateEvents.ts, 1.4.4 §4: moves only).
 */
import type { JournalLine, PlanetScan } from "../shared/types.js";
import { normStatusBodyName } from "./organicSampleSessionFile.js";
import { bodyKey } from "../shared/bodyKey.js";
import { ensureBody } from "./gameStateHelpers.js";
import type { GameStateStore } from "./gameState.js";
import * as explorationMerge from "./gameStateExploration.js";
import { compositionFromJournal } from "../shared/journalPhysics.js";

/** `Touchdown` — one of apply()'s event handlers. */
export function onTouchdown(store: GameStateStore, line: JournalLine, ts: string): void {
  // How long the last approach took, when this is the body we dropped at.
  const tdBody = typeof line.Body === "string" ? line.Body.trim() : "";
  const tdAt = Date.parse(ts);
  if (store.scExitAt && tdBody && tdBody === store.scExitAt.body && Number.isFinite(tdAt)) {
    const minutes = (tdAt - store.scExitAt.at) / 60_000;
    // Over half an hour is a commander who went to make tea, not an approach.
    if (minutes > 0 && minutes < 30) store.landingMinutesSamples.push(minutes);
  }
  store.scExitAt = null;

  const playerControlled = line.PlayerControlled === true;
  const taxi = line.Taxi === true;
  const onPlanet = line.OnPlanet === true;
  const onStation = line.OnStation === true;
  const systemAddress = line.SystemAddress as number | undefined;
  const bodyId = line.BodyID as number | undefined;
  const bodyStr = line.Body;
  const starSystem = line.StarSystem;
  if (
    playerControlled &&
    !taxi &&
    onPlanet &&
    !onStation &&
    typeof systemAddress === "number" &&
    typeof bodyId === "number"
  ) {
    const starFromLine = typeof starSystem === "string" && starSystem.trim() ? starSystem.trim() : null;
    const star =
      starFromLine ??
      store.visitedSystems.get(systemAddress)?.trim() ??
      store.currentSystem?.trim() ??
      "";
    const nameFromJournal = typeof bodyStr === "string" && bodyStr.trim() ? bodyStr.trim() : null;
    const nm = nameFromJournal ?? `Body ${bodyId}`;
    ensureBody(store.bodies, systemAddress, bodyId, nm, star, ts);
    store.overlayTouchdownBodyKey = bodyKey(systemAddress, bodyId);
    /*
      Where the ship is parked, for the minimap. Straight off the journal line — Touchdown
      carries Latitude and Longitude — so this one needs no live Status.json read.
    */
    const tdLat = line.Latitude;
    const tdLon = line.Longitude;
    if (typeof tdLat === "number" && typeof tdLon === "number") {
      store.surfaceShipMark = {
        bodyKey: bodyKey(systemAddress, bodyId),
        // Status.json names the body and never gives its id, so the name is what a live fix
        // can be matched against.
        bodyNameNorm: normStatusBodyName(nm) ?? "",
        latDeg: tdLat,
        lonDeg: tdLon,
        label: "Your ship",
        atIso: ts,
      };
      store.persistSurfaceMarks();
    }
    store.requestUiAutoSelectBody(systemAddress, bodyId);
  }
  return;
}

/** `Liftoff` — one of apply()'s event handlers. */
export function onLiftoff(store: GameStateStore): void {
  /*
    The ship has gone, so the mark goes with it — the owner's rule: "after takeoff, the
    'position landed' for the ship gets removed, we keep only the scans." A stale ship marker
    is worse than none: it is an instruction to walk to a place nothing is parked.
  */
  store.surfaceShipMark = null;
  store.persistSurfaceMarks();
  return;
}

/** `ScanBaryCentre` — one of apply()'s event handlers. */
export function onScanBaryCentre(store: GameStateStore, line: JournalLine, ts: string): void {
  explorationMerge.mergeBarycentreJournalLine(store, line, ts);
  const starSystemBary = line.StarSystem as string | undefined;
  const addrBary = line.SystemAddress as number | undefined;
  if (typeof starSystemBary === "string" && starSystemBary.trim() && typeof addrBary === "number") {
    store.rememberVisitedSystem(starSystemBary.trim(), addrBary);
  }
  return;
}

/** `Scan` — one of apply()'s event handlers. */
/** A green codex entry and the gas giant scanned with it, whichever line comes first. */
export function applyGreenCodex(store: GameStateStore, line: JournalLine): void {
  for (const e of store.greenCodexMatcher.observe(line as Record<string, unknown>)) {
    if (e.kind === "match") store.greenCodexBodies.set(e.bodyKey, e.codexId);
    else store.greenCodexBodies.delete(e.bodyKey);
  }
}

export function onScan(store: GameStateStore, line: JournalLine, ts: string): void {
  applyGreenCodex(store, line);
  const systemAddress = line.SystemAddress as number;
  const bodyId = line.BodyID as number;
  const bodyName = line.BodyName as string;
  if (
    typeof systemAddress === "number" &&
    typeof bodyId === "number" &&
    typeof bodyName === "string" &&
    bodyName.trim()
  ) {
    explorationMerge.mergeExplorationScan(store, line, ts);
    const starSystemMerge = line.StarSystem as string | undefined;
    if (typeof starSystemMerge === "string" && starSystemMerge.trim()) {
      store.rememberVisitedSystem(starSystemMerge.trim(), systemAddress);
    }
  }

  /*
   * `WasFootfalled` and `WasMapped` are read from **every** scan that carries them, not only
   * the detailed one — and that placement is the whole bug this block exists to prevent.
   *
   * Aucoks OG-E b18-3 A 1, 2026-09-09, is the case that found it. The game wrote two scans:
   *
   *   11:55:05  AutoScan   WasMapped true   WasFootfalled true
   *   11:56:10  Detailed   WasMapped false  WasFootfalled false
   *
   * The second arrives immediately after the commander's own `SAAScanComplete` and contradicts
   * the first. With these reads sitting below a `ScanType !== "Detailed"` return, the honest
   * `true` was thrown away unseen and only the `false` was ever recorded — so a body somebody
   * else had already walked was offered as an unclaimed 5x. Footfall does not un-happen; the
   * sticky-`true` merge in observedFlag.ts is what settles the contradiction, but it can only
   * do that if it is shown both claims.
   *
   * The physics below has its own admission test, on what the line contains rather than on its
   * label — an auto scan from flying to a body carries the whole record.
   */
  if (
    typeof systemAddress === "number" &&
    typeof bodyId === "number" &&
    typeof bodyName === "string" &&
    bodyName.trim()
  ) {
    const anyScanTs = (line.timestamp as string) ?? new Date().toISOString();
    const wf = line.WasFootfalled;
    if (typeof wf === "boolean") {
      store.observeFootfall(bodyKey(systemAddress, bodyId), wf, "journal", anyScanTs);
    }
    // `Scan.WasMapped` is "had anyone mapped this at the moment of the scan". Our own DSS makes
    // later scans report true, which is why the *first-mapper* question is frozen separately at
    // SAAScanComplete — but for "has anyone mapped it", a later true is simply correct.
    const wm = (line as Record<string, unknown>).WasMapped;
    if (typeof wm === "boolean") {
      store.observeMapped(bodyKey(systemAddress, bodyId), wm, "journal", anyScanTs);
    }
  }

  /*
   * Accept any scan that actually describes the body, whatever it is labelled.
   *
   * This used to require `ScanType === "Detailed"`, on the assumption that nothing else
   * carries the physics. It is not true. Flying to a body — rather than reaching it through
   * the FSS — writes an `AutoScan` with the whole record: planet class, atmosphere, volcanism,
   * gravity, temperature, pressure, materials, composition. Reported from the field on
   * Aucoks AN-Q d6-59 BC 2, where the commander flew out, got a complete scan, and the app
   * offered no candidate species at all because of the label on it.
   *
   * Across this commander's 245 journals that gate discarded **1,223 landable bodies** whose
   * `AutoScan` carried full physics, and 142 more from `NavBeaconDetail`. So the test is what
   * the line contains, not what it is called: a planet class plus the two numbers every gate
   * needs. `Basic` scans have none of that and still fall out here, as they should.
   */
  const hasPhysics =
    typeof line.PlanetClass === "string" &&
    line.PlanetClass.trim() !== "" &&
    typeof line.SurfaceGravity === "number" &&
    typeof line.SurfaceTemperature === "number";
  if (!hasPhysics) return;

  if (
    typeof systemAddress !== "number" ||
    typeof bodyId !== "number" ||
    typeof bodyName !== "string" ||
    !bodyName.trim()
  )
    return;

  const starSystem = line.StarSystem as string;

  const wfRaw = line.WasFootfalled;

  if (store.currentSystemAddress === null || systemAddress !== store.currentSystemAddress) return;

  const scan: PlanetScan = {
    BodyName: bodyName,
    BodyID: bodyId,
    StarSystem: starSystem,
    SystemAddress: systemAddress,
    PlanetClass: line.PlanetClass as string | undefined,
    Atmosphere: line.Atmosphere as string | undefined,
    AtmosphereType: line.AtmosphereType as string | undefined,
    SurfaceGravity: line.SurfaceGravity as number | undefined,
    SurfaceTemperature: line.SurfaceTemperature as number | undefined,
    SurfacePressure: line.SurfacePressure as number | undefined,
    SemiMajorAxis: line.SemiMajorAxis as number | undefined,
    TidalLock: line.TidalLock as boolean | undefined,
    Volcanism: line.Volcanism as string | undefined,
    Landable: line.Landable as boolean | undefined,
    TerraformState: line.TerraformState as string | undefined,
    WasFootfalled: typeof wfRaw === "boolean" ? wfRaw : undefined,
    materials: line.Materials as PlanetScan["materials"],
    atmosphereComposition: line.AtmosphereComposition as PlanetScan["atmosphereComposition"],
    composition: compositionFromJournal(line.Composition) ?? undefined,
    radius: line.Radius as number | undefined,
    MassEM: line.MassEM as number | undefined,
    RotationPeriod: (line as Record<string, unknown>).RotationPeriod as number | undefined,
    AxialTilt: (line as Record<string, unknown>).AxialTilt as number | undefined,
    OrbitalPeriod: (line as Record<string, unknown>).OrbitalPeriod as number | undefined,
    Eccentricity: (line as Record<string, unknown>).Eccentricity as number | undefined,
    OrbitalInclination: (line as Record<string, unknown>).OrbitalInclination as number | undefined,
    Periapsis: (line as Record<string, unknown>).Periapsis as number | undefined,
    AscendingNode: (line as Record<string, unknown>).AscendingNode as number | undefined,
    MeanAnomaly: (line as Record<string, unknown>).MeanAnomaly as number | undefined,
  };

  const b = ensureBody(
    store.bodies,
    systemAddress,
    bodyId,
    bodyName,
    starSystem ?? store.currentSystem ?? "",
    ts,
  );
  b.scan = scan;
  if (typeof starSystem === "string" && starSystem.trim()) {
    store.rememberVisitedSystem(starSystem.trim(), systemAddress);
  }
  explorationMerge.propagateExoAmongSimilarMoons(store, bodyId, systemAddress, ts, "detailed_scan");
  return;
}
