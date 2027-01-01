// @vitest-environment jsdom
/** Carriers & Stations around any system (LookAround.tsx): typed in once above the tabs, measured from in each of them. */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CarriersModal } from "../src/client/CarriersModal";
import { InTabContext } from "../src/client/tabs/TabHost";
import { mount, stubFetch } from "./helpers/engFixture";

const HIT = { name: "Far Away", x: 10, y: 20, z: 30, addr: "4242" };
const PORT = { name: "Far Port", system: "Far Away", x: 10, y: 20, z: 30, type: "Coriolis Starport", pad: "L", distanceLs: 10, services: ["Refuel"], updated: null, distanceLy: 0, sys: -1 };
let view: ReturnType<typeof mount>;
let calls: { url: string }[];

beforeEach(() => {
  vi.useFakeTimers();
  calls = stubFetch((url) => {
    if (url.startsWith("/api/stations/status")) return { body: { present: true, live: true, release: null, stations: 5, dump: "2026-10-12", services: ["Refuel"] } };
    if (url.startsWith("/api/stations/nearest")) return { body: { live: true, stations: [PORT] } };
    if (url.startsWith("/api/galaxy/find")) return { body: { systems: [HIT, { ...HIT, name: "Far Off", x: 90 }], stations: [] } };
    return { body: {} };
  });
  view = mount();
});
afterEach(() => {
  // The system is kept while EDEXO runs: the next test starts at the ship.
  act(() => [...view.host.querySelectorAll("button")].find((b) => b.textContent === "Back to your ship")?.click());
  view.unmount();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms = 400) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const box = () => view.host.querySelector<HTMLInputElement>('[data-testid="look-around"] input')!;
const hits = () => [...view.host.querySelectorAll<HTMLElement>('.look-around__list [role="option"]')];
const type = async (text: string) => {
  act(() => {
    box().focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), text);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait();
};
const key = (k: string) => act(() => void box().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));
const nearest = () => calls.filter((c) => c.url.startsWith("/api/stations/nearest")).map((c) => new URL(c.url, "http://x").searchParams);
const at = (p: URLSearchParams) => [p.get("x"), p.get("y"), p.get("z")];
async function open(onClose = () => {}) {
  view.render(<CarriersModal onClose={onClose} />);
  await wait();
  const stations = [...view.host.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Stations")!;
  act(() => stations.click());
  await wait();
}

describe("Carriers & Stations, looking around", () => {
  it("starts at the ship, and measures from the system picked", async () => {
    await open();
    expect(box().value).toBe("");
    expect(at(nearest().at(-1)!)).toEqual([null, null, null]);
    expect(view.host.querySelector('[data-testid="stations-where"]')!.textContent).toContain("Near you");
    await type("far");
    expect(hits().map((h) => h.textContent)).toEqual(["Far Away", "Far Off"]);
    act(() => hits()[0]!.click());
    await wait();
    expect(at(nearest().at(-1)!)).toEqual(["10.0", "20.0", "30.0"]);
    expect(box().value).toBe("Far Away");
    expect(hits()).toEqual([]);
    // The name standing in the box is not searched for again.
    expect(calls.filter((c) => c.url.startsWith("/api/galaxy/find"))).toHaveLength(1);
    expect(view.host.querySelector('[data-testid="stations-where"]')!.textContent).toContain("Near Far Away");
  });

  it("goes back to the ship with the button or an emptied box", async () => {
    await open();
    await type("far");
    key("ArrowDown");
    key("Enter");
    await wait();
    expect(at(nearest().at(-1)!)).toEqual(["90.0", "20.0", "30.0"]);
    act(() => [...view.host.querySelectorAll("button")].find((b) => b.textContent === "Back to your ship")!.click());
    await wait();
    expect([at(nearest().at(-1)!), box().value]).toEqual([[null, null, null], ""]);
    await type("far");
    key("Enter");
    await wait();
    expect(at(nearest().at(-1)!)).toEqual(["10.0", "20.0", "30.0"]);
    await type("");
    expect(at(nearest().at(-1)!)).toEqual([null, null, null]);
  });

  it("Enter never takes a system of the search before, and the first one is marked when they come", async () => {
    await open();
    const quick = (text: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), text);
        box().dispatchEvent(new Event("input", { bubbles: true }));
      });
    await type("far");
    quick("far o"); // the ones that hold it stay
    expect(hits().map((h) => h.textContent)).toEqual(["Far Off"]);
    quick("farther");
    expect(hits()).toEqual([]);
    key("Enter");
    key("ArrowDown");
    expect(box().value).toBe("farther");
    await wait();
    expect(at(nearest().at(-1)!)).toEqual([null, null, null]);
    expect(hits().map((h) => h.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    key("Enter");
    await wait();
    expect(at(nearest().at(-1)!)).toEqual(["10.0", "20.0", "30.0"]);
  });

  it("keeps the system while text not picked is left again, and Escape closes the list, not the window", async () => {
    const onClose = vi.fn();
    await open(onClose);
    await type("far");
    key("Enter");
    await type("fa");
    expect(hits()).toHaveLength(2);
    key("Escape");
    expect([hits().length, box().value, onClose.mock.calls.length]).toEqual([0, "Far Away", 0]);
    key("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    await type("other");
    act(() => box().blur());
    expect([hits().length, box().value]).toEqual([0, "Far Away"]);
    const asked = nearest().length;
    await wait(2_000);
    expect(nearest()).toHaveLength(asked);
  });

  it.each([
    ["as a pop-up, which it closes", null, 1],
    ["in a tab, which stays", "carriers" as const, 0],
  ])("Escape never goes back to the ship: %s", async (_where, tab, closes) => {
    const onClose = vi.fn();
    view.render(
      <InTabContext.Provider value={tab}>
        <CarriersModal onClose={onClose} />
      </InTabContext.Provider>,
    );
    await wait();
    await type("far");
    key("Enter");
    // A browser empties a search box on Escape, unless it is told not to.
    const ev = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => void box().dispatchEvent(ev));
    if (!ev.defaultPrevented) await type("");
    expect([box().value, onClose.mock.calls.length]).toEqual(["Far Away", closes]);
  });

  it("is the same system in every tab, and still there when the window opens again", async () => {
    await open();
    await type("far");
    key("Enter");
    await wait();
    act(() => [...view.host.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent === "Find Tritium")!.click());
    await wait();
    expect(view.host.textContent).toContain("selling it, from Far Away.");
    view.render(<div />);
    await open();
    expect(box().value).toBe("Far Away");
    expect(at(nearest().at(-1)!)).toEqual(["10.0", "20.0", "30.0"]);
  });
});
