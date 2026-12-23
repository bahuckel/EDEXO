/**
 * Sending live events to EDEXO-API (owner 2026-12-06): the EDDN messages, filtered to what the service keeps, batched,
 * gzipped, under an install token, without the commander's name; backing off when the service can't be reached.
 */
import { describe, expect, it, vi } from "vitest";
import { gunzipSync } from "node:zlib";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EdexoApiInstall, type EdexoApiPostResult } from "../src/server/edexoApiInstall.js";
import { EdexoApiUploader, edexoApiWants } from "../src/server/edexoApiUploader.js";
import type { JournalLine } from "../src/shared/types.js";

const line = (over: Record<string, unknown>): JournalLine =>
  ({ timestamp: "2026-12-06T12:00:00Z", ...over }) as unknown as JournalLine;
const FILEHEADER = line({ event: "Fileheader", part: 1, Odyssey: true, gameversion: "4.4.1.1", build: "r332841/r0 " });
const LOADGAME = line({ event: "LoadGame", Commander: "TestCmdr", Horizons: true, Odyssey: true, gameversion: "4.4.1.1", build: "r332841/r0 " });
const SYS = { name: "Tegnae DG-X d1-9", address: 323523254163 };
const JUMP = line({ event: "FSDJump", StarSystem: SYS.name, SystemAddress: SYS.address, StarPos: [-1234.5, 56.25, 7890.125], FuelLevel: 20 });
const SCAN = line({ event: "Scan", ScanType: "Detailed", StarSystem: SYS.name, SystemAddress: SYS.address, BodyName: "Tegnae DG-X d1-9 1", BodyID: 3, PlanetClass: "Icy body" });
const DOCKED = line({ event: "Docked", StationName: "X", StationType: "Coriolis", MarketID: 1, StarSystem: SYS.name, SystemAddress: SYS.address });

type Call = { url: string; body: Buffer | string; headers: Record<string, string> };

function harness(opts: { enabled?: () => boolean; replies?: Array<{ status: number; body?: string }>; market?: unknown } = {}) {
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
    readMarket: () => opts.market ?? null,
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
