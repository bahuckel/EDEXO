/**
 * Forgetting the EDSM key takes everything with it that needs one: a key stored later must not start sending by itself.
 * And with EDSM's Receive box empty a jump is still looked up, at EDEXO-API.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const dump = vi.hoisted(() => vi.fn(async () => null));
vi.mock("../src/server/edexoApiRemoteSystem.js", async (orig) => ({ ...(await orig<typeof import("../src/server/edexoApiRemoteSystem.js")>()), edexoApiSystemDump: dump }));
let key: { commanderName: string; apiKey: string } | null = null;
vi.mock("../src/server/edsmCredentials.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/edsmCredentials.js")>()),
  readEdsmCredentials: () => key,
  forgetEdsmCredentials: () => void (key = null),
}));
const { GameStateStore } = await import("../src/server/gameState.js");
const { createCommunityUploads } = await import("../src/server/communityUploads.js");
const { uploadSettingsOptions } = await import("../src/server/uploadSettingsOptions.js");
const { applyPersistedUserPrefs, persistUserPreferences, tryReadUserPrefs } = await import("../src/server/userPrefsFile.js");
const { setEdsmLookups, setLookupMode } = await import("../src/server/lookupPolicy.js");

const dirs: string[] = [];
beforeEach(() => {
  key = { commanderName: "Someone", apiKey: "a-made-up-key" };
});
afterEach(() => {
  setEdsmLookups(true);
  setLookupMode("api-then-others");
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const allOn = () => {
  const store = new GameStateStore();
  store.setEdsmAutoFetchEnabled(true);
  store.setEdsmUploadEnabled(true);
  store.setEdsmLiveUploadEnabled(true);
  return store;
};
const switches = (s: InstanceType<typeof GameStateStore>) => [s.edsmAutoFetchEnabled, s.edsmUploadEnabled, s.edsmLiveUploadEnabled];

it("switches looking up and sending off, and stops a run", () => {
  const store = allOn();
  const cancelEdsmRun = vi.fn();
  const saved = vi.fn();
  uploadSettingsOptions({ store, persistUserPreferences: saved, uploads: { cancelEdsmRun } as never }).forgetEdsmCredentials!();
  expect(switches(store)).toEqual([false, false, false]);
  expect([cancelEdsmRun.mock.calls.length, saved.mock.calls.length]).toEqual([1, 1]);
});

it("switching the upload off stops a run too", () => {
  const store = allOn();
  const cancelEdsmRun = vi.fn();
  uploadSettingsOptions({ store, persistUserPreferences: vi.fn(), uploads: { cancelEdsmRun } as never }).setEdsmUploadEnabled!(false);
  expect(switches(store)).toEqual([true, false, false]);
  expect(cancelEdsmRun).toHaveBeenCalledOnce();
});

it("does not come back on from the settings file without a key", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "edexo-key-"));
  dirs.push(dir);
  const file = path.join(dir, "edexo-compare-user-settings.json");
  persistUserPreferences(allOn(), file);
  const after = () => {
    const next = new GameStateStore();
    applyPersistedUserPrefs(next, tryReadUserPrefs(file)!);
    return switches(next);
  };
  expect(after()).toEqual([true, true, true]);
  key = null;
  expect(after()).toEqual([false, false, false]);
});

it("looks a jump up at EDEXO-API with EDSM's Receive box empty, and nowhere with neither", async () => {
  const uploads = createCommunityUploads({
    store: allOn(),
    push: () => {},
    getJournalDir: () => "",
    getJournalPath: () => null,
    giants: { scans: { rows: () => new Map(), markSent: () => {} }, scanOf: () => null, verdictOf: () => null } as never,
  });
  const jump = async (SystemAddress: number) => {
    uploads.maybeAutoFetchOnArrival({ timestamp: "2026-12-27T00:00:00Z", event: "StartJump", JumpType: "Hyperspace", StarSystem: "Somewhere", SystemAddress } as never);
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
  setEdsmLookups(false);
  setLookupMode("others-only");
  await jump(1);
  setLookupMode("api-then-others");
  await jump(2);
  await vi.waitFor(() => expect(dump).toHaveBeenCalled());
  // The first jump, with nobody to ask, asked nobody.
  expect(dump.mock.calls).toEqual([[2]]);
});
