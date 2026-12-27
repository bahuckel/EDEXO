/*
  The radar's surface marks and the screen's body focus: the targeted body's tab, the one-shot auto-select and the tab
  the client has open (gameState.ts), as functions over the store (1.4.4 class refactor: moved out of GameStateStore
  unchanged; the class keeps one-line methods that call these).
*/
import { loadSurfaceMarks, scheduleSaveSurfaceMarks, MAX_SURFACE_MARKS } from "./surfaceMarksFile.js";
import type { StatusDestination } from "./footTravelStatus.js";
import { parseBoxel } from "../shared/boxel.js";
import { bodyKey, systemAddressOfBodyKey } from "../shared/bodyKey.js";
import type { GameStateStore } from "./gameState.js";

/**
 * Record a sampled plant's position, and remember it across restarts.
 *
 * Marks from other bodies are **kept**, not cleared. The owner's rule: leaving for supercruise
 * drops them from the map "until I go down on that planet again", which is a question of what
 * matches the body underfoot, not of what is worth keeping. Walk back on and they are there.
 *
 * Written to disk on every new mark because the thing being protected is a position that cannot
 * be recovered from anything — no journal line carries it. The file is a few kB.
 */
export function addSurfaceSampleMark(
  s: GameStateStore,
  bodyKeyStr: string,
  bodyNameNorm: string,
  latDeg: number,
  lonDeg: number,
  label: string,
  atIso: string,
  /** `Status.json` conditions at the plant; absent when the game was not reporting them. */
  conditions?: { temperatureK: number | null; gravityG: number | null; elevationM: number | null },
): void {
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;
  // The same plant twice (Analyse after Log); another species logged without moving is its own mark (2026-11-05).
  const dup = s.surfaceSampleMarks.some(
    (m) => m.bodyKey === bodyKeyStr && m.label === label && Math.abs(m.latDeg - latDeg) < 1e-5 && Math.abs(m.lonDeg - lonDeg) < 1e-5,
  );
  if (dup) return;
  const tK = conditions?.temperatureK;
  const gG = conditions?.gravityG;
  const eM = conditions?.elevationM;
  s.surfaceSampleMarks.push({
    bodyKey: bodyKeyStr,
    bodyNameNorm,
    latDeg,
    lonDeg,
    label,
    atIso,
    ...(typeof tK === "number" && Number.isFinite(tK) ? { temperatureK: tK } : {}),
    ...(typeof gG === "number" && Number.isFinite(gG) ? { gravityG: gG } : {}),
    ...(typeof eM === "number" && Number.isFinite(eM) ? { elevationM: eM } : {}),
  });
  // Oldest first: the rock underfoot is the one visited most recently.
  while (s.surfaceSampleMarks.length > MAX_SURFACE_MARKS) s.surfaceSampleMarks.shift();
  s.persistSurfaceMarks();
}

/** Load the radar's memory at boot, so a restart on a planet is not a blank map. */
export function loadSurfaceMarksFromDisk(s: GameStateStore): void {
  const f = loadSurfaceMarks();
  s.surfaceSampleMarks = f.samples;
  s.surfaceCodexMarks = f.codex ?? [];
  s.surfaceSrvMark = f.srv ?? null;
  // The ship also arrives from the journal replay; whichever is newer wins, and Touchdown always
  // overwrites this afterwards, so a stale file cannot outlive a real landing.
  if (!s.surfaceShipMark) s.surfaceShipMark = f.ship;
}

export function persistSurfaceMarks(s: GameStateStore): void {
  scheduleSaveSurfaceMarks({
    formatVersion: 1,
    samples: s.surfaceSampleMarks,
    ship: s.surfaceShipMark,
    codex: s.surfaceCodexMarks,
    srv: s.surfaceSrvMark,
  });
}

/** A system picked as destination in the galaxy map names the system itself; it exists. Only Status.json says it. */
export function knowDestination(s: GameStateStore): void {
  const dest = s.statusDestination;
  if (!dest?.systemAddress || parseBoxel(dest.name)?.index == null || s.targetedSystems.has(dest.systemAddress)) return;
  s.targetedSystems.set(dest.systemAddress, { name: dest.name, starClass: "" });
  s.boxelsRevision++;
}

/**
 * Take a fresh `Status.json` `Destination`, and follow a newly targeted body to its Body tab.
 *
 * Owner, 2026-09-24: when he targets a body the app has a tab for, switch to it — once. The switch
 * rides the existing one-shot (`requestUiAutoSelectBody` → `uiAutoSelectBodyKey`, consumed by the
 * broadcast, applied by the client only when the key changes), so it fires on a change of target
 * and never again for the same one: he can click any other tab without being pulled back. Same
 * system and tabbed bodies only, which that method already enforces. Returns whether the
 * destination changed, for the caller's push.
 */
export function applyStatusDestination(s: GameStateStore, dest: StatusDestination | null): boolean {
  const prev = s.statusDestination;
  const changed =
    (dest == null) !== (prev == null) ||
    (dest != null &&
      prev != null &&
      (dest.systemAddress !== prev.systemAddress ||
        dest.bodyId !== prev.bodyId ||
        dest.name !== prev.name));
  if (!changed) return false;
  s.statusDestination = dest;
  knowDestination(s);
  s.targetLeads = dest != null && dest.bodyId > 0 && !!dest.name;
  if (dest) {
    s.requestUiAutoSelectBody(dest.systemAddress, dest.bodyId, true);
    // At once, not after the app's round trip: the HUD's list and its pill change together.
    const bk = bodyKey(dest.systemAddress, dest.bodyId);
    if (s.pendingUiAutoSelectBodyKey === bk) s.uiSelectedBodyKey = bk;
  }
  return true;
}

/**
 * Queue a one-shot tab focus when the body is already in the focused system's bio list. `byHand`: he asked for that
 * body; without it (a landing, a finished DSS) the app leaves a body his filter hides where it is.
 */
export function requestUiAutoSelectBody(s: GameStateStore, systemAddress: number, bodyId: number, byHand = false): void {
  const focus = s.viewingSystemAddress ?? s.currentSystemAddress;
  if (focus === null || focus !== systemAddress) return;
  const bk = bodyKey(systemAddress, bodyId);
  if (!s.bodies.has(bk)) return;
  s.pendingUiAutoSelectByHand = byHand || (s.pendingUiAutoSelectBodyKey === bk && s.pendingUiAutoSelectByHand);
  s.pendingUiAutoSelectBodyKey = bk;
}

/**
 * Returns whether the value changed, so callers can skip a pointless snapshot broadcast. `auto`: the app opened that tab
 * by itself (a fresh page, the first body the FSS found), so a target set in the game goes on leading the HUD.
 */
export function setUiSelectedBodyKeyFromClient(s: GameStateStore, key: string | null, auto = false): boolean {
  if (key !== null) {
    const focus = s.viewingSystemAddress ?? s.currentSystemAddress;
    if (focus === null || systemAddressOfBodyKey(key) !== focus) return false;
    if (!s.bodies.has(key)) return false;
  }
  const dest = s.statusDestination;
  // Another body than the target: his choice from here on, also when the app had that tab open already.
  const tookOver = !auto && key !== null && s.targetLeads && !(dest && key === bodyKey(dest.systemAddress, dest.bodyId));
  if (tookOver) s.targetLeads = false;
  if (s.uiSelectedBodyKey === key) return tookOver;
  s.uiSelectedBodyKey = key;
  return true;
}

/** The app's tab order for the HUD's body line; true when it changed. */
export function setUiBodyOrder(s: GameStateStore, raw: unknown): boolean {
  if (!Array.isArray(raw)) return false;
  const keys = raw.filter((k): k is string => typeof k === "string" && k.length > 0 && k.length <= 60).slice(0, 300);
  if (keys.length === s.uiBodyOrder.length && keys.every((k, i) => k === s.uiBodyOrder[i])) return false;
  s.uiBodyOrder = keys;
  return true;
}
