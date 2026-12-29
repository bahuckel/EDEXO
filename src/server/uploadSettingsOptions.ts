/*
  The EDSM, Inara, Canonn, EDDN and EDEXO-API switches, the look-up choice and the share question's answer.
*/
import type { GameStateStore } from "./gameState.js";
import { edexoApiAvailable } from "./edexoApiAddress.js";
import type { HttpServerOptions } from "./httpServerTypes.js";
import type { createCommunityUploads } from "./communityUploads.js";
import {
  edsmCredentialsStatus,
  forgetEdsmCredentials,
  readEdsmCredentials,
  saveEdsmCredentials,
} from "./edsmCredentials.js";
import { forgetInaraCredentials, readInaraCredentials, saveInaraCredentials } from "./inaraCredentials.js";
import { APP_VERSION } from "./appVersion.js";
import { LOOKUP_MODES, type LookupMode } from "./lookupPolicy.js";

type UploadSettingsKeys =
  | "getEdsmCredentialsStatus"
  | "setEdsmCredentials"
  | "forgetEdsmCredentials"
  | "setEdsmAutoFetchEnabled"
  | "setEdsmUploadEnabled"
  | "startEdsmCatchUp"
  | "setEdsmLiveUploadEnabled"
  | "cancelEdsmCatchUp"
  | "setCanonnUploadEnabled"
  | "setEddnUploadEnabled"
  | "setInaraKey"
  | "forgetInaraKey"
  | "setInaraUploadEnabled"
  | "setEdexoApiUploadEnabled"
  | "setLookupMode"
  | "setEdsmLookupsEnabled"
  | "answerContributePrompt";

/**
 * Whether the share question shows: once per update, only while both sendings are off (owner 2026-12-10; EDEXO-API's
 * switch counts only once it is online). One rule for the snapshot and its tests (review 2026-12-11 B8).
 */
export function contributePromptDue(store: GameStateStore): boolean {
  return store.contributePromptAnsweredIn !== APP_VERSION && !store.eddnUploadEnabled && !(store.edexoApiUploadEnabled && edexoApiAvailable());
}

export function uploadSettingsOptions({
  store,
  persistUserPreferences,
  uploads,
}: {
  store: GameStateStore;
  persistUserPreferences: () => void;
  uploads: ReturnType<typeof createCommunityUploads>;
}): Pick<HttpServerOptions, UploadSettingsKeys> {
  return {
    getEdsmCredentialsStatus: () => edsmCredentialsStatus(),
    setEdsmCredentials: (commanderName, apiKey) => {
      const r = saveEdsmCredentials(commanderName, apiKey);
      if (r.ok) persistUserPreferences();
      return r;
    },
    forgetEdsmCredentials: () => {
      forgetEdsmCredentials();
      // No key, no consent: what needs it goes off with it, or a key stored later would start sending by itself.
      uploads.cancelEdsmRun();
      store.setEdsmAutoFetchEnabled(false);
      store.setEdsmUploadEnabled(false);
      store.setEdsmLiveUploadEnabled(false);
      persistUserPreferences();
    },
    setEdsmAutoFetchEnabled: (enabled) => {
      if (enabled && !readEdsmCredentials()) {
        return { ok: false, error: "Store your EDSM commander name and API key first." };
      }
      store.setEdsmAutoFetchEnabled(enabled);
      persistUserPreferences();
      return { ok: true };
    },
    setEdsmUploadEnabled: (enabled) => {
      if (enabled && !readEdsmCredentials()) {
        return { ok: false, error: "Store your EDSM commander name and API key first." };
      }
      store.setEdsmUploadEnabled(enabled);
      // Switching the upload off takes the live loop with it, the way deleting the key takes
      // auto-fetch down. A "keep sending" left on under a switch that says off is a lie waiting to
      // be believed the next time the upload is turned back on.
      if (!enabled) {
        store.setEdsmLiveUploadEnabled(false);
        // A run under way ends before its next batch.
        uploads.cancelEdsmRun();
      }
      persistUserPreferences();
      return { ok: true };
    },
    startEdsmCatchUp: (scope) => uploads.startEdsmRun(scope),
    setEdsmLiveUploadEnabled: (enabled) => {
      if (enabled && !store.edsmUploadEnabled) {
        return { ok: false, error: "Turn EDSM upload on first." };
      }
      store.setEdsmLiveUploadEnabled(enabled);
      persistUserPreferences();
      return { ok: true };
    },
    cancelEdsmCatchUp: uploads.cancelEdsmRun,
    setCanonnUploadEnabled: (enabled) => {
      store.setCanonnUploadEnabled(enabled);
      persistUserPreferences();
      // Asked for the first time it is switched on, not at boot: a commander who never turns this
      // on should not cost Canonn a request.
      if (enabled) void uploads.canonnUploader.loadWhitelist();
      return { ok: true };
    },
    setEddnUploadEnabled: (enabled) => {
      store.setEddnUploadEnabled(enabled);
      persistUserPreferences();
      return { ok: true };
    },
    setInaraKey: (apiKey) => {
      const r = saveInaraCredentials(apiKey, { fid: store.commanderFid, name: store.commanderName });
      if (r.ok) uploads.inaraUploader.start();
      return r;
    },
    forgetInaraKey: () => {
      forgetInaraCredentials();
      // As EDSM's: a key stored later must not start sending by itself.
      store.setInaraUploadEnabled(false);
      uploads.inaraUploader.stop();
      persistUserPreferences();
    },
    setInaraUploadEnabled: (enabled) => {
      if (enabled && !uploads.inaraUploader.status().available) return { ok: false, error: "Inara has not accepted EDEXO yet." };
      if (enabled && !readInaraCredentials()) return { ok: false, error: "Store your Inara API key first." };
      store.setInaraUploadEnabled(enabled);
      persistUserPreferences();
      if (enabled) uploads.inaraUploader.start();
      else uploads.inaraUploader.stop();
      return { ok: true };
    },
    setEdexoApiUploadEnabled: (enabled) => {
      if (enabled && !edexoApiAvailable()) return { ok: false, error: "EDEXO-API is not answering right now." };
      store.setEdexoApiUploadEnabled(enabled);
      persistUserPreferences();
      return { ok: true };
    },
    setLookupMode: (mode) => {
      if (!(LOOKUP_MODES as readonly string[]).includes(mode)) return { ok: false, error: "Unknown choice." };
      store.setLookupMode(mode as LookupMode);
      persistUserPreferences();
      return { ok: true };
    },
    setEdsmLookupsEnabled: (enabled) => {
      store.setEdsmLookupsEnabled(enabled);
      persistUserPreferences();
      return { ok: true };
    },
    answerContributePrompt: ({ eddn, edexoApi }) => {
      // Any answer, "Not now" included, closes the question until the next update (owner 2026-12-10: once an update,
      // only while EDDN and EDEXO-API sending are both off).
      if (eddn) store.setEddnUploadEnabled(true);
      if (edexoApi && edexoApiAvailable()) store.setEdexoApiUploadEnabled(true);
      store.setContributePromptAnsweredIn(APP_VERSION);
      persistUserPreferences();
      return { ok: true };
    },
  };
}
