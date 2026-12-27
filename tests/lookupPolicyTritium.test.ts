/**
 * Find Tritium and the name search, EDEXO-API first (owner 2026-12-10; server/lookupPolicy.ts): Find Tritium merges
 * EDEXO-API's lists with Spansh's while the backup switch allows (review 2026-12-11 A1), Spansh never when it is off; the name search's empty answer from
 * EDEXO-API is final; Spansh alone while EDEXO-API is not online.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  rings: vi.fn(),
  sellers: vi.fn(),
  names: vi.fn(),
}));
const spansh = vi.hoisted(() => vi.fn());

vi.mock("../src/server/edexoApiReads.js", () => ({
  edexoApiTritiumRings: api.rings,
  edexoApiTritiumSellers: api.sellers,
  edexoApiNameHits: api.names,
}));
vi.mock("../src/server/colonize/httpGate.js", async (orig) => ({
  ...(await orig<typeof import("../src/server/colonize/httpGate.js")>()),
  fetchJson: spansh,
}));

import { findTritium } from "../src/server/tritiumSearch.js";
import { searchSpanshSystemsByName } from "../src/server/spanshSystemHydration.js";
import { setLookupMode } from "../src/server/lookupPolicy.js";
import { resetFronts, setFrontsFromHealth } from "../src/server/edexoApiFronts.js";

const ring = { system: "Tri", body: "Tri 1", ring: "Tri 1 A Ring", ringType: "", hotspots: 1, distanceLy: 3, distanceLs: null, x: 0, y: 0, z: 0 };
let at = 0;
// Each test from its own point: the ten-minute cache is keyed by it.
const here = () => ({ x: ++at * 1000, y: 0, z: 0 });

beforeEach(() => {
  api.rings.mockReset();
  api.sellers.mockReset();
  api.names.mockReset();
  spansh.mockReset();
  spansh.mockResolvedValue({ results: [] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setLookupMode("api-then-others");
});

describe("Find Tritium", () => {
  it("EDEXO-API's thin lists and Spansh's merged, nearest first (review 2026-12-11 A1: 450 ly against 4.5 ly)", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
    const far = { ...ring, system: "Far", body: "Far 1", ring: "Far 1 A Ring", distanceLy: 450 };
    api.rings.mockResolvedValue([far, ring]);
    api.sellers.mockResolvedValue([]);
    // Spansh: a nearer ring, and the same ring EDEXO-API has (kept once, the higher hotspot count).
    spansh.mockImplementation(async (_gate: unknown, url: string) =>
      url.includes("bodies")
        ? {
            results: [
              { system_name: "Near", name: "Near 6", distance: 4.5, rings: [{ name: "Near 6 A Ring", type: "Icy", signals: [{ name: "Tritium", count: 2 }] }] },
              { system_name: "Tri", name: "Tri 1", distance: 3, rings: [{ name: "Tri 1 A Ring", type: "", signals: [{ name: "Tritium", count: 4 }] }] },
            ],
          }
        : { results: [] },
    );
    const r = await findTritium(here());
    expect(r.rings.map((x) => [x.system, x.hotspots])).toEqual([
      ["Tri", 4],
      ["Near", 2],
      ["Far", 1],
    ]);
    expect(r.fromEdexoApi).toEqual(["rings"]);
    expect(r.fromSpansh).toEqual(["rings"]);
    expect(r.askedFirst).toBe("edexo-api");
    // Both Spansh searches, whatever EDEXO-API had.
    expect(spansh).toHaveBeenCalledTimes(2);
  });

  it("another choice in Options is asked again, not answered from the one before", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
    api.rings.mockResolvedValue([ring]);
    api.sellers.mockResolvedValue([]);
    const point = here();
    setLookupMode("api-only");
    await findTritium(point);
    expect(spansh).not.toHaveBeenCalled();
    setLookupMode("api-then-others");
    await findTritium(point);
    expect(spansh).toHaveBeenCalledTimes(2);
  });

  it("the backup off: no Spansh, and a list EDEXO-API could not give says why", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
    setLookupMode("api-only");
    api.rings.mockResolvedValue([ring]);
    api.sellers.mockResolvedValue(undefined);
    const r = await findTritium(here());
    expect(spansh).not.toHaveBeenCalled();
    expect(r.rings).toEqual([ring]);
    expect(r.errors).toEqual(["Sellers: EDEXO-API could not be asked; Spansh is off as its backup (Options)."]);
  });

  it("a front the service calls whole: its list is final, Spansh asked only for the other (review 2026-12-11 §1.5)", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
    setFrontsFromHealth({ fronts: { hotspots: "whole" } });
    api.rings.mockResolvedValue([]);
    api.sellers.mockResolvedValue([]);
    const r = await findTritium(here());
    expect(r.rings).toEqual([]);
    // Sellers stay thin (the default): Spansh's stations search only.
    expect(spansh).toHaveBeenCalledTimes(1);
    expect(String(spansh.mock.calls[0]![1])).toContain("stations");
    resetFronts();
  });

  it("Options' 'Spansh and EDSM only': EDEXO-API not asked", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
    setLookupMode("others-only");
    const r = await findTritium(here());
    expect(api.rings).not.toHaveBeenCalled();
    expect(api.sellers).not.toHaveBeenCalled();
    expect(spansh).toHaveBeenCalledTimes(2);
    expect(r.askedFirst).toBeUndefined();
    setLookupMode("api-then-others");
  });

  it("Spansh alone while EDEXO-API is not online", async () => {
    vi.stubEnv("EDEXO_API_URL", "");
    const r = await findTritium(here());
    expect(api.rings).not.toHaveBeenCalled();
    expect(spansh).toHaveBeenCalledTimes(2);
    expect(r.fromEdexoApi).toBeUndefined();
    expect(r.askedFirst).toBeUndefined();
  });
});

describe("the name search", () => {
  it("says EDEXO-API answered; with the backup off an empty answer stands and Spansh is not asked", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    api.names.mockResolvedValue([{ systemAddress: 1, starSystem: "Eos" }]);
    expect(await searchSpanshSystemsByName("Eos")).toEqual({ ok: true, systems: [{ systemAddress: 1, starSystem: "Eos" }], source: "edexo-api" });
    setLookupMode("api-only");
    api.names.mockResolvedValue([]);
    expect(await searchSpanshSystemsByName("Nowhere")).toEqual({ ok: true, systems: [], source: "edexo-api" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("an empty EDEXO-API answer stands with the backup on too; Spansh only when it could not be asked (owner 2026-12-10)", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ min_max: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchSpy);
    api.names.mockResolvedValue([]);
    expect(await searchSpanshSystemsByName("Nowhere")).toEqual({ ok: true, systems: [], source: "edexo-api" });
    expect(fetchSpy).not.toHaveBeenCalled();
    api.names.mockResolvedValue(undefined);
    await searchSpanshSystemsByName("Nowhere");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
