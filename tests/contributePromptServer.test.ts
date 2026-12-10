/**
 * The share question's answer on the server (owner 2026-12-06): it switches on what was ticked, closes the question
 * for good whatever the answer, and both survive a restart through the settings file. While EDEXO-API is "coming soon"
 * (owner 2026-12-10) it cannot be switched on; EDEXO_API_URL (a local service) stands for it being online.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { uploadSettingsOptions } from "../src/server/uploadSettingsOptions.js";
import { applyPersistedUserPrefs, type PersistedUserPrefs } from "../src/server/userPrefsFile.js";
import { APP_VERSION } from "../src/server/appVersion.js";

function setup() {
  const store = new GameStateStore();
  const persist = vi.fn();
  const opts = uploadSettingsOptions({
    store,
    persistUserPreferences: persist,
    uploads: {} as never,
    hydrateGate: (() => null) as never,
  });
  return { store, persist, opts };
}

/** As snapshot.ts says it (once per update, only while both sendings are off; owner 2026-12-10). */
const due = (s: GameStateStore) => s.contributePromptAnsweredIn !== APP_VERSION && !s.eddnUploadEnabled && !s.edexoApiUploadEnabled;

afterEach(() => vi.unstubAllEnvs());
const online = () => vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");

describe("the share question on the server", () => {
  it("is due on a fresh install, not once either switch is on", () => {
    online();
    const { store, opts } = setup();
    expect(due(store)).toBe(true);
    opts.setEdexoApiUploadEnabled!(true);
    expect(due(store)).toBe(false);
  });

  it("Share turns on what was ticked; Not now turns on nothing; both close it", () => {
    online();
    const a = setup();
    expect(a.opts.answerContributePrompt!({ eddn: true, edexoApi: true })).toEqual({ ok: true });
    expect([a.store.eddnUploadEnabled, a.store.edexoApiUploadEnabled, a.store.contributePromptAnsweredIn]).toEqual([true, true, APP_VERSION]);
    expect(a.persist).toHaveBeenCalled();
    const b = setup();
    b.opts.answerContributePrompt!({ eddn: false, edexoApi: false });
    expect([b.store.eddnUploadEnabled, b.store.edexoApiUploadEnabled, b.store.contributePromptAnsweredIn]).toEqual([false, false, APP_VERSION]);
    // Not again in this version...
    expect(due(b.store)).toBe(false);
    // ...but after an update, while both are still off.
    b.store.setContributePromptAnsweredIn("1.4.5-older");
    expect(due(b.store)).toBe(true);
  });

  it("the switch and the answer come back from the settings file", () => {
    const store = new GameStateStore();
    applyPersistedUserPrefs(store, { edexoApiUploadEnabled: true, contributePromptAnsweredIn: APP_VERSION } as PersistedUserPrefs);
    expect(store.edexoApiUploadEnabled).toBe(true);
    expect(store.contributePromptAnsweredIn).toBe(APP_VERSION);
  });

  it("the older one-time flag counts as answered in an earlier version: a new one asks again", () => {
    const store = new GameStateStore();
    applyPersistedUserPrefs(store, { contributePromptAnswered: true } as PersistedUserPrefs);
    expect(store.contributePromptAnsweredIn).toBe("before 1.4.6");
    expect(due(store)).toBe(true);
  });
});

describe("while EDEXO-API is coming soon", () => {
  it("its switch does not turn on, and a Share with both ticked turns on EDDN only", () => {
    vi.stubEnv("EDEXO_API_URL", "");
    const { store, opts } = setup();
    expect(opts.setEdexoApiUploadEnabled!(true)).toEqual({ ok: false, error: "EDEXO-API is coming soon." });
    expect(store.edexoApiUploadEnabled).toBe(false);
    expect(opts.setEdexoApiUploadEnabled!(false)).toEqual({ ok: true });
    opts.answerContributePrompt!({ eddn: true, edexoApi: true });
    expect([store.eddnUploadEnabled, store.edexoApiUploadEnabled, store.contributePromptAnsweredIn]).toEqual([true, false, APP_VERSION]);
  });
});
