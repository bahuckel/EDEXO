/**
 * @vitest-environment jsdom
 *
 * The EDDN watch tab's rule editor (src/client/eddn/EddnRulesView.tsx; owner 2026-12-05: "put a little note when its
 * selected for the user to make sure the filter isnt something too common"): a "Was discovered is false" condition
 * shows the note; without it, none.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { EddnRulesView } from "../src/client/eddn/EddnRulesView";

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ ok: true, rules: [] }), { status: 200 })),
  );
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const pick = (sel: HTMLSelectElement, value: string) =>
  act(() => {
    sel.value = value;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });

describe("the rule editor's new-discovery note", () => {
  it("appears once a condition is Was discovered is false", async () => {
    act(() => root.render(<EddnRulesView onChanged={() => undefined} />));
    await act(async () => await Promise.resolve());
    act(() => [...host.querySelectorAll("button")].find((b) => b.textContent === "New rule")!.click());
    expect(host.querySelector('[role="note"]')).toBeNull();
    pick(host.querySelector<HTMLSelectElement>('select[aria-label="Field"]')!, "wasDiscovered");
    pick(host.querySelector<HTMLSelectElement>('select[aria-label="Operator"]')!, "isTrue");
    expect(host.querySelector('[role="note"]')).toBeNull();
    pick(host.querySelector<HTMLSelectElement>('select[aria-label="Operator"]')!, "isFalse");
    expect(host.querySelector('[role="note"]')!.textContent).toContain("Pair it with a rare condition");
  });
});
