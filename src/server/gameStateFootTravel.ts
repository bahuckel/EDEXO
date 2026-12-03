/*
  The foot odometer of a sample run (gameState.ts), as functions over the store (1.4.4 class refactor: moved out of
  GameStateStore unchanged; the class keeps one-line methods that call these).
*/
import { normOrganicToken } from "./organicTracking.js";
import { getProjectRoot } from "./paths.js";
import { greatCircleDistanceMeters } from "./footTravelStatus.js";
import { clearPersistedOrganicSampleSession, normStatusBodyName } from "./organicSampleSessionFile.js";
import type { GameStateStore } from "./gameState.js";

/** The odometer back to zero, not tracking, no previous fix. */
function clearOdometer(s: GameStateStore): void {
  s.footTravelOdometerTracking = false;
  s.footTravelDistanceMeters = 0;
  s.footTravelPrevLat = null;
  s.footTravelPrevLon = null;
  s.footTravelLastPlanetRadiusM = null;
}

export function setFootTravelOdometerEnabled(s: GameStateStore, value: boolean): void {
  s.footTravelOdometerEnabled = value;
  /*
    Off resets the odometer and nothing else. It used to reset the foot session and delete the
    saved sample run, and the settings file applies this at every start: with the odometer off
    (his setting) a restart mid-run deleted the plant positions just before they were read back,
    and the HUD lost the first sample's distance (owner, 2026-10-02).
  */
  if (!value) clearOdometer(s);
}

/** Start or restart foot odometer for `data/organic_sample_session.json` (typically after a new Sample sequence). */
export function beginFootTravelOdometerSession(s: GameStateStore, bodyKey: string, bodyNameNorm: string | null): void {
  if (!s.footTravelOdometerEnabled) return;
  clearOdometer(s);
  s.footTravelOdometerTracking = true;
  s.footSessionBodyKey = bodyKey;
  s.footSessionBodyNameNorm = bodyNameNorm && bodyNameNorm.trim() ? normOrganicToken(bodyNameNorm) : null;
}

/**
 * Integrate lat/lon from Status.json while tracking.
 * Skips bogus jumps: >800 m between two fixes is a speed glitch, not a walk. Elite writes a new
 * position about every 3 s (see `edexoBootstrap`'s note), so a real one moves tens of metres.
 */
export function applyFootTravelSample(
  s: GameStateStore,
  latDeg: number,
  lonDeg: number,
  planetRadiusM: number,
  statusBodyName?: string | null,
): void {
  if (!s.footTravelOdometerEnabled || !s.footTravelOdometerTracking) return;
  if (!(planetRadiusM > 0 && Number.isFinite(planetRadiusM))) return;
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;
  if (s.footSessionBodyNameNorm) {
    const st = normStatusBodyName(statusBodyName ?? null);
    if (!st || st !== s.footSessionBodyNameNorm) return;
  }

  const rLast = s.footTravelLastPlanetRadiusM;
  if (rLast != null && rLast > 0 && Math.abs(planetRadiusM - rLast) / Math.max(rLast, planetRadiusM) > 0.02) {
    s.footTravelPrevLat = null;
    s.footTravelPrevLon = null;
  }
  s.footTravelLastPlanetRadiusM = planetRadiusM;

  const plat = s.footTravelPrevLat;
  const plon = s.footTravelPrevLon;
  if (plat != null && plon != null) {
    const d = greatCircleDistanceMeters(plat, plon, latDeg, lonDeg, planetRadiusM);
    if (d > 0 && d <= 800) {
      s.footTravelDistanceMeters += d;
    }
  }
  s.footTravelPrevLat = latDeg;
  s.footTravelPrevLon = lonDeg;
}

export function resetFootTravelRuntime(s: GameStateStore, opts?: { clearPersistedFile?: boolean }): void {
  clearOdometer(s);
  s.footSessionBodyKey = null;
  s.footSessionBodyNameNorm = null;
  if (opts?.clearPersistedFile) {
    clearPersistedOrganicSampleSession(getProjectRoot());
  }
}
