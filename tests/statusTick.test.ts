/**
 * Plan 2026-11-10 Phase 7.1: one Status.json tick, out of startEdexo. A torn read is not "off the surface", a missing
 * file clears the live fields, and an unchanged file pushes nothing.
 */
import { describe, expect, it, vi } from "vitest";
import { GameStateStore } from "../src/server/gameState.js";
import { createStatusTick, type StatusTickDeps } from "../src/server/statusTick.js";

function setup(read: () => string, over: Partial<StatusTickDeps> = {}) {
  const store = new GameStateStore();
  const push = vi.fn();
  const broadcastExoLive = vi.fn();
  const readStatus = vi.fn(read);
  const tick = createStatusTick({
    store,
    getJournalDir: () => "J",
    gameIsAnotherCommander: () => false,
    applyNavRoute: () => false,
    readLiveNavRouteWaypoints: () => null,
    broadcastExoLive,
    buildExoLive: () => ({ exoOrganicOverlay: null, exoMinimap: null }) as never,
    push,
    readStatus,
    ...over,
  });
  return { store, push, broadcastExoLive, readStatus, tick };
}

const enoent = () => {
  throw Object.assign(new Error("gone"), { code: "ENOENT" });
};
const status = (fuelMain: number) =>
  JSON.stringify({ timestamp: "2026-11-11T12:00:00Z", event: "Status", Flags: 0, Fuel: { FuelMain: fuelMain, FuelReservoir: 0.5 } });

describe("createStatusTick", () => {
  it("says once when the commander gets into a Rhino or out of it, not for another vehicle or another commander", () => {
    const seen: boolean[] = [];
    let another = false;
    const { store, tick } = setup(enoent, { onRhino: (inside) => seen.push(inside), gameIsAnotherCommander: () => another });
    const after = (line?: Record<string, unknown>) => {
      if (line) store.apply({ timestamp: "2026-12-20T10:00:00Z", ...line } as never);
      tick();
      tick();
      return seen.splice(0);
    };
    expect(after()).toEqual([]);
    expect(after({ event: "LaunchSRV", SRVType: "testbuggy", ID: 9, PlayerControlled: true })).toEqual([]);
    expect(after({ event: "DockSRV", SRVType: "testbuggy", ID: 9 })).toEqual([]);
    expect(after({ event: "LaunchSRV", SRVType: "mev_rhino", ID: 41, PlayerControlled: true })).toEqual([true]);
    expect(after({ event: "Disembark", SRV: true, OnPlanet: true, ID: 41 })).toEqual([false]);
    expect(after({ event: "Embark", SRV: true, OnPlanet: true, ID: 41 })).toEqual([true]);
    another = true;
    expect(after()).toEqual([false]);
    another = false;
    expect(after()).toEqual([true]);
    expect(after({ event: "DockSRV", SRVType: "mev_rhino", ID: 41 })).toEqual([false]);
  });

  it("says what the game has in front (GuiFocus) once per change, and 0 when the game or its commander is gone", () => {
    const seen: number[] = [];
    let text = JSON.stringify({ event: "Status", Flags: 0, GuiFocus: 0 });
    let another = false;
    const { tick } = setup(() => (text === "gone" ? enoent() : text), {
      onGuiFocus: (f) => seen.push(f),
      gameIsAnotherCommander: () => another,
    });
    const after = (t: string) => {
      text = t;
      tick();
      tick();
      return seen.splice(0);
    };
    expect(after(text)).toEqual([]); // the view ahead is what it starts from
    expect(after('{"event":"Status","Flags":0,"GuiFocus":6}')).toEqual([6]);
    expect(after('{"event":"Status","Flags":0,"GuiFo')).toEqual([]); // torn: nothing known
    expect(after('{"event":"Status","Flags":0,"GuiFocus":2}')).toEqual([2]);
    expect(after('{"event":"Status","Flags":0}')).toEqual([0]); // the main menu writes no GuiFocus
    expect(after('{"event":"Status","Flags":0,"GuiFocus":9}')).toEqual([9]);
    expect(after("gone")).toEqual([0]);
    expect(after('{"event":"Status","Flags":0,"GuiFocus":1}')).toEqual([1]);
    another = true;
    expect(after(text)).toEqual([0]);
  });

  it("pushes at once into a scanner and out of it, and for no other screen", () => {
    let focus = 0;
    const { store, tick, push } = setup(() => JSON.stringify({ event: "Status", Flags: 0, GuiFocus: focus }));
    const pushes = (f: number) => {
      push.mockClear();
      focus = f;
      tick();
      tick();
      return [store.guiFocus, push.mock.calls.length];
    };
    pushes(0);
    expect([9, 0, 6, 10, 9, 2, 0].map(pushes)).toEqual([[9, 1], [0, 1], [6, 0], [10, 1], [9, 1], [2, 1], [0, 0]]);
  });

  it("reads nothing while the game plays another commander", () => {
    const { tick, readStatus, push } = setup(enoent, { gameIsAnotherCommander: () => true });
    tick();
    expect(readStatus).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("a missing file clears the destination and the fuel; a second missing read pushes nothing", () => {
    const { tick, store, push } = setup(enoent);
    store.statusDestination = { system: 1, body: 2, name: "X 1" } as never;
    tick();
    expect(store.statusDestination).toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
    tick();
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("a locked file (not ENOENT) and a torn read change nothing", () => {
    const locked = setup(() => {
      throw Object.assign(new Error("busy"), { code: "EBUSY" });
    });
    locked.store.statusDestination = { system: 1, body: 2, name: "X 1" } as never;
    locked.tick();
    expect(locked.store.statusDestination).not.toBeNull();
    expect(locked.push).not.toHaveBeenCalled();

    const torn = setup(() => '{"timestamp":"2026-11-11T12:00:00Z","event":"Sta');
    torn.store.exoOrganicLastFix = { lat: 1, lon: 2 } as never;
    torn.tick();
    expect(torn.store.exoOrganicLastFix).toEqual({ lat: 1, lon: 2 });
    expect(torn.push).not.toHaveBeenCalled();
  });

  it("pushes when the fuel moves, not for the same file again", () => {
    let fuel = 20;
    const { tick, push, store } = setup(() => status(fuel));
    tick();
    expect(push).toHaveBeenCalledTimes(1);
    expect(store.liveStatusFuelMainT).toBe(20);
    tick();
    expect(push).toHaveBeenCalledTimes(1);
    fuel = 18;
    tick();
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("sends the radar on every tick while a sample run is open", () => {
    const { tick, store, broadcastExoLive } = setup(() => status(20));
    store.overlayTouchdownBodyKey = "1:2";
    tick();
    tick();
    expect(broadcastExoLive).toHaveBeenCalledTimes(2);
  });
});

describe("createStatusTick: a push only when something shown changed (HUD review 2026-12-10)", () => {
  it("on a sample run, the same radar frame and the same metres push nothing; a new frame pushes once", () => {
    let frame = { exoOrganicOverlay: { visible: true, sampleCount: 1 }, exoMinimap: { marks: [{ m: 1 }] } };
    const { tick, store, push, broadcastExoLive } = setup(() => status(20), { buildExoLive: () => frame as never });
    store.exoOrganicTracker = { bodyKey: "1:2", minSampleDistanceM: 100 } as never;
    tick();
    expect(push).toHaveBeenCalledTimes(1); // the fuel's first reading and the run's first frame
    tick();
    tick();
    expect(push).toHaveBeenCalledTimes(1);
    // The radar still goes out on every tick: the broadcaster drops the identical ones.
    expect(broadcastExoLive).toHaveBeenCalledTimes(3);
    frame = { ...frame, exoMinimap: { marks: [{ m: 2 }] } };
    tick();
    expect(push).toHaveBeenCalledTimes(2);
    tick();
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("sends the radar frame with no run and no touchdown too: the planet flown over has a radar", () => {
    const { tick, broadcastExoLive, push } = setup(() => status(20));
    tick();
    tick();
    expect(broadcastExoLive).toHaveBeenCalledTimes(2);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("the game closed on a run: the radar's lost fix goes out once, then nothing", () => {
    const { tick, store, push, broadcastExoLive } = setup(enoent);
    store.exoOrganicTracker = { bodyKey: "1:2", minSampleDistanceM: 100 } as never;
    store.exoOrganicLastFix = { lat: 1, lon: 2 } as never;
    tick();
    tick();
    expect(broadcastExoLive).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
  });
});

describe("the HUD's jump view ends without an event (review 2026-12-10)", () => {
  const withFlags = (flags: number) => () => JSON.stringify({ timestamp: "2026-12-10T10:00:00Z", event: "Status", Flags: flags });

  it("a cancelled charge: no FsdCharging and no FsdJump for a few seconds clears it and pushes", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.parse("2026-12-10T10:00:00Z"));
      let flags = 1 << 17; // charging
      const { tick, store, push } = setup(() => withFlags(flags)());
      store.hyperspaceJump = { starSystem: "B", systemAddress: 2, starClass: "M", at: "2026-12-10T10:00:00Z" };
      tick();
      expect(store.hyperspaceJump).not.toBeNull();
      flags = 0; // the charge stopped
      vi.setSystemTime(Date.parse("2026-12-10T10:00:05Z"));
      tick();
      expect(store.hyperspaceJump).not.toBeNull(); // not yet: a gap between charge and tunnel is not an end
      push.mockClear();
      vi.setSystemTime(Date.parse("2026-12-10T10:00:09Z"));
      tick();
      expect(store.hyperspaceJump).toBeNull();
      expect(push).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("in the tunnel (FsdJump) it stays; a game that stopped mid-jump is cleared after three minutes", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(Date.parse("2026-12-10T10:00:00Z"));
      const { tick, store } = setup(withFlags(1 << 30));
      store.hyperspaceJump = { starSystem: "B", systemAddress: 2, starClass: "M", at: "2026-12-10T10:00:00Z" };
      vi.setSystemTime(Date.parse("2026-12-10T10:00:30Z"));
      tick();
      expect(store.hyperspaceJump).not.toBeNull();
      vi.setSystemTime(Date.parse("2026-12-10T10:03:30Z"));
      tick();
      expect(store.hyperspaceJump).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
