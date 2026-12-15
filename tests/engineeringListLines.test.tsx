// @vitest-environment jsdom
/**
 * The shopping list's lines (Fable review 2026-12-15, by the reader): the "times" box snapped an emptied box to 1, so
 * typing 5 over 3 gave 15, and saved on every key; and on-foot mods whose cost is from before an update lowered it
 * were added up with nothing on the list saying so (their cards do).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { ShoppingListView, TimesBox, oldCostNote } from "../src/client/engineering/ShoppingListView";
import type { ListItem } from "../src/client/engineering/useEngineering";
import { engData, engReply, mount, settle, stubFetch } from "./helpers/engFixture";

const data = engData();
let view: ReturnType<typeof mount>;

beforeEach(() => {
  stubFetch(() => ({ body: { sites: {}, stations: [] } }));
  view = mount();
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
});

/** Types into a React input as a person does: the value, then the input event. */
function type(el: HTMLInputElement, text: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const leave = (el: HTMLInputElement) => act(() => el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
const enter = (el: HTMLInputElement) => act(() => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));

describe("the times box", () => {
  it("can be emptied and typed over, and saves once, on leaving it", () => {
    const save = vi.fn();
    view.render(<TimesBox value={3} disabled={false} onCommit={save} />);
    const box = view.host.querySelector("input")!;
    type(box, "");
    expect(box.value).toBe("");
    type(box, "5");
    expect(save).not.toHaveBeenCalled();
    leave(box);
    expect(save).toHaveBeenCalledExactlyOnceWith(5);
  });

  it("saves on Enter, caps at 999, and goes back to the saved number when left empty or the same", () => {
    const save = vi.fn();
    view.render(<TimesBox value={3} disabled={false} onCommit={save} />);
    const box = view.host.querySelector("input")!;
    type(box, "1200");
    enter(box);
    expect(save).toHaveBeenLastCalledWith(999);
    type(box, "");
    leave(box);
    expect(box.value).toBe("3");
    type(box, "0");
    leave(box);
    type(box, "3");
    leave(box);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("on-foot mods with an old cost", () => {
  it("are marked on the list, and the totals say so", async () => {
    const old = data.onFoot.find((o) => o.grade == null && o.costNote)!;
    const fresh = data.onFoot.find((o) => o.grade == null && !o.costNote)!;
    const items: ListItem[] = [
      { kind: "onfoot", ref: `${old.kind}|${old.mod}|mod`, qty: 1, label: old.mod },
      { kind: "onfoot", ref: `${fresh.kind}|${fresh.mod}|mod`, qty: 1, label: fresh.mod },
    ];
    expect(oldCostNote(data, items[0]!)).toBe(old.costNote);
    expect(oldCostNote(data, items[1]!)).toBeNull();
    view.render(<ShoppingListView data={data} reply={engReply()} items={items} canSave onSave={() => {}} onMaterial={() => {}} onPlan={() => {}} />);
    await settle();
    const labels = [...view.host.querySelectorAll(".eng-listitems__label")];
    expect(labels[0]!.querySelector(".eng-badge")?.textContent).toBe("old cost");
    expect(labels[0]!.querySelector(".eng-badge")?.getAttribute("title")).toBe(old.costNote);
    expect(labels[1]!.querySelector(".eng-badge")).toBeNull();
    expect(view.host.textContent).toContain("One on-foot mod on the list (“old cost”) is counted at a cost from before a later update lowered it");
  });
});
