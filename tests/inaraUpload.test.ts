/**
 * Sending to Inara (server/inaraUpload.ts): when a batch goes, what is in it, and what happens when Inara says no.
 * The answers are made up here; nothing is asked of inara.cz.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearInaraCredentialsCacheForTests, forgetInaraCredentials, readInaraCredentials, saveInaraCredentials } from "../src/server/inaraCredentials";
import { InaraUploader, type InaraPostResult } from "../src/server/inaraUpload";
import { resolveInaraCredentialsPath } from "../src/server/paths";
import type { JournalLine } from "../src/shared/types";

const START = Date.parse("2026-12-20T10:00:00Z");
const KEY = "notarealkey0123456789";

function rig(over: { answer?: (events: unknown[]) => InaraPostResult; key?: string | null; fid?: string; available?: boolean } = {}) {
  let now = START;
  let on = true;
  let key = over.key === undefined ? KEY : over.key;
  let materials: Record<string, number> | null = { iron: 3 };
  let answer = over.answer ?? ((events: unknown[]): InaraPostResult => ({ status: 200, body: JSON.stringify({ header: { eventStatus: 200 }, events: events.map(() => ({ eventStatus: 200 })) }) }));
  const posts: { header: Record<string, unknown>; events: { eventName: string; eventTimestamp: string; eventData: Record<string, unknown> }[] }[] = [];
  const up = new InaraUploader({
    isAvailable: () => over.available ?? true,
    isEnabled: () => on,
    credentials: () => (key ? { apiKey: key, fid: over.fid ?? "F1", commanderName: "Tester" } : null),
    readCargo: () => ({ timestamp: "2026-12-20T10:00:00Z", event: "Cargo", Vessel: "Ship", Inventory: [] }),
    materials: () => materials,
    now: () => now,
    noTimers: true,
    post: async (_url, body) => {
      const j = JSON.parse(body) as (typeof posts)[number];
      posts.push(j);
      return answer(j.events);
    },
  });
  const line = (event: string, rest: Record<string, unknown> = {}): JournalLine => ({ timestamp: new Date(now).toISOString().replace(".000", ""), event, ...rest }) as JournalLine;
  const login = (gameversion = "4.3.0.1") => {
    for (const l of [line("Fileheader", { part: 1, gameversion }), line("Commander", { FID: "F1", Name: "Tester" }), line("LoadGame", { FID: "F1", Commander: "Tester", gameversion, Credits: 10, Loan: 0 })]) up.offer(l);
  };
  return {
    up,
    posts,
    line,
    login,
    names: (i = posts.length - 1) => posts[i]!.events.map((e) => e.eventName),
    pass: (ms: number) => void (now += ms),
    /** The clock goes to when the batch is due, and it is sent. */
    due: async () => {
      if (up.dueAt === null) return false;
      now = Math.max(now, up.dueAt);
      await up.flush();
      return true;
    },
    dueIn: () => (up.dueAt === null ? null : up.dueAt - now),
    set: (o: { on?: boolean; key?: string; materials?: Record<string, number>; answer?: typeof answer }) => {
      if (o.on !== undefined) on = o.on;
      if (o.key !== undefined) key = o.key;
      if (o.materials) materials = o.materials;
      if (o.answer) answer = o.answer;
    },
    jump: (to: string) => up.offer(line("FSDJump", { StarSystem: to, StarPos: [1, 2, 3], JumpDist: 9 })),
  };
}

describe("when a batch goes", () => {
  it("a session's start tells how things are, under the app's name and the journal's commander", async () => {
    const r = rig();
    r.login();
    expect(r.up.dueAt).toBeNull();
    r.up.offer(r.line("Location", { StarSystem: "Inara", StarPos: [1, 2, 3] }));
    expect(r.dueIn()).toBe(10_000);
    await r.due();
    expect(r.posts[0]!.header).toMatchObject({ appName: "EDEXO", isBeingDeveloped: true, APIkey: KEY, commanderName: "Tester", commanderFrontierID: "F1" });
    expect(r.names().sort()).toEqual(["setCommanderCredits", "setCommanderInventoryCargo", "setCommanderInventoryMaterials", "setCommanderTravelLocation"]);
    expect(r.up.status()).toMatchObject({ sent: 4, failed: 0, pending: 0, error: null });
  });

  it("jumps go a minute apart at least, all of them, and nothing that has not changed goes with them", async () => {
    const r = rig();
    r.login();
    r.jump("Alpha");
    await r.due();
    expect(r.names()).toContain("addCommanderTravelFSDJump");
    // The jump puts the commander there by itself.
    expect(r.names()).not.toContain("setCommanderTravelLocation");
    r.pass(20_000);
    r.jump("Beta");
    expect(r.dueIn()).toBe(40_000);
    r.pass(20_000);
    r.jump("Gamma");
    await r.due();
    expect(r.posts).toHaveLength(2);
    expect(r.posts[1]!.events.map((e) => [e.eventName, e.eventData.starsystemName])).toEqual([["addCommanderTravelFSDJump", "Beta"], ["addCommanderTravelFSDJump", "Gamma"]]);
    r.set({ materials: { iron: 4 } });
    r.pass(300_000);
    r.jump("Delta");
    await r.due();
    expect(r.names()).toEqual(expect.arrayContaining(["setCommanderInventoryMaterials", "addCommanderTravelFSDJump"]));
    expect(r.names()).toHaveLength(2);
  });

  it("leaving the game sends at once; the events stand in the journal's order", async () => {
    const r = rig();
    r.login();
    r.jump("Alpha");
    await r.due();
    r.pass(5_000);
    r.up.offer(r.line("MissionFailed", { MissionID: 1 }));
    r.pass(1_000);
    r.up.offer(r.line("Promotion", { Explore: 3 }));
    r.pass(1_000);
    r.up.offer(r.line("MissionAbandoned", { MissionID: 2 }));
    expect(r.up.dueAt).toBeNull();
    r.up.offer(r.line("Shutdown"));
    expect(r.dueIn()).toBe(0);
    await r.due();
    expect(r.names()).toEqual(["setCommanderMissionFailed", "setCommanderRankPilot", "setCommanderMissionAbandoned"]);
  });

  it("the journal read again tells how things are, never an old flight; an old session waits for the next one", async () => {
    const r = rig();
    const replay = () => {
      r.up.resetSession();
      for (const l of [r.line("Fileheader", { part: 1, gameversion: "4.3.0.1" }), r.line("LoadGame", { FID: "F1", Commander: "Tester", Credits: 10 }), r.line("FSDJump", { StarSystem: "Alpha", StarPos: [1, 2, 3] })]) r.up.observe(l);
    };
    replay();
    r.up.primed();
    await r.due();
    expect(r.names()).toContain("setCommanderTravelLocation");
    expect(r.names()).not.toContain("addCommanderTravelFSDJump");
    // Again, with nothing new in it: Inara is not asked.
    r.pass(120_000);
    replay();
    r.up.primed();
    await r.due();
    expect(r.posts).toHaveLength(1);
    r.pass(3_600_000);
    r.up.primed();
    expect(r.up.dueAt).toBeNull();
  });

  it("what comes due while a batch is under way goes after it", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((done) => (release = done));
    let sentBodies = 0;
    let now = START;
    const up = new InaraUploader({
      isAvailable: () => true,
      isEnabled: () => true,
      credentials: () => ({ apiKey: KEY, fid: "F1", commanderName: "Tester" }),
      readCargo: () => null,
      materials: () => null,
      now: () => now,
      noTimers: true,
      post: async () => {
        if (sentBodies++ === 0) await gate;
        return { status: 200, body: '{"header":{"eventStatus":200}}' };
      },
    });
    const at = (event: string, rest = {}) => up.offer({ timestamp: "2026-12-20T10:00:00Z", event, ...rest } as JournalLine);
    at("LoadGame", { FID: "F1", Commander: "Tester", gameversion: "4.3.0.1" });
    at("FSDJump", { StarSystem: "Alpha", StarPos: [1, 2, 3] });
    const first = up.flush();
    at("Shutdown");
    at("MissionFailed", { MissionID: 1 });
    await up.flush();
    expect(sentBodies).toBe(1);
    release();
    await first;
    expect(up.dueAt).toBe(now);
    now += 1;
    await up.flush();
    expect(sentBodies).toBe(2);
    expect(up.status().pending).toBe(0);
  });
});

describe("nothing goes", () => {
  it.each([
    ["from the Legacy game", {}, "3.8.0.1"],
    ["from a beta", {}, "4.3.0.1 beta"],
    ["without a key", { key: null }, "4.3.0.1"],
    ["with another commander's key", { fid: "F2" }, "4.3.0.1"],
    ["from a build Inara does not know", { available: false }, "4.3.0.1"],
  ])("%s", async (_what, over, version) => {
    const r = rig(over);
    r.login(version);
    r.jump("Alpha");
    r.up.offer(r.line("Shutdown"));
    r.up.start();
    await r.up.flush();
    expect([r.up.dueAt, r.posts.length]).toEqual([null, 0]);
  });

  it("while Send is off, and what happened then is not sent later", async () => {
    const r = rig();
    r.set({ on: false });
    r.login();
    r.jump("Alpha");
    expect(r.up.dueAt).toBeNull();
    r.set({ on: true });
    r.up.start();
    expect(r.dueIn()).toBe(0);
    await r.due();
    expect(r.names()).toContain("setCommanderTravelLocation");
    expect(r.names()).not.toContain("addCommanderTravelFSDJump");
    r.jump("Beta");
    r.up.stop();
    expect([r.up.dueAt, r.up.status().pending]).toEqual([null, 0]);
  });

  it("that is older than 30 days", async () => {
    const r = rig();
    r.login();
    r.pass(31 * 24 * 3_600_000);
    r.set({ materials: { iron: 9 } });
    r.up.offer(r.line("MissionFailed", { MissionID: 1 }));
    r.up.offer(r.line("Shutdown"));
    await r.due();
    expect(r.names()).toEqual(["setCommanderInventoryMaterials", "setCommanderMissionFailed"]);
  });
});

describe("when Inara says no", () => {
  it("not reached: it all waits, the gap grows, and then it goes", async () => {
    const r = rig({ answer: () => ({ status: 0, body: "" }) });
    r.login();
    r.jump("Alpha");
    await r.due();
    expect(r.dueIn()).toBe(60_000);
    expect(r.up.status()).toMatchObject({ pending: 1, sent: 0, error: "Inara cannot be reached." });
    // Leaving the game does not cut the wait short.
    r.up.offer(r.line("Shutdown"));
    expect(r.dueIn()).toBe(60_000);
    r.set({ answer: () => ({ status: 503, body: "<html>" }) });
    await r.due();
    expect(r.dueIn()).toBe(120_000);
    expect(r.up.status().error).toContain("HTTP 503");
    r.set({ answer: () => ({ status: 200, body: '{"header":{"eventStatus":200}}' }) });
    await r.due();
    expect(r.names()).toContain("addCommanderTravelFSDJump");
    expect(r.up.status()).toMatchObject({ pending: 0, error: null });
  });

  it("the key refused: its words are shown, and it is not asked again until something is changed", async () => {
    const r = rig({ answer: () => ({ status: 200, body: '{"header":{"eventStatus":400,"eventStatusText":"Invalid API key."}}' }) });
    r.login();
    r.jump("Alpha");
    await r.due();
    expect(r.up.status()).toMatchObject({ pending: 0, error: "Inara did not accept this: Invalid API key." });
    r.pass(3_600_000);
    r.jump("Beta");
    r.up.offer(r.line("Shutdown"));
    expect([r.up.dueAt, r.posts.length]).toEqual([null, 1]);
    r.set({ key: "anotherkey0123456789", answer: () => ({ status: 200, body: '{"header":{"eventStatus":200}}' }) });
    r.up.start();
    await r.due();
    expect(r.posts).toHaveLength(2);
    expect(r.up.status().error).toBeNull();
  });

  it("asked too much: an hour's pause, and nothing is lost", async () => {
    const r = rig({ answer: () => ({ status: 200, body: '{"header":{"eventStatus":400,"eventStatusText":"Too many requests, please try it later."}}' }) });
    r.login();
    r.jump("Alpha");
    await r.due();
    expect([r.dueIn(), r.up.status().pending]).toEqual([3_600_000, 1]);
  });

  it("one event refused is counted and not sent again", async () => {
    const r = rig({ answer: (events) => ({ status: 200, body: JSON.stringify({ header: { eventStatus: 200 }, events: events.map((_, i) => ({ eventStatus: i ? 200 : 400 })) }) }) });
    r.login();
    r.jump("Alpha");
    await r.due();
    const all = r.posts[0]!.events.length;
    expect(r.up.status()).toMatchObject({ sent: all - 1, failed: 1, pending: 0 });
    r.pass(120_000);
    r.up.offer(r.line("Shutdown"));
    await r.due();
    expect(r.posts).toHaveLength(1);
  });
});

describe("the key", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "edexo-inara-"));
    vi.stubEnv("EDEXO_USER_DATA_DIR", dir);
    clearInaraCredentialsCacheForTests();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    clearInaraCredentialsCacheForTests();
    rmSync(dir, { recursive: true, force: true });
  });

  it("is kept in its own file with the commander it is for, and is gone when forgotten", () => {
    expect(resolveInaraCredentialsPath().startsWith(dir)).toBe(true);
    const who = { fid: "F1", name: "Tester" };
    expect(saveInaraCredentials("  ", who)).toMatchObject({ ok: false });
    expect(saveInaraCredentials("not a key!", who)).toMatchObject({ ok: false });
    expect(saveInaraCredentials(KEY, { fid: null, name: null })).toMatchObject({ ok: false });
    expect(readInaraCredentials()).toBeNull();
    expect(saveInaraCredentials(` ${KEY} `, who)).toEqual({ ok: true });
    clearInaraCredentialsCacheForTests();
    expect(readInaraCredentials()).toEqual({ apiKey: KEY, fid: "F1", commanderName: "Tester" });
    expect(readFileSync(resolveInaraCredentialsPath(), "utf8")).toContain(KEY);
    forgetInaraCredentials();
    clearInaraCredentialsCacheForTests();
    expect(readInaraCredentials()).toBeNull();
  });

  it("never comes back to the page", () => {
    const r = rig();
    expect(JSON.stringify(r.up.status())).not.toContain(KEY);
    expect(r.up.status().keyHint).toBe(KEY.slice(-4));
  });
});
