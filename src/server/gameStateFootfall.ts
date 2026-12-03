/*
  Footfall and mapping observations, and the signs of life that decide whether a system has a first footfall at all
  (gameState.ts), as functions over the store (1.4.4 class refactor: moved out of GameStateStore unchanged; the class
  keeps one-line methods that call these).
*/
import type { JournalLine, SystemKind } from "../shared/types.js";
import { commanderFirstDiscoveredBody, isDeveloperPopulatedSystem } from "./developerPopulatedSystems.js";
import { UNOBSERVED, mergeObservation, type ObservationSource } from "../shared/observedFlag.js";
import { systemAddressOfBodyKey } from "../shared/bodyKey.js";
import { signsOfLife } from "./gameStateHelpers.js";
import type { GameStateStore } from "./gameState.js";

/**
 * Has the commander already been to this system, by name?
 *
 * `visitedSystems` is keyed by address, which the NavRoute does not carry for the hops ahead — it
 * has names and star classes only. The first-footfall lookup needs the name form so it can settle
 * "not first" from the journals rather than asking EDSM about a system he has already flown to.
 */
export function hasVisitedSystemNamed(s: GameStateStore, systemName: string): boolean {
  const want = systemName.trim().toLowerCase();
  if (!want) return false;
  if (s.visitedSystemNames === null) {
    s.visitedSystemNames = new Set([...s.visitedSystems.values()].map((n) => n.toLowerCase()));
  }
  return s.visitedSystemNames.has(want);
}

/**
 * Record a footfall observation. The merge rules live in `observedFlag.ts`, not here — this is
 * the only place the app folds one in, which is what makes a journal re-scan idempotent.
 */
export function observeFootfall(
  s: GameStateStore,
  bk: string,
  value: boolean,
  source: ObservationSource,
  seenAt: string,
): void {
  // A populated or colonising system has no unwalked ground: whatever the scan says, no bonus.
  if (value === false && s.noFirstFootfallInSystem(systemAddressOfBodyKey(bk))) {
    value = true;
    source = "populated";
  }
  const merged = mergeObservation(s.bodyFootfallFlag.get(bk) ?? UNOBSERVED, { value, source, seenAt });
  s.bodyFootfallFlag.set(bk, merged);
  if (merged.value !== null) s.bodyDetailedFootfallState.set(bk, merged.value);
}

/** Record a mapping observation. Same rules, same reason. */
export function observeMapped(
  s: GameStateStore,
  bk: string,
  value: boolean,
  source: ObservationSource,
  seenAt: string,
): void {
  s.bodyMappedFlag.set(
    bk,
    mergeObservation(s.bodyMappedFlag.get(bk) ?? UNOBSERVED, { value, source, seenAt }),
  );
}

export function systemKind(s: GameStateStore, systemAddress: number): SystemKind | null {
  const life = s.systemLife.get(systemAddress);
  if (life === "populated") return isDeveloperPopulatedSystem(systemAddress) ? "bubble" : "colony";
  if (life === "claimed") return "colonising";
  if (life === "facility") return "facility";
  // The file is the last resort: nothing in the journal showed life.
  if (isDeveloperPopulatedSystem(systemAddress)) return "bubble";
  return s.visitedSystems.has(systemAddress) ? "empty" : null;
}

/**
 * Did this commander discover this system? The arrival star's `WasDiscovered`, except in a system
 * Frontier populated, where it is never true — see {@link commanderFirstDiscoveredBody}.
 * Null when the arrival star has not been scanned.
 */
export function commanderDiscoveredSystem(s: GameStateStore, systemAddress: number): boolean | null {
  const wd = s.mainStarWasDiscoveredBySystem.get(systemAddress);
  if (typeof wd !== "boolean") return null;
  return commanderFirstDiscoveredBody(systemAddress, wd);
}

/**
 * No first-footfall bonus anywhere in this system — unless this commander discovered it.
 *
 * "Discovered it" goes through {@link commanderDiscoveredSystem}, not the raw star flag: Barnard's
 * Star, Alpha Centauri, Ross 775 and Procyon have arrival stars that say `WasDiscovered: false`, and
 * that alone used to skip every check below and bring the ×5 back in the Bubble.
 */
export function noFirstFootfallInSystem(s: GameStateStore, systemAddress: number): boolean {
  if (s.commanderDiscoveredSystem(systemAddress) === true) return false;
  const k = s.systemKind(systemAddress);
  return k !== null && k !== "empty";
}

/** Read the signs of life off an arrival line; mark every known body walked if the system has any. */
export function notePopulation(s: GameStateStore, line: JournalLine, ts: string): void {
  const e = line as Record<string, unknown>;
  const addr = e.SystemAddress;
  if (typeof addr !== "number") return;
  const life = signsOfLife(e);
  if (life === undefined) return; // the line does not say (an old or partial event)
  const before = s.noFirstFootfallInSystem(addr);
  if (life) s.systemLife.set(addr, life);
  else s.systemLife.delete(addr);
  if (before || !s.noFirstFootfallInSystem(addr)) return;
  const prefix = `${addr}:`;
  for (const bk of [...s.bodyFootfallFlag.keys()]) {
    if (bk.startsWith(prefix)) s.observeFootfall(bk, false, "journal", ts);
  }
  for (const bk of [...s.firstFootfallBodies]) {
    if (bk.startsWith(prefix)) s.firstFootfallBodies.delete(bk);
  }
}
