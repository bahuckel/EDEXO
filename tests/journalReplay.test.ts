/**
 * Reading a whole history: the lines that come in short say to the store what the whole ones did, and the small files
 * the lines keep up to date are written once it is over.
 */
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { GameStateStore } from "../src/server/gameState.js";
import { keepLive, resetAll } from "../src/server/gameStateReset.js";
import { readJournalFull } from "../src/server/journalWatcher.js";
import { packAwayReplayed, replayJournals } from "../src/server/journalReplay.js";
import { holdReplayWrites, releaseReplayWrites, writeUnlessReplaying } from "../src/server/replayWrites.js";
import { lastFullLocker, shortJournalLine } from "../src/server/shortJournalLine.js";
import type { JournalLine } from "../src/shared/types.js";

const dir = mkdtempSync(path.join(tmpdir(), "edexo-replay-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => releaseReplayWrites());

const at = (s: number) => `2026-09-01T02:00:${String(s).padStart(2, "0")}Z`;
const line = (s: number, event: string, rest = "") => `{ "timestamp":"${at(s)}", "event":"${event}"${rest ? `, ${rest}` : ""} }`;
const locker = (s: number, n: number) => line(s, "ShipLocker", `"Items":[ { "Name":"push", "Count":${n} } ], "Components":[  ], "Consumables":[  ], "Data":[  ]`);
const depot = (s: number) => line(s, "ColonisationConstructionDepot", '"MarketID":1, "ConstructionProgress":0.5, "ResourcesRequired":[ { "Name":"steel" } ]');

describe("lines in short", () => {
  it("are the full lockers and the depots, as the game lays them out, and nothing else", () => {
    expect(shortJournalLine(locker(1, 3))).toEqual({ timestamp: at(1), event: "ShipLocker" });
    expect(shortJournalLine(depot(2))).toEqual({ timestamp: at(2), event: "ColonisationConstructionDepot" });
    for (const l of [line(1, "ShipLocker"), line(1, "Music", '"MusicTrack":"ShipLocker"'), line(1, "ShipLockerMaterials", '"Items":[ ]'), JSON.stringify(JSON.parse(locker(1, 3))), ""])
      expect(shortJournalLine(l)).toBeNull();
    expect(lastFullLocker([locker(1, 1), depot(2), locker(3, 2), line(4, "ShipLocker"), line(5, "Music")])).toBe(2);
    expect(lastFullLocker([line(4, "ShipLocker")])).toBe(-1);
  });

  it("leave the store as the whole lines do", async () => {
    const files = [
      [locker(1, 1), line(2, "FSDJump", '"StarSystem":"Replay Test 1", "SystemAddress":1, "StarPos":[1.0,0.0,0.0]'), locker(3, 2), depot(4)],
      // The locker's last word is followed by a line that only points at its file.
      [locker(5, 7), depot(6), locker(7, 9), line(8, "ShipLocker"), line(9, "Music", '"MusicTrack":"Exploration"')],
      [depot(10), line(11, "FSDJump", '"StarSystem":"Replay Test 2", "SystemAddress":2, "StarPos":[2.0,0.0,0.0]')],
    ].map((lines, i) => {
      const file = path.join(dir, `short-${i}.log`);
      writeFileSync(file, lines.join("\r\n") + "\r\n");
      return file;
    });
    const whole = new GameStateStore();
    for (const f of files) await readJournalFull(f, (l) => whole.apply(l));
    const short = new GameStateStore();
    const seen: JournalLine[] = [];
    const ends: number[] = [];
    await replayJournals(short, files.map((p) => ({ path: p })), (l) => (seen.push(l), short.apply(l)), (_, end) => ends.push(end));
    await packAwayReplayed(short);
    const { footJournalContextBuffer: a, ...wholeRest } = whole.serializeJournalMergePayload();
    const { footJournalContextBuffer: b, ...shortRest } = short.serializeJournalMergePayload();
    expect(shortRest).toEqual(wholeRest);
    expect(b.map((l) => [l.timestamp, l.event])).toEqual(a.map((l) => [l.timestamp, l.event]));
    expect(seen.filter((l) => "Items" in l)).toHaveLength(2);
    expect(ends.every((e) => e > 0)).toBe(true);
    expect(short.engineering.locker?.items).toEqual(whole.engineering.locker?.items);
  });

  it("stops at the byte it is told, in the middle of a file", async () => {
    const file = path.join(dir, "until.log");
    const first = `${line(1, "Music", '"MusicTrack":"A"')}\r\n`;
    writeFileSync(file, `${first}${line(2, "Music", '"MusicTrack":"B"')}\r\n`);
    const seen: unknown[] = [];
    let end = 0;
    await replayJournals(new GameStateStore(), [{ path: file, until: first.length }], (l) => seen.push(l.MusicTrack), (_, e) => (end = e));
    expect([seen, end]).toEqual([["A"], first.length]);
  });
});

describe("a sale's systems, found by name", () => {
  const jump = (n: number, name: string): JournalLine => ({ timestamp: at(1), event: "FSDJump", StarSystem: name, SystemAddress: n, StarPos: [n, 0, 0] });
  const sale = (name: string): JournalLine => ({ timestamp: at(2), event: "SellExplorationData", Systems: [name], BaseValue: 10, Bonus: 0, TotalEarnings: 10 });

  it("takes in systems visited after the first sale, and starts over with an emptied store", () => {
    const s = new GameStateStore();
    for (const l of [jump(1, "Sale Test 1"), sale("SALE TEST 1"), jump(2, "Sale Test 2"), sale("Sale Test 2"), jump(3, "Sale Test 2"), sale("Sale Test 2")]) s.apply(l);
    expect([...s.soldExplorationBySystem].map(([a, t]) => [a, t.credits])).toEqual([[1, 10], [2, 20]]);
    s.resetAll();
    for (const l of [jump(9, "Sale Test 1"), sale("Sale Test 1")]) s.apply(l);
    expect([...s.soldExplorationBySystem.keys()]).toEqual([9]);
  });
});

describe("the small files during a replay", () => {
  it("are written once each when it is over, in their last state", () => {
    const written: string[] = [];
    writeUnlessReplaying("a", () => written.push("a0"));
    holdReplayWrites();
    for (const w of ["a1", "b1", "a2"]) writeUnlessReplaying(w[0]!, () => written.push(w));
    expect(written).toEqual(["a0"]);
    releaseReplayWrites();
    expect(written).toEqual(["a0", "a2", "b1"]);
    writeUnlessReplaying("a", () => written.push("a3"));
    releaseReplayWrites();
    expect(written).toEqual(["a0", "a2", "b1", "a3"]);
  });
});

describe("what is about this moment, when the history is exchanged", () => {
  /** Emptied by resetAll and neither saved nor kept: worked out again, or refilled by the lines after the copy. */
  const FORGOTTEN = new Set(["visitedSystemNames", "visitedAddressByName", "greenCodexMatcher"]);

  it("is every field resetAll empties that no copy holds", () => {
    const s = new GameStateStore();
    const fields = s as unknown as Record<string, unknown>;
    const mark = { marked: true };
    // Every plain field that resetAll sets, found by marking them all.
    const plain = Object.keys(fields).filter((k) => !(fields[k] instanceof Map || fields[k] instanceof Set || typeof fields[k] === "function" || k === "bodies"));
    const probe = new GameStateStore() as unknown as Record<string, unknown>;
    for (const k of plain) if (!Array.isArray(probe[k]) && (probe[k] === null || typeof probe[k] !== "object")) probe[k] = mark;
    probe.timesEmptied = probe.organicLocksRevision = 0;
    resetAll(probe as unknown as GameStateStore);
    const emptied = plain.filter((k) => probe[k] !== mark && !/Revision$|^timesEmptied$/.test(k) && (fields[k] === null || typeof fields[k] !== "object"));
    const saved = new Set(Object.keys(s.serializeJournalMergePayload()));
    for (const k of emptied) fields[k] = mark;
    const putBack = keepLive(s);
    resetAll(s);
    putBack();
    const lost = emptied.filter((k) => fields[k] !== mark && !saved.has(k) && !FORGOTTEN.has(k));
    expect(lost).toEqual([]);
    expect(emptied.length).toBeGreaterThan(25);
  });
});
