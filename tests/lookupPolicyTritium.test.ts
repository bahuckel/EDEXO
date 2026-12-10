/**
 * Find Tritium and the name search, EDEXO-API first (owner 2026-12-10; server/lookupPolicy.ts): Spansh for a Tritium
 * list EDEXO-API can't give while the backup switch allows, never when it is off; the name search's empty answer from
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
import { setLookupBackupEnabled } from "../src/server/lookupPolicy.js";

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
  setLookupBackupEnabled(true);
});

describe("Find Tritium", () => {
  it("EDEXO-API's lists first; Spansh only for the one it left empty", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
    api.rings.mockResolvedValue([ring]);
    api.sellers.mockResolvedValue([]);
    const r = await findTritium(here());
    expect(r.rings).toEqual([ring]);
    expect(r.fromEdexoApi).toEqual(["rings"]);
    expect(r.askedFirst).toBe("edexo-api");
    // One Spansh search: the sellers.
    expect(spansh).toHaveBeenCalledTimes(1);
  });

  it("the backup off: no Spansh, and a list EDEXO-API could not give says why", async () => {
    vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");
    setLookupBackupEnabled(false);
    api.rings.mockResolvedValue([ring]);
    api.sellers.mockResolvedValue(undefined);
    const r = await findTritium(here());
    expect(spansh).not.toHaveBeenCalled();
    expect(r.rings).toEqual([ring]);
    expect(r.errors).toEqual(["Sellers: EDEXO-API could not be asked; Spansh is off as its backup (Options)."]);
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
    setLookupBackupEnabled(false);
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
