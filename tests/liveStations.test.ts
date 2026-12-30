/**
 * The nearest stations live from EDEXO-API (server/liveStations.ts), beside or in place of the station file, and the
 * traders and brokers among them (server/engineeringStations.ts).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { setPublicEdexoApiUp } from "../src/server/edexoApiAddress.js";
import { EdexoApiClient, type EdexoApiReply } from "../src/server/edexoApiClient.js";
import { setFrontsFromHealth } from "../src/server/edexoApiFronts.js";
import { clearLiveEngStations, kindOf, nearestEngStations, withLiveStations, type EngStations } from "../src/server/engineeringStations.js";
import { clearLiveStations, nearestStations, type ApiStation } from "../src/server/liveStations.js";
import { setLookupMode } from "../src/server/lookupPolicy.js";
import { StationsIndex } from "../src/server/stationsIndex.js";
import { encode } from "./helpers/stationsFixture.js";

function client(answer: (url: URL) => EdexoApiReply) {
  const urls: URL[] = [];
  const c = new EdexoApiClient({
    base: "http://api.test",
    isEnabled: () => true,
    get: async (url) => {
      urls.push(new URL(url));
      return answer(new URL(url));
    },
  });
  return { c, urls };
}
const ok = (stations: Partial<ApiStation>[]): EdexoApiReply => ({ status: 200, body: JSON.stringify({ stations }) });
const station = (name: string, x: number, over: Partial<ApiStation> = {}): Partial<ApiStation> => ({
  marketId: String(x),
  name,
  system: `${name} sys`,
  x,
  y: 0,
  z: 0,
  type: "Coriolis",
  pad: "L",
  distLs: 100.4,
  economy: "Industrial",
  economies: null,
  services: ["dock", "refuel", "materialtrader"],
  distanceLy: x,
  updated: "2026-10-20T10:00:00.000Z",
  dockedAt: "2026-10-20T10:05:00.000Z",
  ...over,
});
const from = { x: 0, y: 0, z: 0 };
const front = (markets: string) => setFrontsFromHealth({ fronts: { markets } });

beforeEach(() => {
  clearLiveStations();
  clearLiveEngStations();
  setLookupMode("api-then-others");
  setPublicEdexoApiUp(true);
  front("thin");
});

const filed = new StationsIndex(
  encode([
    { name: "Both sys", x: 8, y: 0, z: 0, stations: [{ name: "Both", services: ["Refuel", "Material Trader"], type: "Outpost", pad: 2, ls: 5 }] },
    { name: "Filed sys", x: 20, y: 0, z: 0, stations: [{ name: "Filed", services: ["Material Trader"], type: "Outpost", pad: 2, ls: 5 }] },
  ]),
);

describe("the nearest stations", () => {
  it("asks EDEXO-API in the journal's words and answers in the file's", async () => {
    const { c, urls } = client(() => ok([station("Live", 3, { services: ["dock", "refuel", "rearm", "techBroker", "stationmenu"] })]));
    const q = { from, services: ["Restock", "Technology Broker"], mode: "any" as const, minPad: "M" as const, maxDistanceLs: 5000, settlements: true, limit: 12 };
    const found = (await nearestStations(null, q, c))!;
    expect(urls[0]!.pathname).toBe("/v1/stations/near");
    expect(Object.fromEntries(urls[0]!.searchParams)).toEqual({ x: "0", y: "0", z: "0", limit: "12", services: "rearm,techBroker", mode: "any", pad: "M", maxLs: "5000", settlements: "1" });
    expect(found).toMatchObject({ live: true, rows: [{ name: "Live", system: "Live sys", type: "Coriolis Starport", pad: "L", distanceLs: 100, distanceLy: 3, updated: "2026-10-20T10:05:00.000Z", sys: -1 }] });
    expect(found.rows[0]!.services).toEqual(["Refuel", "Restock", "Technology Broker"]);
    // The same question within the minute: one request.
    await nearestStations(null, q, c);
    expect(urls).toHaveLength(1);
  });

  it("puts the file's stations beside them while the service calls its markets thin, the newer word on each", async () => {
    const q = { from, services: ["Material Trader"] };
    // The fixture's file is of 12 October (day 4667).
    let found = (await nearestStations(filed, q, client(() => ok([station("Live", 3), station("Both", 8)])).c))!;
    expect(found.rows.map((r) => [r.name, r.type])).toEqual([["Live", "Coriolis Starport"], ["Both", "Coriolis Starport"], ["Filed", "Outpost"]]);
    clearLiveStations();
    const old = { updated: "2024-01-01T00:00:00.000Z", dockedAt: null };
    found = (await nearestStations(filed, q, client(() => ok([station("Both", 8, old)])).c))!;
    expect(found.rows.map((r) => [r.name, r.type])).toEqual([["Both", "Outpost"], ["Filed", "Outpost"]]);
  });

  it("goes by the latest of a station's dates: its market's, a docking's, Spansh's", async () => {
    const [market, docking, spansh] = ["2026-10-01T00:00:00.000Z", "2026-10-11T00:00:00.000Z", "2026-10-20T00:00:00.000Z"];
    const dates: [Partial<ApiStation>, string | null][] = [
      [{ updated: market, dockedAt: docking, seenAt: spansh }, spansh],
      [{ updated: market, dockedAt: docking, seenAt: null }, docking],
      [{ updated: docking, dockedAt: null, seenAt: market }, docking],
      [{ updated: null, dockedAt: null, seenAt: spansh }, spansh],
      [{ updated: null, dockedAt: null }, null],
    ];
    for (const [over, want] of dates) {
      clearLiveStations();
      const { c } = client(() => ok([station("Live", 3, over)]));
      expect((await nearestStations(null, { from }, c))!.rows[0]!.updated).toBe(want);
    }
    // A station known from Spansh alone, seen after the file was made: EDEXO-API's row, not the file's.
    clearLiveStations();
    const { c } = client(() => ok([station("Both", 8, { updated: null, dockedAt: null, seenAt: spansh })]));
    expect((await nearestStations(filed, { from, services: ["Material Trader"] }, c))!.rows[0]).toMatchObject({ name: "Both", type: "Coriolis Starport" });
  });

  it("marks a new station in deployment, as its last docking said", async () => {
    const until = new Date(Date.now() + 86_400_000).toISOString();
    const { c } = client(() => ok([station("Heard", 1, { deployingUntil: until, state: "Construction" }), station("Quiet", 2, { deployingUntil: null }), station("Older service", 3)]));
    front("whole");
    const rows = (await nearestStations(null, { services: ["Refuel"], from }, c))!.rows;
    expect(rows.map((r) => r.deployingUntil)).toEqual([until, null, null]);
  });

  it("is EDEXO-API's word alone once its markets are whole, or with the backup switched off", async () => {
    const { c } = client(() => ok([station("Live", 3)]));
    front("whole");
    expect((await nearestStations(filed, { from }, c))!.rows.map((r) => r.name)).toEqual(["Live"]);
    front("thin");
    setLookupMode("api-only");
    expect((await nearestStations(filed, { from }, c))!.rows.map((r) => r.name)).toEqual(["Live"]);
  });

  it("keeps no answer past the switch: EDEXO-API unticked, the file's stations are all there", async () => {
    const { c } = client(() => ok([station("Live", 3)]));
    const q = { from, services: ["Material Trader"] };
    expect((await nearestStations(filed, q, c))!.live).toBe(true);
    setLookupMode("others-only");
    expect(await nearestStations(filed, q, c)).toMatchObject({ live: false, rows: [{ name: "Both" }, { name: "Filed" }] });
  });

  it("says a distance it does not know is not known, or takes the file's", async () => {
    const { c } = client(() => ok([station("Live", 3, { distLs: null }), station("Both", 8, { distLs: null })]));
    const found = (await nearestStations(filed, { from, services: ["Material Trader"] }, c))!;
    expect(found.rows.slice(0, 2).map((r) => [r.name, r.distanceLs === null])).toEqual([["Live", true], ["Both", false]]);
  });

  it("falls back on the file: an older service, a failure, the front off, EDEXO-API unticked", async () => {
    const q = { from, services: ["Material Trader"] };
    const fromFile = { live: false, rows: [{ name: "Both" }, { name: "Filed" }] };
    for (const status of [404, 500, 429]) {
      const { c } = client(() => ({ status, body: "{}" }));
      expect(await nearestStations(filed, q, c)).toMatchObject(fromFile);
      expect(await nearestStations(null, q, c)).toBeNull();
    }
    const { c, urls } = client(() => ok([station("Live", 3)]));
    front("off");
    expect(await nearestStations(filed, q, c)).toMatchObject(fromFile);
    front("whole");
    setLookupMode("others-only");
    expect(await nearestStations(filed, q, c)).toMatchObject(fromFile);
    setLookupMode("api-then-others");
    // A service the search does not know: the file's question.
    await nearestStations(filed, { from, services: ["Livery"] }, c);
    expect(urls).toHaveLength(0);
  });
});

describe("traders and brokers", () => {
  const row = (name: string, x: number, kind: string, economy: string) =>
    ({ name, system: `${name} sys`, x, y: 0, z: 0, marketId: x, type: "Outpost", pad: "M" as const, ls: 1, kind, economy, updated: "2026-10-12", state: "UnderRepairs" });
  const data: EngStations = {
    dumpDate: "2026-10-12",
    traders: [row("Closed", 2, "raw", "Refinery"), row("Both", 5, "manufactured", "Industrial"), row("Filed", 30, "raw", "Refinery")],
    brokers: [row("Two", 7, "guardian", "Agriculture"), row("Changed", 9, "guardian", "High Tech")],
    engineerSystems: {},
  };
  const names = (d: EngStations, what: "trader" | "broker", kind: string | null = null) => nearestEngStations(d, { what, kind, from }).map((s) => `${s.name} ${s.kind}`);

  it("tells the kind by the main economy, then the second", () => {
    const e = (...names: string[]) => ({ economy: names[0] ?? null, economies: names.map((name, i) => ({ name, proportion: 1 - i / 10 })) });
    expect(["HighTech", "Military", "Extraction", "Refinery", "Industrial"].map((x) => kindOf("trader", e(x)))).toEqual(["encoded", "encoded", "raw", "raw", "manufactured"]);
    expect(kindOf("trader", e("Tourism", "Refinery"))).toBe("raw");
    expect(kindOf("trader", e("Tourism", "Agri"))).toBeNull();
    expect(["HighTech", "Industrial"].map((x) => kindOf("broker", { economy: x, economies: null }))).toEqual(["guardian", "human"]);
    expect(kindOf("broker", e("Military", "HighTech"))).toBe("guardian");
    expect(kindOf("broker", e("Military", "Tourism"))).toBe("human");
    // Only the main one is known: it may be either.
    expect(kindOf("broker", { economy: "Military", economies: null })).toBeNull();
  });

  it("lists the live ones, and the file's that the service has not while its markets are thin", async () => {
    const { c, urls } = client(() => ok([station("New", 1, { economy: "HighTech" }), station("Both", 5)]));
    const now = await withLiveStations(data, "trader", from, c);
    expect(names(now, "trader")).toEqual(["New encoded", "Closed raw", "Both manufactured", "Filed raw"]);
    expect(nearestEngStations(now, { what: "trader", kind: "manufactured", from })).toMatchObject([{ name: "Both", marketId: 5, pad: "L", updated: "2026-10-20T10:05:00.000Z", state: null }]);
    expect(now.brokers).toBe(data.brokers);
    // Another kind and pad from the same place: no new question.
    await withLiveStations(data, "trader", { x: 0.3, y: 0, z: 0 }, c);
    expect(urls.map((u) => [u.searchParams.get("services"), u.searchParams.get("limit")])).toEqual([["materialtrader", "200"]]);
    front("whole");
    expect(names(await withLiveStations(data, "trader", from, c), "trader")).toEqual(["New encoded", "Both manufactured"]);
  });

  it("says how a live one is doing: in deployment, damaged, or neither", async () => {
    const until = new Date(Date.now() + 86_400_000).toISOString();
    const { c } = client(() => ok([station("New", 1, { state: "Construction", deployingUntil: until }), station("Hit", 2, { state: "UnderRepairs", deployingUntil: null }), station("Older service", 3)]));
    front("whole");
    const got = await withLiveStations({ dumpDate: null, traders: [], brokers: [], engineerSystems: {} }, "trader", from, c);
    const rows = nearestEngStations(got, { what: "trader", kind: null, from });
    expect(rows.map((r) => [r.name, r.state, r.deployingUntil])).toEqual([["New", "Construction", until], ["Hit", "UnderRepairs", null], ["Older service", null, null]]);
  });

  it("keeps the file's kind while the main economy is the same", async () => {
    front("whole");
    const { c } = client(() => ok([station("Two", 7, { economy: "Agri" }), station("Changed", 9, { economy: "Industrial" }), station("Open", 11, { economy: "Tourism" })]));
    expect(names(await withLiveStations(data, "broker", from, c), "broker")).toEqual(["Two guardian", "Changed human", "Open null"]);
  });

  it("asks once for what several lists ask at the same time, and again after no answer", async () => {
    const { c, urls } = client(() => ({ status: 500, body: "{}" }));
    const three = () => Promise.all([1, 2, 3].map(() => withLiveStations(data, "trader", from, c)));
    expect(await three()).toEqual([data, data, data]);
    expect(urls).toHaveLength(1);
    const other = client(() => ok([station("New", 1, { economy: "HighTech" })]));
    expect(names(await withLiveStations(data, "trader", from, other.c), "trader")[0]).toBe("New encoded");
    expect(other.urls).toHaveLength(1);
    // Unticked: the file, whatever is kept.
    setLookupMode("others-only");
    expect(await withLiveStations(data, "trader", from, other.c)).toBe(data);
  });

  it("is the file alone when the service can't be asked", async () => {
    expect(await withLiveStations(data, "trader", from, client(() => ({ status: 404, body: "{}" })).c)).toBe(data);
  });
});
