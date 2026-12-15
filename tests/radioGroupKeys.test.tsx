// @vitest-environment jsdom
/**
 * Arrow keys in the app's radio groups (ui/radioGroupKeys.ts; Fable review 2026-12-15: role="radio" rows in 14 files
 * answered Tab but not the arrows). Run on a real component of the app (Options › Look › Motion) and on a hand-made
 * group for the edges: round the ends, Home / End, disabled radios passed over, nested groups kept apart, a key someone
 * else handled left alone.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { installRadioGroupKeys, radioGroupKeyTarget } from "../src/client/ui/radioGroupKeys";

beforeAll(() => installRadioGroupKeys());

const key = (el: Element, k: string, init: KeyboardEventInit = {}) => {
  const ev = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  act(() => {
    el.dispatchEvent(ev);
  });
  return ev;
};

describe("radio groups: the arrow keys", () => {
  let host: HTMLDivElement;
  let picked: string[];
  beforeEach(() => {
    picked = [];
    host = document.createElement("div");
    host.innerHTML = `
      <div role="radiogroup" id="g">
        <button role="radio" id="a">A</button>
        <button role="radio" id="b" disabled>B</button>
        <button role="radio" id="c">C</button>
        <div role="radiogroup" id="inner"><button role="radio" id="x">X</button><button role="radio" id="y">Y</button></div>
        <button role="radio" id="d" aria-disabled="true">D</button>
        <button role="radio" id="e">E</button>
      </div>
      <button role="radio" id="lone">no group</button>`;
    document.body.appendChild(host);
    for (const b of host.querySelectorAll("button")) b.addEventListener("click", () => picked.push(b.id));
  });
  afterEach(() => host.remove());

  const $ = (id: string) => host.querySelector<HTMLElement>(`#${id}`)!;

  it("moves to the next / previous radio of its own group, round the ends, past disabled ones", () => {
    expect(radioGroupKeyTarget($("a"), "ArrowRight")).toBe($("c"));
    expect(radioGroupKeyTarget($("c"), "ArrowDown")).toBe($("e"));
    expect(radioGroupKeyTarget($("e"), "ArrowRight")).toBe($("a"));
    expect(radioGroupKeyTarget($("a"), "ArrowLeft")).toBe($("e"));
    expect(radioGroupKeyTarget($("a"), "End")).toBe($("e"));
    expect(radioGroupKeyTarget($("e"), "Home")).toBe($("a"));
    expect(radioGroupKeyTarget($("a"), "Home")).toBeNull();
    // the inner group is its own
    expect(radioGroupKeyTarget($("x"), "ArrowRight")).toBe($("y"));
    expect(radioGroupKeyTarget($("y"), "ArrowRight")).toBe($("x"));
    // not ours
    expect(radioGroupKeyTarget($("a"), "Enter")).toBeNull();
    expect(radioGroupKeyTarget($("lone"), "ArrowRight")).toBeNull();
  });

  it("focuses and picks the radio the key moves to (the choice follows the focus)", () => {
    $("a").focus();
    const ev = key($("a"), "ArrowRight");
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe($("c"));
    expect(picked).toEqual(["c"]);
  });

  it("leaves a key alone that someone else handled, or that comes with a modifier", () => {
    $("a").addEventListener("keydown", (e) => e.preventDefault(), { once: true });
    key($("a"), "ArrowRight");
    key($("a"), "ArrowRight", { shiftKey: true });
    key($("a"), "ArrowRight", { ctrlKey: true });
    expect(picked).toEqual([]);
  });
});

describe("radio groups: on an app setting (Options › Look › Motion)", () => {
  let el: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    el = document.createElement("div");
    document.body.appendChild(el);
    root = createRoot(el);
  });
  afterEach(() => {
    act(() => root.unmount());
    el.remove();
  });

  it("the arrow moves the checked level", async () => {
    const { MotionSetting } = await import("../src/client/options/MotionSetting");
    act(() => root.render(<MotionSetting />));
    const radios = [...el.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios.length).toBeGreaterThan(1);
    const on = radios.findIndex((r) => r.getAttribute("aria-checked") === "true");
    expect(on).toBeGreaterThanOrEqual(0);
    radios[on]!.focus();
    key(radios[on]!, "ArrowRight");
    const want = radios[(on + 1) % radios.length]!;
    expect(document.activeElement).toBe(want);
    expect(want.getAttribute("aria-checked")).toBe("true");
  });
});
