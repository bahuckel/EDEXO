/** The stations marked "in deployment" by EDEXO-API's list: which rows, how often it is asked, and nothing without it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EdexoApiClient, type EdexoApiReply } from "../src/server/edexoApiClient";
import { setFrontsFromHealth } from "../src/server/edexoApiFronts";
import { setPublicEdexoApiUp } from "../src/server/edexoApiAddress";
import { setLookupMode } from "../src/server/lookupPolicy";
import { clearDeploying, markDeploying } from "../src/server/deployingStations";

const until = "2027-01-07T07:00:00.000Z";
const list: EdexoApiReply = { status: 200, body: JSON.stringify({ until, stations: [{ name: "New Port", system: "Sys A" }, { name: "$EXT_PANEL_ColonisationShip:#index=1;", system: "Sys B" }] }) };
let asked: string[];
let answer: () => Promise<EdexoApiReply> | EdexoApiReply;
const api = () => new EdexoApiClient({ base: "http://api.test", isEnabled: () => true, get: async (url) => (asked.push(new URL(url).pathname), answer()) });
const row = (system: string, name: string, over: { deployingUntil?: string | null } = {}) => ({ system, name, ...over });
const marks = async (rows: ReturnType<typeof row>[], c = api()) => (await markDeploying(rows, c)).map((r) => r.deployingUntil ?? null);

beforeEach(() => {
  clearDeploying();
  asked = [];
  answer = () => list;
  setLookupMode("api-then-others");
  setPublicEdexoApiUp(true);
  setFrontsFromHealth({ fronts: { markets: "thin" } });
});
afterEach(() => vi.useRealTimers());

describe("stations in deployment", () => {
  it("marks the listed ones, by system and name, and leaves the rest and the caller's rows alone", async () => {
    const rows = [row("sys a", "NEW PORT"), row("Sys C", "New Port"), row("Sys A", "Old Port"), row("Sys A", "New Port", { deployingUntil: "its own" }), row("Sys B", "System Colonisation Ship")];
    expect(await marks(rows)).toEqual([until, null, null, "its own", until]);
    expect(rows[0]).not.toHaveProperty("deployingUntil");
    expect(asked).toEqual(["/v1/stations/deploying"]);
  });

  it("asks once for searches at the same time and for five minutes, not at all for an empty list", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const c = api();
    expect(await marks([], c)).toEqual([]);
    expect(asked).toHaveLength(0);
    await Promise.all([marks([row("Sys A", "New Port")], c), marks([row("Sys A", "New Port")], c)]);
    await marks([row("Sys A", "New Port")], c);
    expect(asked).toHaveLength(1);
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
    await marks([row("Sys A", "New Port")], c);
    expect(asked).toHaveLength(2);
  });

  it("goes without marks from a service that has no list, and does not ask it again for a while", async () => {
    answer = () => ({ status: 404, body: '{"error":"not found"}' });
    const c = api();
    expect(await marks([row("Sys A", "New Port")], c)).toEqual([null]);
    expect(await marks([row("Sys A", "New Port")], c)).toEqual([null]);
    expect(asked).toHaveLength(1);
    expect(c.usable).toBe(true);
  });

  it("asks again after a failure", async () => {
    answer = () => ({ status: 400, body: "{}" });
    expect(await marks([row("Sys A", "New Port")])).toEqual([null]);
    answer = () => list;
    expect(await marks([row("Sys A", "New Port")])).toEqual([until]);
  });

  it("does not hold a search up for a slow answer, which the next one then has", async () => {
    let send!: (r: EdexoApiReply) => void;
    answer = () => new Promise((r) => (send = r));
    const c = api();
    const t = Date.now();
    expect(await marks([row("Sys A", "New Port")], c)).toEqual([null]);
    expect(Date.now() - t).toBeLessThan(4_000);
    send(list);
    expect(await marks([row("Sys A", "New Port")], c)).toEqual([until]);
    expect(asked).toHaveLength(1);
  });

  it("asks nothing where EDEXO-API is not asked for stations", async () => {
    setFrontsFromHealth({ fronts: { markets: "off" } });
    expect(await marks([row("Sys A", "New Port")])).toEqual([null]);
    expect(asked).toHaveLength(0);
  });
});
