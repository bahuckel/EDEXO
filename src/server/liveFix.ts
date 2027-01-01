/**
 * A Status.json read, applied (null: off the surface): the nose's pitch from the flight
 * path, and the radar's fix. Status.json has no pitch; scanLocate.ts estimates it from the climb over the ground
 * covered, for composition scans placed ahead of the ship and the screen marker (owner, 2026-11-04).
 */
import { parseStatusJsonFootFix, type FootTravelFix } from "./footTravelStatus.js";
import type { GameStateStore } from "./gameState.js";
import { normStatusBodyName } from "./organicSampleSessionFile.js";
import { noteExactFix } from "./hudPlace.js";
import { regroupCodexMarks } from "./surfaceMarksFile.js";
import { FlightPathPitch } from "../shared/scanLocate.js";

const pitchByStore = new WeakMap<GameStateStore, FlightPathPitch>();

/**
 * The pitch read off the game's HUD, each a launcher option: through EDEXO's DLL (hudRead.ts), or from a capture of the
 * screen by the screen marker's page (aim/, shared/hudPitchReader.ts). Better than the flight-path estimate while fresh.
 */
interface HudPitch {
  pitchDeg: number;
  rollDeg: number;
  headingDeg: number | null;
  atMs: number;
}
type HudPitchRead = { pitchDeg: number; rollDeg: number; headingDeg?: number | null };
const hudPitchByStore = { dll: new WeakMap<GameStateStore, HudPitch>(), screen: new WeakMap<GameStateStore, HudPitch>() };
/** A HUD reading this old no longer stands for the nose. */
export const HUD_PITCH_FRESH_MS = 3500;

/** A reading from the HUD, or null: it could not be read. */
export function setHudPitch(store: GameStateStore, r: HudPitchRead | null, nowMs = Date.now(), from: "dll" | "screen" = "screen"): void {
  if (r) hudPitchByStore[from].set(store, { pitchDeg: r.pitchDeg, rollDeg: r.rollDeg, headingDeg: r.headingDeg ?? null, atMs: nowMs });
  else hudPitchByStore[from].delete(store);
}

const fresh = (r: HudPitch | undefined, nowMs: number) => (r && nowMs - r.atMs <= HUD_PITCH_FRESH_MS ? r : null);

/** The HUD's reading while fresh, the DLL's first. */
export const freshHudPitch = (store: GameStateStore, nowMs = Date.now()): HudPitch | null =>
  fresh(hudPitchByStore.dll.get(store), nowMs) ?? screenHudPitch(store, nowMs);

/** The screen capture's own while fresh, to compare the two. */
export const screenHudPitch = (store: GameStateStore, nowMs = Date.now()): HudPitch | null => fresh(hudPitchByStore.screen.get(store), nowMs);

export function applyLiveFix(store: GameStateStore, fix: FootTravelFix | null, nowMs = Date.now()): void {
  let pitch = pitchByStore.get(store);
  if (!pitch) pitchByStore.set(store, (pitch = new FlightPathPitch()));
  if (fix) {
    const path = pitch.push(fix, nowMs);
    // The HUD's own number when the reader has a fresh one (not on foot: no ship's HUD), else the flight path.
    const hud = fix.altitudeM != null ? freshHudPitch(store, nowMs) : null;
    fix.pitchDeg = hud ? hud.pitchDeg : path;
    fix.rollDeg = hud ? hud.rollDeg : null;
    fix.pitchFromHud = !!hud;
    regroupOnThisBody(store, fix);
  } else pitch.reset();
  store.exoOrganicLastFix = fix;
  noteExactFix(store, fix, nowMs);
}

/**
 * The fix for a journal line, read from Status.json as the line lands, with the nose's pitch the live reads estimated
 * (a fresh read has none: every composition scan of 2026-11-04 was saved without one).
 */
export function journalLineFix(store: GameStateStore, statusText: string | null | undefined): FootTravelFix | null {
  const fix = statusText ? parseStatusJsonFootFix(statusText) : null;
  const live = fix && fix.altitudeM != null ? store.exoOrganicLastFix : null;
  if (fix) {
    fix.pitchDeg = live?.pitchDeg ?? null;
    fix.pitchFromHud = !!live?.pitchFromHud;
    fix.rollDeg = live?.rollDeg ?? null;
  }
  return fix;
}

/**
 * Composition-scan marks of this body written before the radius was kept on them (the first build of 2026-11-04 put
 * two plants' scans in one mark): grouped into plants now that Status.json gives the planet's radius. Once per mark.
 */
function regroupOnThisBody(store: GameStateStore, fix: FootTravelFix): void {
  const list = store.surfaceCodexMarks;
  const here = normStatusBodyName(fix.bodyName);
  if (!list?.length || !here || !(fix.planetRadiusM > 0)) return;
  const old = list.filter((m) => !m.radiusM && (m.scans?.length ?? 0) > 1 && m.bodyNameNorm === here);
  if (!old.length) return;
  store.surfaceCodexMarks = regroupCodexMarks(list.map((m) => (old.includes(m) ? { ...m, radiusM: fix.planetRadiusM } : m)));
  store.persistSurfaceMarks?.();
}
