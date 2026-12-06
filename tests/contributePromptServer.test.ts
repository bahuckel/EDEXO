/**
 * The share question's answer on the server (owner 2026-12-06): it switches on what was ticked, closes the question
 * for good whatever the answer, and both survive a restart through the settings file.
 */
import { describe, expect, it, vi } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { uploadSettingsOptions } from "../src/server/uploadSettingsOptions.js";
import { applyPersistedUserPrefs, type PersistedUserPrefs } from "../src/server/userPrefsFile.js";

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

const due = (s: GameStateStore) => !s.contributePromptAnswered && !s.eddnUploadEnabled && !s.edexoApiUploadEnabled;

describe("the share question on the server", () => {
  it("is due on a fresh install, not once either switch is on", () => {
    const { store, opts } = setup();
    expect(due(store)).toBe(true);
    opts.setEdexoApiUploadEnabled!(true);
    expect(due(store)).toBe(false);
  });

  it("Share turns on what was ticked; Not now turns on nothing; both close it", () => {
    const a = setup();
    expect(a.opts.answerContributePrompt!({ eddn: true, edexoApi: true })).toEqual({ ok: true });
    expect([a.store.eddnUploadEnabled, a.store.edexoApiUploadEnabled, a.store.contributePromptAnswered]).toEqual([true, true, true]);
    expect(a.persist).toHaveBeenCalled();
    const b = setup();
    b.opts.answerContributePrompt!({ eddn: false, edexoApi: false });
    expect([b.store.eddnUploadEnabled, b.store.edexoApiUploadEnabled, b.store.contributePromptAnswered]).toEqual([false, false, true]);
    // Switching both off later does not bring the question back.
    expect(due(b.store)).toBe(false);
  });

  it("the switch and the answer come back from the settings file", () => {
    const store = new GameStateStore();
    applyPersistedUserPrefs(store, { edexoApiUploadEnabled: true, contributePromptAnswered: true } as PersistedUserPrefs);
    expect(store.edexoApiUploadEnabled).toBe(true);
    expect(store.contributePromptAnswered).toBe(true);
  });
});
