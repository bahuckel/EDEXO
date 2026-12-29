/*
  The EDSM, Inara, Canonn, EDDN and EDEXO-API switches, the look-up choice and the share question's answer.
*/
import type { GameStateStore } from "./gameState.js";
import { edexoApiAvailable } from "./edexoApiAddress.js";
import type { HttpServerOptions } from "./httpServerTypes.js";
import type { createCommunityUploads } from "./communityUploads.js";
import { edsmCredentialsStatus, edsmSwitches, forgetEdsmCredentials, saveEdsmCredentials, setEdsmSwitches } from "./edsmCredentials.js";
import { forgetInaraCredentials, saveInaraCredentials, setInaraSend } from "./inaraCredentials.js";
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
    setEdsmCredentials: (commanderName, apiKey) => saveEdsmCredentials(commanderName, apiKey),
    forgetEdsmCredentials: () => {
      forgetEdsmCredentials();
      uploads.cancelEdsmRun();
    },
    setEdsmAutoFetchEnabled: (enabled) => setEdsmSwitches({ autoFetch: enabled }),
    setEdsmUploadEnabled: (enabled) => {
      // A run under way ends before its next batch, also when the switch cannot be written.
      if (!enabled) uploads.cancelEdsmRun();
      return setEdsmSwitches({ upload: enabled });
    },
    startEdsmCatchUp: (scope) => uploads.startEdsmRun(scope),
    setEdsmLiveUploadEnabled: (enabled) => {
      if (enabled && !edsmSwitches().upload) {
        return { ok: false, error: "Turn EDSM upload on first." };
      }
      return setEdsmSwitches({ live: enabled });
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
      // The switch goes with it: a key stored later must not start sending by itself.
      forgetInaraCredentials();
      uploads.inaraUploader.stop();
    },
    setInaraUploadEnabled: (enabled) => {
      if (enabled && !uploads.inaraUploader.status().available) return { ok: false, error: "Inara has not accepted EDEXO yet." };
      if (!enabled) uploads.inaraUploader.stop();
      const r = setInaraSend(enabled);
      if (r.ok && enabled) uploads.inaraUploader.start();
      return r;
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
