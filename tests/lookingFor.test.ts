/**
 * Carriers & Stations > Looking for: what the search box understands, what Spansh is asked and what is picked out of
 * its answer, and which service is asked for what.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sellers = vi.hoisted(() => vi.fn());
const spansh = vi.hoisted(() => vi.fn());
vi.mock("../src/server/edexoApiReads.js", async (orig) => ({ ...(await orig<typeof import("../src/server/edexoApiReads.js")>()), edexoApiSellers: sellers }));
vi.mock("../src/server/colonize/httpGate.js", async (orig) => ({ ...(await orig<typeof import("../src/server/colonize/httpGate.js")>()), fetchJson: spansh }));

import { findInCatalogue, goodsInList, variantsOf } from "../src/shared/lookingFor.js";
import { lookFor, rowsFromSpansh, spanshFilters, type LookingForQuery } from "../src/server/lookingFor.js";
import { lookingForQuery } from "../src/server/routes/carriersPoiRoutes.js";
import { setLookupMode } from "../src/server/lookupPolicy.js";
import { resetFronts, setFrontsFromHealth } from "../src/server/edexoApiFronts.js";

const query = (over: Partial<LookingForQuery>): LookingForQuery => ({ kind: "goods", name: "Gold", also: [], size: "", rating: "", mount: "", ship: "", pad: "", maxLs: 0, carriers: false, maxDays: 0, minStock: 0, ...over });
const names = (kind: Parameters<typeof findInCatalogue>[0], text: string) => findInCatalogue(kind, text).map((f) => f.name);

describe("the search box", () => {
  it("reads a size and class before the name, in any order", () => {
    const [first] = findInCatalogue("modules", "7A power distributor");
    expect(first).toMatchObject({ name: "Power Distributor", variant: { size: "7", rating: "A", mount: "" } });
    expect(findInCatalogue("modules", "distributor 7a power")[0]).toMatchObject({ name: "Power Distributor", variant: { size: "7", rating: "A" } });
    // Only what comes in that size and class: the Guardian one has no 8C.
    expect(names("modules", "8A distributor")).toEqual(["Power Distributor", "Guardian Hybrid Power Distributor"]);
    expect(names("modules", "8C distributor")).toEqual(["Power Distributor"]);
  });

  it("reads a mount, and lists everything of a size when that is all there is", () => {
    expect(findInCatalogue("modules", "gimballed pulse laser")[0]).toMatchObject({ name: "Pulse Laser", variant: { mount: "G" } });
    expect(names("modules", "8")).toContain("Shield Generator");
    expect(names("modules", "8")).not.toContain("Pulse Laser");
  });

  it("puts names that start with the word first, without minding accents, case or dashes", () => {
    expect(names("goods", "gold")[0]).toBe("Gold");
    expect(names("modules", "multi cannon")[0]).toBe("Multi-Cannon");
    expect(names("ships", "anaconda")).toEqual(["Anaconda", "Anaconda Mk II"]);
    expect(names("goods", "no such thing")).toEqual([]);
    expect(names("ships", "").length).toBeGreaterThan(40);
  });

  it("reads several goods between commas, each once, six at most", () => {
    expect(goodsInList("steel, titan, STEEL, no such thing,")).toEqual(["Steel", "Titanium"]);
    expect(goodsInList("steel,titanium,aluminium,copper,gold,silver,tritium")).toHaveLength(6);
    expect(goodsInList(" , ")).toEqual([]);
  });

  it("knows the sizes and classes a module comes in", () => {
    const pd = variantsOf("Power Distributor");
    expect(pd).toHaveLength(40);
    expect(variantsOf("Pulse Laser").every((v) => "FGT".includes(v.mount) && v.mount)).toBe(true);
  });
});

describe("a query from the page", () => {
  it("takes only names of the catalogue, and leaves out what makes no sense", () => {
    expect(lookingForQuery({ kind: "goods", name: "Gold", pad: "XL", maxLs: "-4", minStock: "abc", carriers: "yes" })).toEqual(query({}));
    expect(lookingForQuery({ kind: "modules", name: "Power Distributor", size: "7", rating: "A", pad: "L", maxLs: "1000" })).toEqual(
      query({ kind: "modules", name: "Power Distributor", size: "7", rating: "A", pad: "L", maxLs: 1000 }),
    );
    expect(lookingForQuery({ kind: "goods", name: "Power Distributor" })).toBeNull();
    expect(lookingForQuery({ kind: "goods", name: "Gold", also: ["Steel", "Gold", "Steel", "Fool's gold"] })).toEqual(query({ also: ["Steel"] }));
    expect(lookingForQuery({ kind: "goods", name: "Gold", also: "Steel" })?.also).toEqual(["Steel"]);
    expect(lookingForQuery({ kind: "ships", name: "Anaconda", also: "Steel" })?.also).toEqual([]);
    expect(lookingForQuery({ kind: "everything", name: "Gold" })).toBeNull();
  });
});

const station = (name: string, over: Record<string, unknown> = {}) => ({
  name, system_name: `${name} System`, type: "Coriolis Starport", distance: 4, distance_to_arrival: 100, large_pads: 2, medium_pads: 4, small_pads: 4,
  system_x: 1, system_y: 2, system_z: 3, market_updated_at: "2026-12-20T00:00:00Z", outfitting_updated_at: "2026-12-21T00:00:00Z", ...over,
});
const laser = (cls: number, rating: string, mode: string, price: number) => ({ name: "Pulse Laser", class: cls, rating, weapon_mode: mode, price });

describe("Spansh's search", () => {
  it("is asked for the module, size and class, without fleet carriers unless they are wanted", () => {
    const f = spanshFilters(query({ kind: "modules", name: "Power Distributor", size: "7", rating: "A", pad: "L", maxLs: 1000 }));
    expect(f).toMatchObject({ modules: [{ name: ["Power Distributor"], class: ["7"], rating: ["A"] }], has_large_pad: { value: true }, distance_to_arrival: { value: [0, 1000] } });
    expect((f.type as { value: string[] }).value).not.toContain("Drake-Class Carrier");
    const c = spanshFilters(query({ kind: "ships", name: "Anaconda", carriers: true }), Date.parse("2026-12-31T00:00:00Z"));
    expect(c).toMatchObject({ ships: { value: ["Anaconda"] }, shipyard_updated_at: { value: ["2026-12-01T00:00:00.000Z", "2100-01-01T00:00:00Z"] } });
    expect(c.type).toBeUndefined();
    // A week is a week for carriers too; without them, any age unless one is given.
    expect(spanshFilters(query({ carriers: true, maxDays: 7 }), Date.parse("2026-12-31T00:00:00Z"))).toMatchObject({ market_updated_at: { value: ["2026-12-24T00:00:00.000Z", "2100-01-01T00:00:00Z"] } });
    expect(spanshFilters(query({})).market_updated_at).toBeUndefined();
  });

  it("does not pick by mount, pad or hull itself: that is done on its answer", () => {
    const answer = {
      results: [
        station("Both", { modules: [laser(4, "A", "Gimbal", 877_600), laser(4, "A", "Fixed", 177_600), laser(3, "D", "Fixed", 70_400)] }),
        station("Gimbal Only", { modules: [laser(4, "A", "Gimbal", 877_600)] }),
        station("Small", { large_pads: 0, medium_pads: 0, modules: [laser(4, "A", "Fixed", 177_600)] }),
      ],
    };
    const rows = (over: Partial<LookingForQuery>) => rowsFromSpansh(answer, query({ kind: "modules", name: "Pulse Laser", ...over })).map((r) => [r.station, r.offers.map((o) => o.label)]);
    expect(rows({ size: "4", mount: "F" })).toEqual([["Both", ["4A Fixed"]], ["Small", ["4A Fixed"]]]);
    expect(rows({ mount: "F", pad: "M" })).toEqual([["Both", ["3D Fixed", "4A Fixed"]]]);
    expect(rows({})[0]![1]).toEqual(["3D Fixed", "4A Fixed", "4A Gimballed"]);

    const hulls = { results: [station("Yard", { modules: [{ name: "Military Grade Composite", class: 1, rating: "I", ship: "Anaconda", price: 5 }, { name: "Military Grade Composite", class: 1, rating: "I", ship: "Adder", price: 1 }] })] };
    const hull = (ship: string) => rowsFromSpansh(hulls, query({ kind: "modules", name: "Military Grade Composite", ship })).map((r) => r.offers.map((o) => o.label));
    expect(hull("Anaconda")).toEqual([["Anaconda"]]);
    expect(hull("")).toEqual([["Adder", "Anaconda"]]);
    expect(hull("Mandalay")).toEqual([]);
  });

  it("gives a good's stock and what the commander pays, and leaves out a market that only buys it", () => {
    const gold = (supply: number) => [{ commodity: "Gold", supply, buy_price: 45_157, sell_price: 44_202, demand: 1 }];
    const rows = rowsFromSpansh({ results: [station("Sells", { market: gold(39_819) }), station("Buys", { market: gold(0) })] }, query({}));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ station: "Sells", stock: 39_819, offers: [{ price: 45_157 }], updatedAt: "2026-12-20T00:00:00Z", pad: "L", carrier: false, x: 1 });
  });
});

describe("several goods at one station", () => {
  const both = query({ also: ["Steel"], minStock: 100 });
  const good = (commodity: string, supply: number, buy_price: number) => ({ commodity, supply, buy_price });

  it("asks Spansh for all of them, and lists only a station that has each", () => {
    expect((spanshFilters(both).market as { name: string }[]).map((m) => m.name)).toEqual(["Gold", "Steel"]);
    const results = [
      station("Both", { market: [good("Steel", 900, 3_000), good("Gold", 200, 45_000)] }),
      station("One", { market: [good("Gold", 200, 45_000)] }),
      station("Sold out", { market: [good("Steel", 0, 3_000), good("Gold", 200, 45_000)] }),
    ];
    expect(rowsFromSpansh({ results }, both)).toMatchObject([
      { station: "Both", stock: 200, offers: [{ label: "Gold", price: 45_000, stock: 200 }, { label: "Steel", price: 3_000, stock: 900 }] },
    ]);
  });
});

describe("who is asked", () => {
  let at = 0;
  // Each test from its own point: answers are kept ten minutes a point.
  const here = () => ({ x: ++at * 1000, y: 0, z: 0 });
  const api = (station: string, distanceLy: number) => ({ system: `${station} System`, station, type: "Outpost", carrier: false, pad: "M" as const, distanceLy, distanceLs: 50, supply: 500, price: 9, updatedAt: "2026-12-26T00:00:00Z", x: 0, y: 0, z: 0 });
  beforeEach(() => {
    sellers.mockReset();
    spansh.mockReset();
    spansh.mockResolvedValue({ results: [station("Near", { distance: 2, market: [{ commodity: "Gold", supply: 10, buy_price: 8 }] })] });
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    setLookupMode("api-then-others");
    resetFronts();
  });

  it("goods: both while EDEXO-API's markets are thin, one list with the nearest first", async () => {
    sellers.mockResolvedValue([api("Far", 30), api("Close", 1)]);
    const r = await lookFor(query({}), here());
    expect(sellers.mock.calls[0]![0]).toBe("gold");
    expect(r.rows.map((x) => x.station)).toEqual(["Close", "Near", "Far"]);
    expect(r.sources).toEqual(["EDEXO-API", "Spansh"]);
  });

  it("goods: Spansh is left alone when EDEXO-API's markets are whole, or it is switched off", async () => {
    sellers.mockResolvedValue([api("Close", 1)]);
    setLookupMode("api-only");
    expect((await lookFor(query({}), here())).sources).toEqual(["EDEXO-API"]);
    setLookupMode("api-then-others");
    setFrontsFromHealth({ fronts: { markets: "whole" } });
    expect((await lookFor(query({}), here())).sources).toEqual(["EDEXO-API"]);
    expect(spansh).not.toHaveBeenCalled();
  });

  it("goods: says how far EDEXO-API looked, and asks Spansh further out when it found none", async () => {
    sellers.mockResolvedValue([api("Close", 1)]);
    setFrontsFromHealth({ fronts: { markets: "whole" } });
    expect((await lookFor(query({}), here())).withinLy).toBe(500);
    sellers.mockResolvedValue([]);
    const further = await lookFor(query({}), here());
    expect([further.rows.map((x) => x.station), further.withinLy]).toEqual([["Near"], null]);
    spansh.mockClear();
    setLookupMode("api-only");
    const none = await lookFor(query({}), here());
    expect([none.rows, none.withinLy, spansh.mock.calls.length]).toEqual([[], 500, 0]);
  });

  it("goods: takes more from EDEXO-API when some are picked out here, and another choice in Options is another question", async () => {
    sellers.mockResolvedValue([api("Close", 1)]);
    setLookupMode("api-only");
    const point = here();
    await lookFor(query({}), point);
    await lookFor(query({ maxLs: 1000 }), point);
    expect(sellers.mock.calls.map((c) => c[2].limit)).toEqual([20, 100]);
    expect(spansh).not.toHaveBeenCalled();
    setLookupMode("others-only");
    expect((await lookFor(query({}), point)).sources).toEqual(["Spansh"]);
  });

  it("several goods: EDEXO-API is asked once, and its list ends only where it is full", async () => {
    setLookupMode("api-only");
    const both = (n: number) => Array.from({ length: n }, (_, i) => ({ ...api(`S${i}`, i), also: [{ supply: 40, price: 7 }] }));
    sellers.mockResolvedValue(both(3));
    const r = await lookFor(query({ also: ["Steel"] }), here());
    expect(sellers.mock.calls.map((c) => [c[0], c[2].also, c[2].limit])).toEqual([["gold", ["steel"], 100]]);
    expect(r.rows).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ stock: 40, offers: [{ label: "Gold", price: 9, stock: 500 }, { label: "Steel", price: 7, stock: 40 }] });
    expect(r.rows[0]).not.toHaveProperty("also");
    expect(r.withinLy).toBe(500);
    // Full, and nearly all of it picked out here: past its last station it knows nothing.
    sellers.mockResolvedValue(both(100).map((s, i) => ({ ...s, pad: i === 4 ? ("L" as const) : ("M" as const) })));
    const large = await lookFor(query({ also: ["Steel"], pad: "L" }), here());
    expect([large.rows.map((x) => x.station), large.withinLy]).toEqual([["S4"], 99]);
    // Nobody sells the first of them: no need to ask for the rest.
    sellers.mockClear();
    sellers.mockResolvedValue([]);
    expect((await lookFor(query({ also: ["Steel"] }), here())).rows).toEqual([]);
    expect(sellers).toHaveBeenCalledTimes(1);
  });

  it("several goods from an older EDEXO-API: the sellers of each, and no further than its shortest list", async () => {
    setLookupMode("api-only");
    const many = (n: number, step: number) => Array.from({ length: n }, (_, i) => api(`S${i}`, i * step));
    sellers.mockImplementation(async (symbol: string) => (symbol === "gold" ? [api("Close", 1), ...many(99, 0.5)] : [api("Close", 1), api("S7", 3.5)]));
    const r = await lookFor(query({ also: ["Steel"] }), here());
    expect(sellers.mock.calls.map((c) => [c[0], c[2].limit])).toEqual([["gold", 100], ["steel", 100]]);
    expect(r.rows.map((x) => [x.station, x.offers.map((o) => o.label)])).toEqual([["Close", ["Gold", "Steel"]], ["S7", ["Gold", "Steel"]]]);
    // The hundredth seller of gold is 49 ly away: one further out is not in its list.
    expect(r.withinLy).toBe(49);
    // So further out Spansh is asked, where it may be; not once there are as many as are listed.
    setLookupMode("api-then-others");
    setFrontsFromHealth({ fronts: { markets: "whole" } });
    spansh.mockResolvedValue({ results: [station("Further", { distance: 80, market: [{ commodity: "Gold", supply: 10, buy_price: 8 }, { commodity: "Steel", supply: 10, buy_price: 8 }] })] });
    const both = await lookFor(query({ also: ["Steel"] }), here());
    expect([both.rows.map((x) => x.station), both.withinLy]).toEqual([["Close", "S7", "Further"], null]);
    spansh.mockClear();
    sellers.mockImplementation(async () => many(100, 0.5));
    const plenty = await lookFor(query({ also: ["Steel"] }), here());
    expect([plenty.rows.length, plenty.withinLy, spansh.mock.calls.length]).toEqual([20, 500, 0]);
    setLookupMode("api-only");
    sellers.mockImplementation(async (symbol: string) => (symbol === "gold" ? [api("Close", 1)] : undefined));
    expect((await lookFor(query({ also: ["Steel"] }), here())).errors).toHaveLength(1);
  });

  it("ships and modules: Spansh alone, whatever Options says, for only it knows", async () => {
    setLookupMode("api-only");
    spansh.mockResolvedValue({ results: [station("Yard", { ships: [{ name: "Anaconda", price: 146_969_450 }] })] });
    const r = await lookFor(query({ kind: "ships", name: "Anaconda" }), here());
    expect(r).toMatchObject({ sources: ["Spansh"], rows: [{ station: "Yard", offers: [{ price: 146_969_450 }] }] });
    expect(sellers).not.toHaveBeenCalled();
  });

  it("asks for another page while too little of one fits, three at most", async () => {
    const page = Array.from({ length: 20 }, (_, i) => station(`S${i}`, { modules: [laser(4, "A", i ? "Gimbal" : "Fixed", 1)] }));
    spansh.mockResolvedValue({ results: page });
    await lookFor(query({ kind: "modules", name: "Pulse Laser", mount: "F" }), here());
    expect(spansh).toHaveBeenCalledTimes(3);
    spansh.mockClear();
    await lookFor(query({ kind: "modules", name: "Pulse Laser" }), here());
    expect(spansh).toHaveBeenCalledTimes(1);
  });

  it("says when a service failed, and asks again the next time instead of keeping that", async () => {
    const point = here();
    spansh.mockRejectedValueOnce(new Error("HTTP 503"));
    const first = await lookFor(query({ kind: "ships", name: "Anaconda" }), point);
    expect([first.rows, first.errors]).toEqual([[], ["Spansh: HTTP 503"]]);
    await lookFor(query({ kind: "ships", name: "Anaconda" }), point);
    expect(spansh).toHaveBeenCalledTimes(2);
  });
});
