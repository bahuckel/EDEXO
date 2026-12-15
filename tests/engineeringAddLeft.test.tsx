// @vitest-environment jsdom
/**
 * "Add what is left to the list" (Fable review 2026-12-15 G1): its tooltip says that pressed again later it replaces
 * its items with what is left then, but the items carried no plan, so nothing was replaced and a second press doubled
 * every line ("2 times"). The press itself, as the commander does it: the button, the shopping list read from the PC
 * and saved back, the tab closed and opened again, the button pressed again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ModulesView } from "../src/client/engineering/ModulesView";
import { ListContext, mergeItems, sameItem, useShoppingList, type ListItem } from "../src/client/engineering/useEngineering";
import { ListToggle } from "../src/client/engineering/EngParts";
import type { EngData, EngReply } from "../src/client/engineering/engData";
import type { EngShip } from "@shared/engineeringState";
import { click, engData, engModule, engReply, engShip, mount, settle, stubFetch } from "./helpers/engFixture";

const data = engData();
let view: ReturnType<typeof mount>;
let saved: ListItem[][];

beforeEach(() => {
  saved = [];
  stubFetch((url, init) => {
    if (url === "/api/engineering/list" && init?.method === "PUT") {
      saved.push((JSON.parse(String(init.body)) as { items: ListItem[] }).items);
      return { body: { ok: true } };
    }
    if (url === "/api/engineering/list") return { body: { items: [] } };
    return { status: 404, body: { error: "not stubbed" } };
  });
  view = mount();
});

afterEach(() => {
  view.unmount();
  vi.unstubAllGlobals();
});

/** The tab: ModulesView opened `opened` times over one shopping list (the list lives above it, as in the screen). */
function Tab({ opened, ship, reply }: { opened: number; ship: EngShip; reply: EngReply }) {
  const list = useShoppingList(true);
  return (
    <ListContext.Provider value={{ items: list.items, canSave: list.loaded, add: list.add, remove: list.remove }}>
      <ModulesView
        key={opened}
        data={data as EngData}
        reply={reply}
        ships={[ship]}
        currentId={ship.id}
        ship={ship}
        onShip={() => {}}
        mode="ship"
        onMode={() => {}}
        picture={false}
        onPicture={() => {}}
        canSave={list.loaded}
        onAddMany={list.addMany}
        onShowList={() => {}}
        onMaterial={() => {}}
        picked={null}
        onPicked={() => {}}
      />
      <output>{JSON.stringify(list.items)}</output>
    </ListContext.Provider>
  );
}

const items = (): ListItem[] => JSON.parse(view.host.querySelector("output")!.textContent!) as ListItem[];
const addLeft = () => [...view.host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Add what is left"));

describe("Add what is left to the list (Fable review G1)", () => {
  it("pressed twice replaces its lines instead of doubling them", async () => {
    const ship = engShip(7, [engModule({ level: 3, quality: 1 }), engModule({ blueprint: "PowerPlant_Boosted", level: 2, quality: 1 }, "PowerPlant", "int_powerplant_size5_class5")]);
    const reply = engReply();
    view.render(<Tab opened={1} ship={ship} reply={reply} />);
    await settle();
    expect(addLeft()?.textContent).toBe("Add what is left to the list (2)");
    await click(addLeft());
    expect(items().map((x) => [x.ref, x.from, x.to, x.qty, x.plan])).toEqual([
      ["FSD_LongRange", 3, 5, 1, "ship:7"],
      ["PowerPlant_Boosted", 2, 5, 1, "ship:7"],
    ]);
    expect(saved.at(-1)).toEqual(items());

    // The tab opened again later, the button pressed again: the same two lines, once each.
    view.render(<Tab opened={2} ship={ship} reply={reply} />);
    await click(addLeft());
    expect(items().map((x) => [x.ref, x.qty])).toEqual([
      ["FSD_LongRange", 1],
      ["PowerPlant_Boosted", 1],
    ]);

    // After a roll (the FSD now G4): its old "G4–5" line goes, the new "G5" line comes; nothing is added up.
    const rolled = engShip(7, [engModule({ level: 4, quality: 1 }), ship.modules![1]!]);
    view.render(<Tab opened={3} ship={rolled} reply={reply} />);
    await click(addLeft());
    expect(items().map((x) => [x.ref, x.from, x.to, x.qty])).toEqual([
      ["FSD_LongRange", 4, 5, 1],
      ["PowerPlant_Boosted", 2, 5, 1],
    ]);
    expect(saved.at(-1)).toEqual(items());
  });

  it("leaves lines added by hand and other ships' lines alone", () => {
    const fsd: ListItem = { kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 3, to: 5, qty: 1, label: "x" };
    const byHand: ListItem = { kind: "effect", ref: "special_fsd_heavy", mtype: "cfsd", qty: 1, label: "y" };
    const other = mergeItems([byHand], [fsd], "ship:8");
    const once = mergeItems(other, [fsd], "ship:7");
    const twice = mergeItems(once, [fsd], "ship:7");
    expect(twice).toEqual([byHand, { ...fsd, plan: "ship:8" }, { ...fsd, plan: "ship:7" }]);
    // Without a plan (an add by hand) equal lines still add up.
    expect(mergeItems([fsd], [fsd])).toEqual([{ ...fsd, qty: 2 }]);
    expect(sameItem({ ...fsd, plan: "ship:7" }, fsd)).toBe(false);
  });

  it("shows a module's own Add as on the list when the ship's button put the same work there, and takes it off", async () => {
    const left: ListItem = { kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 4, to: 5, qty: 1, label: "x", plan: "ship:7" };
    const remove = vi.fn();
    view.render(
      <ListContext.Provider value={{ items: [left], canSave: true, add: () => {}, remove }}>
        <ListToggle item={{ ...left, plan: undefined }} />
      </ListContext.Provider>,
    );
    expect(view.host.textContent).toContain("On the list ✓");
    await click(view.host.querySelector("button"));
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
