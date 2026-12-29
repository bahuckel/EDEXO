// @vitest-environment jsdom
/**
 * Shopping list lines tied to their module (owner 2026-12-15: "engineering included for 1.4.7"; Fable review
 * 2026-12-15, by the reader): a line's identity was blueprint, type, from, to, quality and plan, so "Add what is left"
 * beside an EDSY build of the same ship counted the same modules twice, with four shield boosters adding one marked all
 * four "On the list ✓" and "remove" took all four off, and after a roll the old line stayed. A line from a fitted module
 * now carries the ship, the slot and the module: one line a module (adding again replaces it), its grades counted from
 * the module as it is when the list is totalled, gone once the module gets there. Lines without (a list saved before, a
 * type picked in "Every module type", a build for another ship) count as they were added.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { EngModule, EngShip } from "@shared/engineeringState";
import { shipStates, type EngReply } from "../src/client/engineering/engData";
import { ModulesView, leftItem } from "../src/client/engineering/ModulesView";
import { ShoppingListView, needOf } from "../src/client/engineering/ShoppingListView";
import { ListContext, lineReplaced, mergeItems, onList, removeItem, useShoppingList, type ListItem } from "../src/client/engineering/useEngineering";
import { blueprintLabel, liveLine, slotWords, tiedTo, usePruneDone } from "../src/client/engineering/listLines";
import { planKey, planListItems, planSteps, type PlanBuild } from "../src/client/engineering/planImport";
import { cleanList } from "../src/server/routes/engineeringRoutes";
import { FSD, click, engData, engModule, engReply, engShip, mount, settle, stubFetch } from "./helpers/engFixture";

const data = engData();
const BOOSTER = "hpt_shieldbooster_size0_class5";
const booster = (i: number, level = 3): EngModule => engModule({ engineer: "Didi Vatermann", blueprint: "ShieldBooster_HeavyDuty", level, quality: 1 }, `TinyHardpoint${i}`, BOOSTER);
const fsdAt = (level: number, quality = 1): EngModule => engModule({ level, quality });

/** The commander's state with this ship owned and boarded. */
function replyWith(ship: EngShip, mats: Record<string, number> = {}): EngReply {
  const r = engReply(mats);
  r.state.ships[String(ship.id)] = ship;
  r.state.currentShipId = ship.id;
  return r;
}

const bp = (ref: string, mtype: string, from: number, to: number): ListItem => ({ kind: "blueprint", ref, mtype, from, to, qty: 1, label: blueprintLabel(data, ref, mtype, from, to) });
const boosterItem = (ship: EngShip, i: number, to = 5) => tiedTo(bp("ShieldBooster_HeavyDuty", "usb", 3, to), ship, booster(i));
const fsdItem = (ship: EngShip, from = 3, to = 5) => tiedTo(bp("FSD_LongRange", "cfsd", from, to), ship, fsdAt(from));

describe("one line a module", () => {
  const ship = engShip(7, [1, 2, 3, 4].map((i) => booster(i)));

  it("replaces a module's line when it is added again, and keeps four boosters as four lines", () => {
    let list = mergeItems([], [boosterItem(ship, 1)]);
    list = mergeItems(list, [boosterItem(ship, 1)]);
    expect(list.map((x) => [x.slot, x.qty])).toEqual([["TinyHardpoint1", 1]]);
    // Another grade for the same module: its line, not a second one.
    list = mergeItems(list, [boosterItem(ship, 1, 4)]);
    expect(list.map((x) => [x.slot, x.to])).toEqual([["TinyHardpoint1", 4]]);
    list = mergeItems(list, [boosterItem(ship, 2), boosterItem(ship, 3), boosterItem(ship, 4)]);
    expect(list.map((x) => x.label)).toEqual([
      "Heavy Duty G4 (Shield Boosters) · Ze Zoom, utility 1",
      "Heavy Duty G4–5 (Shield Boosters) · Ze Zoom, utility 2",
      "Heavy Duty G4–5 (Shield Boosters) · Ze Zoom, utility 3",
      "Heavy Duty G4–5 (Shield Boosters) · Ze Zoom, utility 4",
    ]);
  });

  it("marks only that module on the list, says when an add replaces its line, and removes only its line", () => {
    const list = mergeItems([], [boosterItem(ship, 1, 4), boosterItem(ship, 2)]);
    expect(onList(list, boosterItem(ship, 2))).toBe(true);
    expect(onList(list, boosterItem(ship, 3))).toBe(false);
    // Booster 1's line is to G4: G5 is not on the list, and adding it takes that line's place.
    expect(onList(list, boosterItem(ship, 1))).toBe(false);
    expect(lineReplaced(list, boosterItem(ship, 1))?.to).toBe(4);
    expect(lineReplaced(list, boosterItem(ship, 3))).toBeNull();
    expect(removeItem(list, boosterItem(ship, 2)).map((x) => x.slot)).toEqual(["TinyHardpoint1"]);
    // An effect is the module's other line: beside its blueprint line, not instead of it.
    const fx = tiedTo({ kind: "effect", ref: "special_shieldbooster_efficient", mtype: "usb", qty: 1, label: "fx" }, ship, booster(2));
    expect(mergeItems(list, [fx]).map((x) => [x.kind, x.slot])).toEqual([
      ["blueprint", "TinyHardpoint1"],
      ["blueprint", "TinyHardpoint2"],
      ["effect", "TinyHardpoint2"],
    ]);
  });

  it("names slots in words", () => {
    expect(["TinyHardpoint3", "LargeHardpoint2", "Slot04_Size5", "Military01", "FrameShiftDrive"].map((s) => slotWords(s))).toEqual(["utility 3", "large hardpoint 2", "slot 4 (size 5)", "military slot 1", ""]);
  });

  it("names each module once with 'Add what is left' and an EDSY build of the same ship, in either order", () => {
    const pp = engModule({ blueprint: "PowerPlant_Boosted", level: 2, quality: 1 }, "PowerPlant", "int_powerplant_size5_class5");
    const s = engShip(7, [fsdAt(3), pp]);
    const states = shipStates(data, replyWith(s), s.modules!);
    const left = s.modules!.flatMap((m) => {
      const it = leftItem(data, states.get(m.slot)!);
      return it ? [tiedTo(it, s, m)] : [];
    });
    const build: PlanBuild = {
      ship: "mandalay",
      name: "Plan",
      ident: "",
      from: "EDSY",
      modules: [
        { slot: "FrameShiftDrive", item: FSD, engineering: { blueprint: "FSD_LongRange", level: 5, quality: 1, effect: "special_fsd_heavy", modifiers: [] } },
        { slot: "PowerPlant", item: "int_powerplant_size5_class5", engineering: { blueprint: "PowerPlant_Boosted", level: 4, quality: 1, effect: null, modifiers: [] } },
      ],
    };
    const key = planKey(build);
    const planned = planListItems(data, planSteps(data, build, s), key, s);
    let list = mergeItems([], left, "ship:7");
    list = mergeItems(list, planned, key);
    // Before: the FSD's G4–5 and the power plant's G3–4 / G3–5 were on twice.
    expect(list.map((x) => [x.kind, x.slot, x.to, x.plan])).toEqual([
      ["blueprint", "FrameShiftDrive", 5, key],
      ["blueprint", "PowerPlant", 4, key],
      ["effect", "FrameShiftDrive", undefined, key],
    ]);
    list = mergeItems(list, left, "ship:7");
    expect(list.filter((x) => x.kind === "blueprint").map((x) => [x.slot, x.to, x.plan])).toEqual([
      ["FrameShiftDrive", 5, "ship:7"],
      ["PowerPlant", 5, "ship:7"],
    ]);
    // A build compared with another ship type stands alone, as before.
    expect(planListItems(data, planSteps(data, build, s), key).every((x) => x.ship == null && x.slot == null)).toBe(true);
  });
});

describe("a module's line follows the module", () => {
  const ship = engShip(7, [fsdAt(3)]);
  const item = fsdItem(ship);
  const at = (m: EngModule) => liveLine(data, replyWith(engShip(7, [m])), item);

  it("counts from where the module is: rolls landed come off, a grade not done is its rest, done goes", () => {
    expect(at(fsdAt(3))).toMatchObject({ done: false, fitted: true, it: { from: 3, to: 5 } });
    expect(at(fsdAt(4)).it).toMatchObject({ from: 4, to: 5, label: "Increased Range G5 (Frame Shift Drives) · Ze Zoom" });
    const half = at(fsdAt(5, 0.4));
    expect(half).toMatchObject({ done: false, it: { from: 5, quality: 0.4, label: "Increased Range G5 (the rest) (Frame Shift Drives) · Ze Zoom" } });
    expect(at(fsdAt(5)).done).toBe(true);
    // A line to G4 is done at G4 and past it.
    expect(liveLine(data, replyWith(engShip(7, [fsdAt(5, 0.2)])), fsdItem(ship, 3, 4)).done).toBe(true);
    // The quality saved with the line (G3 60 % done) does not outlive the grade.
    const saved = { ...item, quality: 0.6 };
    expect(liveLine(data, replyWith(engShip(7, [fsdAt(3, 0.8)])), saved).it.quality).toBe(0.8);
    expect("quality" in liveLine(data, replyWith(engShip(7, [fsdAt(4)])), saved).it).toBe(false);
  });

  it("counts the materials from the module as it is now (G4's manganese off once G4 landed)", () => {
    const before = needOf(data, at(fsdAt(3)).it);
    const after = needOf(data, at(fsdAt(4)).it);
    expect(before.manganese).toBeGreaterThan(0);
    expect(after.manganese).toBeUndefined();
    expect(after.arsenic).toBe(before.arsenic);
  });

  it("counts from the start when another blueprint is on the module", () => {
    expect(at(engModule({ blueprint: "FSD_FastBoot", level: 5, quality: 1 })).it).toMatchObject({ from: 0, to: 5 });
  });

  it("counts as added when the module is not there: another module in the slot, the ship not known", () => {
    expect(at(engModule(null, "FrameShiftDrive", "int_hyperdrive_size6_class5"))).toEqual({ it: item, done: false, fitted: false });
    expect(liveLine(data, engReply(), item)).toEqual({ it: item, done: false, fitted: null });
    const notBoarded = { ...engShip(7, []), modules: null };
    expect(liveLine(data, replyWith(notBoarded), item)).toEqual({ it: item, done: false, fitted: null });
  });

  it("calls an effect line done once the module has the effect", () => {
    const fx = tiedTo({ kind: "effect", ref: "special_fsd_heavy", mtype: "cfsd", qty: 1, label: "Mass Manager (Frame Shift Drives)" }, ship, fsdAt(3));
    expect(liveLine(data, replyWith(engShip(7, [fsdAt(3)])), fx).done).toBe(false);
    expect(liveLine(data, replyWith(engShip(7, [engModule({ level: 3, effect: "special_fsd_heavy" })])), fx).done).toBe(true);
  });
});

describe("a list saved before 1.4.7 (no ship or slot)", () => {
  const ship = engShip(7, [fsdAt(3)]);
  const old: ListItem = { ...bp("FSD_LongRange", "cfsd", 3, 5), plan: "ship:7" };

  it("counts as it was saved, whatever the module did since", () => {
    expect(liveLine(data, replyWith(engShip(7, [fsdAt(5)])), old)).toEqual({ it: old, done: false, fitted: null });
  });

  it("gives one time of a same-work line to a module's line added after it, so the total stays", () => {
    const two = { ...old, qty: 2 };
    const list = mergeItems([two], [fsdItem(ship)]);
    expect(list.map((x) => [x.slot ?? null, x.qty])).toEqual([
      [null, 1],
      ["FrameShiftDrive", 1],
    ]);
    expect(mergeItems([old], [fsdItem(ship)]).map((x) => x.slot)).toEqual(["FrameShiftDrive"]);
    // A module's button does not read an old line as its own; a button with no module still does.
    expect(onList([old], fsdItem(ship))).toBe(false);
    expect(onList([old], bp("FSD_LongRange", "cfsd", 3, 5))).toBe(true);
    // Pressing "Add what is left" again replaces the old lines it made (their plan), as before.
    expect(mergeItems([old], [{ ...fsdItem(ship), plan: "ship:7" }], "ship:7").map((x) => x.slot)).toEqual(["FrameShiftDrive"]);
  });
});

describe("the saved list on the PC (cleanList)", () => {
  it("keeps a module's ship, slot and module together, and reads old lines as they were", () => {
    const out = cleanList([
      { kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 3, to: 5, qty: 1, label: "a", ship: 7, slot: "FrameShiftDrive", item: FSD },
      { kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 3, to: 5, qty: 1, label: "b", ship: 7 },
      { kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 3, to: 5, qty: 1, label: "c", ship: "7", slot: "FrameShiftDrive" },
      { kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 3, to: 5, qty: 1, label: "d", ship: -1, slot: "FrameShiftDrive" },
      { kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 3, to: 5, qty: 1, label: "e", ship: 2.5, slot: "x".repeat(90) },
      { kind: "effect", ref: "special_fsd_heavy", mtype: "cfsd", qty: 1, label: "f", ship: 0, slot: "x".repeat(90), item: "y".repeat(300) },
    ])!;
    expect(out[0]).toEqual({ kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 3, to: 5, qty: 1, label: "a", ship: 7, slot: "FrameShiftDrive", item: FSD });
    expect(out.slice(1, 5).map((x) => [x.label, x.ship, x.slot])).toEqual([
      ["b", undefined, undefined],
      ["c", undefined, undefined],
      ["d", undefined, undefined],
      ["e", undefined, undefined],
    ]);
    expect([out[5]!.ship, out[5]!.slot!.length, out[5]!.item!.length]).toEqual([0, 60, 120]);
  });
});

describe("the shopping list view", () => {
  let view: ReturnType<typeof mount>;
  beforeEach(() => {
    stubFetch(() => ({ body: { sites: {}, stations: [] } }));
    view = mount();
  });
  afterEach(() => {
    view.unmount();
    vi.unstubAllGlobals();
  });

  const ship = engShip(7, [fsdAt(3)]);
  const fx = tiedTo({ kind: "effect", ref: "special_fsd_heavy", mtype: "cfsd", qty: 1, label: "Mass Manager (Frame Shift Drives)" }, ship, fsdAt(3));
  const labels = () => [...view.host.querySelectorAll(".eng-listitems__label")].map((l) => l.textContent);

  it("shows a module's line as the module is now and leaves out a done one", async () => {
    const reply = replyWith(engShip(7, [engModule({ level: 4, effect: "special_fsd_heavy" })]));
    view.render(<ShoppingListView data={data} reply={reply} items={[fsdItem(ship), fx]} canSave onSave={() => {}} onMaterial={() => {}} onPlan={() => {}} />);
    await settle();
    expect(labels()).toEqual(["Increased Range G5 (Frame Shift Drives) · Ze Zoom"]);
    const mats = view.host.querySelector(".eng-list")!.textContent!;
    expect(mats).toContain("Arsenic");
    expect(mats).not.toContain("Manganese");
  });

  it("marks a module's line whose module is not fitted, and keeps an old line as saved", async () => {
    const old: ListItem = { ...bp("FSD_LongRange", "cfsd", 3, 5), plan: "ship:7" };
    const reply = replyWith(engShip(7, [engModule(null, "FrameShiftDrive", "int_hyperdrive_size6_class5")]));
    view.render(<ShoppingListView data={data} reply={reply} items={[fsdItem(ship), old]} canSave onSave={() => {}} onMaterial={() => {}} onPlan={() => {}} />);
    await settle();
    expect(labels()).toEqual(["Increased Range G4–5 (Frame Shift Drives) · Ze Zoomnot fitted", "Increased Range G4–5 (Frame Shift Drives)"]);
  });

  it("removes the right line when done ones are left out above it", async () => {
    const save = vi.fn();
    const reply = replyWith(engShip(7, [engModule({ level: 3, effect: "special_fsd_heavy" }), booster(2)]));
    const s2 = engShip(7, [fsdAt(3), booster(2)]);
    view.render(<ShoppingListView data={data} reply={reply} items={[fx, fsdItem(s2), boosterItem(s2, 2)]} canSave onSave={save} onMaterial={() => {}} onPlan={() => {}} />);
    await settle();
    expect(labels()).toHaveLength(2);
    await click(view.host.querySelector('[aria-label^="Remove Heavy Duty"]'));
    expect(save).toHaveBeenCalledExactlyOnceWith([fx, fsdItem(s2)]);
  });
});

describe("done lines go from the saved list", () => {
  let view: ReturnType<typeof mount>;
  beforeEach(() => {
    view = mount();
  });
  afterEach(() => view.unmount());

  function Prune({ items, save, canSave, reply }: { items: ListItem[]; save: (n: ListItem[]) => void; canSave: boolean; reply: EngReply }) {
    usePruneDone(items, save, data, reply, canSave);
    return null;
  }

  it("on the PC, once the module gets there; never an old line; not where the list cannot be saved", () => {
    const ship = engShip(7, [fsdAt(3)]);
    const old: ListItem = bp("FSD_LongRange", "cfsd", 3, 5);
    const items = [fsdItem(ship), old];
    const save = vi.fn();
    view.render(<Prune items={items} save={save} canSave reply={replyWith(engShip(7, [fsdAt(4)]))} />);
    expect(save).not.toHaveBeenCalled();
    view.render(<Prune items={items} save={save} canSave reply={replyWith(engShip(7, [fsdAt(5)]))} />);
    expect(save).toHaveBeenCalledExactlyOnceWith([old]);
    const phone = vi.fn();
    view.render(<Prune items={items} save={phone} canSave={false} reply={replyWith(engShip(7, [fsdAt(5)]))} />);
    expect(phone).not.toHaveBeenCalled();
  });
});

describe("the module panel's Add, four boosters on one ship", () => {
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
      return { body: { sites: {}, stations: [] } };
    });
    view = mount();
  });
  afterEach(() => {
    view.unmount();
    vi.unstubAllGlobals();
  });

  const ship = engShip(7, [1, 2, 3, 4].map((i) => booster(i)));
  const reply = replyWith(ship);

  function Tab({ picked }: { picked: string }) {
    const list = useShoppingList(true);
    return (
      <ListContext.Provider value={{ items: list.items, canSave: list.loaded, add: list.add, remove: list.remove }}>
        <ModulesView
          data={data}
          reply={reply}
          ships={[ship]}
          currentId={7}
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
          picked={picked}
          onPicked={() => {}}
        />
        <output>{JSON.stringify(list.items)}</output>
      </ListContext.Provider>
    );
  }
  const items = (): ListItem[] => JSON.parse(view.host.querySelector("output")!.textContent!) as ListItem[];
  const take = () => view.host.querySelector(".eng-take")!;
  const pick = (slot: string) => view.render(<Tab picked={slot} />);

  it("puts on only the booster picked, and takes only its line off", async () => {
    pick("TinyHardpoint2");
    await settle();
    await click(take().querySelector("button"));
    expect(items().map((x) => [x.slot, x.from, x.to])).toEqual([["TinyHardpoint2", 3, 4]]);
    expect(take().textContent).toContain("On the list ✓");
    // Before: every booster read "On the list ✓".
    pick("TinyHardpoint3");
    expect(take().querySelector("button")?.textContent).toBe("Add to shopping list");
    await click(take().querySelector("button"));
    expect(items().map((x) => x.slot)).toEqual(["TinyHardpoint2", "TinyHardpoint3"]);
    // Remove on booster 3 leaves booster 2's line.
    await click([...take().querySelectorAll("button")].find((b) => b.textContent === "remove"));
    expect(items().map((x) => x.slot)).toEqual(["TinyHardpoint2"]);
    expect(saved.at(-1)).toEqual(items());
  });

  it("opens at the grade of the module's line, and says when an add replaces it", async () => {
    pick("TinyHardpoint1");
    await settle();
    const left = [...view.host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Add what is left"));
    expect(left?.textContent).toBe("Add what is left to the list (4)");
    await click(left);
    expect(items().map((x) => [x.slot, x.to])).toEqual([1, 2, 3, 4].map((i) => [`TinyHardpoint${i}`, 5]));
    // The panel opened before the press is at G4; picked again it opens at the line's G5.
    pick("TinyHardpoint2");
    const select = take().querySelector("select")!;
    expect(select.value).toBe("5");
    expect(take().textContent).toContain("On the list ✓");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(select, "4");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const btn = take().querySelector("button")!;
    expect(btn.textContent).toBe("Replace on the list");
    expect(btn.getAttribute("title")).toBe("Takes the place of this module's line on the list: Heavy Duty G4–5 (Shield Boosters) · Ze Zoom, utility 2");
    await click(btn);
    expect(items().map((x) => [x.slot, x.to])).toEqual([
      ["TinyHardpoint1", 5],
      ["TinyHardpoint2", 4],
      ["TinyHardpoint3", 5],
      ["TinyHardpoint4", 5],
    ]);
  });
});
