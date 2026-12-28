/**
 * Reading from EDEXO-API (owner 2026-12-06): asked first where its data is whole, Spansh / EDSM as the fallback; a
 * service that can't be reached is left alone for a while (the breaker).
 */
import { gameEnglishNames } from "../src/server/journalEnglish.js";
import { describe, expect, it } from "vitest";
import { EdexoApiClient, edexoApiSystemAsSpansh, type EdexoApiBoxelSystem, type EdexoApiReply } from "../src/server/edexoApiClient.js";
import { resetFronts, setFrontsFromHealth } from "../src/server/edexoApiFronts.js";
import { createBoxelLookups, sinceFor, WHOLE_EVERY_MS } from "../src/server/boxelLookup.js";
import { GALAXY_SEARCH_TIMEOUT_MS } from "../src/server/galaxySearchKnownBodies.js";
import { edexoApiTradeRoutes, TRADE_SEARCH_TIMEOUT_MS } from "../src/server/edexoApiReads.js";

const isPlant = (g: string) => ["Bacterium"].includes(g);

function client(replies: Array<EdexoApiReply | ((url: string) => EdexoApiReply)>) {
  const urls: string[] = [];
  const clock = { t: 1_000_000 };
  const c = new EdexoApiClient({
    base: "http://api.test",
    now: () => clock.t,
    isEnabled: () => true,
    get: async (url) => {
      urls.push(url);
      const r = replies.length > 1 ? replies.shift()! : replies[0]!;
      return typeof r === "function" ? r(url) : r;
    },
  });
  return { c, urls, clock };
}

const sys = (n: number, bodyList: EdexoApiBoxelSystem["bodyList"] = []): EdexoApiBoxelSystem => ({
  n,
  id64: String(8_480_706_851 + n * 2 ** 35),
  name: `Eol Prou AB-C d1-${n}`,
  x: 1,
  y: 2,
  z: 3,
  mainStar: "K (Yellow-Orange) Star",
  bodies: bodyList.length,
  bodyList,
});
const b = (bodyId: number, name: string | null, kind: number, type: string, terraform: number | null = null, main = false) => ({
  bodyId,
  name,
  kind,
  type,
  terraform,
  main,
  bio: null,
  genera: null,
});
const ok = (body: unknown): EdexoApiReply => ({ status: 200, body: JSON.stringify(body) });

describe("EDEXO-API reader", () => {
  it("404 is an answer; not reached opens the breaker, which closes again later", async () => {
    const { c, urls, clock } = client([{ status: 404, body: "{}" }, { status: 0, body: "" }, ok({ a: 1 })]);
    expect(await c.getJson("/v1/system/1")).toBeNull();
    expect(c.usable).toBe(true);
    expect(await c.getJson("/v1/system/1")).toBeUndefined();
    expect(c.usable).toBe(false);
    expect(await c.getJson("/v1/system/1")).toBeUndefined(); // not asked while open
    expect(urls).toHaveLength(2);
    // A first failure opens it for half a minute only (review 2026-12-11 A7).
    clock.t += 30_000;
    expect(await c.getJson("/v1/system/1")).toEqual({ a: 1 });
    expect(urls[0]).toBe("http://api.test/v1/system/1");
  });

  it("the breaker: failures in a row open it longer; a 400 opens nothing; a 429 pauses that kind of request only (A7)", async () => {
    const { c, urls, clock } = client([
      { status: 400, body: "{}" },
      ok({ a: 1 }),
      { status: 429, body: "" },
      ok({ b: 2 }),
      { status: 500, body: "" },
      { status: 0, body: "" },
      ok({ c: 3 }),
    ]);
    expect(await c.getJson("/v1/boxel/x")).toBeUndefined(); // 400: that request falls back
    expect(c.usable).toBe(true);
    expect(await c.getJson("/v1/system/1")).toEqual({ a: 1 });
    expect(await c.getJson("/v1/boxel/x")).toBeUndefined(); // 429
    expect(await c.getJson("/v1/boxel/y")).toBeUndefined(); // paused, not asked
    expect(await c.getJson("/v1/system/2")).toEqual({ b: 2 }); // another kind still asked
    expect(urls).toHaveLength(4);
    expect(await c.getJson("/v1/system/3")).toBeUndefined(); // 500: half a minute
    clock.t += 30_000;
    expect(await c.getJson("/v1/system/3")).toBeUndefined(); // a second in a row: 5 minutes
    clock.t += 60_000;
    expect(c.usable).toBe(false);
    clock.t += 4 * 60_000;
    expect(await c.getJson("/v1/system/3")).toEqual({ c: 3 });
  });

  it("a 429 with Retry-After pauses that kind for those seconds only, a minute at most (owner 2026-12-14)", async () => {
    const { c, urls, clock } = client([
      { status: 429, body: "", retryAfterS: 4 },
      ok({ a: 1 }),
      { status: 429, body: "", retryAfterS: 3600 },
      ok({ b: 2 }),
    ]);
    expect(await c.getJson("/v1/boxel/x")).toBeUndefined();
    clock.t += 3_000;
    expect(await c.getJson("/v1/boxel/x")).toBeUndefined(); // still paused: not asked
    expect(urls).toHaveLength(1);
    clock.t += 1_000;
    expect(await c.getJson("/v1/boxel/x")).toEqual({ a: 1 });
    expect(await c.getJson("/v1/boxel/y")).toBeUndefined(); // told an hour: capped at a minute
    clock.t += 59_000;
    expect(await c.getJson("/v1/boxel/y")).toBeUndefined();
    clock.t += 1_000;
    expect(await c.getJson("/v1/boxel/y")).toEqual({ b: 2 });
    expect(urls).toHaveLength(4);
  });

  it("an EDEXO-API system reads like a Spansh search result (full body names, terraforming words)", () => {
    const s = edexoApiSystemAsSpansh({
      ...sys(4, [b(0, null, 1, "K (Yellow-Orange) Star", null, true), b(1, null, 3, "Barycentre"), b(3, "1 a", 2, "Water world", 1)]),
      fssBodies: 7,
    });
    expect(s.id64).toBe(8_480_706_851 + 4 * 2 ** 35);
    expect(s.body_count).toBe(7);
    // The game's own count is told apart from the number of bodies listed.
    expect(s.fss_count).toBe(7);
    expect(edexoApiSystemAsSpansh(sys(5))).not.toHaveProperty("fss_count");
    expect(edexoApiSystemAsSpansh(sys(5, [b(1, null, 3, "Barycentre"), b(2, "1", 2, "Icy body")])).body_count).toBe(1);
    expect(s.bodies).toEqual([
      { name: "Eol Prou AB-C d1-4", type: "Star", subtype: "K (Yellow-Orange) Star", is_main_star: true },
      { name: "Eol Prou AB-C d1-4 1 a", type: "Planet", subtype: "Water world", is_main_star: false, terraforming_state: "Candidate for terraforming" },
    ]);
  });
});

describe("a boxel looked up on EDEXO-API first", () => {
  it("reads every page from EDEXO-API and asks neither Spansh nor EDSM: its answer is the whole of it (owner 2026-12-10)", async () => {
    const pages = [
      ok({ prefix: "Eol Prou AB-C d1-", count: 3, top: 9, next: 5, systems: [sys(0, [b(0, null, 1, "K (Yellow-Orange) Star", null, true), b(2, "1", 2, "Earth-like world", 1)]), sys(4)] }),
      ok({ prefix: "Eol Prou AB-C d1-", count: 3, top: 9, next: null, systems: [sys(9)] }),
    ];
    const { c, urls } = client(pages);
    const fetched: string[] = [];
    const fetchImpl = (async (url: string) => {
      fetched.push(url);
      // EDSM knows one more (number 12) than EDEXO-API.
      return new Response(JSON.stringify([{ name: "Eol Prou AB-C d1-12", id64: 5, primaryStar: { type: "M (Red dwarf) Star" } }]), { status: 200 });
    }) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0, edexoApi: c });
    expect(l.start("Eol Prou AB-C d1-5")).toBe(true);
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(urls.map((u) => u.replace("http://api.test", ""))).toEqual([
      "/v1/boxel?prefix=Eol%20Prou%20AB-C%20d1-&from=0&limit=1000",
      "/v1/boxel?prefix=Eol%20Prou%20AB-C%20d1-&from=5&limit=1000",
    ]);
    expect(fetched).toEqual([]);
    const rec = l.get("Eol Prou AB-C d1-")!;
    expect(rec.source).toBe("edexo-api");
    expect(rec.complete).toBe(true);
    expect(Object.keys(rec.systems).sort()).toEqual(["0", "4", "9"]);
    expect(rec.systems["0"]!.mainStar).toBe("K");
    expect(rec.systems["0"]!.notables).toEqual([{ kind: "earthlike", n: 1 }]);
    expect(rec.systems["0"]!.bodyTypes).toContain("terraformable");
    expect(rec.systems["0"]!.pos).toEqual([1, 2, 3]);
    expect(rec.edsmExtra).toBeUndefined();
    expect(l.status()?.note).toBe("3 systems known (EDEXO-API); the rest are not there.");
  });

  it("a boxel page's species seen per body become the system's logged species (review 2026-12-11 A5)", async () => {
    gameEnglishNames(process.cwd());
    const page = ok({
      prefix: "Eol Prou AB-C d1-",
      count: 1,
      top: 0,
      next: null,
      systems: [sys(0, [b(0, null, 1, "K (Yellow-Orange) Star", null, true), b(2, "1", 2, "Rocky body")])],
      bio: { [String(8_480_706_851)]: { 2: [{ species: "$Codex_Ent_Bacterial_04_Name;", variant: "$Codex_Ent_Bacterial_04_Antimony_Name;" }] } },
    });
    const { c } = client([page]);
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl: (async () => new Response("[]")) as unknown as typeof fetch, gapMs: 0, edexoApi: c });
    l.start("Eol Prou AB-C d1-0");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(l.get("Eol Prou AB-C d1-")!.systems["0"]!.species).toEqual(["Bacterium Acies"]);
  });

  it("falls back to Spansh when EDEXO-API can't be reached, and doesn't ask it again for a while", async () => {
    const { c, urls } = client([{ status: 0, body: "" }]);
    const spansh: string[] = [];
    const fetchImpl = (async (url: string) => {
      spansh.push(url);
      if (url.startsWith("https://spansh.co.uk")) return new Response(JSON.stringify({ count: 0, results: [] }), { status: 200 });
      return new Response("[]", { status: 200 });
    }) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0, edexoApi: c });
    l.start("Eol Prou AB-C d1-5");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(spansh[0]).toBe("https://spansh.co.uk/api/systems/search");
    expect(l.get("Eol Prou AB-C d1-")?.source).toBeUndefined();
    l.start("Eol Prou AB-C d2-5");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(urls).toHaveLength(1);
  });

  it("an empty answer or an unknown boxel is final: Spansh not asked (owner 2026-12-10: its 'no record' is the answer)", async () => {
    for (const answer of [ok({ prefix: "Eol Prou AB-C d1-", count: 0, top: null, next: null, systems: [] }), { status: 404, body: "" }]) {
      const { c } = client([answer]);
      const spansh: string[] = [];
      const fetchImpl = (async (url: string) => {
        spansh.push(url);
        return new Response("[]", { status: 200 });
      }) as unknown as typeof fetch;
      const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0, edexoApi: c });
      l.start("Eol Prou AB-C d1-5");
      while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
      expect(spansh).toEqual([]);
      const rec = l.get("Eol Prou AB-C d1-")!;
      expect(rec.source).toBe("edexo-api");
      expect(rec.systems).toEqual({});
      expect(l.status()?.note).toBe("EDEXO-API knows none of this boxel's systems.");
    }
  });

  it("a whole earlier EDEXO-API look-up asks only what changed since, a week and a day before it (P4)", async () => {
    const t0 = Date.parse("2026-12-13T10:00:00Z");
    let t = t0;
    let second = false;
    const { c, urls } = client([
      (url) =>
        second
          ? ok({ prefix: "Eol Prou AB-C d1-", count: 3, top: 9, next: null, systems: [sys(4, [b(0, null, 1, "M (Red dwarf) Star", null, true)])] })
          : url.includes("from=0")
            ? ok({ prefix: "Eol Prou AB-C d1-", count: 3, top: 9, next: null, systems: [sys(0), sys(4), sys(9)] })
            : { status: 500, body: "" },
    ]);
    const l = createBoxelLookups({ filePath: null, isPlant, gapMs: 0, edexoApi: c, now: () => t });
    l.start("Eol Prou AB-C d1-5");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(Object.keys(l.get("Eol Prou AB-C d1-")!.systems).sort()).toEqual(["0", "4", "9"]);
    second = true;
    t = t0 + 3 * 86_400_000;
    l.start("Eol Prou AB-C d1-5");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(urls[1]).toContain(`&since=${encodeURIComponent(new Date(t0 - 8 * 86_400_000).toISOString())}`);
    const rec = l.get("Eol Prou AB-C d1-")!;
    // Every system kept, the changed one replaced.
    expect(Object.keys(rec.systems).sort()).toEqual(["0", "4", "9"]);
    expect(rec.systems["4"]!.mainStar).toBe("M");
    expect(rec.fetchedAt).toBe(new Date(t).toISOString());
    expect(l.status()?.note).toBe("3 systems known (EDEXO-API); 1 changed since the last look-up.");
    expect(sinceFor("not a time")).toBeNull();
  });

  it("a since= page whose count does not add up, or a week since the last whole read, reads the boxel whole (review 2026-12-15 L1)", async () => {
    const t0 = Date.parse("2026-12-13T10:00:00Z");
    let t = t0;
    let round = 0;
    const whole3 = { prefix: "Eol Prou AB-C d1-", count: 3, top: 9, next: null, systems: [sys(0), sys(4), sys(9)] };
    const whole5 = { prefix: "Eol Prou AB-C d1-", count: 5, top: 12, next: null, systems: [sys(0), sys(4), sys(7), sys(9), sys(12)] };
    const { c, urls } = client([
      (url) => {
        if (round === 0) return ok(whole3);
        // the service took in systems 7 and 12 late, dated years back: the since= page has none of them, its count has
        if (url.includes("since=")) return ok({ prefix: "Eol Prou AB-C d1-", count: 5, top: 12, next: null, systems: [] });
        return ok(whole5);
      },
    ]);
    const l = createBoxelLookups({ filePath: null, isPlant, gapMs: 0, edexoApi: c, now: () => t });
    const look = async () => {
      l.start("Eol Prou AB-C d1-5");
      while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    };
    await look();
    expect(l.get("Eol Prou AB-C d1-")!.wholeAt).toBe(new Date(t0).toISOString());
    round = 1;
    t = t0 + 2 * 86_400_000;
    await look();
    expect(urls[1]).toContain("since=");
    expect(urls[2]).not.toContain("since=");
    expect(Object.keys(l.get("Eol Prou AB-C d1-")!.systems).sort()).toEqual(["0", "12", "4", "7", "9"]);
    expect(l.get("Eol Prou AB-C d1-")!.wholeAt).toBe(new Date(t).toISOString());
    // counts agree now: a since= page only
    const asked = urls.length;
    t = t0 + 4 * 86_400_000;
    await look();
    expect(urls.length).toBe(asked + 1);
    expect(urls[asked]).toContain("since=");
    // a week after the last whole read: whole again, no since=
    t = t0 + 2 * 86_400_000 + WHOLE_EVERY_MS + 1;
    await look();
    expect(urls[urls.length - 1]).not.toContain("since=");
  });

  it("gives a galaxy search its own time: a look-up's 8 s cut the first one on the NAS (2026-12-13)", async () => {
    const asked: number[] = [];
    const c = new EdexoApiClient({
      base: "http://api.test",
      isEnabled: () => true,
      post: async (_url, _body, _headers, timeoutMs) => {
        asked.push(timeoutMs);
        return { status: 200, body: JSON.stringify({ bodies: [] }) };
      },
    });
    await c.postJsonAnswer("/v1/galaxy/bodies", { filter: {} });
    await c.postJsonAnswer("/v1/galaxy/bodies", { filter: {} }, GALAXY_SEARCH_TIMEOUT_MS);
    expect(asked).toEqual([8_000, 25_000]);
    // Past the service's own 20 s limit, so its 503 (with its words) comes back before the app gives up.
    expect(GALAXY_SEARCH_TIMEOUT_MS).toBeGreaterThan(20_000);
  });

  // Review 2026-12-18: the Trader read through getJson, so its 503 "not available here" shut every look-up out.
  it("gives the Trader's search its own time and no breaker, with the service's own words", async () => {
    const asked: number[] = [];
    const replies: EdexoApiReply[] = [
      { status: 503, body: JSON.stringify({ error: "not available here" }) },
      { status: 400, body: JSON.stringify({ error: "pad: S, M or L" }) },
      { status: 404, body: "" },
      { status: 200, body: JSON.stringify({ routes: [{ profit: 1 }] }) },
    ];
    const c = new EdexoApiClient({
      base: "http://api.test",
      isEnabled: () => true,
      get: async (_url, _headers, timeoutMs) => {
        asked.push(timeoutMs);
        return replies.shift()!;
      },
    });
    const q = { x: 0, y: 0, z: 0, cargo: 100, pad: "L" as const };
    expect(await edexoApiTradeRoutes(q, c)).toEqual({ none: true, said: "not available here" });
    expect(await edexoApiTradeRoutes(q, c)).toEqual({ error: "pad: S, M or L", status: 400 });
    expect(await edexoApiTradeRoutes(q, c)).toEqual({ none: true });
    expect(await edexoApiTradeRoutes(q, c)).toEqual({ routes: { routes: [{ profit: 1 }] } });
    expect(asked.every((t) => t === TRADE_SEARCH_TIMEOUT_MS)).toBe(true);
    expect(c.usable).toBe(true);
  });

  it("asks with If-None-Match: a 304 is a cheap 'same', a 200 brings the new ETag (P4)", async () => {
    const seen: Array<Record<string, string>> = [];
    const c = new EdexoApiClient({
      base: "http://api.test",
      isEnabled: () => true,
      get: async (_url, headers) => {
        seen.push(headers);
        return headers["If-None-Match"] === 'W/"a"' ? { status: 304, body: "" } : { status: 200, body: JSON.stringify({ x: 1 }), etag: 'W/"b"' };
      },
    });
    expect(await c.getJsonTagged("/v1/system/1", 'W/"a"')).toEqual({ notModified: true });
    expect(await c.getJsonTagged("/v1/system/1", 'W/"old"')).toEqual({ value: { x: 1 }, etag: 'W/"b"' });
    expect(await c.getJsonTagged("/v1/system/1")).toEqual({ value: { x: 1 }, etag: 'W/"b"' });
    expect(seen[2]!["If-None-Match"]).toBeUndefined();
    // A 304 is no failure: the breaker stays shut.
    expect(c.usable).toBe(true);
  });

  it("an empty answer never replaces an earlier look-up that found systems (review 2026-12-10)", async () => {
    let api = false;
    const { c } = client([(url) => (api ? ok({ prefix: "Eol Prou AB-C d1-", count: 0, top: null, next: null, systems: [] }) : { status: 0, body: url })]);
    const fetchImpl = (async (url: string) =>
      url.startsWith("https://spansh.co.uk")
        ? new Response(JSON.stringify({ count: 1, results: [{ name: "Eol Prou AB-C d1-3", bodies: [] }] }), { status: 200 })
        : new Response("[]", { status: 200 })) as unknown as typeof fetch;
    let t = 1_000_000;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0, edexoApi: c, now: () => t });
    l.start("Eol Prou AB-C d1-5");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    expect(Object.keys(l.get("Eol Prou AB-C d1-")!.systems)).toEqual(["3"]);
    api = true;
    t += 2 * 3_600_000;
    (c as unknown as { openUntil: number }).openUntil = 0;
    l.start("Eol Prou AB-C d1-5");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    const rec = l.get("Eol Prou AB-C d1-")!;
    expect(rec.source).toBeUndefined();
    expect(Object.keys(rec.systems)).toEqual(["3"]);
    expect(l.status()?.note).toBe("EDEXO-API knows none of this boxel's systems; the last look-up is kept.");
  });

  it("an earlier Spansh look-up's species stay when EDEXO-API (no landmarks) reads the boxel again", async () => {
    const spanshPage = { count: 1, results: [{ name: "Eol Prou AB-C d1-4", bodies: [{ name: "Eol Prou AB-C d1-4 1", type: "Planet", subtype: "Rocky body", landmarks: [{ type: "Bacterium", subtype: "Bacterium Aurasus" }] }] }] };
    let api = false;
    const { c } = client([
      (url) => (api ? ok({ prefix: "Eol Prou AB-C d1-", count: 1, top: 4, next: null, systems: [sys(4)] }) : { status: 0, body: url }),
    ]);
    const fetchImpl = (async (url: string) =>
      url.startsWith("https://spansh.co.uk") ? new Response(JSON.stringify(spanshPage), { status: 200 }) : new Response("[]", { status: 200 })) as unknown as typeof fetch;
    let t = 1_000_000;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, gapMs: 0, edexoApi: c, now: () => t });
    l.start("Eol Prou AB-C d1-5");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    const first = l.get("Eol Prou AB-C d1-")!.systems["4"]!.species;
    expect(first.length).toBeGreaterThan(0);
    // Later, with EDEXO-API reachable again (the breaker closed).
    api = true;
    t += 2 * 3_600_000;
    (c as unknown as { openUntil: number }).openUntil = 0;
    l.start("Eol Prou AB-C d1-5");
    while (l.status()?.running) await new Promise((r) => setTimeout(r, 5));
    const rec = l.get("Eol Prou AB-C d1-")!;
    expect(rec.source).toBe("edexo-api");
    expect(rec.systems["4"]!.species).toEqual(first);
  });

  it("the highest number comes from EDEXO-API's count; its unknown boxel is final, Spansh only when it can't be asked", async () => {
    const { c } = client([ok({ count: 40, top: 7450, next: 1, systems: [] }), { status: 404, body: "" }, { status: 0, body: "" }]);
    const fetchImpl = (async () => new Response(JSON.stringify({ results: [{ name: "Screakao UT-Z d13-12" }] }), { status: 200 })) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, edexoApi: c });
    expect(await l.highest("Screakao UT-Z d13-0")).toBe(7450);
    expect(await l.highest("Screakao UT-Z d13-0")).toBeNull();
    expect(await l.highest("Screakao UT-Z d13-0")).toBe(12);
  });

  it("the highest number is asked of Spansh while the service has its boxels off", async () => {
    const { c, urls } = client([{ status: 404, body: "" }]);
    const fetchImpl = (async () => new Response(JSON.stringify({ results: [{ name: "Screakao UT-Z d13-12" }] }), { status: 200 })) as unknown as typeof fetch;
    const l = createBoxelLookups({ filePath: null, isPlant, fetchImpl, edexoApi: c });
    setFrontsFromHealth({ ok: true, fronts: { boxels: "off" } });
    try {
      expect(await l.highest("Screakao UT-Z d13-0")).toBe(12);
      expect(urls).toEqual([]);
    } finally {
      resetFronts();
    }
  });
});
