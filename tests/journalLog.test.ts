import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { describeLine, eventLabel, readJournalLog, sessionStart, tidySymbol } from "../src/server/journalLog.js";

const dir = mkdtempSync(path.join(tmpdir(), "edexo-jlog-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const L = (timestamp: string, event: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ timestamp, event, ...extra });

// Two game sessions over three files; the second file is the one before the newest login.
writeFileSync(
  path.join(dir, "Journal.2026-12-10T100000.01.log"),
  [
    L("2026-12-10T10:00:00Z", "Fileheader", { part: 1, gameversion: "4.2.0.0", build: "r1" }),
    L("2026-12-10T10:00:05Z", "LoadGame", { Commander: "Tester", Credits: 1000 }),
    L("2026-12-10T10:01:00Z", "FSDJump", { StarSystem: "Alpha", JumpDist: 12.345, FuelUsed: 0.4 }),
    L("2026-12-10T10:02:00Z", "Music", { MusicTrack: "Exploration" }),
    L("2026-12-10T10:03:00Z", "Shutdown"),
  ].join("\r\n") + "\r\n",
);
writeFileSync(
  path.join(dir, "Journal.2026-12-11T100000.01.log"),
  [
    L("2026-12-11T10:00:00Z", "Fileheader", { part: 1, gameversion: "4.2.0.0", build: "r1" }),
    L("2026-12-11T10:00:05Z", "LoadGame", { Commander: "Tester", Credits: 2000 }),
    L("2026-12-11T10:05:00Z", "DockingGranted", { StationName: "Kershner Terminal", LandingPad: 2, StationType: "Coriolis" }),
    L("2026-12-11T10:06:00Z", "HullDamage", { Health: 0.19 }),
  ].join("\n") + "\n",
);
writeFileSync(
  path.join(dir, "Journal.2026-12-11T120000.02.log"),
  [
    L("2026-12-11T12:00:00Z", "Fileheader", { part: 2, gameversion: "4.2.0.0", build: "r1" }),
    L("2026-12-11T12:01:00Z", "Died", { KillerName: "Power Security Force", KillerShip: "viper_mkiii", KillerShip_Localised: "Viper Mk III", KillerRank: "Competent" }),
    L("2026-12-11T12:02:00Z", "Resurrect", { Option: "rebuy", Cost: 9743065, Bankrupt: false }),
    L("2026-12-11T12:03:00Z", "ReceiveText", { From: "", Message: "Entered Channel: Alpha", Channel: "npc" }),
  ].join("\n") + "\n",
);

describe("the session log's journal list", () => {
  it("names events in words", () => {
    expect(eventLabel("DockingGranted")).toBe("Docking Granted");
    expect(eventLabel("FSDJump")).toBe("FSD Jump");
    expect(eventLabel("SAASignalsFound")).toBe("SAA Signals Found");
    expect(eventLabel("SRVDestroyed")).toBe("SRV Destroyed");
    expect(eventLabel("Died")).toBe("Died");
  });

  it("says what a line says, and turns game symbols into words", () => {
    expect(describeLine({ event: "DockingGranted", StationName: "Kershner Terminal", LandingPad: 2, StationType: "Coriolis" })).toBe(
      "Kershner Terminal on pad 2, Type: Coriolis",
    );
    expect(describeLine({ event: "Died", KillerName: "Power Security Force", KillerShip_Localised: "Viper Mk III", KillerRank: "Competent" })).toBe(
      "Killed by Power Security Force, Ship: Viper Mk III, Rank: Competent",
    );
    expect(describeLine({ event: "ShieldState", ShieldsUp: false })).toBe("Shields Down");
    expect(describeLine({ event: "HullDamage", Health: 0.19 })).toBe("19%");
    expect(describeLine({ event: "ReceiveText", From: "", Message: "Entered Channel: Alpha" })).toBe("Entered Channel: Alpha");
    expect(describeLine({ event: "MissionAccepted", Name: "Mission_Collect_name", LocalisedName: "Collect 10 units", Reward: 5000 })).toBe(
      "Collect 10 units, 5,000 cr",
    );
    expect(tidySymbol("$ExplorationSuit_Class1_Name;")).toBe("Exploration Suit Class1");
    expect(tidySymbol("Plain text")).toBe("Plain text");
    // An event without its own wording still says something, and leaves ids out.
    expect(describeLine({ event: "SomeNewEvent", ServerId: 123456, Thing: "Value", Count: 3 })).toBe("Thing: Value, Count: 3");
  });

  it("lists a range newest first, across files, with the background lines left out", async () => {
    const page = await readJournalLog(dir, { from: "2026-12-10T00:00:00Z", to: null });
    expect(page.files).toBe(3);
    expect(page.rows.map((r) => r.event)).toEqual([
      "ReceiveText",
      "Resurrect",
      "Died",
      "Fileheader",
      "HullDamage",
      "DockingGranted",
      "LoadGame",
      "Fileheader",
      "Shutdown",
      "FSDJump",
      "LoadGame",
      "Fileheader",
    ]);
    expect(page.cursor).toBeNull();
    const all = await readJournalLog(dir, { from: null, to: null, hideBackground: false });
    expect(all.rows.some((r) => r.event === "Music")).toBe(true);
  });

  it("keeps to the range's two ends", async () => {
    const page = await readJournalLog(dir, { from: "2026-12-11T10:05:00Z", to: "2026-12-11T12:01:00Z" });
    expect(page.rows.map((r) => r.event)).toEqual(["Died", "Fileheader", "HullDamage", "DockingGranted"]);
  });

  it("starts this session at the newest login", async () => {
    expect(sessionStart(dir)).toBe("2026-12-11T10:00:05Z");
    const page = await readJournalLog(dir, { from: null, to: null, session: true });
    expect(page.from).toBe("2026-12-11T10:00:05Z");
    expect(page.rows[page.rows.length - 1]!.event).toBe("LoadGame");
    expect(page.rows.every((r) => r.at >= "2026-12-11T10:00:05Z")).toBe(true);
  });

  it("searches the event, the text and the raw line", async () => {
    const byEvent = await readJournalLog(dir, { from: null, to: null, q: "docking granted" });
    expect(byEvent.rows.map((r) => r.event)).toEqual(["DockingGranted"]);
    const byName = await readJournalLog(dir, { from: null, to: null, q: "alpha" });
    expect(byName.rows.map((r) => r.event)).toEqual(["ReceiveText", "FSDJump"]);
    const byRaw = await readJournalLog(dir, { from: null, to: null, q: "viper_mkiii" });
    expect(byRaw.rows.map((r) => r.event)).toEqual(["Died"]);
  });

  it("searches a whole-state snapshot by its shown text only", async () => {
    const d2 = mkdtempSync(path.join(tmpdir(), "edexo-jlog2-"));
    try {
      writeFileSync(
        path.join(d2, "Journal.2026-12-12T100000.01.log"),
        [
          L("2026-12-12T10:00:00Z", "Statistics", { Combat: { Times_Died: 13 }, Bank_Account: { Current_Wealth: 5 } }),
          L("2026-12-12T10:01:00Z", "Died", { KillerName: "Pirate" }),
        ].join("\n") + "\n",
      );
      const page = await readJournalLog(d2, { from: null, to: null, q: "died" });
      expect(page.rows.map((r) => r.event)).toEqual(["Died"]);
    } finally {
      rmSync(d2, { recursive: true, force: true });
    }
  });

  it("pages with a cursor and never repeats or skips a line", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await readJournalLog(dir, { from: null, to: null, limit: 3, cursor });
      seen.push(...page.rows.map((r) => `${r.at} ${r.event}`));
      cursor = page.cursor;
      pages++;
    } while (cursor && pages < 10);
    const whole = await readJournalLog(dir, { from: null, to: null });
    expect(seen).toEqual(whole.rows.map((r) => `${r.at} ${r.event}`));
    expect(pages).toBe(4);
  });

  it("stops reading when the asker went away", async () => {
    const ac = new AbortController();
    ac.abort();
    const page = await readJournalLog(dir, { from: null, to: null }, ac.signal);
    expect(page.rows.length).toBeLessThan(12);
  });

  it("answers an empty list for a folder with no journals", async () => {
    const page = await readJournalLog(path.join(dir, "missing"), { from: null, to: null, session: true });
    expect(page).toMatchObject({ rows: [], cursor: null, files: 0 });
  });
});
