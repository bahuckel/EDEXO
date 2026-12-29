/**
 * The commander's settings file: what is written, what is read back and how (the same clamps as the
 * setters). Split out of edexoBootstrap.ts (code review D, 2026-09-28).
 */
import { readFileSync } from "node:fs";
import type { GameStateStore } from "./gameState.js";
import type { PhotoStampPrefs } from "../shared/types.js";
import { parseJournalHistoryPreset } from "../shared/journalHistoryPreset.js";
import { parseStarPredictionMode } from "../shared/starPredictions.js";
import { readEdsmCredentials } from "./edsmCredentials.js";
import { readInaraCredentials } from "./inaraCredentials.js";
import { writeFileAtomic } from "./atomicWrite.js";

export function persistUserPreferences(store: GameStateStore, file: string): void {
  try {
    writeFileAtomic(
      file,
      `${JSON.stringify(
        {
          exoFilter: store.exoFilter,
          includeExplorationScanDataInDataValue: store.includeExplorationScanDataInDataValue,
          pranavAntalBonus: store.pranavAntalBonus,
          sellAtFleetCarrier: store.sellAtFleetCarrier,
          starPredictions: store.starPredictions,
          feederEnabled: store.feederEnabled,
          photoMode: store.photoMode,
          fleetCarrierIsOwn: store.fleetCarrierIsOwn,
          exoMapTierPlusMinCr: store.exoMapTierPlusMinCr,
          exoMapTierPlusPlusMinCr: store.exoMapTierPlusPlusMinCr,
          journalHistoryPreset: store.journalHistoryPreset,
          // The toggle only. The EDSM key lives in its own file (edsmCredentials.ts) precisely so
          // it never lands in a settings JSON that gets pasted into bug reports.
          edsmAutoFetchEnabled: store.edsmAutoFetchEnabled,
          canonnUploadEnabled: store.canonnUploadEnabled,
          eddnUploadEnabled: store.eddnUploadEnabled,
          inaraUploadEnabled: store.inaraUploadEnabled,
          edexoApiUploadEnabled: store.edexoApiUploadEnabled,
          lookupBackupEnabled: store.lookupBackupEnabled,
          lookupMode: store.lookupMode,
          edsmLookupsEnabled: store.edsmLookupsEnabled,
          contributePromptAnsweredIn: store.contributePromptAnsweredIn,
          edsmUploadEnabled: store.edsmUploadEnabled,
          edsmLiveUploadEnabled: store.edsmLiveUploadEnabled,
          statusPollMs: store.statusPollMs,
          journalPollMs: store.journalPollMs,
          minimapRadiusM: store.minimapRadiusM,
          hudPrefs: store.hudPrefs,
          photoStamp: store.photoStamp,
          systemCardChips: store.systemCardChips,
          trackedAchievementId: store.trackedAchievementId,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
  } catch {
    /* optional */
  }
}

export type PersistedUserPrefs = {
  /** The exobiology filter. The Bacterium switch before it (`includeBacteriumInSearch`) is not read: everyone starts with everything shown (owner, 2026-12-23). */
  exoFilter?: unknown;
  includeExplorationScanDataInDataValue?: boolean;
  pranavAntalBonus?: boolean;
  sellAtFleetCarrier?: boolean;
  starPredictions?: string;
  feederEnabled?: boolean;
  photoMode?: boolean;
  fleetCarrierIsOwn?: boolean;
  exoMapTierPlusMinCr?: number;
  exoMapTierPlusPlusMinCr?: number;
  journalHistoryPreset?: string;
  edsmAutoFetchEnabled?: boolean;
  canonnUploadEnabled?: boolean;
  eddnUploadEnabled?: boolean;
  inaraUploadEnabled?: boolean;
  edexoApiUploadEnabled?: boolean;
  lookupBackupEnabled?: boolean;
  /** Options' choice of three (2026-12-11); a file with only `lookupBackupEnabled` is read through that. */
  lookupMode?: string;
  /** Missing in a file from when Spansh and EDSM were one switch. */
  edsmLookupsEnabled?: boolean;
  /** The version the share question was answered in (2026-12-10); `contributePromptAnswered` is the older flag. */
  contributePromptAnsweredIn?: string | null;
  contributePromptAnswered?: boolean;
  edsmUploadEnabled?: boolean;
  edsmLiveUploadEnabled?: boolean;
  statusPollMs?: number;
  journalPollMs?: number;
  minimapRadiusM?: number;
  hudPrefs?: unknown;
  photoStamp?: Partial<PhotoStampPrefs>;
  systemCardChips?: unknown;
  trackedAchievementId?: string | null;
};

export function applyPersistedUserPrefs(store: GameStateStore, j: PersistedUserPrefs): void {
  if (j.hudPrefs && typeof j.hudPrefs === "object") store.setHudPrefs(j.hudPrefs);
  if (j.photoStamp && typeof j.photoStamp === "object") store.setPhotoStamp(j.photoStamp);
  if (j.systemCardChips && typeof j.systemCardChips === "object") store.setSystemCardChips(j.systemCardChips);
  if (typeof j.trackedAchievementId === "string") store.setTrackedAchievement(j.trackedAchievementId);
  if (typeof j.statusPollMs === "number" || typeof j.journalPollMs === "number") {
    // Read back through the same clamp that wrote them: a hand-edited settings file is the case
    // this exists for, and a 5 ms status poll would read the same file two hundred times a second.
    store.setPollRates(j.statusPollMs ?? store.statusPollMs, j.journalPollMs ?? store.journalPollMs);
  }
  if (typeof j.minimapRadiusM === "number") store.setMinimapRadiusM(j.minimapRadiusM);
  if (j.exoFilter && typeof j.exoFilter === "object") store.setExoFilter(j.exoFilter);
  if (typeof j.includeExplorationScanDataInDataValue === "boolean") {
    store.setIncludeExplorationScanDataInDataValue(j.includeExplorationScanDataInDataValue);
  }
  if (typeof j.pranavAntalBonus === "boolean") store.setPranavAntalBonus(j.pranavAntalBonus);
  if (typeof j.sellAtFleetCarrier === "boolean") store.setSellAtFleetCarrier(j.sellAtFleetCarrier);
  const starPredictions = parseStarPredictionMode(j.starPredictions);
  if (starPredictions) store.setStarPredictions(starPredictions);
  if (typeof j.feederEnabled === "boolean") store.setFeederEnabled(j.feederEnabled);
  if (typeof j.photoMode === "boolean") store.setPhotoMode(j.photoMode);
  if (typeof j.fleetCarrierIsOwn === "boolean") store.setFleetCarrierIsOwn(j.fleetCarrierIsOwn);
  if (typeof j.exoMapTierPlusMinCr === "number" && typeof j.exoMapTierPlusPlusMinCr === "number") {
    store.setExoMapTierThresholds(j.exoMapTierPlusMinCr, j.exoMapTierPlusPlusMinCr);
  }
  // dssSlack* keys from older preference files are ignored: the mechanism they tuned is gone.
  if (typeof j.journalHistoryPreset === "string") {
    store.setJournalHistoryPreset(parseJournalHistoryPreset(j.journalHistoryPreset));
  }
  // Restored only alongside a stored key: a settings file carried to a machine without one must
  // not switch outbound traffic back on by itself.
  if (j.edsmAutoFetchEnabled === true && readEdsmCredentials()) {
    store.setEdsmAutoFetchEnabled(true);
  }
  // Restored as written. There is no second factor to check the way the EDSM key is checked —
  // the switch is the whole consent — so a settings file that says on means the commander said on.
  if (j.canonnUploadEnabled === true) store.setCanonnUploadEnabled(true);
  if (j.eddnUploadEnabled === true) store.setEddnUploadEnabled(true);
  if (j.edexoApiUploadEnabled === true) store.setEdexoApiUploadEnabled(true);
  // Only with its key, like EDSM's.
  if (j.inaraUploadEnabled === true && readInaraCredentials()) store.setInaraUploadEnabled(true);
  // On by default (owner 2026-12-10): only an explicit false turns the backup off.
  if (j.lookupMode === "api-then-others" || j.lookupMode === "api-only" || j.lookupMode === "others-only") store.setLookupMode(j.lookupMode);
  else if (j.lookupBackupEnabled === false) store.setLookupBackupEnabled(false);
  if (typeof j.edsmLookupsEnabled === "boolean") store.setEdsmLookupsEnabled(j.edsmLookupsEnabled);
  // From when one switch stood for Spansh and EDSM: off there is off for EDSM too.
  else if (store.lookupMode === "api-only") store.setEdsmLookupsEnabled(false);
  if (typeof j.contributePromptAnsweredIn === "string") store.setContributePromptAnsweredIn(j.contributePromptAnsweredIn);
  // The flag from before it was asked once per update: answered in an earlier version, so a new one asks again.
  else if (j.contributePromptAnswered === true) store.setContributePromptAnsweredIn("before 1.4.6");
  // As the look-up on jump above: only beside a stored key.
  if (j.edsmUploadEnabled === true && readEdsmCredentials()) store.setEdsmUploadEnabled(true);
  // Only meaningful with the upload on; a settings file saying otherwise is a file that was edited.
  if (j.edsmLiveUploadEnabled === true && store.edsmUploadEnabled) store.setEdsmLiveUploadEnabled(true);
}

export function tryReadUserPrefs(file: string): PersistedUserPrefs | null {
  try {
    const raw = readFileSync(file, "utf8");
    return JSON.parse(raw) as PersistedUserPrefs;
  } catch {
    return null;
  }
}
