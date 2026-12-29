/**
 * EDSM's three switches: each commander's own, beside their key, and gone with it: a key stored later must not start
 * sending by itself. And with EDSM's Receive box empty a jump is still looked up, at EDEXO-API.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const dump = vi.hoisted(() => vi.fn(async () => null));
vi.mock("../src/server/edexoApiRemoteSystem.js", async (orig) => ({ ...(await orig<typeof import("../src/server/edexoApiRemoteSystem.js")>()), edexoApiSystemDump: dump }));
const { GameStateStore } = await import("../src/server/gameState.js");
const { createCommunityUploads } = await import("../src/server/communityUploads.js");
const { uploadSettingsOptions } = await import("../src/server/uploadSettingsOptions.js");
const { applyPersistedUserPrefs, persistUserPreferences, tryReadUserPrefs } = await import("../src/server/userPrefsFile.js");
const { setEdsmLookups, setLookupMode } = await import("../src/server/lookupPolicy.js");
const { clearEdsmCredentialsCacheForTests, edsmSwitches, readEdsmCredentials } = await import("../src/server/edsmCredentials.js");
const { setActiveCommander } = await import("../src/server/activeCommander.js");

const KEY = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const NAME = "edexo-compare-edsm-key.json";
let dir: string;
let settings: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "edexo-key-"));
  settings = path.join(dir, "edexo-compare-user-settings.json");
  vi.stubEnv("EDEXO_USER_DATA_DIR", dir);
  playAs("F1");
});
afterEach(() => {
  setEdsmLookups(true);
  setLookupMode("api-then-others");
  setActiveCommander(null);
  vi.unstubAllEnvs();
  clearEdsmCredentialsCacheForTests();
  rmSync(dir, { recursive: true, force: true });
});

/** A run of the server is for one commander: another one is a new start, with nothing in memory. */
function playAs(fid: string): void {
  setActiveCommander({ fid, name: `Commander ${fid}` });
  clearEdsmCredentialsCacheForTests();
}
const keyFile = (fid: string) => path.join(dir, "commanders", fid, NAME);
/** A key's file as released versions wrote it, with no switches in it. */
function oldKey(file: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ commanderName: "Someone", apiKey: KEY }));
}
/** What a start does with the settings file, as it stands on the disk. */
function start(fid: string): InstanceType<typeof GameStateStore> {
  playAs(fid);
  // Asked for before the settings are read, as a start may do.
  edsmSwitches();
  const store = new GameStateStore();
  const j = tryReadUserPrefs(settings);
  if (j) applyPersistedUserPrefs(store, j);
  return store;
}
const switches = () => Object.values(edsmSwitches());
const cancelEdsmRun = vi.fn();
const options = (store = new GameStateStore()) => {
  cancelEdsmRun.mockClear();
  return uploadSettingsOptions({ store, persistUserPreferences: () => persistUserPreferences(store, settings), uploads: { cancelEdsmRun } as never });
};
function allOn(o = options()): void {
  expect(o.setEdsmCredentials!("Someone", KEY)).toEqual({ ok: true });
  expect([o.setEdsmAutoFetchEnabled!(true), o.setEdsmUploadEnabled!(true), o.setEdsmLiveUploadEnabled!(true)]).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
}

it("needs a key, and sending before sending while you play", () => {
  const o = options();
  for (const set of [o.setEdsmAutoFetchEnabled!, o.setEdsmUploadEnabled!]) {
    expect(set(true)).toEqual({ ok: false, error: "Store your EDSM commander name and API key first." });
    expect(set(false)).toEqual({ ok: true });
  }
  o.setEdsmCredentials!("Someone", KEY);
  expect(switches()).toEqual([false, false, false]);
  expect(o.setEdsmLiveUploadEnabled!(true)).toEqual({ ok: false, error: "Turn EDSM upload on first." });
  expect(switches()).toEqual([false, false, false]);
});

it("switches looking up and sending off with the key, stops a run, and a key stored later starts nothing", () => {
  const o = options();
  allOn(o);
  o.forgetEdsmCredentials!();
  expect([switches(), readEdsmCredentials(), existsSync(keyFile("F1"))]).toEqual([[false, false, false], null, false]);
  expect(cancelEdsmRun).toHaveBeenCalledOnce();
  o.setEdsmCredentials!("Someone", KEY);
  expect(switches()).toEqual([false, false, false]);
});

it("switching the upload off stops a run too, and takes sending while you play with it", () => {
  const o = options();
  allOn(o);
  o.setEdsmUploadEnabled!(false);
  expect(switches()).toEqual([true, false, false]);
  expect(cancelEdsmRun).toHaveBeenCalledOnce();
  o.setEdsmUploadEnabled!(true);
  expect(switches()).toEqual([true, true, false]);
});

it("off is off at once, also when the key's file cannot be written; on is not", () => {
  const o = options();
  allOn(o);
  o.setEdsmAutoFetchEnabled!(false);
  // A folder in the file's place: nothing can be renamed onto it.
  rmSync(keyFile("F1"));
  mkdirSync(keyFile("F1"));
  expect(o.setEdsmAutoFetchEnabled!(true).ok).toBe(false);
  expect(switches()).toEqual([false, true, true]);
  expect(o.setEdsmUploadEnabled!(false).ok).toBe(false);
  expect(switches()).toEqual([false, false, false]);
});

it("keeps them over a restart and with a changed key", () => {
  allOn();
  start("F1");
  expect(switches()).toEqual([true, true, true]);
  options().setEdsmCredentials!("Someone", KEY.replace("a", "b"));
  start("F1");
  expect([switches(), readEdsmCredentials()!.apiKey[0]]).toEqual([[true, true, true], "b"]);
});

it("are each commander's own: a second one without a key changes nothing for the first", () => {
  allOn();
  const second = start("F2");
  expect(switches()).toEqual([false, false, false]);
  second.setPhotoMode(true);
  persistUserPreferences(second, settings);
  start("F1");
  expect(switches()).toEqual([true, true, true]);
  // And with a key of their own, theirs starts switched off and stays apart.
  start("F2");
  const o = options();
  o.setEdsmCredentials!("Someone Else", KEY);
  expect(switches()).toEqual([false, false, false]);
  o.setEdsmAutoFetchEnabled!(true);
  start("F1");
  options().setEdsmAutoFetchEnabled!(false);
  start("F2");
  expect(switches()).toEqual([true, false, false]);
});

it("no longer writes them into the settings file, which is one for all", () => {
  allOn();
  persistUserPreferences(new GameStateStore(), settings);
  expect(readFileSync(settings, "utf8")).not.toMatch(/edsm(AutoFetch|Upload|LiveUpload)Enabled/);
});

describe("the settings file of a released version, with the switches of all commanders in one", () => {
  const old = (autoFetch: boolean, upload: boolean, live: boolean) =>
    writeFileSync(settings, JSON.stringify({ edsmAutoFetchEnabled: autoFetch, edsmUploadEnabled: upload, edsmLiveUploadEnabled: live }));

  it("gives them to every commander with a key, whoever starts first", () => {
    for (const fid of ["F1", "F2"]) oldKey(keyFile(fid));
    old(true, true, false);
    const store = start("F2");
    expect(switches()).toEqual([true, true, false]);
    expect(readEdsmCredentials()).toEqual({ commanderName: "Someone", apiKey: KEY });
    // The settings file is written without them, and the other commander still has theirs.
    persistUserPreferences(store, settings);
    start("F1");
    expect(switches()).toEqual([true, true, false]);
  });

  it("is asked once only: what was switched since stays", () => {
    oldKey(keyFile("F1"));
    old(true, true, true);
    start("F1");
    options().setEdsmUploadEnabled!(false);
    options().setEdsmAutoFetchEnabled!(false);
    // The file still has the old lines until another setting is changed.
    start("F1");
    expect(switches()).toEqual([false, false, false]);
  });

  it("switches nothing on without a key, nor for one stored later", () => {
    old(true, true, true);
    start("F1");
    expect([switches(), existsSync(keyFile("F1"))]).toEqual([[false, false, false], false]);
    options().setEdsmCredentials!("Someone", KEY);
    start("F1");
    expect(switches()).toEqual([false, false, false]);
  });

  it("never has sending while you play on without sending", () => {
    oldKey(keyFile("F1"));
    old(false, false, true);
    start("F1");
    expect(switches()).toEqual([false, false, false]);
  });

  it("works for journals that name nobody, and past a damaged key file", () => {
    oldKey(path.join(dir, NAME));
    mkdirSync(path.dirname(keyFile("F2")), { recursive: true });
    writeFileSync(keyFile("F2"), "{ damaged");
    old(true, false, false);
    start("F1");
    setActiveCommander(null);
    clearEdsmCredentialsCacheForTests();
    expect(switches()).toEqual([true, false, false]);
    expect(readFileSync(keyFile("F2"), "utf8")).toBe("{ damaged");
  });
});

it("looks a jump up at EDEXO-API with EDSM's Receive box empty, and nowhere with neither", async () => {
  allOn();
  const uploads = createCommunityUploads({
    store: new GameStateStore(),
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
