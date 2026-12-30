// @vitest-environment jsdom
/** Notable bodies without biology among the body tabs: at their place in every order, and never moving the others. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BodyTabStrip } from "../src/client/BodyTabStrip";
import { withNotables, type NotablePlaces } from "../src/client/notableTabs";
import type { BodyComputed, NotableBodyInfo, ShipProximityDTO } from "../src/shared/types";

const body = (id: number, label: string, price = 0) =>
  ({
    state: { key: `7:${id}`, bodyName: label, bodyId: id, biologicalSignals: 2, organicGenusLocks: [], confirmedVariants: [] },
    tabLabel: label,
    matches: price ? [{ priceCredits: price, entry: {} }] : [],
  }) as unknown as BodyComputed;
const notable = (id: number, label: string): NotableBodyInfo => ({ bodyName: label, bodyLabelShort: label, systemAddress: 7, bodyId: id, tag: "Water world", dssMapped: false });

const flat = (...bodies: BodyComputed[]) => [{ key: "sorted", label: null, hostCards: bodies.map((b) => [b]) }];
const names = (sections: ReturnType<typeof withNotables>) =>
  sections.map((s) => s.cards.map((c) => ("bodies" in c ? c.bodies.map((b) => b.tabLabel).join("+") : `(${c.notable.bodyLabelShort})`)).join(" ")).join(" / ");
const near = (ls: Record<number, number>) =>
  ({ originBodyKey: null, originLabel: "A", basis: "arrival", distanceLsByBodyKey: Object.fromEntries(Object.entries(ls).map(([k, v]) => [`7:${k}`, v])) }) as ShipProximityDTO;

describe("where a notable body stands among the tabs", () => {
  const two = [notable(9, "B 2"), notable(8, "A 3")];
  const put = (places: NotablePlaces, ...bodies: BodyComputed[]) => names(withNotables(flat(...bodies), two, places));

  it("in the Scan route: where the route stops there, and behind its stops when it does not", () => {
    const bodies = [body(3, "C 1"), body(1, "A 1"), body(5, "D 4")];
    expect(put({ mode: "route", route: ["7:3", "7:9", "7:1"] }, ...bodies)).toBe("C 1 (B 2) A 1 D 4 (A 3)");
    expect(put({ mode: "route", route: ["7:9", "7:8", "7:3", "7:1"] }, ...bodies)).toBe("(B 2) (A 3) C 1 A 1 D 4");
    expect(put({ mode: "route", route: [] }, ...bodies)).toBe("C 1 A 1 D 4 (A 3) (B 2)");
  });

  it("by name, by value and by distance", () => {
    const bodies = [body(1, "A 1", 9_000_000), body(2, "A 10", 2_000_000), body(3, "C 1", 1000)];
    expect(put({ mode: "alpha" }, ...bodies)).toBe("A 1 (A 3) A 10 (B 2) C 1");
    const value = (id: number) => (id === 9 ? 4_000_000 : null);
    expect(put({ mode: "profit", value }, ...bodies)).toBe("A 1 (B 2) A 10 C 1 (A 3)");
    expect(put({ mode: "closest", proximity: near({ 1: 10, 2: 500, 3: 900, 9: 20 }) }, ...bodies)).toBe("A 1 (B 2) A 10 C 1 (A 3)");
  });

  it("in system order: behind the nearest name before it, in that star's group", () => {
    const sections = [
      { key: "a", label: null, hostCards: [[body(1, "A 1")], [body(2, "A 3 a"), body(3, "A 3 b")]] },
      { key: "b", label: null, hostCards: [[body(4, "B 1")]] },
      { key: "ab", label: null, hostCards: [[body(5, "AB 1 a")]] },
    ];
    expect(names(withNotables(sections, two, { mode: "system" }))).toBe("A 1 (A 3) A 3 a+A 3 b / B 1 (B 2) / AB 1 a");
    expect(names(withNotables(sections.slice(1, 2), [notable(8, "A 3"), notable(7, "A 4")], { mode: "system" }))).toBe("(A 3) (A 4) B 1");
    expect(names(withNotables([], two, { mode: "system" }))).toBe("(A 3) (B 2)");
  });

  it("in front of the bodies without a match in the filter, which stay at the back", () => {
    const places = { matches: (b: BodyComputed) => b.state.bodyId !== 2 };
    const bodies = [body(1, "A 1"), body(3, "C 1"), body(2, "A 2")];
    expect(put({ mode: "route", route: ["7:1", "7:3"], ...places }, ...bodies)).toBe("A 1 C 1 (A 3) (B 2) A 2");
    expect(put({ mode: "alpha", ...places }, ...bodies)).toBe("A 1 (A 3) (B 2) C 1 A 2");
    expect(put({ mode: "system", ...places }, ...bodies)).toBe("A 1 (A 3) (B 2) C 1 A 2");
  });
});

describe("the strip", () => {
  let root: Root;
  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("CSS", { escape: (s: string) => s });
    document.body.innerHTML = "<div></div>";
    root = createRoot(document.body.firstElementChild!);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it("says NOTABLE where the others say how many BIO, with no heading in between", () => {
    const opened: string[] = [];
    const show = (on: boolean) =>
      act(() =>
        root.render(
          <BodyTabStrip
            sections={flat(body(3, "C 1"), body(1, "A 1"))}
            selectedBodyKey="7:3"
            onSelect={() => {}}
            onOpenJump={() => {}}
            bodyCount={2}
            sortMode="route"
            onSortChange={() => {}}
            proximity={null}
            notables={[notable(9, "B 2"), notable(1, "A 1")]}
            notableTabs={on}
            onToggleNotableTabs={() => {}}
            onNotableClick={(n) => opened.push(n.bodyLabelShort)}
            notableValue={() => 67_748}
            route={["7:3", "7:9", "7:1"]}
          />,
        ),
      );
    const tabs = () => [...document.querySelectorAll(".tabs-strip .tab")].map((t) => `${t.querySelector(".tab-label")!.textContent}: ${t.querySelector(".tab-meta")!.textContent}`);
    show(false);
    expect(tabs()).toEqual(["C 1: 2 BIO", "A 1: 2 BIO"]);
    show(true);
    // A 1 has both: how many BIO, and the N.
    expect(tabs()).toEqual(["C 1: 2 BIO", "B 2: NOTABLE", "A 1: 2 BION"]);
    expect(document.querySelector(".tabs-orbit-label")).toBeNull();
    act(() => (document.querySelector(".tab--notable") as HTMLElement).click());
    expect(opened).toEqual(["B 2"]);
  });
});
