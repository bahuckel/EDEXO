/**
 * The bodies in the order picked under "BODY" (server/bodyOrder.ts): it follows what moves it, holds still otherwise, and
 * is the same for the app's tabs (`bodies`) and the HUD's line (`uiBodyOrder`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBodyOrder } from "../src/server/bodyOrder.js";
import { DEFAULT_BODY_ROUTE, parseBodyRoute, parseBodySort, sortBodies, type BodyRouteSettings, type BodySortMode } from "../src/shared/bodySort.js";
import { EMPTY_EXO_FILTER } from "../src/shared/exoFilter.js";
import type { AppSnapshot, BodyComputed } from "../src/shared/types.js";

function body(id: number, label: string, price = 5, more: object = {}): BodyComputed {
  return {
    state: { key: `1:${id}`, bodyId: id, bodyName: `Sol ${label}`, starSystem: "Sol", biologicalSignals: 1 },
    tabLabel: label,
    matches: [{ entry: { id: "s", genus: "Stratum" }, priceCredits: price, unlikely: false }],
    exoPayoutRange: null,
    ...more,
  } as unknown as BodyComputed;
}

const snap = (bodies: BodyComputed[], more: object = {}) =>
  ({
    currentSystemAddress: 1, currentSystem: "Sol", viewingSystemAddress: null, viewingSystemName: null, journalBoot: null,
    shipProximity: null, systemMap: null, notableBodies: [], exoFilter: EMPTY_EXO_FILTER, bodies, ...more,
  }) as unknown as AppSnapshot;

/** The order of `mode` put to a run of snapshots, as the app's tabs and the HUD's line show each. */
function ordered(mode: () => BodySortMode | null) {
  const o = createBodyOrder({ sort: mode, route: () => DEFAULT_BODY_ROUTE, plan: async () => [], moved: () => {} });
  return (s: AppSnapshot) => {
    const label = new Map(s.bodies.map((b) => [b.state.key, b.tabLabel]));
    o.apply(s);
    return { tabs: s.bodies.map((b) => b.tabLabel).join(" "), hud: s.uiBodyOrder?.map((k) => label.get(k)).join(" ") };
  };
}
const both = (order: string) => ({ tabs: order, hud: order });

describe("the bodies' order", () => {
  it("follows Most profitable when a body's value changes", () => {
    const at = ordered(() => "profit");
    expect(at(snap([body(1, "A 2", 1_000_000), body(2, "C 6", 500_000)]))).toEqual(both("A 2 C 6"));
    expect(at(snap([body(1, "A 2", 1_000_000), body(2, "C 6", 19_000_000)]))).toEqual(both("C 6 A 2"));
  });

  it("goes by the distance from where the ship is, made anew on a landing and not while the distances drift", () => {
    const at = ordered(() => "closest");
    const far = (originBodyKey: string, a: number, b: number) => ({ shipProximity: { originBodyKey, distanceLsByBodyKey: { "1:1": a, "1:2": b } } });
    const two = () => [body(1, "1"), body(2, "2")];
    expect(at(snap(two(), far("1:0", 9, 5)))).toEqual(both("2 1"));
    expect(at(snap(two(), far("1:0", 4, 5)))).toEqual(both("2 1"));
    expect(at(snap(two(), far("1:1", 0, 5)))).toEqual(both("1 2"));
  });

  it("changes with the choice; with none picked it is system order", () => {
    let mode: BodySortMode | null = null;
    const at = ordered(() => mode);
    const two = () => [body(1, "2"), body(2, "1")];
    expect(at(snap(two()))).toEqual(both("2 1"));
    mode = "alpha";
    expect(at(snap(two()))).toEqual(both("1 2"));
    mode = "system";
    expect(at(snap(two()))).toEqual(both("2 1"));
  });

  it("gives a body scanned later its place in a sorted order", () => {
    for (const mode of ["alpha", "closest"] as const) {
      const at = ordered(() => mode);
      const far = { shipProximity: { originBodyKey: "1:0", distanceLsByBodyKey: { "1:1": 1, "1:2": 2, "1:3": 3 } } };
      expect(at(snap([body(1, "1"), body(3, "3")], far))).toEqual(both("1 3"));
      expect(at(snap([body(1, "1"), body(2, "2"), body(3, "3")], far))).toEqual(both("1 2 3"));
    }
  });

  it("puts a new body behind those already here, and starts anew in another system", () => {
    const at = ordered(() => "system");
    expect(at(snap([body(5, "5")]))).toEqual(both("5"));
    expect(at(snap([body(2, "2"), body(5, "5"), body(7, "7")]))).toEqual(both("5 2 7"));
    expect(at(snap([body(2, "2"), body(5, "5")], { viewingSystemAddress: 9, viewingSystemName: "Achenar" }))).toEqual(both("2 5"));
  });

  it("keeps what it had while the journals are read again", () => {
    const at = ordered(() => "system");
    at(snap([body(5, "5")]));
    at(snap([body(2, "2"), body(5, "5")]));
    const booting = snap([], { journalBoot: {} });
    at(booting);
    expect(booting.uiBodyOrder).toBeUndefined();
    expect(at(snap([body(2, "2"), body(5, "5")]))).toEqual(both("5 2"));
  });

  it("in system order the HUD's line has the strip's orbit groups, and what the filter hides at the back", () => {
    const at = ordered(() => "system");
    const parent = { "1": 10, "2": 20, "3": 10, "4": 20 } as Record<string, number>;
    const systemMap = {
      starSystem: "Sol",
      detailsByBodyId: Object.fromEntries([...Object.entries(parent).map(([id, p]) => [id, { bodyName: `Sol ${id}`, parentBodyId: p }]), ["10", { isStar: true }], ["20", { isStar: true }]]),
    };
    const four = () => [body(1, "1"), body(2, "2"), body(3, "3"), body(4, "4")];
    expect(at(snap(four(), { systemMap }))).toEqual({ tabs: "1 2 3 4", hud: "1 3 2 4" });
    const dear = [body(1, "1", 1), ...four().slice(1).map((b) => ({ ...b, matches: [{ ...b.matches[0]!, priceCredits: 9_000_000 }] }) as BodyComputed)];
    expect(at(snap(dear, { systemMap, exoFilter: { ...EMPTY_EXO_FILTER, minCredits: 8_000_000 } })).hud).toBe("2 4 3 1");
  });
});

describe("the Scan route's order", () => {
  const four = () => [body(1, "1"), body(2, "2"), body(3, "3"), body(4, "4")];
  let asked: [number, string, BodyRouteSettings][];
  let answer: () => Promise<readonly number[]>;
  let route: BodyRouteSettings;
  let mode: BodySortMode;
  let moved: number;
  beforeEach(() => {
    vi.useFakeTimers();
    asked = [];
    answer = async () => [3, 9, 1];
    route = DEFAULT_BODY_ROUTE;
    mode = "route";
    moved = 0;
  });
  afterEach(() => void vi.useRealTimers());

  /** As the app runs it: every push goes through the order, and a route that comes in makes one. */
  function run(first: AppSnapshot) {
    let raw = first;
    let now = first;
    /** Each push is a snapshot of its own. */
    const show = () => {
      now = { ...raw };
      o.apply(now);
    };
    const o = createBodyOrder({
      sort: () => mode,
      route: () => route,
      plan: (...a) => {
        asked.push(a);
        return answer();
      },
      moved: () => {
        moved++;
        show();
      },
    });
    const push = (s: AppSnapshot = snap(four())) => {
      raw = s;
      show();
    };
    push(first);
    return {
      push,
      wait: (ms: number) => vi.advanceTimersByTimeAsync(ms),
      at: () => ({ tabs: now.bodies.map((b) => b.tabLabel).join(" "), hud: now.uiBodyOrder!.map((k) => k.slice(2)).join(" "), waiting: now.bodyRoute?.waiting }),
      route: () => now.bodyRoute?.keys,
    };
  }

  it("puts the route's stops first, in its order, and the rest behind them as they were", () => {
    const labels = (l: readonly BodyComputed[]) => l.map((b) => b.tabLabel).join(" ");
    expect(labels(sortBodies(four(), "route", null, ["1:3", "1:9", "1:1"]))).toBe("3 1 2 4");
    expect(labels(sortBodies(four(), "route", null))).toBe("1 2 3 4");
  });

  it("is planned once, with the Scan route's settings, and says that the first plan is still out", async () => {
    route = parseBodyRoute({ minDssCr: 250_000, skips: [["1", [2]]] });
    const m = run(snap(four()));
    expect(m.at()).toEqual({ ...both("1 2 3 4"), waiting: true });
    await m.wait(0);
    expect(m.at()).toEqual({ ...both("3 1 2 4"), waiting: false });
    expect(asked).toEqual([[1, "Sol", route]]);
    m.push(); // another push with nothing new
    await m.wait(5000);
    expect(asked).toHaveLength(1);
    expect(moved).toBe(1);
  });

  it("is planned again after a landing, a scan, a map, a sample and a changed setting, once for a burst", async () => {
    const m = run(snap(four()));
    await m.wait(0);
    const map = (n: number, cr: number) => ({ detailsByBodyId: Object.fromEntries(Array.from({ length: n }, (_, i) => [i, {}])), journalExplorationSaleCreditsFocused: cr });
    const landed = { shipProximity: { originBodyKey: "1:3" } };
    let n = 1;
    const step = async (s: AppSnapshot) => {
      m.push(s);
      await m.wait(300);
      expect(asked).toHaveLength(n);
      await m.wait(200);
      expect(asked).toHaveLength(++n);
    };
    await step(snap(four(), landed));
    await step(snap(four(), { ...landed, systemMap: map(1, 10) }));
    await step(snap(four(), { ...landed, systemMap: map(1, 20) }));
    await step(snap(four(), { ...landed, systemMap: map(2, 20) })); // a body others scanned: nothing to sell
    const done = body(1, "1", 5, { matches: [{ ...body(1, "1").matches[0]!, organicAnalysisComplete: true }] });
    await step(snap([done, ...four().slice(1)], { ...landed, systemMap: map(2, 20) }));
    m.push(snap(four(), { systemMap: map(5, 1) }));
    await m.wait(200);
    m.push(snap(four(), { systemMap: map(6, 1) }));
    await m.wait(1000);
    expect(asked).toHaveLength(++n);
    const last = () => m.push(snap(four(), { systemMap: map(6, 1) }));
    for (const change of [{ minDssCr: 1 }, { bioMinCr: 2 }, { codexOn: true }, { skips: [["1", [4]]] as const }]) {
      route = { ...route, ...change };
      last();
      await m.wait(1000);
      expect(asked).toHaveLength(++n);
    }
    route = { ...route, skips: [...route.skips, ["77", [1]]] }; // another system's
    last();
    await m.wait(1000);
    expect(asked).toHaveLength(n);
  });

  it("does not let an old answer that comes late undo a newer one", async () => {
    const come: ((ids: number[]) => void)[] = [];
    answer = () => new Promise((r) => come.push(r));
    const m = run(snap(four()));
    await m.wait(0);
    m.push(snap(four(), { shipProximity: { originBodyKey: "1:3" } }));
    await m.wait(500);
    come[1]!([4]);
    await m.wait(0);
    come[0]!([2]);
    await m.wait(0);
    expect(m.at().tabs).toBe("4 1 2 3");
  });

  it("goes without the route when it fails or is slow, takes it when it comes, and keeps an old one over an error", async () => {
    answer = () => Promise.reject(new Error("no store"));
    const m = run(snap(four()));
    await m.wait(0);
    expect(m.at()).toEqual({ ...both("1 2 3 4"), waiting: false });
    let come: (ids: number[]) => void = () => {};
    answer = () => new Promise((r) => (come = r));
    m.push(snap(four(), { shipProximity: { originBodyKey: "1:2" } }));
    expect(m.at().waiting).toBe(false);
    await m.wait(500);
    come([4]);
    await m.wait(0);
    expect(m.at().tabs).toBe("4 1 2 3");
    answer = () => Promise.reject(new Error("no store"));
    m.push(snap(four(), { shipProximity: { originBodyKey: "1:3" } }));
    await m.wait(500);
    expect(m.at()).toEqual({ ...both("4 1 2 3"), waiting: false });
    // Another system: the last one's route is not its route.
    answer = () => new Promise((r) => (come = r));
    m.push(snap(four(), { viewingSystemAddress: 2, viewingSystemName: "Achenar" }));
    expect(m.at()).toEqual({ ...both("1 2 3 4"), waiting: true });
    await m.wait(1400);
    expect(m.at().waiting).toBe(true);
    await m.wait(200);
    expect(m.at().waiting).toBe(false);
    expect(asked.at(-1)!.slice(0, 2)).toEqual([2, "Achenar"]);
    come([2]);
    await m.wait(0);
    expect(moved).toBe(5);
  });

  it("with one body with life and notable ones is planned for their tabs, and nothing waits for it", async () => {
    answer = async () => [7, 1, 8];
    const alone = (ids: number[]) => snap([body(1, "1")], { notableBodies: ids.map((bodyId) => ({ systemAddress: 1, bodyId })) });
    const m = run(alone([7, 8]));
    expect(m.at().waiting).toBe(false);
    await m.wait(0);
    expect(m.route()).toEqual(["1:7", "1:1", "1:8"]);
    expect(asked).toHaveLength(1);
    m.push(alone([1])); // the one with life is itself notable: one tab
    expect(m.route()).toBeUndefined();
  });

  it("plans nothing in another order or for a single body, and drops a plan that is out", async () => {
    mode = "alpha";
    const m = run(snap(four()));
    await m.wait(2000);
    expect(asked).toEqual([]);
    expect(m.at().waiting).toBeUndefined();
    mode = "route";
    m.push(snap([body(1, "1")]));
    await m.wait(2000);
    expect(asked).toEqual([]);
    m.push();
    mode = "alpha";
    m.push();
    await m.wait(2000);
    expect(asked).toEqual([]);
    expect(moved).toBe(0);
    // Back again: planned anew, not from before.
    mode = "route";
    m.push();
    expect(m.at().waiting).toBe(true);
    await m.wait(0);
    expect(m.at().tabs).toBe("3 1 2 4");
  });
});

describe("the choice as it is kept", () => {
  it("knows its orders", () => {
    expect(parseBodySort("route")).toBe("route");
    expect(parseBodySort("size")).toBeNull();
    expect(parseBodySort(undefined)).toBeNull();
  });

  it("reads the route's settings within their bounds", () => {
    expect(parseBodyRoute(null)).toEqual(DEFAULT_BODY_ROUTE);
    expect(parseBodyRoute({ minDssCr: -1, bioMinCr: "5", codexOn: 1, skips: "x" })).toEqual(DEFAULT_BODY_ROUTE);
    const skips = [["12", [1, 2]], ["x", [1]], ["13", ["1"]], [14, [1]], ["15", Array.from({ length: 300 }, (_, i) => i)]];
    const got = parseBodyRoute({ minDssCr: 0, bioMinCr: 7, codexOn: true, skips });
    expect(got).toMatchObject({ minDssCr: 0, bioMinCr: 7, codexOn: true });
    expect(got.skips.map(([a, ids]) => [a, ids.length])).toEqual([["12", 2], ["15", 200]]);
    const many = Array.from({ length: 60 }, (_, i) => [String(i), [1]]);
    expect(parseBodyRoute({ skips: many }).skips.map(([a]) => a)).toEqual(many.slice(10).map(([a]) => a));
  });
});
