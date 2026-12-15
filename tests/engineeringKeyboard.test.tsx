// @vitest-environment jsdom
/**
 * The Engineering tab by keyboard (Fable review 2026-12-15, by the reader): "Add to shopping list" was replaced by a
 * span when pressed, so focus dropped to the page; the picked row did not say it was picked; and ~35 marks on the
 * ship picture were tab stops ahead of the list.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, useState } from "react";
import { ListContext, mergeItems, sameWork, type ListItem } from "../src/client/engineering/useEngineering";
import { ListToggle } from "../src/client/engineering/EngParts";
import { ModulesView } from "../src/client/engineering/ModulesView";
import { EngShipOutline } from "../src/client/engineering/EngShipOutline";
import { engData, engModule, engReply, engShip, mount } from "./helpers/engFixture";

const data = engData();
let view: ReturnType<typeof mount>;

beforeEach(() => {
  view = mount();
});

afterEach(() => {
  view.unmount();
});

const item: ListItem = { kind: "effect", ref: "special_fsd_heavy", mtype: "cfsd", qty: 1, label: "Mass Manager" };

function List() {
  const [items, setItems] = useState<ListItem[]>([]);
  return (
    <ListContext.Provider value={{ items, canSave: true, add: (it) => setItems((c) => mergeItems(c, [it])), remove: (it) => setItems((c) => c.filter((x) => !sameWork(x, it))) }}>
      <ListToggle item={item} />
    </ListContext.Provider>
  );
}

describe("the Engineering tab by keyboard", () => {
  it("keeps focus on the list button when it turns into remove and back", () => {
    view.render(<List />);
    const add = view.host.querySelector("button") as HTMLButtonElement;
    add.focus();
    act(() => add.click());
    expect(document.activeElement?.textContent).toBe("remove");
    act(() => (document.activeElement as HTMLButtonElement).click());
    expect(document.activeElement?.textContent).toBe("Add to shopping list");
  });

  it("marks the picked module's row as pressed", () => {
    const ship = engShip(7, [engModule({ level: 3, quality: 1 }), engModule(null, "PowerPlant", "int_powerplant_size5_class5")]);
    view.render(
      <ModulesView
        data={data}
        reply={engReply()}
        ships={[ship]}
        currentId={7}
        ship={ship}
        onShip={() => {}}
        mode="ship"
        onMode={() => {}}
        picture={false}
        onPicture={() => {}}
        canSave={false}
        onAddMany={() => {}}
        onShowList={() => {}}
        onMaterial={() => {}}
        picked="FrameShiftDrive"
        onPicked={() => {}}
      />,
    );
    const rows = [...view.host.querySelectorAll(".eng-modrow--ship")];
    expect(rows.map((r) => [r.querySelector(".eng-modrow__name")?.textContent, r.getAttribute("aria-pressed")])).toEqual([
      ["FSD 5A", "true"],
      ["Power plant 5A", "false"],
    ]);
  });

  it("leaves the ship picture's marks out of the tab order (the list is the keyboard's way)", () => {
    const modules = [engModule({ level: 3, quality: 1 }), engModule(null, "MainEngines", "int_engine_size5_class5"), engModule(null, "TinyHardpoint1", "hpt_shieldbooster_size0_class5")];
    view.render(<EngShipOutline ship="python" modules={modules} picked={null} onPick={() => {}} />);
    const marks = [...view.host.querySelectorAll("g[role=button]")];
    expect(marks.length).toBeGreaterThan(0);
    expect(marks.every((m) => m.getAttribute("tabindex") === "-1")).toBe(true);
  });
});
