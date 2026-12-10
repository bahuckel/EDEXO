/**
 * The share question's answer on the server (owner 2026-12-06): it switches on what was ticked, closes the question
 * for good whatever the answer, and both survive a restart through the settings file. While EDEXO-API is "coming soon"
 * (owner 2026-12-10) it cannot be switched on; EDEXO_API_URL (a local service) stands for it being online.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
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

describe("while EDEXO-API is coming soon", () => {
  it("its switch does not turn on, and a Share with both ticked turns on EDDN only", () => {
    vi.stubEnv("EDEXO_API_URL", "");
    const { store, opts } = setup();
    expect(opts.setEdexoApiUploadEnabled!(true)).toEqual({ ok: false, error: "EDEXO-API is coming soon." });
    expect(store.edexoApiUploadEnabled).toBe(false);
    expect(opts.setEdexoApiUploadEnabled!(false)).toEqual({ ok: true });
    opts.answerContributePrompt!({ eddn: true, edexoApi: true });
    expect([store.eddnUploadEnabled, store.edexoApiUploadEnabled, store.contributePromptAnswered]).toEqual([true, false, true]);
  });
});
