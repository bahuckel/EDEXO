// @vitest-environment jsdom
/** The Neutron route drawer's [?]: how its routes work, then a table of its jumps beside Spansh's. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { COMPARED } from "../src/client/neutronDrawer/NeutronCompared";

vi.mock("../src/client/serverChanges", () => ({ onServerChange: () => () => {} }));

let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })));
  host = document.createElement("div");
  document.body.appendChild(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllGlobals();
});

it("ends with the jumps of the same trips with EDEXO and with Spansh", async () => {
  const { NeutronDrawer } = await import("../src/client/NeutronDrawer");
  root = createRoot(host);
  await act(async () => root!.render(createElement(NeutronDrawer, { onRoute: () => {}, onFocus: () => {} })));
  const table = () => document.querySelector('table[aria-label="Jumps with EDEXO and with Spansh"]');
  expect(table()).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="About Neutron route"]')!.click());
  const rows = [...table()!.querySelectorAll("tr")].map((r) => [...r.children].map((c) => c.textContent));
  expect(rows[0]).toEqual(["Trip", "EDEXO", "Spansh"]);
  expect(rows.slice(1)).toEqual(COMPARED.map((c) => [c.trip, String(c.edexo), String(c.spansh)]));
  // After the explanation, not in place of it.
  const text = table()!.parentElement!.textContent!;
  expect(text.indexOf("the FSD supercharges")).toBeGreaterThan(-1);
  expect(text.indexOf("the FSD supercharges")).toBeLessThan(text.indexOf("Compared with Spansh"));
});
