// @vitest-environment jsdom
/**
 * Inventory's search bar (owner 2026-12-18: "materials search bar"): every word in the name, any kind at once (raw,
 * manufactured and encoded, whichever list was open), with Held only, kinds with nothing found left out, and Enter
 * opening a lone match.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { InventoryView, materialMatcher } from "../src/client/engineering/InventoryView";
import { engData, engReply, mount } from "./helpers/engFixture";

const data = engData();

function type(input: HTMLInputElement, text: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  set.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const names = (host: HTMLElement) => [...host.querySelectorAll(".eng-matrow__name")].map((x) => x.textContent);
const kinds = (host: HTMLElement) => [...host.querySelectorAll("section.eng-kind")].map((x) => x.getAttribute("aria-label"));

describe("Inventory: search materials", () => {
  let view: ReturnType<typeof mount>;
  beforeEach(() => {
    view = mount();
  });
  afterEach(() => view.unmount());

  it("matches every word, case aside, by name or journal name; no words = no search", () => {
    const m = materialMatcher(" heat  COND ")!;
    expect(m("heatconductionwiring", "Heat Conduction Wiring")).toBe(true);
    expect(m("heatvanes", "Heat Vanes")).toBe(false);
    expect(materialMatcher("shieldcycle")!("shieldcyclerecordings", "Distorted Shield Cycle Recordings")).toBe(true);
    expect(materialMatcher("   ")).toBeNull();
  });

  it("finds in every kind from the Materials list, keeps Held only, and opens a lone match on Enter", async () => {
    let picked: string | null = null;
    const reply = engReply({ shieldemitters: 12 });
    const draw = () => view.render(<InventoryView data={data} reply={reply} picked={picked} onPick={(s) => (picked = s)} />);
    draw();
    const input = view.host.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(kinds(view.host)).toEqual(["Raw", "Manufactured"]);
    await act(async () => type(input, "shield"));
    // Manufactured and encoded both found, though the encoded list was not open; raw has none and is left out.
    expect(names(view.host)).toContain("Shield Emitters");
    expect(names(view.host)).toContain("Distorted Shield Cycle Recordings");
    expect(kinds(view.host)).toEqual(["Manufactured", "Encoded"]);
    expect(view.host.querySelector('[role="status"]')?.textContent).toBe("10 found");
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(picked).toBeNull();
    const held = [...view.host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')][0]!;
    await act(async () => held.click());
    expect(names(view.host)).toEqual(["Shield Emitters"]);
    await act(async () => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(picked).toBe("shieldemitters");
    await act(async () => type(input, "unobtainium"));
    expect(view.host.querySelector('[role="status"]')?.textContent).toBe("No material by that name");
    expect(kinds(view.host)).toEqual([]);
  });
});
