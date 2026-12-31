/*
  The settings switches that write the settings file after them, and the collection focus (split out of
  edexoBootstrap.ts, plan 2026-11-10 Phase 7.1).
*/
import type { GameStateStore } from "./gameState.js";
import type { HttpServerOptions } from "./httpServerTypes.js";
import { mergeCollectionFocus } from "../shared/collectionFocus.js";
import {
  clearCollectionFocusCache,
  loadCollectionFocusConfig,
  saveCollectionFocusConfig,
  type CollectionFocusConfig,
} from "./collectionFocus.js";

type PrefsKeys =
  | "setHudPrefs"
  | "getCollectionFocus"
  | "setCollectionFocus"
  | "setExoFilter"
  | "setBodySort"
  | "setIncludeExplorationScanData"
  | "setPranavAntalBonus"
  | "setSellAtFleetCarrier"
  | "setStarPredictions"
  | "setFeederEnabled"
  | "setPhotoMode"
  | "setFleetCarrierIsOwn"
  | "setPhotoStamp"
  | "setSystemCardChips"
  | "setExoMapTierThresholds";

/** A settings setter that writes the settings file after it (audit 2026-10-22: ten copies of the pair). */
export function persistedWith(persistUserPreferences: () => void) {
  return <A extends unknown[]>(fn: (...a: A) => void) =>
    (...a: A): void => {
      fn(...a);
      persistUserPreferences();
    };
}

export function prefsOptions({
  store,
  persistUserPreferences,
  push,
  onStarPredictions,
}: {
  store: GameStateStore;
  persistUserPreferences: () => void;
  push: () => void;
  /** The mode changed: the procgen checks start or stop their journal pass (server/procgenChecks.ts). */
  onStarPredictions?: () => void;
}): Pick<HttpServerOptions, PrefsKeys> {
  const persisted = persistedWith(persistUserPreferences);
  return {
    setHudPrefs: persisted((raw) => store.setHudPrefs(raw)),
    getCollectionFocus: () => loadCollectionFocusConfig(),
    /*
      Clamped on the way in and the stored config handed straight back, so a figure the server
      refused shows up in the panel as the figure that will actually be used.

      The cache is cleared because the marker is memoised for a few seconds and a threshold the
      commander has just moved should take effect on the next body, not when a timer says so.
    */
    setCollectionFocus: (raw) => {
      const next = mergeCollectionFocus(
        loadCollectionFocusConfig(),
        (raw ?? {}) as Partial<CollectionFocusConfig>,
      );
      saveCollectionFocusConfig(next);
      clearCollectionFocusCache();
      push();
      return next;
    },
    setExoFilter: (raw) => {
      store.setExoFilter(raw);
      persistUserPreferences();
      return store.exoFilter;
    },
    setBodySort: (raw) => {
      const changed = store.setBodySort(raw);
      if (changed) persistUserPreferences();
      return changed;
    },
    setIncludeExplorationScanData: persisted((v) => store.setIncludeExplorationScanDataInDataValue(v)),
    setPranavAntalBonus: persisted((v) => store.setPranavAntalBonus(v)),
    setSellAtFleetCarrier: persisted((v) => store.setSellAtFleetCarrier(v)),
    setStarPredictions: persisted((v) => {
      store.setStarPredictions(v);
      onStarPredictions?.();
    }),
    setFeederEnabled: persisted((v) => store.setFeederEnabled(v)),
    setPhotoMode: persisted((v) => store.setPhotoMode(v)),
    setFleetCarrierIsOwn: persisted((v) => store.setFleetCarrierIsOwn(v)),
    setPhotoStamp: persisted((p) => store.setPhotoStamp(p)),
    setSystemCardChips: persisted((raw) => store.setSystemCardChips(raw)),
    setExoMapTierThresholds: persisted((plus, pp) => store.setExoMapTierThresholds(plus, pp)),
  };
}
