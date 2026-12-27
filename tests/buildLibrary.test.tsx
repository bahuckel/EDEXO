// @vitest-environment jsdom
/**
 * Saved builds in the ship drop-down, compare two of a type, and the build editor (owner 2026-12-20: "save it and then
 * choose it from the drop down saved as shipType (Ship Name) - EDSY ... a compare option between two ships of the same
 * type ... edit it live ... then save it as a target build").
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EngModule } from "@shared/engineeringState";
import type { ShipStatsData } from "@shared/shipStats";
import { BuildEditor, swapOptions, withChoice } from "../src/client/engineering/BuildEditor";
import { CompareShips } from "../src/client/engineering/CompareShips";
import { planKey, type PlanBuild } from "../src/client/engineering/planImport";
import {
  buildAsShip,
  buildLabel,
  deleteBuild,
  resetShipBuildCache,
  saveBuild,
  savedBuilds,
  setTarget,
  shipAsBuild,
  shipBuild,
  targetShips,
} from "../src/client/engineering/shipBuilds";
import { engData, engModule, engShip, mount, stubFetch } from "./helpers/engFixture";

const data = engData();
const stats = JSON.parse(readFileSync("data/engineering/shipstats.json", "utf8")) as ShipStatsData;
const FSD = "int_hyperdrive_size5_class5";
const SG = "int_shieldgenerator_size5_class2";

const ship = (id: number, name: string) => ({
  ...engShip(id, [
    engModule({ blueprint: "FSD_LongRange", level: 3, quality: 1 }, "FrameShiftDrive", FSD),
    engModule(null, "Slot04_Size5", SG),
  ] as EngModule[]),
  name,
});

const byId = (id: string) => savedBuilds().find((b) => b.id === id)!;
const build = (name: string): PlanBuild => ({ ...shipAsBuild(ship(1, name)), name, from: "EDSY" });

beforeEach(() => {
  localStorage.clear();
  resetShipBuildCache();
});

describe("saved builds (shipBuilds)", () => {
  it("are listed as shipType (Name) - source, and a target links one to an owned ship", () => {
    const id = saveBuild({ build: build("Roamer"), source: "EDSY", text: "paste", pick: 0, planKey: planKey(build("Roamer")) });
    expect(buildLabel(byId(id))).toBe("Mandalay (Roamer) - EDSY");
    // The same paste saved again replaces it.
    expect(saveBuild({ build: build("Roamer"), source: "EDSY", text: "paste", pick: 0, planKey: "k" })).toBe(id);
    setTarget(7, id);
    expect(shipBuild(7)?.id).toBe(id);
    expect(targetShips(id)).toEqual([7]);
    expect(buildAsShip(byId(id)).id).toBeLessThan(0);
  });

  it("deletes one for good, with the target links to it, and leaves the others", () => {
    const save = (name: string) => saveBuild({ build: build(name), source: "EDSY", text: name, pick: 0, planKey: name });
    const [gone, kept] = [save("Gone"), save("Kept")];
    setTarget(7, gone);
    setTarget(8, kept);
    deleteBuild(gone);
    resetShipBuildCache(); // read again from the device
    expect(savedBuilds().map((b) => b.id)).toEqual([kept]);
    expect(shipBuild(7)).toBeNull();
    expect(shipBuild(8)?.id).toBe(kept);
  });

  it("takes the 2026-12-19 per-ship builds in as targets", () => {
    localStorage.setItem("edexo.engineering.shipBuilds", JSON.stringify({ 7: { text: "t", pick: 0, build: build("Old"), planKey: "k", savedAt: "2026-12-19T00:00:00Z" } }));
    resetShipBuildCache();
    expect(shipBuild(7)?.build.name).toBe("Old");
    expect(savedBuilds()).toHaveLength(1);
    expect(localStorage.getItem("edexo.engineering.shipBuilds")).toBeNull();
  });
});

describe("the build editor", () => {
  it("offers modules of the same kind that fit the slot", () => {
    const opts = swapOptions(data, stats, "mandalay", { slot: "Slot04_Size5", item: SG, engineering: null });
    expect(opts).toContain("int_shieldgenerator_size5_class5");
    expect(opts).toContain("int_shieldgenerator_size4_class5");
    expect(opts.some((x) => /size6/.test(x))).toBe(false);
    expect(opts.some((x) => /class3_fast/.test(x))).toBe(true); // Bi-Weave
    const core = swapOptions(data, stats, "mandalay", { slot: "FrameShiftDrive", item: FSD, engineering: null });
    expect(core.every((x) => /size5/.test(x))).toBe(true);
  });

  it("works a changed grade out, and keeps the module's own rolls when nothing changed", () => {
    const start = build("Roamer").modules[0]!;
    const same = withChoice(data, stats, start, { ...start });
    expect(same.engineering).toBe(start.engineering);
    const g5 = withChoice(data, stats, start, { ...start, engineering: { ...start.engineering!, level: 5 } });
    const opt = g5.engineering!.modifiers.find((x) => x.label === "FSDOptimalMass")!;
    expect(opt.value).toBeCloseTo(1050 * 1.55, 1);
  });

  let m: ReturnType<typeof mount>;
  beforeEach(() => {
    stubFetch((url) => (url.includes("/api/engineering/shipstats") ? { body: stats } : { status: 404, body: {} }));
    m = mount();
  });
  afterEach(() => m.unmount());
  const settle = () => new Promise((r) => setTimeout(r, 30));

  it("saves an edited build as an owned ship's target", async () => {
    let shown: string | null = null;
    const nox = ship(7, "Nox");
    m.render(<BuildEditor data={data} ships={[nox]} ship={nox} saved={null} onSaved={(id) => (shown = id)} />);
    await settle();
    const grade = m.host.querySelector<HTMLSelectElement>('select[aria-label="Grade in Frame shift drive"]')!;
    grade.value = "5";
    grade.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(m.host.textContent).toContain("1 module changed.");
    expect(m.host.querySelector(".eng-cmpcard")).not.toBeNull();
    [...m.host.querySelectorAll("button")].find((b) => b.textContent === "Save as target for")!.click();
    await settle();
    expect(shown).not.toBeNull();
    const t = shipBuild(7)!;
    expect(t.source).toBe("edited");
    expect(t.build.modules.find((x) => x.slot === "FrameShiftDrive")!.engineering!.level).toBe(5);
    expect(buildLabel(t)).toBe("Mandalay (Nox target) - edited");
  });
});

describe("compare two of a type", () => {
  let m: ReturnType<typeof mount>;
  beforeEach(() => {
    stubFetch((url) => (url.includes("/api/engineering/shipstats") ? { body: stats } : { status: 404, body: {} }));
    m = mount();
  });
  afterEach(() => m.unmount());

  it("sets an owned ship beside a saved build or another owned ship of its type", async () => {
    const a = ship(7, "Nox");
    const b = ship(8, "Lux");
    saveBuild({ build: build("Roamer"), source: "EDSY", text: "p", pick: 0, planKey: "k" });
    m.render(<CompareShips data={data} stored={() => null} ships={[a, b]} left={a} leftSaved={null} />);
    await new Promise((r) => setTimeout(r, 30));
    const opts = [...m.host.querySelectorAll("select option")].map((o) => o.textContent);
    expect(opts).toEqual(["Lux · Mandalay", "Mandalay (Roamer) - EDSY", "Paste an EDSY build…"]);
    expect(m.host.textContent).toContain("Other · Lux");
  });

  /** Two Mandalays, a saved Mandalay build, and two Cobras: what the reported steps switch between. */
  const fleet = () => {
    const cobra = (id: number, name: string) => ({ ...ship(id, name), type: "cobramkv" });
    const ships = [ship(7, "Nox"), ship(8, "Lux"), cobra(9, "Stargazer"), cobra(10, "Bubble"), cobra(11, "Third")];
    const id = saveBuild({ build: build("Roamer"), source: "EDSY", text: "p", pick: 0, planKey: "k" });
    const show = async (left: number) => {
      m.render(<CompareShips data={data} stored={() => null} ships={ships} left={ships.find((s) => s.id === left)!} leftSaved={null} />);
      await new Promise((r) => setTimeout(r, 10));
    };
    const select = () => m.host.querySelector<HTMLSelectElement>("select")!;
    const choose = async (label: string) => {
      const s = select();
      s.value = [...s.options].find((o) => o.textContent!.startsWith(label))!.value;
      s.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
    };
    return { id, show, choose, picked: () => select().selectedOptions[0]!.textContent };
  };

  it("keeps what each ship is compared with when another ship is picked in between", async () => {
    const f = fleet();
    await f.show(7);
    await f.choose("Mandalay (Roamer)");
    await f.show(9);
    await f.choose("Third");
    await f.show(7);
    expect(f.picked()).toBe("Mandalay (Roamer) - EDSY");
    await f.show(9);
    expect(f.picked()).toMatch(/^Third/);
  });

  it("keeps it when the screen is closed and opened again", async () => {
    const f = fleet();
    await f.show(7);
    await f.choose("Mandalay (Roamer)");
    m.unmount();
    m = mount();
    await f.show(7);
    expect(f.picked()).toBe("Mandalay (Roamer) - EDSY");
  });

  it("goes back to the first one when the build it was compared with is deleted", async () => {
    const f = fleet();
    await f.show(7);
    await f.choose("Mandalay (Roamer)");
    await f.show(9);
    deleteBuild(f.id);
    await f.show(7);
    expect(f.picked()).toMatch(/^Lux/);
  });

  it("opens the paste box for the ship it was picked for only", async () => {
    const f = fleet();
    await f.show(7);
    await f.choose("Paste an EDSY build");
    expect(m.host.querySelector("textarea")).not.toBeNull();
    await f.show(9);
    expect(m.host.querySelector("textarea")).toBeNull();
    expect(f.picked()).toMatch(/^Bubble/);
  });

  const slef = (type: string) =>
    JSON.stringify([
      {
        header: { appName: "EDSY", appVersion: 425002 },
        data: { event: "Loadout", Ship: type, ShipName: "Roamer", Modules: [{ Slot: "FrameShiftDrive", Item: FSD, On: true, Priority: 0, Engineering: { BlueprintName: "FSD_LongRange", Level: 5, Quality: 1 } }] },
      },
    ]);
  const paste = async (text: string) => {
    const box = m.host.querySelector<HTMLTextAreaElement>("textarea")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 10));
    [...m.host.querySelectorAll("button")].find((b) => b.textContent === "Read the build")!.click();
    await new Promise((r) => setTimeout(r, 30));
  };

  it("opens a paste box when nothing of the type is saved: the EDSY build beside the ship at once, then saved to the list", async () => {
    const a = ship(7, "Nox");
    m.render(<CompareShips data={data} stored={() => null} ships={[a]} left={a} leftSaved={null} />);
    expect(m.host.textContent).toContain("Nothing else of the Mandalay is saved yet.");
    // Another type is refused.
    await paste(slef("Anaconda"));
    expect(m.host.textContent).toContain("That build is a Anaconda");
    expect(m.host.querySelector(".eng-cmpcard")).toBeNull();
    await paste(slef("Mandalay"));
    expect(m.host.querySelector(".eng-cmpcard")).not.toBeNull();
    expect(m.host.textContent).toContain("EDSY: Roamer (pasted, not saved yet)");
    [...m.host.querySelectorAll("button")].find((b) => b.textContent === "Save to my builds")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(savedBuilds().map((b) => buildLabel(b))).toEqual(["Mandalay (Roamer) - EDSY"]);
    // Saved: it is in the list and picked.
    const sel = m.host.querySelector<HTMLSelectElement>("select")!;
    expect(sel.selectedOptions[0]!.textContent).toBe("Mandalay (Roamer) - EDSY");
    expect(m.host.textContent).toContain("Build · Roamer");
  });

  it("names a Coriolis build as Coriolis's and shows its fractions as percentages", async () => {
    const a = ship(7, "Nox");
    m.render(<CompareShips data={data} stored={() => null} ships={[a]} left={a} leftSaved={null} />);
    const text = JSON.stringify([
      {
        header: { appName: "Coriolis", appVersion: "4.0" },
        data: {
          Ship: "Mandalay",
          ShipName: "Roamer",
          Modules: [{ Slot: "Slot04_Size5", Item: SG, On: true, Priority: 0, Engineering: { BlueprintName: "ShieldGenerator_Reinforced", Level: 5, Quality: 1, Modifiers: [{ Label: "ShieldGenStrength", Value: 1.31652, OriginalValue: 0.9 }] } }],
        },
      },
    ]);
    await paste(text);
    expect(m.host.textContent).toContain("Coriolis: Roamer (pasted, not saved yet)");
    [...m.host.querySelectorAll<HTMLButtonElement>(".eng-cmp__row button")].at(-1)!.click();
    await new Promise((r) => setTimeout(r, 10));
    // 131.652 % of a stock 90 %; as the fraction stands it would be -98.5 %.
    expect(m.host.querySelector(".eng-cmp__mods")!.textContent).toContain("+46.3 %");
  });

  it("saves a pasted build as the owned ship's target", async () => {
    const a = ship(7, "Nox");
    m.render(<CompareShips data={data} stored={() => null} ships={[a]} left={a} leftSaved={null} />);
    await paste(slef("Mandalay"));
    [...m.host.querySelectorAll("button")].find((b) => b.textContent === "Save as target for Nox")!.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(shipBuild(7)?.build.name).toBe("Roamer");
  });
});
