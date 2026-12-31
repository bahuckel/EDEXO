/**
 * The body the HUD's species list is about with only the launcher running (src/server/bodyFocus.ts): a guild member's
 * list stayed empty until Compare was opened.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBodyKeys, settleBodyFocus, stepBodyFocus } from "../src/server/bodyFocus.js";
import { createBodyOrder } from "../src/server/bodyOrder.js";
import { GameStateStore } from "../src/server/gameState.js";
import { resolveExoOverlayFocusBodyKey } from "../src/server/gameStateBodyViews.js";
import { buildSnapshot } from "../src/server/snapshot.js";
import { slimSnapshotForChannel } from "../src/server/wsChannels.js";
import { DEFAULT_BODY_ROUTE } from "../src/shared/bodySort.js";
import type { AppSnapshot, JournalLine } from "../src/shared/types.js";

const A = 324060125203;
const B = 324060125204;
type Life = "ammonia" | "none";

function game() {
  const store = new GameStateStore();
  let s = 0;
  const at = (o: Record<string, unknown>) =>
    store.apply({ timestamp: new Date(Date.UTC(2026, 0, 1, 0, 0, s++)).toISOString().slice(0, 19) + "Z", ...o } as JournalLine);
  const order = createBodyOrder({ sort: () => null, route: () => DEFAULT_BODY_ROUTE, plan: async () => [], moved: () => {} });
  const body = (sys: number, id: number, life: Life = "ammonia", gravity = 1.5) => {
    if (life !== "none")
      at({
        event: "FSSBodySignals",
        SystemAddress: sys,
        BodyID: id,
        BodyName: `Test ${sys} ${id}`,
        Signals: [{ Type: "$SAA_SignalType_Biological;", Type_Localised: "Biological", Count: 2 }],
      });
    at({
      event: "Scan",
      ScanType: "Detailed",
      SystemAddress: sys,
      StarSystem: `Test ${sys}`,
      BodyID: id,
      BodyName: `Test ${sys} ${id}`,
      DistanceFromArrivalLS: 100 * id,
      PlanetClass: "Rocky body",
      Atmosphere: "thin ammonia atmosphere",
      AtmosphereType: "Ammonia",
      SurfaceGravity: gravity,
      SurfaceTemperature: 168,
      SurfacePressure: 200,
      Landable: true,
    });
  };
  /** One push, with what the page in `compare` answers to it: its tab. */
  const push = (compare?: (snap: AppSnapshot) => string | null): AppSnapshot => {
    const snap = buildSnapshot(store, null, ".", "127.0.0.1", 1, [], 0);
    order.apply(snap);
    settleBodyFocus(store, snap);
    store.clearPendingUiAutoSelectBodyKey();
    if (compare) store.setUiSelectedBodyKeyFromClient(compare(snap), true);
    return snap;
  };
  return {
    store,
    body,
    push,
    jump: (sys: number) => at({ event: "FSDJump", StarSystem: `Test ${sys}`, SystemAddress: sys, StarPos: [0, 0, 0] }),
    map: (sys: number, id: number) =>
      at({ event: "SAAScanComplete", SystemAddress: sys, BodyID: id, BodyName: `Test ${sys} ${id}`, ProbesUsed: 4, EfficiencyTarget: 6 }),
    land: (sys: number, id: number) =>
      at({
        event: "Touchdown",
        PlayerControlled: true,
        Taxi: false,
        OnPlanet: true,
        OnStation: false,
        SystemAddress: sys,
        StarSystem: `Test ${sys}`,
        BodyID: id,
        Body: `Test ${sys} ${id}`,
        Latitude: 1,
        Longitude: 1,
      }),
    target: (sys: number, id: number) => store.applyStatusDestination({ systemAddress: sys, bodyId: id, name: `Test ${sys} ${id}` }),
  };
}
const key = (sys: number, id: number) => `${sys}:${id}`;

describe("the HUD's body with only the launcher running", () => {
  it("is the first with life, then the one mapped, then the one landed on", () => {
    const g = game();
    g.jump(A);
    expect(g.push().exoOverlayFocusBodyKey).toBeNull();
    g.body(A, 3);
    g.body(A, 4);
    g.body(A, 5);
    const scanned = g.push();
    expect(scanned.exoOverlayFocusBodyKey).toBe(key(A, 3));
    expect(scanned.uiSelectedBodyKey).toBe(key(A, 3));
    g.map(A, 5);
    expect(g.push().exoOverlayFocusBodyKey).toBe(key(A, 5));
    g.land(A, 4);
    expect(g.push().exoOverlayFocusBodyKey).toBe(key(A, 4));
    expect(g.push().exoOverlayFocusBodyKey).toBe(key(A, 4));
  });

  it("reaches the HUD with its species", () => {
    const g = game();
    g.jump(A);
    g.body(A, 3);
    const hud = slimSnapshotForChannel(g.push(), "hud");
    expect(hud.exoOverlayFocusBodyKey).toBe(key(A, 3));
    expect(hud.bodies?.map((b) => b.state.key)).toEqual([key(A, 3)]);
    expect(hud.bodies![0]!.matches.length).toBeGreaterThan(0);
  });

  it("is never one of the system before: Compare was open there and has been closed since", () => {
    const g = game();
    g.jump(A);
    g.body(A, 3);
    g.push(() => key(A, 3));
    g.jump(B);
    expect(g.push().exoOverlayFocusBodyKey).toBeNull();
    g.body(B, 7, "none");
    g.land(B, 7);
    // Landed where nothing lives, in a system without life: the list says so of that body.
    const lifeless = g.push();
    expect(lifeless.exoOverlayFocusBodyKey).toBe(key(B, 7));
    expect(lifeless.exoOverlayFocusBody?.state.key).toBe(key(B, 7));
    g.body(B, 6, "none");
    g.land(B, 6);
    expect(g.push().exoOverlayFocusBody?.state.key).toBe(key(B, 6));
    g.body(B, 8);
    g.body(B, 9);
    g.land(B, 9);
    expect(g.push().exoOverlayFocusBodyKey).toBe(key(B, 9));
  });

  it("is the first with life after a jump, whatever was open before it", () => {
    const g = game();
    g.jump(A);
    g.body(A, 3);
    g.push(() => key(A, 3));
    g.jump(B);
    g.body(B, 8);
    g.body(B, 9);
    // The page tells its old tab after the jump.
    g.store.setUiSelectedBodyKeyFromClient(key(A, 3), true);
    expect(g.push().exoOverlayFocusBodyKey).toBe(key(B, 8));
    g.land(B, 9);
    g.push();
    // Between a jump and the push after it, the body landed on counts, not one of the system left.
    g.store.uiSelectedBodyKey = key(A, 3);
    expect(resolveExoOverlayFocusBodyKey(g.store)).toBe(key(B, 9));
  });

  it("stays the lifeless one he targeted", () => {
    const g = game();
    g.jump(A);
    g.body(A, 3);
    g.body(A, 6, "none");
    g.push();
    g.target(A, 6);
    expect(g.push().exoOverlayFocusBodyKey).toBe(key(A, 6));
    expect(g.push().exoOverlayFocusBody?.state.key).toBe(key(A, 6));
  });

  it("is the target while that was the last choice, and what was mapped after it", () => {
    const g = game();
    g.jump(A);
    for (const id of [3, 4, 5]) g.body(A, id);
    g.push();
    g.target(A, 5);
    const targeted = g.push();
    expect([targeted.exoOverlayFocusBodyKey, targeted.targetLeads]).toEqual([key(A, 5), true]);
    g.map(A, 4);
    const mapped = g.push();
    expect([mapped.exoOverlayFocusBodyKey, mapped.targetLeads]).toEqual([key(A, 4), false]);
  });

  it("follows the exobiology filter, except for a body opened by hand", () => {
    const g = game();
    g.jump(A);
    for (const id of [3, 4]) g.body(A, id);
    const first = g.push();
    expect(first.uiSelectedBodyKey).toBe(key(A, 3));
    // Nothing here matches: the filter does not count.
    g.store.exoFilter = { ...first.exoFilter, maxGravityG: 0.001 };
    expect(g.push().uiSelectedBodyKey).toBe(key(A, 3));
    // The first one is too heavy for it now.
    g.store.exoFilter = { ...first.exoFilter, maxGravityG: 0.2 };
    g.body(A, 3, "ammonia", 5);
    expect(g.push().uiSelectedBodyKey).toBe(key(A, 4));
    g.store.setUiSelectedBodyKeyFromClient(key(A, 3));
    // The page tells the same tab once more, as its own pick.
    g.store.setUiSelectedBodyKeyFromClient(key(A, 3), true);
    expect(g.push().uiSelectedBodyKey).toBe(key(A, 3));
  });

  it("leaves the tab of an open Compare alone", () => {
    const g = game();
    g.jump(A);
    for (const id of [3, 4, 5]) g.body(A, id);
    g.push(() => key(A, 5));
    expect(g.push().exoOverlayFocusBodyKey).toBe(key(A, 5));
    g.body(A, 6);
    expect(g.push().exoOverlayFocusBodyKey).toBe(key(A, 5));
  });

  it("waits while the journals are read", () => {
    const g = game();
    g.jump(A);
    g.body(A, 3);
    const snap = buildSnapshot(g.store, null, ".", "127.0.0.1", 1, [], 0);
    snap.journalBoot = { phase: "merging", percent: 1 } as unknown as AppSnapshot["journalBoot"];
    settleBodyFocus(g.store, snap);
    expect(g.store.uiSelectedBodyKey).toBeNull();
  });
});

describe("the body keys", () => {
  afterEach(() => void vi.useRealTimers());

  it("step through the tabs in their order, round the end", () => {
    const g = game();
    g.jump(A);
    for (const id of [3, 4, 5]) g.body(A, id);
    const at = (dir: number) => {
      stepBodyFocus(g.store, g.push(), dir);
      return g.push().exoOverlayFocusBodyKey;
    };
    expect([at(1), at(1), at(1), at(-1)]).toEqual([key(A, 4), key(A, 5), key(A, 3), key(A, 5)]);
    // A target he set gives way to the key.
    g.target(A, 3);
    expect(at(1)).toBe(key(A, 4));
    expect(g.store.targetLeads).toBe(false);
  });

  it("are the server's own at once with no page there, and when no page answers", () => {
    vi.useFakeTimers();
    const steps: number[] = [];
    const keys = createBodyKeys((dir) => steps.push(dir));
    keys.pressed(1, 0);
    expect(steps).toEqual([1]);
    keys.pressed(-1, 1);
    expect(steps).toEqual([1]);
    vi.runAllTimers();
    expect(steps).toEqual([1, -1]);
    // Compare is open: it has told its tab, and the server leaves it at that.
    keys.pressed(1, 2);
    keys.answered();
    vi.runAllTimers();
    expect(steps).toEqual([1, -1]);
  });
});
