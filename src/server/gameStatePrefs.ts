/*
  The user's settings that are clamped or cleaned on the way in (gameState.ts), as functions over the store (1.4.4
  class refactor: moved out of GameStateStore unchanged; the class keeps one-line methods that call these, and the
  plain switches stay on the class).
*/
import type { HudPrefsDTO, PhotoStampPrefs } from "../shared/types.js";
import { sanitizeSystemCardChips } from "../shared/systemCardChips.js";
import { clampJournalPollMs, clampStatusPollMs } from "../shared/pollRates.js";
import { clampRadarRadiusM } from "../shared/radarRadius.js";
import { sanitizeHudPrefs } from "../shared/hudPrefsSanitize.js";
import type { GameStateStore } from "./gameState.js";

/** Set the radar radius, clamped. Returns whether it moved, so a no-op writes no file. */
export function setMinimapRadiusM(s: GameStateStore, raw: unknown): boolean {
  const next = clampRadarRadiusM(raw);
  const changed = next !== s.minimapRadiusM;
  s.minimapRadiusM = next;
  return changed;
}

/**
 * Set both poll intervals, clamped. Returns whether either actually moved, so the caller only
 * re-arms timers and rewrites the preferences file when something changed — the launcher sends
 * this on every keystroke-settled change and a no-op should cost nothing.
 */
export function setPollRates(s: GameStateStore, statusRaw: unknown, journalRaw: unknown): boolean {
  const st = clampStatusPollMs(statusRaw);
  const j = clampJournalPollMs(journalRaw);
  const changed = st !== s.statusPollMs || j !== s.journalPollMs;
  s.statusPollMs = st;
  s.journalPollMs = j;
  return changed;
}

/** Keep only the known keys, with sane bounds; anything else a client sends is dropped (hudPrefsSanitize.ts). */
export function setHudPrefs(s: GameStateStore, raw: unknown): HudPrefsDTO | null {
  s.hudPrefs = sanitizeHudPrefs(raw);
  return s.hudPrefs;
}

export function setTrackedAchievement(s: GameStateStore, id: string | null): void {
  s.trackedAchievementId = id && id.trim() ? id.trim().slice(0, 200) : null;
}

export function setPhotoStamp(s: GameStateStore, p: Partial<PhotoStampPrefs>): void {
  const next = { ...s.photoStamp };
  for (const k of ["commander", "system", "timestamp"] as const) {
    if (typeof p[k] === "boolean") next[k] = p[k]!;
  }
  s.photoStamp = next;
}

/** The System card's chips (plan-1.4.6 §91): whatever arrives, made a whole order. */
export function setSystemCardChips(s: GameStateStore, raw: unknown): void {
  s.systemCardChips = sanitizeSystemCardChips(raw);
}

export function setExoMapTierThresholds(s: GameStateStore, plusMinCr: number, plusPlusMinCr: number): void {
  const lo = 1_000_000;
  const hi = 20_000_000;
  let p = Math.round(plusMinCr);
  let pp = Math.round(plusPlusMinCr);
  if (!Number.isFinite(p) || !Number.isFinite(pp)) return;
  p = Math.max(lo, Math.min(hi, p));
  pp = Math.max(lo, Math.min(hi, pp));
  if (pp <= p) {
    pp = p + 1;
    if (pp > hi) {
      p = hi - 1;
      pp = hi;
    }
  }
  s.exoMapTierPlusMinCr = p;
  s.exoMapTierPlusPlusMinCr = pp;
}
