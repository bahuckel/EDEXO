/**
 * Sending live events to EDEXO-API (owner 2026-12-06): the EDDN messages, filtered to what the service keeps, batched,
 * gzipped, under an install token, without the commander's name; backing off when the service can't be reached.
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { gunzipSync } from "node:zlib";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EdexoApiInstall, type EdexoApiPostResult } from "../src/server/edexoApiInstall.js";
import { EdexoApiUploader, edexoApiWants } from "../src/server/edexoApiUploader.js";
import type { JournalLine } from "../src/shared/types.js";

const line = (over: Record<string, unknown>): JournalLine =>
  ({ timestamp: "2026-12-06T12:00:00Z", ...over }) as unknown as JournalLine;
const FILEHEADER = line({ event: "Fileheader", part: 1, Odyssey: true, gameversion: "4.4.1.1", build: "r332841/r0 " });
const LOADGAME = line({ event: "LoadGame", Commander: "TestCmdr", Horizons: true, Odyssey: true, gameversion: "4.4.1.1", build: "r332841/r0 " });
const SYS = { name: "Bleetheau DG-X d1-9", address: 324060125203 };
const JUMP = line({ event: "FSDJump", StarSystem: SYS.name, SystemAddress: SYS.address, StarPos: [-1234.5, 56.25, 7890.125], FuelLevel: 20 });
const SCAN = line({ event: "Scan", ScanType: "Detailed", StarSystem: SYS.name, SystemAddress: SYS.address, BodyName: "Bleetheau DG-X d1-9 1", BodyID: 3, PlanetClass: "Icy body" });
const DOCKED = line({ event: "Docked", StationName: "X", StationType: "Coriolis", MarketID: 1, StarSystem: SYS.name, SystemAddress: SYS.address });

type Call = { url: string; body: Buffer | string; headers: Record<string, string> };

function harness(
  opts: { enabled?: () => boolean; replies?: Array<{ status: number; body?: string }>; market?: unknown; readMarket?: () => unknown } = {},
) {
  const dir = mkdtempSync(path.join(tmpdir(), "edexo-api-up-"));
  const calls: Call[] = [];
  const replies = [...(opts.replies ?? [])];
  const clock = { t: 1_000_000 };
  const results: Array<[boolean, number]> = [];
  const install = new EdexoApiInstall({
    tokenFile: path.join(dir, "token.json"),
    post: async (url, body, headers): Promise<EdexoApiPostResult> => {
      calls.push({ url, body, headers });
      if (replies.length) {
        const r = replies.shift()!;
        return { status: r.status, body: r.body ?? "" };
      }
      return url.endsWith("/v1/install") ? { status: 200, body: JSON.stringify({ token: "tok123" }) } : { status: 200, body: "{}" };
    },
  });
  const up = new EdexoApiUploader({
    isEnabled: opts.enabled ?? (() => true),
    readMarket: opts.readMarket ?? (() => opts.market ?? null),
    install,
    noTimers: true,
    now: () => clock.t,
    onResult: (ok, n) => results.push([ok, n]),
  });
  for (const l of [FILEHEADER, LOADGAME]) up.observe(l);
  return { up, calls, clock, results, dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

type Sent = { header: Record<string, unknown>; message: Record<string, unknown> };
const uploaded = (c: Call) => JSON.parse(gunzipSync(c.body as Buffer).toString("utf8")) as { messages: Sent[] };

describe("EDEXO-API sender", () => {
  it("keeps only what EDEXO-API uses", () => {
    expect(edexoApiWants("journal/1", "Scan")).toBe(true);
    expect(edexoApiWants("journal/1", "Docked")).toBe(false);
    expect(edexoApiWants("navroute/1", "NavRoute")).toBe(true);
    // Markets since 2026-12-11 (owner: EDEXO sends market data through EDEXO-API and EDDN).
    expect(edexoApiWants("commodity/3", "")).toBe(true);
    // Biology since 2026-12-10 (owner: keep other commanders' biology in EDEXO-API).
    expect(edexoApiWants("codexentry/1", "CodexEntry")).toBe(true);
    expect(edexoApiWants("scanorganic/1", "ScanOrganic")).toBe(true);
  });

  it("batches, gets a token once, sends gzipped without the commander's name", async () => {
    const h = harness();
    h.up.offer(JUMP);
    h.up.offer(SCAN);
    h.up.offer(DOCKED); // EDDN would take it; EDEXO-API does not keep stations yet
    expect(h.up.pending).toBe(2);
    await h.up.flush();
    expect(h.calls.map((c) => c.url.replace(/^.*\/v1/, "/v1"))).toEqual(["/v1/install", "/v1/upload"]);
    const up = h.calls[1]!;
    expect(up.headers.authorization).toBe("Bearer tok123");
    expect(up.headers["content-encoding"]).toBe("gzip");
    const { messages } = uploaded(up);
    expect(messages.map((m) => m.message.event)).toEqual(["FSDJump", "Scan"]);
    for (const m of messages) {
      expect(m.header.uploaderID).toBeUndefined();
      expect(m.header.gameversion).toBe("4.4.1.1");
      expect(JSON.stringify(m)).not.toContain("TestCmdr");
    }
    expect(h.up.pending).toBe(0);
    expect(h.results).toEqual([[true, 2]]);
    expect(JSON.parse(readFileSync(path.join(h.dir, "token.json"), "utf8")).token).toBe("tok123");
    // The token is kept: the next batch asks for no new one.
    h.up.offer(JUMP);
    await h.up.flush();
    expect(h.calls.filter((c) => c.url.endsWith("/v1/install"))).toHaveLength(1);
    h.cleanup();
  });

  it("sends the commander's market (Market.json) as commodity/3, once per change (owner 2026-12-11)", async () => {
    const market = {
      timestamp: "2026-12-06T12:00:00Z",
      event: "Market",
      MarketID: 3228342528,
      StationName: "Ohm City",
      StarSystem: SYS.name,
      Items: [{ id: 1, Name: "$tritium_name;", Category: "$MARKET_category_chemicals;", BuyPrice: 51000, SellPrice: 50000, MeanPrice: 50500,
        StockBracket: 2, DemandBracket: 0, Stock: 900, Demand: 0, Consumer: false, Producer: true, Rare: false }],
    };
    const h = harness({ market });
    const ev = line({ event: "Market", MarketID: 3228342528, StationName: "Ohm City", StarSystem: SYS.name });
    h.up.offer(ev);
    h.up.offer(ev); // the screen opened again, nothing changed
    expect(h.up.pending).toBe(1);
    await h.up.flush();
    const { messages } = uploaded(h.calls[1]!);
    expect(messages[0]!.message).toMatchObject({ marketId: 3228342528, stationName: "Ohm City", commodities: [{ name: "tritium", stock: 900 }] });
    expect(JSON.stringify(messages)).not.toContain("TestCmdr");
    h.cleanup();
  });

  it("sends nothing while off, and nothing from the Legacy game", async () => {
    const off = harness({ enabled: () => false });
    off.up.offer(JUMP);
    expect(off.up.pending).toBe(0);
    off.cleanup();
    const legacy = harness();
    legacy.up.observe(line({ event: "Fileheader", gameversion: "3.8.0.407", build: "r1" }));
    legacy.up.offer(JUMP);
    expect(legacy.up.pending).toBe(0);
    legacy.cleanup();
  });

  it("waits when the service can't be reached, and gets a new token after a 401", async () => {
    const h = harness({ replies: [{ status: 200, body: JSON.stringify({ token: "old" }) }, { status: 0 }] });
    h.up.offer(JUMP);
    await h.up.flush(); // install ok, upload unreachable
    expect(h.up.pending).toBe(1);
    await h.up.flush(); // still inside the minute: nothing asked
    expect(h.calls).toHaveLength(2);
    h.clock.t += 61_000;
    // The service forgot the install: 401, then a fresh install and the upload.
    const h2 = harness({ replies: [{ status: 200, body: JSON.stringify({ token: "old" }) }, { status: 401 }] });
    h2.up.offer(JUMP);
    await h2.up.flush();
    expect(JSON.parse(readFileSync(path.join(h2.dir, "token.json"), "utf8")).token).toBeNull();
    h2.clock.t += 61_000;
    await h2.up.flush();
    expect(h2.calls.map((c) => c.url.replace(/^.*\/v1/, "/v1"))).toEqual(["/v1/install", "/v1/upload", "/v1/install", "/v1/upload"]);
    expect(h2.up.pending).toBe(0);
    await h.up.flush(); // the first one, a minute later: sent
    expect(h.up.pending).toBe(0);
    h.cleanup();
    h2.cleanup();
  });

  /** A market of its own size: `kb` thousand bytes of goods. */
  const bigMarket = (id: number, kb: number) => ({
    timestamp: "2026-12-06T12:00:00Z",
    event: "Market",
    MarketID: id,
    StationName: `Port ${id}`,
    StarSystem: SYS.name,
    Items: Array.from({ length: kb * 5 }, (_, i) => ({ id: i, Name: `$good${id}_${i}_name;`, Category: "$MARKET_category_metals;", BuyPrice: i * 7, SellPrice: i * 11,
      MeanPrice: i * 9, StockBracket: 2, DemandBracket: 0, Stock: i, Demand: 0, Consumer: false, Producer: true, Rare: false })),
  });
  const waiting = (n: number, kb: number, replies: Array<{ status: number }> = []) => {
    let market: unknown = null;
    const h = harness({ readMarket: () => market, replies: replies.length ? [{ status: 200, body: JSON.stringify({ token: "t" }) }, ...replies] : [] });
    for (let i = 1; i <= n; i++) {
      market = bigMarket(i, kb);
      h.up.offer(line({ event: "Market", MarketID: i, StationName: `Port ${i}`, StarSystem: SYS.name }));
    }
    const ids = () => h.calls.filter((c) => c.url.endsWith("/v1/upload")).map((c) => uploaded(c).messages.map((m) => m.message.marketId));
    return { ...h, ids };
  };

  it("sends a long outage's markets in batches the service takes, every one once and in order", async () => {
    const h = waiting(40, 100);
    expect(h.up.pending).toBe(40);
    for (let i = 0; i < 40 && h.up.pending; i++) await h.up.flush();
    const sent = h.ids();
    expect(sent.length).toBeGreaterThan(1);
    expect(sent.flat()).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    for (const c of h.calls.filter((x) => x.url.endsWith("/v1/upload"))) {
      expect((c.body as Buffer).length).toBeLessThan(256 * 1024);
      expect(gunzipSync(c.body as Buffer).length).toBeLessThan(1_100_000);
    }
    expect(h.up.stats).toMatchObject({ sent: 40, failed: 0, dropped: 0 });
    h.cleanup();
  });

  it("halves a batch the service still finds too big, and gives up on a single message only", async () => {
    const h = waiting(4, 1, [{ status: 413 }, { status: 413 }, { status: 413 }, { status: 200 }]);
    await h.up.flush(); // 4, 2, 1: that one is too big by itself
    expect(h.ids()).toEqual([[1, 2, 3, 4], [1, 2], [1]]);
    expect(h.up.pending).toBe(3);
    await h.up.flush();
    expect(h.ids().at(-1)).toEqual([2, 3, 4]);
    expect(h.up.stats).toMatchObject({ sent: 3, failed: 1 });
    expect(h.results).toEqual([[false, 1], [true, 3]]);
    h.cleanup();
  });

  it("sends no smaller batch once it was switched off, and keeps nothing", async () => {
    let on = true;
    let sent = 0;
    const up = new EdexoApiUploader({
      isEnabled: () => on,
      noTimers: true,
      install: { send: async () => ((sent++, (on = false), { status: 413, body: "" })) },
    });
    for (const l of [FILEHEADER, LOADGAME]) up.observe(l);
    for (let i = 1; i <= 4; i++) up.offer(line({ ...JUMP, SystemAddress: i }));
    await up.flush();
    expect([sent, up.pending]).toEqual([1, 0]);
  });

  it("keeps a message that came while a full queue was being sent", async () => {
    let answer: (r: EdexoApiPostResult) => void = () => {};
    const got: unknown[] = [];
    const up = new EdexoApiUploader({
      isEnabled: () => true,
      noTimers: true,
      install: { send: (_route, body) => ((got.push(body), new Promise<EdexoApiPostResult>((ok) => (answer = ok)))) },
    });
    for (const l of [FILEHEADER, LOADGAME]) up.observe(l);
    const jump = (i: number) => line({ ...JUMP, SystemAddress: i, timestamp: `2026-12-06T12:00:00Z` });
    for (let i = 1; i <= 2000; i++) up.offer(jump(i)); // the first batch is on its way since number 200
    up.offer(jump(2001)); // full: the oldest goes, one of those being sent
    expect(up.pending).toBe(2000);
    answer({ status: 200, body: "{}" });
    await vi.waitFor(() => expect(up.pending).toBe(1801)); // 201 to 2001, none lost
    expect((got[0] as { messages: unknown[] }).messages).toHaveLength(200);
  });

  it("sends what waited as soon as EDEXO-API is back, not after the rest of its backoff (owner 2026-12-12)", async () => {
    const h = harness({ replies: [{ status: 200, body: JSON.stringify({ token: "t" }) }, { status: 0 }, { status: 200, body: "{}" }] });
    h.up.offer(JUMP);
    await h.up.flush(); // unreachable: waits a minute
    await h.up.flush();
    expect(h.calls).toHaveLength(2);
    expect(h.up.pending).toBe(1);
    h.up.retryNow(); // the watcher saw it answer again
    await vi.waitFor(() => expect(h.up.pending).toBe(0));
    expect(h.calls).toHaveLength(3);
    h.cleanup();
  });
});

describe("EDEXO closes with events still waiting", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "edexo-api-kept-"));
  const keepFile = path.join(dir, "waiting.json");
  afterEach(() => rmSync(keepFile, { force: true }));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** One run of the app; `answer`: what the service says, null for nothing at all. */
  const run = (answer: number | null, enabled = true) => {
    const got: unknown[] = [];
    const up = new EdexoApiUploader({
      isEnabled: () => enabled,
      noTimers: true,
      keepFile,
      install: {
        send: async (_route, body) => {
          got.push(...(body as { messages: Sent[] }).messages.map((m) => m.message.event));
          return answer === null ? new Promise<EdexoApiPostResult>(() => {}) : { status: answer, body: "{}" };
        },
      },
    });
    for (const l of [FILEHEADER, LOADGAME]) up.observe(l);
    return { up, got };
  };

  it("sends them on the way out", async () => {
    const a = run(200);
    a.up.offer(JUMP);
    a.up.offer(SCAN);
    await a.up.close();
    expect(a.got).toEqual(["FSDJump", "Scan"]);
    expect(existsSync(keepFile)).toBe(false);
  });

  it("keeps what did not get through for the next start, without the commander's name", async () => {
    const a = run(0);
    a.up.offer(JUMP);
    a.up.offer(SCAN);
    await a.up.close();
    expect(readFileSync(keepFile, "utf8")).not.toContain("TestCmdr");
    const b = run(200);
    expect(b.up.pending).toBe(2);
    await b.up.flush();
    expect(b.got).toEqual(["FSDJump", "Scan"]);
    expect(existsSync(keepFile)).toBe(false);
    expect(run(200).up.pending).toBe(0);
  });

  it("keeps no message that got through at the last close, when more waited than one batch takes", async () => {
    const a = run(0);
    a.up.offer(JUMP);
    for (let i = 1; i < 300; i++) a.up.offer(SCAN);
    await a.up.close();
    const b = run(200);
    expect(b.up.pending).toBe(300);
    await b.up.close();
    const left = 300 - b.got.length;
    expect(left).toBeGreaterThan(0);
    expect(run(200).up.pending).toBe(left);
  });

  it("is not held up by a service that does not answer", async () => {
    const a = run(null);
    a.up.offer(JUMP);
    const t0 = Date.now();
    await a.up.close(30);
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(run(200).up.pending).toBe(1);
  });

  it("sends nothing of it once the commander switched the sending off", async () => {
    const a = run(0);
    a.up.offer(JUMP);
    await a.up.close();
    const b = run(200, false);
    await b.up.flush();
    expect(b.got).toEqual([]);
    expect(existsSync(keepFile)).toBe(false);
  });

  it("starts with nothing when the file cannot be read", () => {
    for (const text of ["{ torn", "[]", '{"messages":[null,{"message":1}]}']) {
      writeFileSync(keepFile, text);
      expect(run(200).up.pending).toBe(0);
    }
  });
});
