/**
 * @vitest-environment jsdom
 *
 * The HUD's jump view (owner 2026-12-10: "during jump 'loading' on HUD — StartJump start of jump, FSDTarget jump in
 * progress, FSDJump jump end ... hexagon with dancing triangles in it with text 'Hyperspace jump in progress...' The
 * jump distance and fuel used on two rows on the right").
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { GameStateStore } from "../src/server/gameState.js";
import { hyperspaceJumpView } from "../src/server/hyperspaceJump.js";
import { fss } from "../src/client/hud/sections/fss";
import type { HudSnapshot } from "../src/client/hud/types";
import type { JournalLine } from "../src/shared/types.js";

const j = (o: Record<string, unknown>) => o as unknown as JournalLine;
const T0 = "2026-12-10T10:00:00Z";
const AT = Date.parse(T0);

function arrivedAtA(): GameStateStore {
  const s = new GameStateStore();
  s.apply(j({ timestamp: "2026-12-10T09:59:00Z", event: "FSDJump", StarSystem: "Alpha AB-C d1-1", SystemAddress: 111, StarPos: [0, 0, 0] }));
  s.liveNavRoute = [
    { systemAddress: 111, starSystem: "Alpha AB-C d1-1", starPos: [0, 0, 0], starClass: "K" },
    { systemAddress: 222, starSystem: "Beta AB-C d1-2", starPos: [30, 40, 0], starClass: "M" },
    { systemAddress: 333, starSystem: "Gamma AB-C d1-3", starPos: [60, 80, 0], starClass: "G" },
  ];
  return s;
}
const startJump = (o: Record<string, unknown> = {}) =>
  j({ timestamp: T0, event: "StartJump", JumpType: "Hyperspace", StarSystem: "Beta AB-C d1-2", SystemAddress: 222, StarClass: "M", ...o });

describe("the jump under way", () => {
  it("starts with StartJump, lasts through FSDTarget, ends with FSDJump", () => {
    const s = arrivedAtA();
    s.apply(startJump());
    expect(s.hyperspaceJump?.starSystem).toBe("Beta AB-C d1-2");
    // The game names the next hop while still in hyperspace: the jump is not over.
    s.apply(j({ timestamp: "2026-12-10T10:00:01Z", event: "FSDTarget", Name: "Gamma AB-C d1-3", SystemAddress: 333, StarClass: "G", RemainingJumpsInRoute: 1 }));
    expect(s.hyperspaceJump).not.toBeNull();
    s.apply(j({ timestamp: "2026-12-10T10:00:20Z", event: "FSDJump", StarSystem: "Beta AB-C d1-2", SystemAddress: 222, StarPos: [30, 40, 0], JumpDist: 50, FuelUsed: 2.1 }));
    expect(s.hyperspaceJump).toBeNull();
  });

  it("a taxi's jump shows its length but no fuel: the shuttle's tank is not his", () => {
    const s = arrivedAtA();
    s.apply(startJump({ Taxi: true }));
    expect(hyperspaceJumpView(s, AT + 5_000)).toMatchObject({ distanceLy: 50, fuelT: null });
  });

  it("a supercruise StartJump is no hyperspace jump", () => {
    const s = arrivedAtA();
    s.apply(startJump({ JumpType: "Supercruise" }));
    expect(s.hyperspaceJump).toBeNull();
  });

  it("its length from where the ship left to the target's place on the route", () => {
    const s = arrivedAtA();
    s.apply(startJump());
    const v = hyperspaceJumpView(s, AT + 5_000)!;
    expect(v).toMatchObject({ starSystem: "Beta AB-C d1-2", starClass: "M", distanceLy: 50 });
  });

  it("keeps its length when a one-jump route is cleared mid-jump (owner 2026-12-11: dashes after 2-3 s)", () => {
    const s = arrivedAtA();
    s.apply(startJump());
    const before = hyperspaceJumpView(s, AT + 1000);
    expect(before?.distanceLy).toBe(50);
    // NavRouteClear ~6 s in: NavRoute.json is empty.
    s.liveNavRoute = [];
    const after = hyperspaceJumpView(s, AT + 7000);
    expect(after?.distanceLy).toBe(50);
    // The fuel follows the length (it was null with it).
    expect(after?.fuelT).toBe(before?.fuelT);
  });

  it("a target off the route has no known length; a jump that never arrived is dropped after three minutes", () => {
    const s = arrivedAtA();
    s.apply(startJump({ StarSystem: "Elsewhere", SystemAddress: 999 }));
    expect(hyperspaceJumpView(s, AT + 5_000)).toMatchObject({ distanceLy: null, fuelT: null });
    expect(hyperspaceJumpView(s, AT + 4 * 60_000)).toBeNull();
  });
});

describe("the Discovery scan section during a jump", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  const show = (d: HudSnapshot) => act(() => root.render(<>{fss.render(d)}</>));

  it("shows the hexagon, the words and the length and fuel on two rows", () => {
    const d = {
      hyperspaceJump: { starSystem: "Beta AB-C d1-2", starClass: "M", at: T0, distanceLy: 45.3, fuelT: 3.2 },
      dScanBodies: { systemName: "Alpha AB-C d1-1", found: 3, total: 3, complete: true, honked: true },
    } as unknown as HudSnapshot;
    show(d);
    const view = host.querySelector('[data-f="hyperspace"]')!;
    expect(view.textContent).toContain("Hyperspace jump in progress...");
    // The game's mark (owner 2026-12-13): a spinner of 24 small triangles (hudJumpMark.test.ts checks the tiling).
    expect(view.querySelectorAll(".fss-jump__tri")).toHaveLength(24);
    // Opacity only (review 2026-12-15): each triangle a group of one copy per trail colour, each with its own delay.
    expect(view.querySelectorAll(".fss-jump__tri > polygon")).toHaveLength(96);
    const g = view.querySelector<SVGGElement>(".fss-jump__tri")!;
    expect(g.style.getPropertyValue("--delay")).toMatch(/^-?\d+\.\d{3}s$/);
    expect([...g.children].map((c) => c.getAttribute("class"))).toEqual(["fss-jump__c0", "fss-jump__c1", "fss-jump__c2", "fss-jump__c3"]);
    const rows = view.querySelectorAll(".fss-jump__nums > div");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toBe("45.30ly");
    expect(rows[1]!.textContent).toBe("≈ 3.20t fuel");
    // It is always relevant while it lasts, and the finished system's "ok" colour waits for the arrival.
    expect(fss.relevant!(d)).toBe(true);
    // A short hop keeps its thousandths.
    show({ ...d, hyperspaceJump: { ...(d.hyperspaceJump as object), distanceLy: 3.31, fuelT: 0.0021 } } as unknown as HudSnapshot);
    expect(host.querySelectorAll(".fss-jump__nums > div")[1]!.textContent).toBe("≈ 0.0021t fuel");
    show(d);
    expect(fss.state!(d)).toBeNull();
  });

  it("without a jump the honk line is back", () => {
    show({ dScanBodies: { systemName: "Alpha AB-C d1-1", found: 1, total: 3, complete: false, honked: true } } as unknown as HudSnapshot);
    expect(host.querySelector('[data-f="hyperspace"]')).toBeNull();
    expect(host.textContent).toContain("1 / 3");
  });
});

describe("an FSD injection (review 2026-12-10)", () => {
  it("boosts the next jump like a jet cone: its fuel is for length / boost, cleared by FSDJump", () => {
    const s = arrivedAtA();
    s.apply(j({ timestamp: "2026-12-10T09:59:30Z", event: "Synthesis", Name: "FSD Premium", Materials: [] }));
    expect(s.jetConeBoost).toBe(2);
    s.apply(j({ timestamp: "2026-12-10T10:00:20Z", event: "FSDJump", StarSystem: "Beta AB-C d1-2", SystemAddress: 222, StarPos: [30, 40, 0], JumpDist: 50, FuelUsed: 2.1 }));
    expect(s.jetConeBoost).toBeNull();
    s.apply(j({ timestamp: "2026-12-10T10:01:00Z", event: "Synthesis", Name: "Life Support Basic", Materials: [] }));
    expect(s.jetConeBoost).toBeNull();
  });
});
