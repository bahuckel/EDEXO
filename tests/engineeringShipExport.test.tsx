// @vitest-environment jsdom
/**
 * SLEF and EDSY links the browser would not copy (Fable review 2026-12-15, by the reader): on an iPhone the copy runs
 * after the fetch, outside the tap, Safari may refuse it, and the text was thrown away. It stays on screen, selected,
 * to copy by hand.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShipExport } from "../src/client/engineering/ShipExport";
import { click, mount, stubFetch } from "./helpers/engFixture";

let view: ReturnType<typeof mount>;
let ok = true;

beforeEach(() => {
  ok = true;
  stubFetch(() => (ok ? { body: { slef: '[{"header":{}}]', edsyUrl: "https://edsy.org/#/I=x", ships: 1 } } : { status: 404, body: { error: "No ship with known modules by that id (board it once)." } }));
  // Plain HTTP on the phone: no Clipboard API, and the old copy refused.
  Object.defineProperty(window, "isSecureContext", { value: false, configurable: true });
  document.execCommand = vi.fn(() => false);
  view = mount();
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
});

const button = (name: string) => [...view.host.querySelectorAll("button")].find((b) => b.textContent === name);

describe("a copy the browser refused", () => {
  it("leaves the text on screen, selected, to copy by hand", async () => {
    view.render(<ShipExport shipId={7} />);
    await click(button("Copy SLEF"));
    expect(view.host.querySelector("[role=status]")?.textContent).toBe("The browser refused to copy. Copy it from the box:");
    const box = view.host.querySelector("textarea")!;
    expect(box.value).toBe('[{"header":{}}]');
    expect(box.readOnly).toBe(true);
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, box.value.length]);
    await click(button("Copy EDSY link"));
    expect(view.host.querySelector("textarea")!.value).toBe("https://edsy.org/#/I=x");
  });

  it("shows no box when there was nothing to copy", async () => {
    ok = false;
    view.render(<ShipExport shipId={7} />);
    await click(button("Copy SLEF"));
    expect(view.host.querySelector("[role=status]")?.textContent).toBe("No ship with known modules by that id (board it once).");
    expect(view.host.querySelector("textarea")).toBeNull();
  });
});
