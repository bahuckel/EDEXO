import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { fitLine, groupRows, sameLogRow } from "../src/client/SessionLogModal.js";
import { ICON_KEYS } from "../src/client/sessionLogIcons.js";
import {
  HIDDEN_EVENTS,
  describeLine,
  describeRow,
  eventCategory,
  eventIcon,
  eventLabel,
  readJournalLog,
  readJournalLogLine,
  readJournalLogNewer,
  readJournalStats,
  sessionStart,
  tidySymbol,
} from "../src/server/journalLog.js";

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
      "Kershner Terminal, pad 2",
    );
    expect(describeLine({ event: "Died", KillerName: "Power Security Force", KillerShip_Localised: "Viper Mk III", KillerRank: "Competent" })).toBe(
      "Killed by Power Security Force (Viper Mk III, Competent)",
    );
    // A ship id with no words of its own, and a code where the game's words should be.
    expect(describeLine({ event: "Died", KillerName: "Lille Skutt", KillerShip: "federation_gunship" })).toBe("Killed by Lille Skutt (Federal Gunship)");
    expect(describeLine({ event: "BuySuit", Name: "$ExplorationSuit_Class2_Name;", Name_Localised: "$ExplorationSuit_Class2_Name;", Price: 750000 })).toBe(
      "Artemis Suit G2, 750,000 cr",
    );
    expect(describeLine({ event: "ShieldState", ShieldsUp: false })).toBe("Shields down");
    expect(describeLine({ event: "HullDamage", Health: 0.19 })).toBe("Hull at 19%");
    expect(describeLine({ event: "MarketBuy", Type: "palladium", Count: 2, TotalCost: 100 })).toBe("2 Palladium, 100 cr, 50 cr each");
    expect(describeLine({ event: "FSDJump", StarSystem: "Beta", JumpDist: 4.381, FuelUsed: 0.004 })).toBe("Beta, 4.38 ly, fuel 0.004 t");
    expect(describeLine({ event: "ReceiveText", From: "", Message: "Entered Channel: Alpha" })).toBe("Entered Channel: Alpha");
    expect(describeLine({ event: "MissionAccepted", Name: "Mission_Collect_name", LocalisedName: "Collect 10 units", Reward: 5000 })).toBe(
      "Collect 10 units, 5,000 cr",
    );
    expect(tidySymbol("$ExplorationSuit_Class1_Name;")).toBe("Exploration Suit Class1");
    expect(tidySymbol("Plain text")).toBe("Plain text");
    // An event without its own wording still says something, and leaves ids out.
    expect(describeLine({ event: "SomeNewEvent", ServerId: 123456, Thing: "Value", Count: 3 })).toBe("Thing: Value, Count: 3");
  });

  it("keeps a list apart from its lead, for the window to shorten", () => {
    expect(describeRow({ event: "FSSBodySignals", BodyName: "Beta 1", Signals: [{ Type_Localised: "Geological", Count: 3 }, { Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count: 2 }] })).toEqual({
      text: "Beta 1",
      items: ["3 Geological", "2 Biological"],
    });
    expect(describeRow({ event: "Docked", StationName: "Daedalus", StarSystem: "Sol" })).toEqual({ text: "Daedalus, Sol" });
  });

  it("gives every line an icon the window draws, and hides Music and ShipLocker", () => {
    expect(HIDDEN_EVENTS.has("Music") && HIDDEN_EVENTS.has("ShipLocker")).toBe(true);
    expect(eventIcon("Scan", { StarType: "F" })).toBe("star");
    expect(eventIcon("Scan", { PlanetClass: "Sudarsky class I gas giant" })).toBe("giant");
    expect(eventIcon("Scan", { PlanetClass: "Icy body" })).toBe("planet");
    expect(eventIcon("Scan", {})).toBe("belt");
    expect(eventIcon("ShieldState", { ShieldsUp: true })).toBe("shield");
    expect(eventIcon("NoSuchEvent", {})).toBe("");
    // Every key the server can give, the client can draw.
    for (const ev of ["FSDJump", "Docked", "Died", "ReceiveText", "MarketBuy", "Loadout", "Screenshot", "Scanned", "CarrierStats", "Rank"]) {
      expect(ICON_KEYS).toContain(eventIcon(ev, {}));
    }
  });

  it("fits a list on one line and counts the rest", () => {
    const items = ["Conflict Zone ×6", "Resource Extraction Site [High] ×7", "Beer Gateway", "Bulgakov Gateway"];
    expect(fitLine("", items, 70)).toEqual({ main: "Conflict Zone ×6 · Resource Extraction Site [High] ×7", rest: 2 });
    expect(fitLine("", items, 10)).toEqual({ main: "Conflict Zone ×6", rest: 3 }); // at least one item
    expect(fitLine("Beta 1", ["3 Geological"], 80)).toEqual({ main: "Beta 1: 3 Geological", rest: 0 });
    expect(fitLine("Plain text", undefined, 5)).toEqual({ main: "Plain text", rest: 0 });
  });

  it("folds a same-second burst into one row and shows a line written twice once", () => {
    const row = (id: string, event: string, text: string, at = "2026-12-12T10:00:00Z") =>
      ({ id, at, event, label: event, text, cat: "scan", icon: "signal" }) as const;
    const g = groupRows([
      row("a", "FSSAllBodiesFound", "Beta: all 5 bodies found"),
      row("b", "FSSAllBodiesFound", "Beta: all 5 bodies found"),
      row("c", "FSSSignalDiscovered", "Conflict Zone"),
      row("d", "FSSSignalDiscovered", "Beer Gateway"),
      row("e", "FSSSignalDiscovered", "Conflict Zone"),
      row("f", "FSSSignalDiscovered", "Nav Beacon", "2026-12-12T09:59:59Z"),
    ]);
    const rows = g[0]!.rows;
    expect(rows.map((r) => [r.event, r.count, r.text, r.items])).toEqual([
      ["FSSAllBodiesFound", 1, "Beta: all 5 bodies found", undefined],
      ["FSSSignalDiscovered", 3, "", ["Conflict Zone ×2", "Beer Gateway"]],
      ["FSSSignalDiscovered", 1, "Nav Beacon", undefined],
    ]);
  });

  it("lists a range newest first, across files, with every event but Music, each with an id and a kind", async () => {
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
    expect(new Set(page.rows.map((r) => r.id)).size).toBe(page.rows.length);
    const kinds = Object.fromEntries(page.rows.map((r) => [r.event, r.cat]));
    expect(kinds).toMatchObject({ Died: "combat", DockingGranted: "dock", FSDJump: "travel", ReceiveText: "comms", LoadGame: "game" });
    expect(eventCategory("CarrierSomethingNew")).toBe("carrier");
    expect(eventCategory("NoSuchEvent")).toBe("other");
    // Where the newest file ends, for the live list to ask from.
    expect(page.head).toBeTruthy();
  });

  it("opens one line in full", async () => {
    const page = await readJournalLog(dir, { from: null, to: null });
    const died = page.rows.find((r) => r.event === "Died")!;
    expect(readJournalLogLine(dir, died.id)?.fields).toMatchObject({ event: "Died", KillerShip: "viper_mkiii" });
    expect(readJournalLogLine(dir, "not-an-id")).toBeNull();
    // An id cannot leave the journal folder.
    const outside = Buffer.from(JSON.stringify({ f: "../secret.log", i: 0 })).toString("base64url");
    expect(readJournalLogLine(dir, outside)).toBeNull();
  });

  it("gives the live list the lines written since, once each, and waits for a line still being written", async () => {
    const d3 = mkdtempSync(path.join(tmpdir(), "edexo-jlog3-"));
    try {
      const f1 = path.join(d3, "Journal.2026-12-12T100000.01.log");
      writeFileSync(f1, [L("2026-12-12T10:00:00Z", "Fileheader", { part: 1 }), L("2026-12-12T10:00:05Z", "LoadGame", {})].join("\n") + "\n");
      const page = await readJournalLog(d3, { from: null, to: null, session: true });
      expect(page.rows.map((r) => r.event)).toEqual(["LoadGame"]); // this session starts at the login
      const head = page.head!;
      expect(readJournalLogNewer(d3, head)).toMatchObject({ rows: [], reset: false, head });

      // Two whole lines and half of a third.
      appendFileSync(f1, L("2026-12-12T10:01:00Z", "Music", { MusicTrack: "X" }) + "\n" + L("2026-12-12T10:01:01Z", "FSDJump", { StarSystem: "Beta" }) + "\n" + '{ "timestamp":"2026-12-12T10:01:02Z", "event":"Sc');
      const a = readJournalLogNewer(d3, head);
      expect(a.rows.map((r) => r.event)).toEqual(["FSDJump"]);
      // The rest of the half line, then a new file.
      appendFileSync(f1, 'an", "BodyName":"Beta 1" }\n');
      writeFileSync(path.join(d3, "Journal.2026-12-12T110000.01.log"), L("2026-12-12T11:00:00Z", "Fileheader", { part: 2 }) + "\n");
      const b = readJournalLogNewer(d3, a.head!);
      expect(b.rows.map((r) => r.event)).toEqual(["Fileheader", "Scan"]);
      expect(readJournalLogNewer(d3, b.head!).rows).toEqual([]);
      // A search applies to the live lines too.
      appendFileSync(path.join(d3, "Journal.2026-12-12T110000.01.log"), L("2026-12-12T11:00:01Z", "FSDJump", { StarSystem: "Gamma" }) + "\n" + L("2026-12-12T11:00:02Z", "FSDJump", { StarSystem: "Delta" }) + "\n");
      expect(readJournalLogNewer(d3, b.head!, "gamma").rows.map((r) => r.text)).toEqual(["Gamma"]);
      // A new login is told, also when the search leaves its row out.
      expect(readJournalLogNewer(d3, b.head!)).not.toHaveProperty("login");
      appendFileSync(path.join(d3, "Journal.2026-12-12T110000.01.log"), L("2026-12-12T11:00:03Z", "LoadGame", {}) + "\n");
      expect(readJournalLogNewer(d3, b.head!, "gamma")).toMatchObject({ login: true, rows: [{ text: "Gamma" }] });
      // The file of the head is gone: start again.
      const gone = Buffer.from(JSON.stringify({ f: "Journal.2026-12-01T000000.01.log", i: 3 })).toString("base64url");
      expect(readJournalLogNewer(d3, gone).reset).toBe(true);
    } finally {
      rmSync(d3, { recursive: true, force: true });
    }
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

  it("counts the cards over the whole period, not the rows shown", async () => {
    const d4 = mkdtempSync(path.join(tmpdir(), "edexo-jlog4-"));
    try {
      writeFileSync(
        path.join(d4, "Journal.2026-12-11T100000.01.log"),
        [
          L("2026-12-11T10:00:00Z", "FSDJump", { StarSystem: "Old", SystemAddress: 9 }), // before the period
          L("2026-12-11T10:01:00Z", "Scan", { BodyName: "Beta 1", BodyID: 1, SystemAddress: 2, Landable: true, WasFootfalled: false }),
        ].join("\n") + "\n",
      );
      writeFileSync(
        path.join(d4, "Journal.2026-12-12T100000.01.log"),
        [
          L("2026-12-12T10:00:00Z", "FSDJump", { StarSystem: "Alpha", SystemAddress: 1 }),
          L("2026-12-12T10:10:00Z", "FSDJump", { StarSystem: "Beta", SystemAddress: 2 }),
          L("2026-12-12T10:20:00Z", "FSDJump", { StarSystem: "Alpha", SystemAddress: 1 }), // a system again
          L("2026-12-12T10:21:00Z", "FSDJump", { StarSystem: "Beta", SystemAddress: 2 }),
          L("2026-12-12T10:22:00Z", "Touchdown", { Body: "Beta 1", BodyID: 1, SystemAddress: 2, PlayerControlled: true }),
          L("2026-12-12T10:24:00Z", "Touchdown", { Body: "Beta 1", BodyID: 1, SystemAddress: 2, PlayerControlled: true }), // a hop
          L("2026-12-12T10:25:00Z", "Touchdown", { Body: "Beta 2", BodyID: 3, SystemAddress: 2, PlayerControlled: false }), // the autopilot
          L("2026-12-12T10:26:00Z", "Disembark", { Body: "Beta 1", BodyID: 1, SystemAddress: 2, OnPlanet: true, OnStation: false }),
          L("2026-12-12T10:30:00Z", "ScanOrganic", { ScanType: "Analyse", Species: "$Codex_Ent_A;", Variant_Localised: "Bacterium A - Teal", SystemAddress: 2, Body: 1 }),
          L("2026-12-12T10:31:00Z", "ScanOrganic", { ScanType: "Analyse", Species: "$Codex_Ent_A;", Variant_Localised: "Bacterium A - Teal", SystemAddress: 2, Body: 1 }), // again
          L("2026-12-12T10:32:00Z", "ScanOrganic", { ScanType: "Sample", Species: "$Codex_Ent_B;", Variant_Localised: "Bacterium B", SystemAddress: 2, Body: 1 }),
          L("2026-12-12T10:40:00Z", "SellOrganicData", { BioData: [{ Value: 100, Bonus: 400 }, { Value: 50, Bonus: 0 }] }),
        ].join("\n") + "\n",
      );
      const price = (label: string) => (label.startsWith("Bacterium A") ? 1000 : null);
      const day = await readJournalStats(d4, { from: "2026-12-12T00:00:00Z", to: null }, { price });
      expect(day).toMatchObject({ systems: 2, jumps: 4, landings: 1, firstFootfalls: 1, analysed: 1, analysedValue: 5000, sold: 550 });
      // Read again from the kept file parts: the same answer.
      expect(await readJournalStats(d4, { from: "2026-12-12T00:00:00Z", to: null }, { price })).toEqual(day);
      // The store's own list of first footfalls counts too (a scan before the journals EDEXO reads).
      const all = await readJournalStats(d4, { from: null, to: null }, { price, firstFootfall: (k) => k === "9:1" });
      expect(all).toMatchObject({ systems: 3, jumps: 5 });
    } finally {
      rmSync(d4, { recursive: true, force: true });
    }
  });

  it("counts a first footfall once, in the period of the first step, not again when he comes back", async () => {
    const d5 = mkdtempSync(path.join(tmpdir(), "edexo-jlog5-"));
    try {
      const scan = (at: string, body: number) => L(at, "Scan", { BodyName: `Beta ${body}`, BodyID: body, SystemAddress: 2, Landable: true, WasFootfalled: false });
      const step = (at: string, body: number) => L(at, "Disembark", { Body: `Beta ${body}`, BodyID: body, SystemAddress: 2, OnPlanet: true, OnStation: false });
      const plant = (at: string) => L(at, "ScanOrganic", { ScanType: "Analyse", Species: "$Codex_Ent_A;", Variant_Localised: "Bacterium A - Teal", SystemAddress: 2, Body: 1 });
      const jump = (at: string) => L(at, "FSDJump", { StarSystem: "Alpha", SystemAddress: 1 });
      const day = (d: number, lines: string[]) => writeFileSync(path.join(d5, `Journal.2026-12-${d}T100000.01.log`), lines.join("\n") + "\n");
      day(10, [scan("2026-12-10T10:00:00Z", 1), scan("2026-12-10T10:01:00Z", 2), step("2026-12-10T10:10:00Z", 1)]);
      day(11, [jump("2026-12-11T10:00:00Z")]);
      day(12, [jump("2026-12-12T10:00:00Z")]);
      // Body 1 again, two sessions later, with a plant of it; body 2 for the first time.
      day(13, [step("2026-12-13T10:00:00Z", 1), plant("2026-12-13T10:05:00Z"), step("2026-12-13T10:20:00Z", 2), step("2026-12-13T12:00:00Z", 2)]);
      const deps = { firstFootfall: (k: string) => k === "2:1" || k === "2:2", price: () => 1000 };
      const of = async (from: string | null, to: string | null = null) => (await readJournalStats(d5, { from, to }, deps)).firstFootfalls;
      expect(await of("2026-12-13T00:00:00Z")).toBe(1);
      expect(await of("2026-12-10T00:00:00Z", "2026-12-10T23:59:59Z")).toBe(1);
      expect(await of(null)).toBe(2);
      // A period that begins between the two steps of one file, and one right after the first step's file.
      expect(await of("2026-12-13T11:00:00Z")).toBe(0);
      day(11, [step("2026-12-11T10:00:00Z", 1)]);
      expect(await of("2026-12-11T00:00:00Z", "2026-12-11T23:59:59Z")).toBe(0);
      // The plant there still pays five times: the first footfall is the commander's.
      expect((await readJournalStats(d5, { from: "2026-12-13T00:00:00Z", to: null }, deps)).analysedValue).toBe(5000);
    } finally {
      rmSync(d5, { recursive: true, force: true });
    }
  });
});

describe("which rows of the log are drawn again when a new line comes in", () => {
  const line = (id: string, at: string, text: string) =>
    ({ id, at, event: "Scan", label: "Scan", cat: "exploration", icon: "scan", text }) as unknown as Parameters<typeof groupRows>[0][number];
  const same = { open: false, fresh: false, budget: 120, onToggle: () => {}, onClose: () => {} };
  const old = [line("b", "2026-01-02T10:00:05Z", "Body 2"), line("a", "2026-01-02T10:00:01Z", "Body 1")];
  const rowsOf = (lines: typeof old) => groupRows(lines).flatMap((g) => g.rows);

  it("only the ones that differ: a line that came in leaves the rest as they are", () => {
    const [b, a] = rowsOf(old);
    const [, b2, a2] = rowsOf([line("c", "2026-01-02T10:00:09Z", "Body 3"), ...old]);
    expect(b2).not.toBe(b);
    expect(sameLogRow({ ...same, row: b! }, { ...same, row: b2! })).toBe(true);
    expect(sameLogRow({ ...same, row: a! }, { ...same, row: a2! })).toBe(true);
    expect(sameLogRow({ ...same, row: a! }, { ...same, row: b! })).toBe(false);
  });

  it("a burst that grows, a row opened, a new width or the end of the flash", () => {
    const row = rowsOf(old)[1]!;
    const burst = rowsOf([old[0]!, old[1]!, line("a2", "2026-01-02T10:00:01Z", "Body 9")])[1]!;
    expect(burst.id).toBe(row.id);
    expect(sameLogRow({ ...same, row }, { ...same, row: burst })).toBe(false);
    for (const change of [{ open: true }, { fresh: true }, { budget: 80 }])
      expect(sameLogRow({ ...same, row }, { ...same, row, ...change })).toBe(false);
  });
});
