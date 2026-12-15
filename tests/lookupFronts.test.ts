/**
 * EDEXO-API front by front, and Options' choice of three (Fable review 2026-12-11 §1.5; owner "proceed with the plan"):
 * the service says which fronts are whole on /v1/health; a whole front is asked first and its answer final, a thin one
 * asked beside Spansh, "basic" bodies get Spansh's deep fields for a system the user opens; "Spansh and EDSM only"
 * asks EDEXO-API nothing.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentFronts, DEFAULT_FRONTS, frontState, galaxyFootfallSearch, resetFronts, setFrontsFromHealth } from "../src/server/edexoApiFronts.js";
import {
  askBothFor,
  deepFieldsFromSpansh,
  edexoApiFirst,
  lookupBackupEnabled,
  lookupMode,
  otherLookupsAllowed,
  setLookupMode,
} from "../src/server/lookupPolicy.js";
import { watchOwnerLocalEdexoApi } from "../src/server/edexoApiLocal.js";
import { edexoApiAvailable, setOwnerLocalEdexoApi } from "../src/server/edexoApiUploader.js";
import { hasDeepFields, readRemoteSystemsCache, remoteSystemsCachePath, withDeepFields, writeRemoteSystemToCache } from "../src/server/remoteSystems.js";
import { rmSync } from "node:fs";
import { createRemoteSystemView, REVALIDATE_MS } from "../src/server/remoteSystemView.js";
import { DEEP_RETRY_MS, predictionFieldsComplete, remoteDeepFailed, remoteDeepPending, remoteFillFailed, remoteFillingIn } from "../src/server/remoteDeepFill.js";
import { GameStateStore } from "../src/server/gameState.js";
import { applyPersistedUserPrefs, type PersistedUserPrefs } from "../src/server/userPrefsFile.js";
import type { RemoteSystemRecord } from "../src/shared/dto/remote.js";

const online = () => vi.stubEnv("EDEXO_API_URL", "http://127.0.0.1:9");

afterEach(() => {
  vi.unstubAllEnvs();
  setLookupMode("api-then-others");
  resetFronts();
  setOwnerLocalEdexoApi(false);
});

describe("the fronts the service names", () => {
  it("takes the known fronts with known states; the rest keep the review's defaults", () => {
    expect(setFrontsFromHealth({ ok: true, fronts: { hotspots: "whole", bodies: "whole", nonsense: "whole", ages: "sideways" } })).toBe(true);
    expect(frontState("hotspots")).toBe("whole");
    expect(frontState("bodies")).toBe("whole");
    expect(frontState("ages")).toBe(DEFAULT_FRONTS.ages);
    expect(Object.keys(currentFronts())).not.toContain("nonsense");
    // An older service names none: the defaults.
    expect(setFrontsFromHealth({ ok: true })).toBe(true);
    expect(currentFronts()).toEqual(DEFAULT_FRONTS);
  });

  it("every front off: not up (the NAS says 'not now' without a release)", async () => {
    const off = Object.fromEntries(Object.keys(DEFAULT_FRONTS).map((f) => [f, "off"]));
    expect(setFrontsFromHealth({ fronts: off })).toBe(false);
    vi.stubEnv("EDEXO_API_URL", "");
    const w = watchOwnerLocalEdexoApi({ probe: async () => ({ ok: true, fronts: off }), everyMs: 3_600_000, log: () => undefined });
    expect(await w.check()).toBe(false);
    expect(edexoApiAvailable()).toBe(false);
    w.stop();
  });

  it("a failed check of the (stopped) local service does not wipe the NAS's fronts (owner 2026-12-12)", async () => {
    vi.stubEnv("EDEXO_API_URL", "");
    expect(setFrontsFromHealth({ ok: true, fronts: { hotspots: "whole", ages: "whole", honk: "whole" } }, "public")).toBe(true);
    const w = watchOwnerLocalEdexoApi({ probe: async () => false, everyMs: 3_600_000, log: () => undefined });
    expect(await w.check()).toBe(false);
    expect(frontState("hotspots")).toBe("whole");
    expect(frontState("ages")).toBe("whole");
    w.stop();
    expect(frontState("honk")).toBe("whole");
  });

  it("the local service's word wins while it answers, and goes when it stops", async () => {
    vi.stubEnv("EDEXO_API_URL", "");
    setFrontsFromHealth({ ok: true, fronts: { boxels: "whole" } }, "public");
    let answer: false | Record<string, unknown> = { ok: true, fronts: { boxels: "thin" } };
    const w = watchOwnerLocalEdexoApi({ probe: async () => answer, everyMs: 3_600_000, log: () => undefined });
    expect(await w.check()).toBe(true);
    expect(frontState("boxels")).toBe("thin");
    answer = false;
    expect(await w.check()).toBe(false);
    expect(frontState("boxels")).toBe("whole");
    w.stop();
  });

  it("the local watcher reads the fronts from the health answer", async () => {
    vi.stubEnv("EDEXO_API_URL", "");
    const w = watchOwnerLocalEdexoApi({ probe: async () => ({ ok: true, fronts: { boxels: "off" } }), everyMs: 3_600_000, log: () => undefined });
    expect(await w.check()).toBe(true);
    expect(edexoApiFirst("boxels")).toBe(false);
    expect(edexoApiFirst("systems")).toBe(true);
    w.stop();
  });
});

describe("the rules per front and choice", () => {
  it("default: whole fronts first and final, thin fronts asked beside Spansh, basic bodies get deep fields", () => {
    online();
    expect(lookupMode()).toBe("api-then-others");
    expect(edexoApiFirst("names")).toBe(true);
    expect(askBothFor("names")).toBe(false);
    expect(askBothFor("hotspots")).toBe(true);
    expect(deepFieldsFromSpansh()).toBe(true);
    expect(otherLookupsAllowed("names")).toBe(true);
  });

  it("EDEXO-API only: no Spansh beside or behind it", () => {
    online();
    setLookupMode("api-only");
    expect(lookupBackupEnabled()).toBe(false);
    expect(edexoApiFirst("bodies")).toBe(true);
    expect(otherLookupsAllowed("bodies")).toBe(false);
    expect(askBothFor("hotspots")).toBe(false);
    expect(deepFieldsFromSpansh()).toBe(false);
  });

  it("Spansh and EDSM only: EDEXO-API asked for nothing, Spansh for everything", () => {
    online();
    setLookupMode("others-only");
    for (const f of Object.keys(DEFAULT_FRONTS) as Array<keyof typeof DEFAULT_FRONTS>) {
      expect(edexoApiFirst(f)).toBe(false);
      expect(otherLookupsAllowed(f)).toBe(true);
    }
  });

  it("not online: Spansh and EDSM as before, whatever the choice", () => {
    vi.stubEnv("EDEXO_API_URL", "");
    setLookupMode("api-only");
    expect(edexoApiFirst("systems")).toBe(false);
    expect(otherLookupsAllowed("systems")).toBe(true);
  });

  it("the settings file: the choice, or the old switch read through it", () => {
    const a = new GameStateStore();
    applyPersistedUserPrefs(a, { lookupMode: "others-only" } as PersistedUserPrefs);
    expect(a.lookupMode).toBe("others-only");
    const b = new GameStateStore();
    applyPersistedUserPrefs(b, { lookupBackupEnabled: false } as PersistedUserPrefs);
    expect(b.lookupMode).toBe("api-only");
    const c = new GameStateStore();
    applyPersistedUserPrefs(c, { lookupMode: "nonsense" } as PersistedUserPrefs);
    expect(c.lookupMode).toBe("api-then-others");
  });
});

const rec = (over: Partial<RemoteSystemRecord> & { records: RemoteSystemRecord["records"] }): RemoteSystemRecord => ({
  systemAddress: 42,
  starSystem: "Deep",
  coords: null,
  fetchedAt: "2026-12-11T00:00:00Z",
  sourceUpdatedAt: null,
  bio: [],
  ...over,
});
const body = (bodyId: number, extra: Record<string, unknown>) =>
  ({ systemAddress: 42, bodyId, bodyName: `Deep ${bodyId}`, starSystem: "Deep", updatedAt: "", edsmHydrated: true, ...extra }) as unknown as RemoteSystemRecord["records"][number];

describe("the basic bodies front's deep fields", () => {
  it("fills what EDEXO-API lacks from Spansh; its own values and body list win", () => {
    const api = rec({ source: "edexo-api", bodyCount: null, records: [body(0, { starType: "K", stellarMass: 0.8 }), body(1, { planetClass: "Icy body", surfaceTemperature: 80 })] });
    const sp = rec({
      bodyCount: 3,
      records: [
        body(0, { starType: "K", stellarMass: 0.7, subclass: 4, luminosity: "Va" }),
        body(1, { planetClass: "Icy body", surfaceTemperature: 79, semiMajorAxis: 1e9 }),
        body(2, { planetClass: "Rocky body" }),
      ],
    });
    const m = withDeepFields(api, sp);
    const r0 = m.records[0] as unknown as Record<string, unknown>;
    const r1 = m.records[1] as unknown as Record<string, unknown>;
    expect([r0.stellarMass, r0.subclass, r0.luminosity]).toEqual([0.8, 4, "Va"]);
    expect([r1.surfaceTemperature, r1.semiMajorAxis]).toEqual([80, 1e9]);
    expect(m.records).toHaveLength(2);
    expect(m.bodyCount).toBe(3);
    expect(m.deepFromSpansh).toBe(true);
    expect(m.source).toBe("edexo-api");
  });

  it("a record the user opens is filled once in the background; with 'EDEXO-API only' it is not", async () => {
    online();
    const store = new GameStateStore();
    const api = rec({ source: "edexo-api", records: [body(0, { starType: "K" })] });
    store.remoteSystems.set(42, api);
    const asked: number[] = [];
    let pushes = 0;
    const view = createRemoteSystemView({
      store,
      push: () => pushes++,
      spansh: async (id) => (asked.push(id), { ok: true, system: rec({ records: [body(0, { starType: "K", subclass: 2 })] }) }),
    });
    await view.ensureRemoteSystem(42, "Deep");
    await view.ensureRemoteSystem(42, "Deep");
    await new Promise((r) => setTimeout(r, 5));
    expect(asked).toEqual([42]);
    expect((store.remoteSystems.get(42)!.records[0] as unknown as Record<string, unknown>).subclass).toBe(2);
    expect(pushes).toBeGreaterThan(0);

    setLookupMode("api-only");
    const store2 = new GameStateStore();
    store2.remoteSystems.set(43, rec({ systemAddress: 43, source: "edexo-api", records: [] }));
    const asked2: number[] = [];
    const view2 = createRemoteSystemView({ store: store2, push: () => {}, spansh: async (id) => (asked2.push(id), { ok: false, error: "x" }) });
    await view2.ensureRemoteSystem(43, "Deep");
    expect(asked2).toEqual([]);
  });

  it("says 'filling in' while Spansh's fields are on their way and a species field is missing (P2)", async () => {
    online();
    const store = new GameStateStore();
    const landable = (extra: Record<string, unknown>) => body(3, { planetClass: "Rocky body", landable: true, atmosphereType: "Thin Ammonia", ...extra });
    const thin = rec({ source: "edexo-api", records: [body(0, { starType: "K", subclass: 3, luminosity: "V" }), landable({})] });
    expect(predictionFieldsComplete(thin)).toBe(false);
    expect(predictionFieldsComplete({ ...thin, records: [thin.records[0]!, landable({ semiMajorAxis: 1e9, materials: { Iron: 20 }, atmosphereComposition: [{ Name: "Ammonia", Percent: 100 }] })] })).toBe(true);
    // A landable body with no atmosphere and no biology is not judged; a non-landable one neither.
    expect(predictionFieldsComplete({ ...thin, records: [thin.records[0]!, body(4, { planetClass: "Icy body", landable: true, atmosphereType: "No atmosphere" }), body(5, { planetClass: "Icy body" })] })).toBe(true);
    store.remoteSystems.set(42, thin);
    let land!: () => void;
    const view = createRemoteSystemView({
      store,
      push: () => {},
      spansh: () => new Promise((r) => (land = () => r({ ok: true, system: rec({ records: [landable({ semiMajorAxis: 1e9, materials: { Iron: 20 } })] }) }))),
    });
    await view.ensureRemoteSystem(42, "Deep");
    expect(remoteFillingIn(store.remoteSystems.get(42)!)).toBe(true);
    land();
    await new Promise((r) => setTimeout(r, 5));
    expect(remoteDeepPending.has(42)).toBe(false);
    expect(remoteFillingIn(store.remoteSystems.get(42)!)).toBe(false);
  });

  it("a failed deep fill says so and is asked again after a while, not never (review 2026-12-15)", async () => {
    online();
    const store = new GameStateStore();
    const thin = rec({ systemAddress: 77, source: "edexo-api", records: [body(0, { starType: "K" })] });
    store.remoteSystems.set(77, thin);
    const asked: number[] = [];
    const view = createRemoteSystemView({ store, push: () => {}, spansh: async (id) => (asked.push(id), { ok: false, error: "Spansh 503" }) });
    try {
      await view.ensureRemoteSystem(77, "Deep");
      await new Promise((r) => setTimeout(r, 5));
      expect(remoteFillFailed(store.remoteSystems.get(77)!)).toBe(true);
      expect(remoteFillingIn(store.remoteSystems.get(77)!)).toBe(false);
      await view.ensureRemoteSystem(77, "Deep");
      expect(asked).toEqual([77]); // not at once
      remoteDeepFailed.set(77, Date.now() - DEEP_RETRY_MS - 1);
      await view.ensureRemoteSystem(77, "Deep");
      await new Promise((r) => setTimeout(r, 5));
      expect(asked).toEqual([77, 77]);
    } finally {
      remoteDeepFailed.delete(77);
    }
  });

  it("a kept EDEXO-API copy asks 'anything new?' with its ETag: a 304 keeps it fresh, a new answer replaces it (P4)", async () => {
    online();
    const now = Date.parse("2026-12-13T12:00:00Z");
    const kept = (id: number) =>
      rec({ systemAddress: id, source: "edexo-api", etag: `W/"${id}"`, fetchedAt: new Date(now - 2 * REVALIDATE_MS).toISOString(), records: [body(0, { starType: "K", subclass: 2, luminosity: "V" })] });
    try {
      writeRemoteSystemToCache(kept(42), now);
      writeRemoteSystemToCache(kept(43), now);
      // A copy younger than REVALIDATE_MS asks nothing.
      writeRemoteSystemToCache({ ...kept(44), fetchedAt: new Date(now - 60_000).toISOString() }, now);
      const store = new GameStateStore();
      const asked: Array<[number, string]> = [];
      const view = createRemoteSystemView({
        store,
        push: () => {},
        spansh: async () => ({ ok: false, error: "x" }),
        revalidate: async (id, etag) => (asked.push([id, etag]), id === 42 ? "same" : "changed"),
        refetch: async (id) => ({ ok: true, system: rec({ systemAddress: id, source: "edexo-api", etag: 'W/"new"', fetchedAt: new Date(now).toISOString(), records: [body(0, { starType: "M", subclass: 1, luminosity: "V" })] }) }),
      });
      for (const id of [42, 43, 44, 42]) await view.ensureRemoteSystem(id, "Deep", now);
      await new Promise((r) => setTimeout(r, 10));
      expect(asked).toEqual([[42, 'W/"42"'], [43, 'W/"43"']]);
      expect(store.remoteSystems.get(42)!.fetchedAt).toBe(new Date(now).toISOString());
      expect((store.remoteSystems.get(43)!.records[0] as unknown as Record<string, unknown>).starType).toBe("M");
      expect(store.remoteSystems.get(43)!.etag).toBe('W/"new"');
      expect(readRemoteSystemsCache(now).find((r) => r.systemAddress === 43)!.etag).toBe('W/"new"');
    } finally {
      rmSync(remoteSystemsCachePath(), { force: true });
    }
  });

  it("a record EDEXO-API already has whole (star subclass and luminosity, planet orbits) asks Spansh nothing (owner 2026-12-12)", async () => {
    online();
    const whole = rec({
      source: "edexo-api",
      records: [body(0, { starType: "K", subclass: 3, luminosity: "Va" }), body(1, { planetClass: "Icy body", semiMajorAxis: 2e9 }), body(2, {})],
    });
    expect(hasDeepFields(whole)).toBe(true);
    expect(hasDeepFields(rec({ records: [body(0, { starType: "K", subclass: 3 })] }))).toBe(false); // no luminosity
    expect(hasDeepFields(rec({ records: [body(1, { planetClass: "Icy body" })] }))).toBe(false); // no orbit
    expect(hasDeepFields(rec({ records: [] }))).toBe(false);
    const store = new GameStateStore();
    store.remoteSystems.set(42, whole);
    const asked: number[] = [];
    const view = createRemoteSystemView({ store, push: () => {}, spansh: async (id) => (asked.push(id), { ok: false, error: "x" }) });
    await view.ensureRemoteSystem(42, "Deep");
    await new Promise((r) => setTimeout(r, 5));
    expect(asked).toEqual([]);
  });

  it("offers the known-bodies search only where the service's galaxy file has the footfall flags", () => {
    resetFronts();
    expect(galaxyFootfallSearch()).toBe(false);
    setFrontsFromHealth({ ok: true, galaxy: null }, "public");
    expect(galaxyFootfallSearch()).toBe(false);
    setFrontsFromHealth({ ok: true, galaxy: { asOf: null, flags: true } }, "public");
    expect(galaxyFootfallSearch()).toBe(true);
    // The local service, while it answers, speaks for both.
    setFrontsFromHealth({ ok: true, galaxy: { flags: false } }, "local");
    expect(galaxyFootfallSearch()).toBe(false);
    resetFronts("local");
    expect(galaxyFootfallSearch()).toBe(true);
    resetFronts();
  });

  it("reads the public health answer EDEXO-API 0.1.4 gives (ok, version, fronts, galaxy; the insides behind its token)", () => {
    resetFronts();
    const on = setFrontsFromHealth({ ok: true, version: "0.1.4", fronts: { ...DEFAULT_FRONTS, bodies: "whole" }, galaxy: { asOf: "2026-12-13", flags: true } }, "public");
    expect(on).toBe(true);
    expect(currentFronts().bodies).toBe("whole");
    expect(galaxyFootfallSearch()).toBe(true);
    resetFronts();
  });
});
