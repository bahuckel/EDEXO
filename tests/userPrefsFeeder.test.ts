/**
 * The developer tools' switches, the data feeder's and photo mode's: off on a fresh profile, and kept across a restart
 * once turned on (server/userPrefsFile.ts).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { DEFAULT_BODY_ROUTE } from "../src/shared/bodySort.js";
import { EMPTY_EXO_FILTER } from "../src/shared/exoFilter.js";
import { applyPersistedUserPrefs, persistUserPreferences, tryReadUserPrefs } from "../src/server/userPrefsFile.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("the developer tools", () => {
  it("are off by default and survive a save and a fresh start", () => {
    const fresh = new GameStateStore();
    expect([fresh.feederEnabled, fresh.photoMode]).toEqual([false, false]);
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-prefs-"));
    dirs.push(dir);
    const file = path.join(dir, "edexo-compare-user-settings.json");
    fresh.setFeederEnabled(true);
    fresh.setPhotoMode(true);
    persistUserPreferences(fresh, file);
    const next = new GameStateStore();
    applyPersistedUserPrefs(next, tryReadUserPrefs(file)!);
    expect([next.feederEnabled, next.photoMode]).toEqual([true, true]);
  });
});

describe("the order under BODY", () => {
  it("is not picked on a fresh profile, and kept with its route's settings across a restart", () => {
    const store = new GameStateStore();
    expect(store.bodySort).toBeNull();
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-prefs-"));
    dirs.push(dir);
    const file = path.join(dir, "edexo-compare-user-settings.json");
    persistUserPreferences(store, file);
    const again = new GameStateStore();
    applyPersistedUserPrefs(again, tryReadUserPrefs(file)!);
    expect([again.bodySort, again.bodyRoute]).toEqual([null, DEFAULT_BODY_ROUTE]);
    const route = { minDssCr: 1, bioMinCr: 2, codexOn: true, skips: [["9", [3]]] };
    store.setBodySort({ mode: "route", route });
    persistUserPreferences(store, file);
    applyPersistedUserPrefs(again, tryReadUserPrefs(file)!);
    expect([again.bodySort, again.bodyRoute]).toEqual(["route", route]);
    // A file from before there was one leaves it as it is.
    applyPersistedUserPrefs(again, {});
    expect(again.bodySort).toBe("route");
  });
});

/** Owner, 2026-12-23: "It should reset it, with everything shown by default … No exceptions." */
describe("the exobiology filter in the settings file", () => {
  const settingsFile = () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-prefs-"));
    dirs.push(dir);
    return path.join(dir, "edexo-compare-user-settings.json");
  };

  it("starts empty from a file with the old Bacterium switch, on or off, and the switch goes with the next save", () => {
    for (const old of [true, false]) {
      const file = settingsFile();
      writeFileSync(file, JSON.stringify({ includeBacteriumInSearch: old }), "utf8");
      const store = new GameStateStore();
      applyPersistedUserPrefs(store, tryReadUserPrefs(file)!);
      expect(store.exoFilter).toEqual(EMPTY_EXO_FILTER);
      persistUserPreferences(store, file);
      expect(readFileSync(file, "utf8")).not.toContain("includeBacteriumInSearch");
    }
  });

  it("survives a save and a fresh start", () => {
    const file = settingsFile();
    const store = new GameStateStore();
    store.setExoFilter({ minCredits: 2_000_000, hiddenGenera: ["tussock"], codex: "also" });
    persistUserPreferences(store, file);
    const next = new GameStateStore();
    applyPersistedUserPrefs(next, tryReadUserPrefs(file)!);
    expect(next.exoFilter).toEqual({ ...EMPTY_EXO_FILTER, minCredits: 2_000_000, hiddenGenera: ["tussock"], codex: "also" });
  });
});
