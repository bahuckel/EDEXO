// @vitest-environment jsdom
/**
 * A shopping list the PC could not read (Fable review 2026-12-13 R3, 2026-12-15): adds lived in memory only, each
 * showed "On the list ✓", and all were gone at the next open; `loaded` was read by nobody. Now the read is tried once
 * more, nothing can be added until it worked, the buttons say why, and the list says it could not be read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { LIST_RETRY_MS, ListContext, listNoSaveWhy, useShoppingList, type ListItem } from "../src/client/engineering/useEngineering";
import { ListToggle } from "../src/client/engineering/EngParts";
import { ShoppingListView } from "../src/client/engineering/ShoppingListView";
import { engData, engReply, mount, settle, stubFetch } from "./helpers/engFixture";

const data = engData();
let view: ReturnType<typeof mount>;
let reads: number;
let failReads: number;
let puts: number;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  reads = 0;
  puts = 0;
  stubFetch((url, init) => {
    if (url === "/api/engineering/list" && init?.method === "PUT") {
      puts++;
      return { body: { ok: true } };
    }
    if (url === "/api/engineering/list") {
      reads++;
      return reads <= failReads ? { status: 500, body: {} } : { body: { items: [{ kind: "effect", ref: "special_fsd_heavy", mtype: "cfsd", qty: 1, label: "Mass Manager" }] } };
    }
    return { body: { sites: {} } };
  });
  view = mount();
});

afterEach(() => {
  view.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const item: ListItem = { kind: "effect", ref: "special_fsd_boost", mtype: "cfsd", qty: 1, label: "Deep Charge" };

/** The screen's wiring: the list, canSave only once read, and why not. */
function Screen() {
  const list = useShoppingList(true);
  const canSave = list.loaded;
  const why = listNoSaveWhy(true, list);
  return (
    <ListContext.Provider value={{ items: list.items, canSave, why, add: list.add, remove: list.remove }}>
      <ListToggle item={item} />
      <output>{JSON.stringify({ loaded: list.loaded, failed: list.failed, n: list.items.length })}</output>
    </ListContext.Provider>
  );
}
const state = () => JSON.parse(view.host.querySelector("output")!.textContent!) as { loaded: boolean; failed: boolean; n: number };
const add = () => view.host.querySelector("button.eng-add") as HTMLButtonElement;

describe("a shopping list that could not be read (Fable review R3)", () => {
  it("is read a second time, and then works as usual", async () => {
    failReads = 1;
    view.render(<Screen />);
    await settle();
    expect(state()).toEqual({ loaded: false, failed: false, n: 0 });
    expect(add().disabled).toBe(true);
    expect(add().title).toBe("Reading the shopping list…");
    await act(async () => {
      vi.advanceTimersByTime(LIST_RETRY_MS);
    });
    await settle();
    expect(state()).toEqual({ loaded: true, failed: false, n: 1 });
    expect(add().disabled).toBe(false);
  });

  it("when the second read fails too, nothing can be added and the buttons and the list say why", async () => {
    failReads = 2;
    view.render(<Screen />);
    await settle();
    await act(async () => {
      vi.advanceTimersByTime(LIST_RETRY_MS);
    });
    await settle();
    expect(reads).toBe(2);
    expect(state()).toEqual({ loaded: false, failed: true, n: 0 });
    expect(add().disabled).toBe(true);
    expect(add().title).toMatch(/could not be read/);
    // Nothing was added, nothing written over the file.
    add().click();
    await settle();
    expect(view.host.textContent).not.toContain("On the list ✓");
    expect(puts).toBe(0);

    view.render(
      <ShoppingListView
        data={data}
        reply={engReply()}
        items={[]}
        canSave={false}
        notice={listNoSaveWhy(true, { loaded: false, failed: true })}
        onSave={() => {}}
        onMaterial={() => {}}
        onPlan={() => {}}
      />,
    );
    expect(view.host.querySelector("[role=status]")?.textContent).toMatch(/could not be read/);
  });

  it("names the reason a phone cannot add", () => {
    expect(listNoSaveWhy(false, { loaded: true, failed: false })).toBe("The shopping list is kept on the PC");
    expect(listNoSaveWhy(true, { loaded: true, failed: false })).toBeNull();
  });
});
