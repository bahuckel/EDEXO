// @vitest-environment jsdom
/**
 * The Neutron drawer's destination search and a system placed from its name (owner 2026-12-01,
 * docs/plan-01122026-queue.md item 5): offered tagged "≈ from its name", and only after Spansh's and EDSM's real
 * positions — when either knows the system, that one is offered instead.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

vi.mock("../src/client/serverChanges", () => ({ onServerChange: () => () => {} }));

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const NAME = "Eol Prou AA-A d55";
let spanshKnows = false;

function answer(url: string): unknown {
  if (url.startsWith("/api/neutron/status"))
    return {
      present: true,
      neutrons: 1,
      dump: null,
      downloading: null,
      error: null,
      release: null,
      ship: { rangeLy: 60, jumpsPerTank: 8, jumpsNow: 8, fsdHealth: 1, wearPerBoost: 0.01, wearIsDefault: true, wearFrom: "default", boostFactor: 4, shipKnown: true, shipType: "asp", fsdWarn: 0.8, position: { x: 0, y: 0, z: 0 }, system: "Sol" },
    };
  if (url.startsWith("/api/neutron/live")) return { active: false, view: null, hops: null, version: 0 };
  if (url.startsWith("/api/galaxy/find"))
    return {
      systems: [{ name: NAME, x: -10300, y: -1290, z: 19400, ordinal: null, addr: "123", mine: false, fromName: { how: "predicted", exact: 0.98, withinLy: 0 } }],
      sectors: [],
      stations: [],
    };
  if (url.startsWith("/api/system/spansh-search"))
    return { systems: spanshKnows ? [{ systemAddress: 123, starSystem: NAME, x: -10296.6, y: -1296.8, z: 19417.5 }] : [] };
  if (url.startsWith("/api/system/edsm-search")) return { systems: [] };
  return {};
}

let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  Element.prototype.scrollIntoView ??= () => {};
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => structuredClone(answer(url)) })));
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllGlobals();
  spanshKnows = false;
});

const settle = async (ms = 0) => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
};
function type(el: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function options(): Promise<string[]> {
  const { NeutronDrawer } = await import("../src/client/NeutronDrawer");
  root = createRoot(host);
  act(() => root!.render(createElement(NeutronDrawer, { onRoute: () => {}, onFocus: () => {} })));
  await settle();
  await settle();
  act(() => host.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!.click());
  type(host.querySelector<HTMLInputElement>('input[role="combobox"]')!, NAME);
  await settle(400);
  await settle();
  return [...host.querySelectorAll('li[role="option"]')].map((li) => li.textContent ?? "");
}

describe("a destination placed from its name", () => {
  it("is offered, tagged ≈, when nothing else knows it", async () => {
    const o = await options();
    expect(o.some((t) => t.includes(NAME) && t.includes("≈ from its name"))).toBe(true);
  });

  it("gives way to Spansh's real position when Spansh knows the system", async () => {
    spanshKnows = true;
    const o = await options();
    expect(o.some((t) => t.includes(NAME) && t.includes("Spansh"))).toBe(true);
    expect(o.some((t) => t.includes("≈ from its name"))).toBe(false);
  });
});
