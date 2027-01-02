/**
 * The game's HUD read through EDEXO's DLL, the server's side (server/hudRead.ts): when it reads and how often, where each
 * number goes, and what the launcher's table is told. The thread is made up; its own test is hudReadPipe.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { radarFix } from "../src/server/hudPlace.js";
import { createHudRead, type HudRead, type HudReadDeps } from "../src/server/hudRead.js";
import type { HudReadAsk, HudReadSays } from "../src/server/hudReadWorker.js";
import { applyLiveFix, freshHudPitch, setHudPitch } from "../src/server/liveFix.js";
import { markScanRouteViewed, resetScanRouteViewForTests, scanRouteShip, setHudDistance } from "../src/server/shipInSystem.js";
import type { HudReading } from "../src/shared/hudPictureReader.js";
import { sanitizeHudPrefs } from "../src/shared/hudPrefsSanitize.js";

const NOTHING: HudReading = { pitch: null, heading: null, latitude: null, longitude: null, altitudeM: null, gravityG: null };
const nose = (pitchDeg: number, headingDeg: number | null = null): HudReading => ({
  ...NOTHING,
  pitch: { pitchDeg, rollDeg: 2, boxDeg: Math.trunc(pitchDeg), pxPerDeg: 20, centre: { fx: 0.5, fy: 0.51 } },
  heading: headingDeg == null ? null : { headingDeg, boxDeg: Math.round(headingDeg) },
});

let open: HudRead[] = [];
afterEach(() => {
  open.forEach((h) => h.stop());
  open = [];
  resetScanRouteViewForTests();
  vi.useRealTimers();
});

function setUp(more: Partial<HudReadDeps> = {}) {
  vi.useFakeTimers({ now: 1_000_000 });
  const store = new GameStateStore();
  store.hudPrefs = { dllReader: true };
  const t = { asks: [] as HudReadAsk[], stopped: 0, started: 0, markers: 0, another: false, sent: [] as unknown[], moved: 0, say: (_: HudReadSays) => {}, gone: () => {} };
  const h = createHudRead({
    store,
    gameIsAnotherCommander: () => t.another,
    markers: () => t.markers,
    toMarkers: (f) => t.sent.push(f),
    radarMoved: () => t.moved++,
    start: (say, gone) => {
      t.started++;
      t.say = say;
      t.gone = gone;
      return { ask: (a) => t.asks.push(a), stop: () => t.stopped++ };
    },
    ...more,
  });
  open.push(h);
  const nearPlanet = () =>
    applyLiveFix(store, { latDeg: 10, lonDeg: 20, planetRadiusM: 2_000_000, altitudeM: 900, headingDeg: 90, bodyName: "Made Up 1 a" } as never, Date.now());
  const hud = (reading: HudReading, ageMs = 0) => t.say({ kind: "hud", reading, screenH: 1224, ageMs, ms: 20 });
  return { h, t, store, nearPlanet, hud };
}

describe("when the HUD is read", () => {
  it("is not without the option, and stops when it is switched off", () => {
    const { h, t, store } = setUp();
    store.hudPrefs = {};
    h.look();
    expect(t.started).toBe(0);
    expect(h.now().state).toBe("off");
    store.hudPrefs = { dllReader: true };
    vi.advanceTimersByTime(600);
    expect(t.started).toBe(1);
    store.hudPrefs = { dllReader: false };
    vi.advanceTimersByTime(600);
    expect(t.stopped).toBe(1);
    expect(h.now().state).toBe("off");
  });

  it("is only as often as something needs it: near a planet, faster with a marker on the screen", () => {
    const { h, t, store, nearPlanet } = setUp();
    h.look();
    expect(t.asks).toEqual([{ hudMs: 0, targetMs: 0 }]);
    nearPlanet();
    h.look();
    t.markers = 1;
    h.look();
    h.look();
    expect(t.asks.slice(1)).toEqual([{ hudMs: 250, targetMs: 0 }, { hudMs: 100, targetMs: 0 }]);
    // On foot there is no height, and the suit's HUD has none of these numbers.
    applyLiveFix(store, { ...store.exoOrganicLastFix!, altitudeM: null } as never, Date.now());
    h.look();
    expect(t.asks.at(-1)).toEqual({ hudMs: 0, targetMs: 0 });
  });

  it("reads everything while the launcher looks, and no longer; the distance only with a target", () => {
    const { h, t, store } = setUp();
    h.now();
    expect(t.asks.at(-1)).toEqual({ hudMs: 250, targetMs: 0 });
    store.statusDestination = { systemAddress: 1, bodyId: 2, name: "Made Up 1 a" } as never;
    h.now();
    expect(t.asks.at(-1)).toEqual({ hudMs: 250, targetMs: 250 });
    vi.advanceTimersByTime(4000);
    expect(t.asks.at(-1)).toEqual({ hudMs: 0, targetMs: 0 });
  });

  it("asks a game started later for the same again", () => {
    const { h, t, nearPlanet } = setUp();
    nearPlanet();
    h.look();
    t.say({ kind: "state", state: "waiting" });
    t.asks.length = 0;
    t.say({ kind: "state", state: "on" });
    h.look();
    expect(t.asks.length).toBeLessThanOrEqual(1);
    expect(h.now().state).toBe("on");
  });

  it("does not start again by itself when the thread broke, only when the option is switched off and on", () => {
    const { h, t, store } = setUp();
    h.look();
    t.gone();
    vi.advanceTimersByTime(5000);
    expect([t.started, h.now().state]).toEqual([1, "failed"]);
    store.hudPrefs = {};
    h.look();
    store.hudPrefs = { dllReader: true };
    h.look();
    expect([t.started, h.now().state]).toEqual([2, "waiting"]);
  });
});

describe("where the numbers go", () => {
  it("gives the pitch to what follows the nose, before the screen reader's, and each to the marker's page", () => {
    const { h, t, store, nearPlanet, hud } = setUp();
    nearPlanet();
    h.look();
    setHudPitch(store, { pitchDeg: -3, rollDeg: 0 }, Date.now());
    hud(nose(-12.3, 91));
    expect(freshHudPitch(store, Date.now())).toMatchObject({ pitchDeg: -12.3, rollDeg: 2, headingDeg: 91 });
    expect(t.sent).toEqual([{ pitchDeg: -12.3, rollDeg: 2, headingDeg: 91, pxPerDeg: 20, screenH: 1224, centre: { fx: 0.5, fy: 0.51 } }]);
    hud(NOTHING);
    expect(t.sent.at(-1)).toBeNull();
    // Gone quiet: the screen's own stands in while fresh.
    vi.advanceTimersByTime(4000);
    setHudPitch(store, { pitchDeg: -4, rollDeg: 0 }, Date.now());
    expect(freshHudPitch(store, Date.now())).toMatchObject({ pitchDeg: -4 });
  });

  it("moves the radar with the coordinates and the heading", () => {
    const { h, t, store, nearPlanet, hud } = setUp();
    nearPlanet();
    h.look();
    vi.advanceTimersByTime(300);
    hud({ ...nose(0, 95), latitude: 10.0009, longitude: 20, altitudeM: 850 }, 40);
    expect(t.moved).toBe(1);
    expect(radarFix(store, Date.now())).toMatchObject({ latDeg: 10.0009, headingDeg: 95, altitudeM: 850 });
    expect(store.exoOrganicLastFix).toMatchObject({ latDeg: 10, headingDeg: 90 });
  });

  it("moves the ship on the Scan route with the target's distance, a misread one left out", () => {
    const { h, t, store } = setUp();
    store.apply({ timestamp: "2026-11-05T19:00:00Z", event: "FSDJump", StarSystem: "Here", SystemAddress: 77, StarPos: [0, 0, 0], BodyID: 0, Body: "Here A" } as never);
    store.statusDestination = { systemAddress: 77, bodyId: 3, name: "Here 3" };
    h.look();
    const target = (distLs: number | null) => t.say({ kind: "target", distLs, ageMs: 0, ms: 5 });
    setHudDistance(store, 900, Date.now());
    target(1200);
    expect(scanRouteShip(store, null, Date.now()).fix).toMatchObject({ refId: 3, distLs: 1200, from: "hud" });
    target(12000);
    target(null);
    expect(scanRouteShip(store, null, Date.now()).fix?.distLs).toBe(1200);
  });

  it("takes nothing from a picture that was left over from before", () => {
    const { h, t, store, nearPlanet, hud } = setUp();
    nearPlanet();
    h.look();
    hud(nose(-40, 10), 90_000);
    t.say({ kind: "target", distLs: 5, ageMs: 90_000, ms: 5 });
    expect([freshHudPitch(store, Date.now()), t.sent, h.now().dll.pitchDeg, h.now().dll.distanceLs]).toEqual([null, [], null, null]);
    hud(nose(-12, 95), 40);
    expect(freshHudPitch(store, Date.now())?.pitchDeg).toBe(-12);
  });

  it("takes nothing while another commander is in the game", () => {
    const { h, t, store, nearPlanet, hud } = setUp();
    nearPlanet();
    h.look();
    t.another = true;
    hud({ ...nose(-12, 95), latitude: 10.0009, longitude: 20 });
    expect([freshHudPitch(store, Date.now()), t.moved, t.sent]).toEqual([null, 0, []]);
    h.look();
    expect(t.asks.at(-1)).toEqual({ hudMs: 0, targetMs: 0 });
  });
});

describe("what the launcher is told", () => {
  it("has the three side by side, each number only while it is read", () => {
    const { h, t, store, nearPlanet, hud } = setUp();
    nearPlanet();
    h.now();
    t.say({ kind: "state", state: "on" });
    setHudPitch(store, { pitchDeg: -11, rollDeg: 1, headingDeg: 94 }, Date.now());
    hud({ ...nose(-12.3, 95.2), latitude: 10.0009, longitude: 20, altitudeM: 850, gravityG: 0.21 });
    const r = h.now();
    expect(r).toMatchObject({ state: "on", perSecond: 1, readMs: 20 });
    expect(r.dll).toEqual({ pitchDeg: -12.3, rollDeg: 2, headingDeg: 95.2, latitude: 10.0009, longitude: 20, altitudeM: 850, gravityG: 0.21, distanceLs: null });
    expect(r.screen).toMatchObject({ pitchDeg: -11, headingDeg: 94, latitude: null });
    expect(r.game).toMatchObject({ pitchDeg: null, headingDeg: 90, latitude: 10, altitudeM: 900 });
    vi.advanceTimersByTime(1600);
    expect(h.now()).toMatchObject({ perSecond: 0, readMs: null, dll: { pitchDeg: null, latitude: null } });
  });

  it("asks for the distance while the Scan route is looked at and a reader for it is on", () => {
    const { h, t, store } = setUp();
    store.apply({ timestamp: "2026-11-05T19:00:00Z", event: "FSDJump", StarSystem: "Here", SystemAddress: 77, StarPos: [0, 0, 0], BodyID: 0, Body: "Here A" } as never);
    store.statusDestination = { systemAddress: 77, bodyId: 3, name: "Here 3" };
    h.look();
    expect(t.asks.at(-1)!.targetMs).toBe(0);
    markScanRouteViewed(() => {}, Date.now());
    h.look();
    expect(t.asks.at(-1)!.targetMs).toBe(250);
  });

  it("keeps the option with the HUD's others", () => {
    expect(sanitizeHudPrefs({ dllReader: true })).toMatchObject({ dllReader: true });
    expect(sanitizeHudPrefs({ dllReader: "yes" })).not.toHaveProperty("dllReader");
  });
});
