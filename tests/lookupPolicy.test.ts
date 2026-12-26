/**
 * EDEXO-API first, Spansh and EDSM as its backup (owner 2026-12-10: "if EDEXO-API is on, users can only send data and
 * have other API services as backup, if enabled"; on = the service is online, the backup switch on by default).
 * EDEXO_API_URL stands for the service being online here.
 */
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EDSM_OFF, edexoApiFirst, edsmAllowed, lookupMode, otherLookupsAllowed, setEdsmLookups, setLookupMode } from "../src/server/lookupPolicy.js";
import { GameStateStore } from "../src/server/gameState.js";
import { applyPersistedUserPrefs } from "../src/server/userPrefsFile.js";
import { edexoApiSystemAsSpanshDump, genusTokensOf, parentsFromNames } from "../src/server/edexoApiRemoteSystem.js";
import { fetchRemoteSystem, remoteBioFromDump, remoteBodyStates } from "../src/server/remoteSystems.js";
import { spanshDumpToExplorationRecords } from "../src/server/spanshSystemHydration.js";
import { searchEdsmSystemsByName } from "../src/server/edsmSystemHydration.js";
import { SystemLoggedLookup } from "../src/server/systemLogged.js";
import { FirstFootfallLookup } from "../src/server/firstFootfallLookup.js";
import { checkNavRouteSystemsOnEdsm, navRouteLog, recordNavRoute, resetNavRouteLogForTests } from "../src/server/navRouteLog.js";
import { edexoApiKnownNames } from "../src/server/edexoApiReads.js";
import type { EdexoApiClient } from "../src/server/edexoApiClient.js";
import type { NavRouteWaypointDTO } from "../src/server/navRouteFuel.js";

const online = () => vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");

afterEach(() => {
  vi.unstubAllEnvs();
  setLookupMode("api-then-others");
  setEdsmLookups(true);
});

/** /v1/system's answer for a small system: a K star, a planet with a moon, a second star's planet, a barycentre. */
const API_SYSTEM = {
  system: { id64: "10477373803", name: "Glyph Test", x: 1, y: 2, z: 3, bodies: 5, fssBodies: 5, updated: "2026-12-01T00:00:00.000Z" },
  bodies: [
    { bodyId: 0, name: null, kind: 1, type: "K (Yellow-Orange) Star", mass: 0.8, temp: 4800, main: true },
    { bodyId: 1, name: null, kind: 3 },
    { bodyId: 2, name: "B", kind: 1, type: "M (Red dwarf) Star", mass: 0.3 },
    {
      bodyId: 3, name: "1", kind: 2, type: "High metal content world", landable: true, gravity: 0.3, temp: 180, pressure: 0.05,
      atmosphere: "Thin Carbon dioxide", volcanism: "No volcanism", terraform: 1, mass: 0.12, radius: 2500, rings: 2,
      bio: 3, geo: 1, genera: String((1 << 1) | (1 << 12)), distLs: 512,
    },
    { bodyId: 4, name: "1 a", kind: 2, type: "Icy body", landable: true, gravity: 0.05, temp: 60, mass: 0.001, radius: 600 },
    { bodyId: 5, name: "B 1", kind: 2, type: "Rocky body", landable: true, mass: 0.02, radius: 900 },
  ],
};

describe("the switch", () => {
  it("EDEXO-API first only while it is online; the backup only matters then", () => {
    vi.stubEnv("EDEXO_API_URL", "");
    setLookupMode("api-only");
    expect(edexoApiFirst()).toBe(false);
    expect(otherLookupsAllowed()).toBe(true);
    online();
    expect(edexoApiFirst()).toBe(true);
    expect(otherLookupsAllowed()).toBe(false);
    setLookupMode("api-then-others");
    expect(otherLookupsAllowed()).toBe(true);
  });
});

describe("the Options switch", () => {
  it("is on by default, kept in the store and the settings file, and read by the look-ups", () => {
    const store = new GameStateStore();
    expect(store.lookupBackupEnabled).toBe(true);
    applyPersistedUserPrefs(store, { lookupBackupEnabled: false });
    expect(store.lookupBackupEnabled).toBe(false);
    expect(lookupMode()).toBe("api-only");
    store.setLookupBackupEnabled(true);
    expect(lookupMode()).toBe("api-then-others");
    // Only an explicit false turns it off: an older settings file leaves it on.
    applyPersistedUserPrefs(store, {});
    expect(store.lookupBackupEnabled).toBe(true);
  });
});

describe("EDSM's own Receive box", () => {
  it("is on by default and kept; a file from when one switch stood for Spansh and EDSM reads as that switch", () => {
    const read = (file: Record<string, unknown>) => {
      const store = new GameStateStore();
      setEdsmLookups(true);
      applyPersistedUserPrefs(store, file);
      return [store.edsmLookupsEnabled, edsmAllowed(), lookupMode()];
    };
    expect(read({})).toEqual([true, true, "api-then-others"]);
    expect(read({ lookupMode: "api-only" })).toEqual([false, false, "api-only"]);
    expect(read({ lookupBackupEnabled: false })).toEqual([false, false, "api-only"]);
    expect(read({ lookupMode: "api-only", edsmLookupsEnabled: true })).toEqual([true, true, "api-only"]);
    expect(read({ lookupMode: "api-then-others", edsmLookupsEnabled: false })).toEqual([false, false, "api-then-others"]);
  });

  it("off, nothing is asked of EDSM, whoever else may be asked", async () => {
    vi.stubEnv("EDEXO_API_URL", "");
    setEdsmLookups(false);
    const asked: string[] = [];
    const impl = (async (url: string) => {
      asked.push(String(url));
      return new Response("[]", { status: 200 });
    }) as unknown as typeof fetch;
    vi.stubGlobal("fetch", impl);
    try {
      const route = new FirstFootfallLookup({ hasVisited: () => false, fetchImpl: impl });
      route.request(["Somewhere AB-C d1-2"]);
      await new Promise((r) => setTimeout(r, 20));
      expect(route.verdict("Somewhere AB-C d1-2")).toBeNull();
      expect(route.note("Somewhere AB-C d1-2")).toContain("switched off");
      resetNavRouteLogForTests();
      recordNavRoute([{ systemAddress: 7, starSystem: "Somewhere AB-C d1-2", starClass: "K", starPos: [0, 0, 0] }] as unknown as NavRouteWaypointDTO[], "2026-12-01T00:00:00Z");
      await checkNavRouteSystemsOnEdsm([7], impl, 0);
      expect(await searchEdsmSystemsByName("Somewhere")).toEqual({ ok: false, error: EDSM_OFF });
      await new SystemLoggedLookup().request([{ name: "Somewhere AB-C d1-2", address: "7" }]);
      expect(asked.filter((u) => u.includes("edsm.net"))).toEqual([]);
      // Spansh is not EDSM's business.
      expect(asked.some((u) => u.includes("spansh.co.uk"))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("a looked-up system from EDEXO-API", () => {
  it("reads parents from the names", () => {
    const p = parentsFromNames(API_SYSTEM.bodies.map((b) => ({ bodyId: b.bodyId, name: b.name, kind: b.kind })));
    expect(p.get(0)).toEqual([]);
    expect(p.get(3)).toEqual([{ Star: 0 }]);
    expect(p.get(4)).toEqual([{ Planet: 3 }, { Star: 0 }]);
    expect(p.get(5)).toEqual([{ Star: 2 }]);
    // A second star stays at the top; a barycentre has no entry.
    expect(p.get(2)).toEqual([]);
    expect(p.has(1)).toBe(false);
  });

  it("decodes the genus bits to the codex's tokens", () => {
    expect(genusTokensOf(String((1 << 1) | (1 << 20)))).toEqual(["$Codex_Ent_Bacterial_Genus_Name;", "$Codex_Ent_Ground_Struct_Ice_Name;"]);
    expect(genusTokensOf(null)).toEqual([]);
  });

  it("becomes the records and biology the Spansh dump made", () => {
    const dump = edexoApiSystemAsSpanshDump(API_SYSTEM)!;
    const shaped = spanshDumpToExplorationRecords(dump, 10477373803, "");
    expect(shaped.ok).toBe(true);
    if (!shaped.ok) return;
    expect(shaped.starSystem).toBe("Glyph Test");
    expect(shaped.records.map((r) => r.bodyName)).toEqual(["Glyph Test", "Glyph Test B", "Glyph Test 1", "Glyph Test 1 a", "Glyph Test B 1"]);
    const planet = shaped.records.find((r) => r.bodyId === 3)!;
    expect(planet.planetClass).toBe("High metal content body");
    expect(planet.surfacePressure).toBeCloseTo(0.05 * 101_325, 0);
    expect(planet.ringCount).toBe(2);
    expect(planet.terraformState).toBe("Candidate for terraforming");
    expect(planet.parents).toEqual([{ Star: 0 }]);
    expect(shaped.records.find((r) => r.bodyId === 0)!.starType).toBe("K");
    const bio = remoteBioFromDump(dump).get(3)!;
    expect(bio.biologicalSignals).toBe(3);
    expect(bio.genuses).toEqual(["$Codex_Ent_Bacterial_Genus_Name;", "$Codex_Ent_Stratum_Genus_Name;"]);
  });

  it("keeps a star's radius and age, and counts stars and planets when the honk's count is missing (review 2026-12-11 A4)", () => {
    const withStar = {
      ...API_SYSTEM,
      // Six rows (a barycentre and a belt cluster among them), no honk count: the count is the four stars and planets
      // and the K star, five.
      system: { ...API_SYSTEM.system, bodies: 7, fssBodies: null },
      bodies: [
        ...API_SYSTEM.bodies.map((b): Record<string, unknown> => (b.bodyId === 0 ? { ...b, radius: 0.83, age: 262 } : b)),
        { bodyId: 9, name: "A Belt Cluster 1", kind: 3 },
      ],
    };
    const dump = edexoApiSystemAsSpanshDump(withStar)!;
    expect((dump.system as { bodyCount: number }).bodyCount).toBe(5);
    const shaped = spanshDumpToExplorationRecords(dump, 10477373803, "");
    if (!shaped.ok) throw new Error("not shaped");
    const star = shaped.records.find((r) => r.bodyId === 0)!;
    expect(star.ageMy).toBe(262);
    expect(star.radius).toBeCloseTo(0.83 * 695_700_000, -3);
  });

  it("reads the rest of a Scan EDEXO-API keeps since 2b.1: subclass, luminosity, orbit, composition, gases, flags", () => {
    const deep = {
      ...API_SYSTEM,
      bodies: API_SYSTEM.bodies.map((b): Record<string, unknown> =>
        b.bodyId === 0
          ? { ...b, starType: "K", subclass: 4, luminosity: "Va", absMag: 6.1 }
          : b.bodyId === 3
            ? {
                ...b, sma: 1.5, ecc: 0.1, incl: 2, peri: 30, period: 400, rot: -2, tilt: 0.2, tidal: true, parents: [{ Star: 0 }],
                solid: { Ice: 0, Rock: 70, Metal: 30 }, atmComp: [{ Name: "CarbonDioxide", Percent: 99 }], materials: { Iron: 20 },
                discovered: true, mapped: false, footfalled: false, flagsAt: "2026-12-11T00:00:00.000Z",
              }
            : b,
      ),
    };
    const shaped = spanshDumpToExplorationRecords(edexoApiSystemAsSpanshDump(deep)!, 10477373803, "");
    if (!shaped.ok) throw new Error("not shaped");
    const star = shaped.records.find((r) => r.bodyId === 0)!;
    expect([star.starType, star.subclass, star.luminosity, star.absoluteMagnitude]).toEqual(["K", 4, "Va", 6.1]);
    const p = shaped.records.find((r) => r.bodyId === 3)!;
    expect(p.semiMajorAxis).toBeCloseTo(1.5 * 149_597_870_700, -3);
    expect(p.orbitalPeriod).toBeCloseTo(400 * 86_400, 0);
    expect(p.tidalLock).toBe(true);
    expect(p.parents).toEqual([{ Star: 0 }]);
    expect(p.composition).toEqual({ Ice: 0, Rock: 0.7, Metal: 0.3 });
    expect(p.atmosphereComposition).toEqual([{ Name: "CarbonDioxide", Percent: 99 }]);
    expect(p.materials).toEqual([{ Name: "Iron", Percent: 20 }]);
    expect(p.othersFlags).toEqual({ discovered: true, mapped: false, footfalled: false, at: "2026-12-11T00:00:00.000Z" });
    // His own flags are not touched by others'.
    expect(p.wasDiscovered).toBeUndefined();
  });

  it("is asked first while online, and the record says so", async () => {
    online();
    const spansh = vi.fn(async () => new Response("{}", { status: 500 }));
    const r = await fetchRemoteSystem(10477373803, "Glyph Test", spansh as unknown as typeof fetch, () => new Date("2026-12-10T00:00:00Z"), async () =>
      edexoApiSystemAsSpanshDump(API_SYSTEM),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.system.source).toBe("edexo-api");
    expect(r.system.bodyCount).toBe(5);
    expect(spansh).not.toHaveBeenCalled();
    expect(remoteBodyStates(r.system)[0]!.remote).toEqual({ source: "edexo-api", fetchedAt: "2026-12-10T00:00:00.000Z" });
  });

  it("its 'no record' is the answer: Spansh never asked for it, switch on or off (owner 2026-12-10)", async () => {
    online();
    const spansh = vi.fn(async () => new Response("{}", { status: 404 }));
    for (const on of [false, true]) {
      setLookupMode(on ? "api-then-others" : "api-only");
      const r = await fetchRemoteSystem(1, "X", spansh as unknown as typeof fetch, () => new Date(), async () => null);
      expect(r).toEqual({ ok: false, error: "EDEXO-API has no record of this system." });
    }
    expect(spansh).not.toHaveBeenCalled();
  });

  it("Spansh only as its backup: asked when EDEXO-API can't be asked and the switch is on, never when it is off", async () => {
    online();
    const spansh = vi.fn(async () => new Response("{}", { status: 404 }));
    setLookupMode("api-only");
    const off = await fetchRemoteSystem(1, "X", spansh as unknown as typeof fetch, () => new Date(), async () => undefined);
    expect(off).toEqual({ ok: false, error: "EDEXO-API could not be asked. Spansh is switched off as its backup (Options)." });
    expect(spansh).not.toHaveBeenCalled();
    setLookupMode("api-then-others");
    const on = await fetchRemoteSystem(1, "X", spansh as unknown as typeof fetch, () => new Date(), async () => undefined);
    expect(spansh).toHaveBeenCalled();
    expect(on.ok).toBe(false);
    if (!on.ok) expect(on.error).toMatch(/^EDEXO-API could not be asked\. Spansh has no record/);
  });

  it("asks Spansh alone while EDEXO-API is not online", async () => {
    vi.stubEnv("EDEXO_API_URL", "");
    const api = vi.fn(async () => edexoApiSystemAsSpanshDump(API_SYSTEM));
    const spansh = vi.fn(async () => new Response("{}", { status: 404 }));
    await fetchRemoteSystem(1, "X", spansh as unknown as typeof fetch, () => new Date(), api);
    expect(api).not.toHaveBeenCalled();
    expect(spansh).toHaveBeenCalled();
  });
});

describe("the route ahead and the planned route (owner 2026-12-10: EDEXO-API instead of EDSM)", () => {
  it("would I be first: EDEXO-API's known names, EDSM not asked", async () => {
    online();
    const edsm = vi.fn();
    const look = new FirstFootfallLookup({
      hasVisited: () => false,
      fetchImpl: edsm as unknown as typeof fetch,
      edexoApiKnown: async (names) => new Map(names.map((n) => [n, n.includes("known")])),
    });
    expect(look.note("Known One")).toBe("Waiting for EDEXO-API");
    look.request(["Known One", "Fresh Two"]);
    await vi.waitFor(() => expect(look.verdict("Fresh Two")).not.toBeNull());
    expect(look.verdict("Known One")).toBe(false);
    expect(look.verdict("Fresh Two")).toBe(true);
    expect(edsm).not.toHaveBeenCalled();
    // Who answered, for the HUD (owner 2026-12-12).
    expect(look.answeredBy("Known One")).toBe("edexo-api");
    expect(look.answeredBy("Fresh Two")).toBe("edexo-api");
    expect(look.answeredBy("Never Asked")).toBeNull();
  });

  it("asks EDEXO-API again a second later for the route that followed the target", async () => {
    online();
    vi.useFakeTimers();
    try {
      const asked: string[][] = [];
      const look = new FirstFootfallLookup({
        hasVisited: () => false,
        edexoApiKnown: async (names) => (asked.push(names), new Map(names.map((n) => [n, false]))),
      });
      look.request(["Target"]);
      await vi.advanceTimersByTimeAsync(200);
      look.request(["Hop 1", "Target"]);
      expect(asked).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(800);
      expect(asked).toEqual([["target"], ["hop 1"]]);
      expect(look.verdict("Hop 1")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("would I be first: no answer and EDSM off leaves the arrows grey, EDSM not asked", async () => {
    online();
    setEdsmLookups(false);
    const edsm = vi.fn();
    const look = new FirstFootfallLookup({ hasVisited: () => false, fetchImpl: edsm as unknown as typeof fetch, edexoApiKnown: async () => undefined });
    look.request(["Somewhere"]);
    await vi.waitFor(() => expect(look.note("Somewhere")).toBe("Could not reach EDEXO-API — will retry"));
    expect(look.verdict("Somewhere")).toBeNull();
    expect(edsm).not.toHaveBeenCalled();
  });

  describe("the planned route's check", () => {
    let dir = "";
    let before: string | undefined;
    beforeEach(() => {
      before = process.env.EDEXO_USER_DATA_DIR;
      dir = mkdtempSync(path.join(os.tmpdir(), "edexo-lookup-policy-"));
      process.env.EDEXO_USER_DATA_DIR = dir;
      resetNavRouteLogForTests();
    });
    afterEach(() => {
      if (before === undefined) delete process.env.EDEXO_USER_DATA_DIR;
      else process.env.EDEXO_USER_DATA_DIR = before;
      resetNavRouteLogForTests();
      rmSync(dir, { recursive: true, force: true });
    });
    const wp = (a: number, name: string): NavRouteWaypointDTO =>
      ({ systemAddress: a, starSystem: name, starClass: "K", starPos: [a, 0, 0] }) as unknown as NavRouteWaypointDTO;

    it("asks EDEXO-API in one go and says who answered", async () => {
      online();
      const route = [wp(1, "Sys 1"), wp(2, "Sys 2"), wp(3, "Sys 3")];
      recordNavRoute(route);
      const edsm = vi.fn();
      await checkNavRouteSystemsOnEdsm([1, 2, 3], edsm as unknown as typeof fetch, 0, async (names) => new Map(names.map((n) => [n, n !== "Sys 2"])));
      const by = (n: string) => navRouteLog().systems.find((s) => s.name === n)!;
      expect(by("Sys 1")).toMatchObject({ edsm: true, knownBy: "edexo-api" });
      expect(by("Sys 2")).toMatchObject({ edsm: false, knownBy: "edexo-api" });
      expect(edsm).not.toHaveBeenCalled();
      expect(navRouteLog().checking).toBeNull();
    });
  });
});

describe("would I be first: known means somebody has been there (2026-12-10)", () => {
  it("a system EDEXO-API has only from a plotted route (no bodies, no FSS count) is not known", async () => {
    // A service older than /v1/route (404: null): names, then systems.
    const postJson = vi.fn(async (p: string) =>
      p === "/v1/route"
        ? null
        : p === "/v1/names"
        ? { ids: { "Plotted Only": "11", Scanned: "12", Honked: "13", Nowhere: null } }
        : {
            systems: {
              "11": { name: "Plotted Only", bodies: 0, fssBodies: null },
              "12": { name: "Scanned", bodies: 26, fssBodies: 42 },
              "13": { name: "Honked", bodies: 0, fssBodies: 5 },
            },
          },
    );
    const api = { usable: true, postJson } as unknown as EdexoApiClient;
    const known = await edexoApiKnownNames(["Plotted Only", "Scanned", "Honked", "Nowhere"], api);
    expect(Object.fromEntries(known!)).toEqual({ "Plotted Only": false, Scanned: true, Honked: true, Nowhere: false });
    expect(postJson.mock.calls.map((c) => c[0])).toEqual(["/v1/route", "/v1/names", "/v1/systems"]);
  });

  it("one request on a service with /v1/route (review 2026-12-11 2b.2)", async () => {
    const postJson = vi.fn(async () => ({
      ids: { "Plotted Only": "11", Scanned: "12", Nowhere: null },
      systems: { "11": { bodies: 0, fssBodies: null }, "12": { bodies: 26, fssBodies: 42 } },
    }));
    const api = { usable: true, postJson } as unknown as EdexoApiClient;
    const known = await edexoApiKnownNames(["Plotted Only", "Scanned", "Nowhere"], api);
    expect(Object.fromEntries(known!)).toEqual({ "Plotted Only": false, Scanned: true, Nowhere: false });
    expect(postJson).toHaveBeenCalledTimes(1);
  });

  it("can't say when the second ask fails", async () => {
    const api = {
      usable: true,
      postJson: async (p: string) => (p === "/v1/names" ? { ids: { A: "11" } } : undefined),
    } as unknown as EdexoApiClient;
    expect(await edexoApiKnownNames(["A"], api)).toBeUndefined();
  });
});
