// @vitest-environment jsdom
/**
 * The Spansh drawer's own ask (SpanshPlanForm.tsx, SpanshRouteDrawer.tsx): what the form sends, that it waits for Spansh
 * and shows the route when it is there, goes on waiting when the drawer was closed meanwhile, and says what went wrong.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("../src/client/serverChanges", () => ({ onServerChange: () => () => {} }));

const JOB = "6418B058-0000-4000-8000-000000000001";
const OTHER = "6418B058-0000-4000-8000-000000000002";
const stop = (name: string, x: number, jumps: number) => ({ name, id64: null, x, y: 0, z: 0, jumps, neutron: false, refuel: false, inject: false, valueCr: 0, bodies: [] });
const ROUTE = {
  job: JOB,
  kind: "neutron",
  from: "Sol",
  to: "Colonia",
  rangeLy: 60,
  stops: [stop("Sol", 0, 0), stop("Colonia", 900, 2)],
  totalJumps: 2,
  totalValueCr: 0,
  url: "",
};
const SHIP = { system: "Sol", rangeLy: 48.12, boost: 4, cargoT: 8, plotter: true };

let ship: typeof SHIP | null = SHIP;
let planned: unknown = { state: "pending", job: JOB };
let result: unknown = { state: "pending", job: JOB };
const asks: Record<string, unknown>[] = [];
let looks = 0;
/** Holds back the answer to "Plan on Spansh". */
let gate: Promise<void> | null = null;
let root: Root | null = null;
let host: HTMLDivElement;
const onRoute = vi.fn();

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has none; the pick list keeps its active row in view.
  Element.prototype.scrollIntoView = () => {};
  vi.resetModules();
  vi.useFakeTimers();
  ship = SHIP;
  planned = { state: "pending", job: JOB };
  result = { state: "pending", job: JOB };
  asks.length = 0;
  looks = 0;
  gate = null;
  onRoute.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      let body: unknown = {};
      if (url === "/api/spansh-route/ship") body = { ship };
      else if (url === "/api/spansh-route/saved")
        body = { routes: [{ job: OTHER, kind: "neutron", from: "Maia", to: "Merope", stops: 1, totalJumps: 1, totalValueCr: 0, readAt: "2026-01-01T00:00:00Z" }] };
      else if (url === `/api/spansh-route?q=${OTHER}`) body = { state: "ok", saved: true, route: { ...ROUTE, job: OTHER, from: "Maia", to: "Merope" } };
      else if (url === "/api/spansh-route/plan") {
        asks.push(JSON.parse(String(init?.body)));
        await gate;
        body = planned;
      } else if (url.startsWith("/api/spansh-route?q=")) {
        looks++;
        body = result;
      } else if (url.startsWith("/api/galaxy/find")) body = { systems: [{ name: "Colonia", x: 1, y: 2, z: 3, addr: "3238296097059" }], stations: [] };
      return { ok: true, status: 200, json: async () => body };
    }),
  );
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const button = (text: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
const click = async (el: Element) => {
  await act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await wait(0);
};
const type = async (el: HTMLInputElement, text: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait(300);
};
async function open() {
  const { SpanshRouteDrawer } = await import("../src/client/galaxy3d/SpanshRouteDrawer");
  root = createRoot(host);
  await act(async () => root!.render(createElement(SpanshRouteDrawer, { onRoute, onFocus: () => {} })));
  await wait(0);
}
/** Picks Colonia in the row of this name through its search. */
async function pick(row: string) {
  await click([...host.querySelectorAll(".g3d-row")].find((r) => r.querySelector(".g3d-row__label")?.textContent === row)!.querySelector("button")!);
  await type(host.querySelector<HTMLInputElement>('input[placeholder="Search a system"]')!, "Colonia");
  await act(async () => {
    const option = [...host.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes("Colonia"))!;
    for (const kind of ["pointerdown", "mousedown", "mouseup", "click"]) option.dispatchEvent(new MouseEvent(kind, { bubbles: true }));
  });
  await wait(0);
}

describe("a route planned on Spansh from the drawer", () => {
  it("is asked for once, waited for and shown", async () => {
    await open();
    expect(button("Plan on Spansh").disabled).toBe(true);
    expect(host.textContent).toContain("Pick where the route goes.");
    await pick("To");
    expect(asks).toHaveLength(0);
    await click(button("Plan on Spansh"));
    expect(asks).toEqual([{ planner: "neutron", from: null, to: { name: "Colonia", address: 3238296097059 }, via: [], rangeLy: null, boost: 4 }]);
    expect(host.querySelector('[data-testid="spansh-waiting"]')).not.toBeNull();
    expect(button("Plan on Spansh").disabled).toBe(true);
    await wait(6_500);
    expect(looks).toBe(2);
    result = { state: "ok", route: ROUTE };
    await wait(3_000);
    expect(host.querySelector('[data-testid="spansh-waiting"]')).toBeNull();
    expect(button("Fly this route")).toBeTruthy();
    expect(onRoute).toHaveBeenCalledTimes(1);
    await wait(20_000);
    expect(looks).toBe(3);
    expect(asks).toHaveLength(1);
  });

  it("goes on waiting when the drawer was closed and opened again; Stop waiting ends it", async () => {
    await open();
    await pick("To");
    await click(button("Plan on Spansh"));
    act(() => root!.unmount());
    await wait(30_000);
    expect(looks).toBe(0);
    await open();
    await wait(3_100);
    expect(looks).toBe(1);
    await click(button("Stop waiting"));
    await wait(30_000);
    expect(looks).toBe(1);
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Spansh link"]')!.value).toBe(JOB);
  });

  it.each([
    ["the job", { state: "pending", job: JOB }, true, "Spansh"],
    ["a refusal", { state: "error", error: "Spansh could not plan it: No route" }, false, "Spansh could not plan it: No route"],
  ])("closed before Spansh answered: %s is there when it opens again", async (_what, body, waits, says) => {
    let release: () => void = () => {};
    gate = new Promise((done) => (release = done));
    planned = body;
    await open();
    await pick("To");
    await click(button("Plan on Spansh"));
    act(() => root!.unmount());
    release();
    await wait(1_000);
    await open();
    expect(!!host.querySelector('[data-testid="spansh-waiting"]')).toBe(waits);
    expect(host.textContent).toContain(says);
    expect(asks).toHaveLength(1);
    result = { state: "ok", route: ROUTE };
    await wait(3_100);
    expect(looks).toBe(waits ? 1 : 0);
    // Shown once: the next opening starts no wait of its own.
    act(() => root!.unmount());
    await open();
    expect(host.querySelector('[data-testid="spansh-waiting"]')).toBeNull();
  });

  it("a look Spansh could not answer does not end the wait; a refusal does", async () => {
    await open();
    await pick("To");
    await click(button("Plan on Spansh"));
    result = { state: "error", error: "Spansh answered 502.", passing: true };
    await wait(3_100);
    expect([looks, !!host.querySelector('[data-testid="spansh-waiting"]')]).toEqual([1, true]);
    expect(host.textContent).not.toContain("502");
    // Asked less often while it is in trouble.
    await wait(9_000);
    expect(looks).toBe(1);
    result = { state: "error", error: "No route found" };
    await wait(1_100);
    expect([looks, !!host.querySelector('[data-testid="spansh-waiting"]')]).toEqual([2, false]);
    expect(host.textContent).toContain("No route found");
  });

  it("says how long it has been, and gives up after a minute without an answer", async () => {
    await open();
    await pick("To");
    await click(button("Plan on Spansh"));
    const waiting = () => host.querySelector('[data-testid="spansh-waiting"]')?.textContent ?? null;
    expect(waiting()).toContain("(0 s)");
    await wait(65_000);
    expect(waiting()).toContain("(1 min 5 s)");
    result = { state: "error", error: "Spansh answered 502.", passing: true };
    await wait(50_000);
    expect(waiting()).not.toBeNull();
    // An answer in between: the minute starts anew.
    result = { state: "pending", job: JOB };
    await wait(13_000);
    result = { state: "error", error: "Spansh answered 502.", passing: true };
    await wait(50_000);
    expect(waiting()).not.toBeNull();
    await wait(25_000);
    expect(waiting()).toBeNull();
    expect(host.textContent).toContain("Spansh answered 502. Read from Spansh looks again.");
  });

  it("looks at once when the window comes back to the front, one look at a time", async () => {
    await open();
    await pick("To");
    await click(button("Plan on Spansh"));
    await wait(100);
    expect(looks).toBe(0);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await wait(0);
    expect(looks).toBe(1);
    // The next one is due three seconds after it, not after the first timer too.
    await wait(2_950);
    expect(looks).toBe(1);
    await wait(100);
    expect(looks).toBe(2);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(looks).toBe(3);
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(looks).toBe(4);
    await click(button("Stop waiting"));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await wait(5_000);
    expect(looks).toBe(4);
  });

  it("the start can be the ship again after another system was picked, and after a search given up", async () => {
    await open();
    const from = () => [...host.querySelectorAll(".g3d-row")].find((r) => r.querySelector(".g3d-row__label")?.textContent === "From")!.querySelector("button")!;
    const rows = () => [...host.querySelectorAll('[role="option"]')].map((o) => o.textContent);
    const ofShip = from().textContent!;
    expect(ofShip).toContain("Sol");
    await click(from());
    await type(host.querySelector<HTMLInputElement>('input[placeholder="Search a system"]')!, "Colonia");
    await act(async () => void host.querySelector('input[placeholder="Search a system"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(from().textContent).toBe(ofShip);
    await pick("From");
    expect(from().textContent).toContain("Colonia");
    await click(from());
    expect(rows()).toEqual([ofShip]);
  });

  it("goes on while a kept route is opened, and then shows its own", async () => {
    await open();
    await pick("To");
    await click(button("Plan on Spansh"));
    await click(button("Neutron plotter from Maia to Merope"));
    expect(host.querySelector('[data-testid="spansh-waiting"]')).not.toBeNull();
    expect(host.textContent).toContain("from Maia to Merope: 1 stop");
    result = { state: "ok", route: ROUTE };
    await wait(3_100);
    expect(host.querySelector('[data-testid="spansh-waiting"]')).toBeNull();
    expect(host.textContent).toContain("from Sol to Colonia: 1 stop");
  });

  it("sends the galaxy plotter's choices, a comma as the decimal point too", async () => {
    await open();
    await click(button("Galaxy plotter"));
    await pick("To");
    await type(host.querySelector<HTMLInputElement>('input[aria-label="Fuel to keep (t)"]')!, "1,5");
    await click(button("When needed"));
    await click(button("Plan on Spansh"));
    expect(asks[0]).toEqual({
      planner: "plotter",
      from: null,
      to: { name: "Colonia", address: 3238296097059 },
      cargoT: null,
      reserveT: 1.5,
      neutrons: true,
      injections: "needed",
      refuelAll: true,
      mainStarsOnly: false,
    });
  });

  it("says why it was not planned, and what is missing before anything is sent", async () => {
    planned = { state: "error", error: "Spansh could not plan it: No route" };
    await open();
    await pick("To");
    await type(host.querySelector<HTMLInputElement>('input[aria-label="Jump range (ly)"]')!, "abc");
    expect(button("Plan on Spansh").disabled).toBe(true);
    await type(host.querySelector<HTMLInputElement>('input[aria-label="Jump range (ly)"]')!, "50");
    await click(button("Plan on Spansh"));
    expect(host.textContent).toContain("Spansh could not plan it: No route");
    expect(host.querySelector('[data-testid="spansh-waiting"]')).toBeNull();
  });

  it("needs the ship for the galaxy plotter", async () => {
    ship = { ...SHIP, plotter: false };
    await open();
    await click(button("Galaxy plotter"));
    await pick("To");
    expect(host.textContent).toContain("Your ship's drive is not known yet");
    expect(button("Plan on Spansh").disabled).toBe(true);
  });
});
