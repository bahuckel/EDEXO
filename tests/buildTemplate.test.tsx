// @vitest-environment jsdom
/**
 * An EDSY build kept per ship (Nimblor via the owner, 2026-12-19): kept only for its own ship type, and the ship page's
 * "Ready now" / "Left for the build" counted against it (buildTemplate.ts, shipBuilds.ts); the module panel closes.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EngModule } from "@shared/engineeringState";
import { loadoutEvent } from "@shared/shipExport";
import { stateText } from "../src/client/engineering/engData";
import { isFlagged, isLeft, templateCounts, templateStates } from "../src/client/engineering/buildTemplate";
import { parseBuilds, planKey, type PlanBuild, type PlanModule } from "../src/client/engineering/planImport";
import { buildAsShip, LEGACY_KEY, removeShipBuild, resetShipBuildCache, saveBuild, savedBuilds, saveShipBuild, shipAsBuild, shipBuild } from "../src/client/engineering/shipBuilds";
import { ModulesView } from "../src/client/engineering/ModulesView";
import { PlanFromEdsy } from "../src/client/engineering/PlanFromEdsy";
import { click, engData, engModule, engReply, engShip, mount, unlock } from "./helpers/engFixture";

const data = engData();
const FSD = "int_hyperdrive_size5_class5";
const THR = "int_engine_size5_class5";
const PP = "int_powerplant_size5_class5";
const SNS = "int_sensors_size4_class5";
const PD5 = "int_powerdistributor_size5_class5";
const PD4 = "int_powerdistributor_size5_class4";
const SB = "hpt_shieldbooster_size0_class5";

const mod = (slot: string, item: string, eng: { blueprint: string; level: number; effect?: string } | null): PlanModule => ({
  slot,
  item,
  engineering: eng ? { blueprint: eng.blueprint, level: eng.level, quality: 1, effect: eng.effect ?? null, modifiers: [] } : null,
});

/** The build: FSD G3, thrusters G3, power plant Armoured G5, distributor 5A G2, a booster Heavy Duty G3, sensors plain. */
const build: PlanBuild = {
  ship: "mandalay",
  name: "Roamer",
  ident: "",
  from: "EDSY",
  modules: [
    mod("FrameShiftDrive", FSD, { blueprint: "FSD_LongRange", level: 3 }),
    mod("MainEngines", THR, { blueprint: "Engine_Dirty", level: 3 }),
    mod("PowerPlant", PP, { blueprint: "PowerPlant_Armoured", level: 5 }),
    mod("PowerDistributor", PD5, { blueprint: "PowerDistributor_HighFrequency", level: 2 }),
    mod("TinyHardpoint1", SB, { blueprint: "ShieldBooster_HeavyDuty", level: 3 }),
    mod("Radar", SNS, null),
  ],
};

/** The ship: FSD at the build's G3, thrusters past it (G5), power plant on another blueprint, a 5B distributor, no booster engineering, sensors engineered. */
const modules = (): EngModule[] => [
  engModule({ blueprint: "FSD_LongRange", level: 3, quality: 1 }, "FrameShiftDrive", FSD),
  engModule({ blueprint: "Engine_Dirty", level: 5, quality: 1 }, "MainEngines", THR),
  engModule({ blueprint: "PowerPlant_Stealth", level: 2, quality: 1 }, "PowerPlant", PP),
  engModule(null, "PowerDistributor", PD4),
  engModule(null, "TinyHardpoint1", SB),
  engModule({ blueprint: "Sensor_LongRange", level: 2, quality: 1 }, "Radar", SNS),
];

describe("the ship page against a kept build (buildTemplate)", () => {
  it("counts each module toward the build's grade, not the blueprint's top", () => {
    const reply = engReply({});
    unlock(data, reply, "Marco Qwent", 5);
    const ship = engShip(7, modules());
    const st = templateStates(data, reply, ship.modules!, build, ship);
    const text = (slot: string) => stateText(st.get(slot)!);
    // At the build's G3: nothing left, though the blueprint goes to G5.
    expect(text("FrameShiftDrive")).toBe("as the build (G3)");
    // Past the build's grade: pointed out, not counted as work.
    expect(text("MainEngines")).toBe("above the build (G5, build G3)");
    // Another blueprint now: the build's from G1, the one now named with its grade, flagged (owner 2026-12-20).
    expect(st.get("PowerPlant")!.kind).toMatch(/^(ready|locked|short)$/);
    expect(text("PowerPlant")).toMatch(/^⚠ Armoured G1: .* \(now Low Emissions G2\)$/);
    expect(isFlagged(st.get("PowerPlant")!)).toBe(true);
    // Past the build's grade on the same blueprint: fine, not flagged.
    expect(isFlagged(st.get("MainEngines")!)).toBe(false);
    // Another module in the slot than the build's.
    expect(text("PowerDistributor")).toMatch(/^fit Power Distributor 5A first \(build\)$/i);
    // Not started on the ship, engineered in the build: G1 toward its G3.
    const booster = st.get("TinyHardpoint1")!;
    expect(booster.kind === "ready" || booster.kind === "locked" || booster.kind === "short" ? [booster.level, booster.max] : null).toEqual([0, 3]);
    // Engineered where the build leaves it plain.
    expect(text("Radar")).toBe("engineered, not in the build");

    const c = templateCounts(st, build);
    expect(c).toEqual({ asBuild: 2, engineered: 5, left: 3, differ: 1, ready: c.ready });
    expect([...st.values()].filter(isLeft)).toHaveLength(3);
  });

  it("names only the build's experimental when the grades are done", () => {
    const withFx: PlanBuild = { ...build, modules: [mod("FrameShiftDrive", FSD, { blueprint: "FSD_LongRange", level: 3, effect: "special_fsd_heavy" })] };
    const ship = engShip(7, modules());
    const st = templateStates(data, engReply({}), ship.modules!, withFx, ship);
    expect(stateText(st.get("FrameShiftDrive")!)).toMatch(/^the build's experimental: /);
    expect(isLeft(st.get("FrameShiftDrive")!)).toBe(true);
    expect(isFlagged(st.get("FrameShiftDrive")!)).toBe(false);
  });

  it("flags another experimental than the build's, with grades done or left; one the build lacks is fine", () => {
    const fx = (level: number, effect: string | null) => [engModule({ blueprint: "FSD_LongRange", level, quality: 1, effect, effectName: effect ? "Deep Charge" : null }, "FrameShiftDrive", FSD)];
    const want: PlanBuild = { ...build, modules: [mod("FrameShiftDrive", FSD, { blueprint: "FSD_LongRange", level: 3, effect: "special_fsd_heavy" })] };
    const done = engShip(7, fx(3, "special_fsd_fuelcapacity"));
    const a = templateStates(data, engReply({}), done.modules!, want, done).get("FrameShiftDrive")!;
    expect(stateText(a)).toMatch(/^⚠ the build's experimental: .* \(now Deep Charge\)$/);
    expect(isFlagged(a)).toBe(true);
    const low = engShip(7, fx(2, "special_fsd_fuelcapacity"));
    const b = templateStates(data, engReply({}), low.modules!, want, low).get("FrameShiftDrive")!;
    expect(stateText(b)).toMatch(/^⚠ G3: .* \(experimental now Deep Charge, build .+\)$/);
    expect(isFlagged(b)).toBe(true);
    const plainBuild: PlanBuild = { ...build, modules: [mod("FrameShiftDrive", FSD, { blueprint: "FSD_LongRange", level: 3 })] };
    const c = templateStates(data, engReply({}), done.modules!, plainBuild, done).get("FrameShiftDrive")!;
    expect(c.kind).toBe("match");
  });
});

describe("builds kept per ship (shipBuilds)", () => {
  beforeEach(() => {
    localStorage.clear();
    resetShipBuildCache();
  });

  it("keeps one build a ship, and the 1.4.8 single paste goes once a ship keeps it", () => {
    localStorage.setItem(LEGACY_KEY, "the paste");
    saveShipBuild(7, { text: "the paste", pick: 0, build, planKey: planKey(build) });
    saveShipBuild(8, { text: "another", pick: 0, build: { ...build, name: "Other" }, planKey: "k" });
    expect(shipBuild(7)!.build.name).toBe("Roamer");
    expect(shipBuild(8)!.build.name).toBe("Other");
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull();
    resetShipBuildCache();
    expect(shipBuild(7)!.text).toBe("the paste");
    removeShipBuild(7);
    expect(shipBuild(7)).toBeNull();
    expect(shipBuild(8)).not.toBeNull();
  });
});

describe("the Modules view with a kept build", () => {
  let m: ReturnType<typeof mount>;
  beforeEach(() => {
    localStorage.clear();
    resetShipBuildCache();
    m = mount();
  });
  afterEach(() => m.unmount());

  const view = (ship: ReturnType<typeof engShip>, mode: "ship" | "plan" = "ship", picked: string | null = null, onPicked: (s: string | null) => void = () => {}) => (
    <ModulesView
      data={data}
      reply={engReply({})}
      ships={[ship]}
      currentId={ship.id}
      ship={ship}
      onShip={() => {}}
      mode={mode}
      onMode={() => {}}
      picture={false}
      onPicture={() => {}}
      canSave
      onAddMany={() => {}}
      onShowList={() => {}}
      onMaterial={() => {}}
      picked={picked}
      onPicked={onPicked}
    />
  );

  it("counts against the build kept for the ship, and as before without one", async () => {
    const ship = engShip(7, modules());
    m.render(view(ship));
    expect(m.host.textContent).toContain("below top grade");
    expect(m.host.textContent).not.toContain("Left for the build");
    saveShipBuild(7, { text: "x", pick: 0, build, planKey: planKey(build) });
    m.render(view(ship));
    const t = m.host.textContent ?? "";
    expect(t).toContain("2 of 5 as the build · 3 left · ⚠ 1 engineered otherwise");
    expect(t).toContain("Left for the build (3)");
    expect(t).toContain("Against its target build “Roamer” (EDSY)");
    expect(t).toContain("as the build (G3)");
    // Removed: back to the blueprints' top grades.
    await click([...m.host.querySelectorAll("button")].find((b) => b.textContent === "no target")!);
    expect(m.host.textContent).toContain("below top grade");
  });

  it("shows a pasted build's modules by their grades, and only the bought one as pre-engineered", async () => {
    const eng = (BlueprintName: string, Level: number, more: object = {}) => ({ BlueprintName, Level, Quality: 1, ...more });
    const { builds } = await parseBuilds(
      JSON.stringify({
        header: { appName: "EDSY" },
        data: {
          Ship: "mandalay",
          Modules: [
            { Slot: "FrameShiftDrive", Item: FSD, Engineering: eng("FSD_LongRange", 5, { EngineerID: 399999 }) },
            { Slot: "MainEngines", Item: THR, Engineering: eng("Engine_Dirty", 5) },
            { Slot: "PowerPlant", Item: PP, Engineering: eng("PowerPlant_Armoured", 3) },
            { Slot: "Radar", Item: SNS },
          ],
        },
      }),
    );
    const id = saveBuild({ build: builds[0]!, source: "EDSY", text: "p", pick: 0, planKey: "k" });
    const ship = buildAsShip(savedBuilds().find((b) => b.id === id)!);
    m.render(view(ship, "ship", "MainEngines"));
    expect(m.host.textContent).toContain("3 of 4 engineered · 1 below top grade");
    const states = [...m.host.querySelectorAll(".eng-modrow")].map((r) => r.querySelector(".eng-modrow__state")!.textContent);
    expect(states).toHaveLength(4);
    expect(states.filter((s) => s === "pre-engineered")).toHaveLength(1);
    expect(states).toContain("top grade");
    expect(states).toContain("not engineered");
    expect(states.some((s) => s!.startsWith("G4: short"))).toBe(true);
    expect(m.host.querySelector(".eng-now")!.textContent).not.toContain("pre-engineered");
    m.render(view(ship, "ship", "FrameShiftDrive"));
    expect(m.host.querySelector(".eng-now")!.textContent).toContain("pre-engineered");
    // An owned ship's build keeps the mark, and so does its export.
    expect(shipAsBuild(ship).modules.map((x) => x.engineering?.bought)).toEqual([true, undefined, undefined, undefined]);
    const out = loadoutEvent(ship)!.Modules as { Engineering?: { EngineerID?: number } }[];
    expect(out.map((x) => x.Engineering?.EngineerID)).toEqual([399999, undefined, undefined, undefined]);
  });

  it("closes the module's panel", async () => {
    const ship = engShip(7, modules());
    let picked: string | null = "FrameShiftDrive";
    m.render(view(ship, "ship", picked, (s) => (picked = s)));
    expect(m.host.querySelector(".eng-detail")).not.toBeNull();
    await click(m.host.querySelector<HTMLButtonElement>(".eng-detail__close")!);
    expect(picked).toBeNull();
  });
});

describe("Compare with an EDSY build saves a build only for its own ship type", () => {
  let m: ReturnType<typeof mount>;
  beforeEach(() => {
    localStorage.clear();
    resetShipBuildCache();
    m = mount();
  });
  afterEach(() => m.unmount());

  const slef = (ship: string) =>
    JSON.stringify([
      {
        header: { appName: "EDSY", appVersion: 425002 },
        data: { event: "Loadout", Ship: ship, ShipName: "Roamer", Modules: [{ Slot: "FrameShiftDrive", Item: FSD, On: true, Priority: 0, Engineering: { BlueprintName: "FSD_LongRange", Level: 5, Quality: 1 } }] },
      },
    ]);
  const wait = () => new Promise((r) => setTimeout(r, 30));

  it("saves a Mandalay build for a Mandalay on Save only, refuses an Anaconda build", async () => {
    const ship = engShip(7, modules());
    const saveBtn = () => [...m.host.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.startsWith("Save as target for"))!;
    localStorage.setItem(LEGACY_KEY, slef("Anaconda"));
    m.render(<PlanFromEdsy data={data} ship={ship} canSave onAddMany={() => {}} onShowList={() => {}} />);
    await wait();
    m.render(<PlanFromEdsy data={data} ship={ship} canSave onAddMany={() => {}} onShowList={() => {}} />);
    expect(m.host.textContent).toContain("Not for this ship: Ze Zoom is a Mandalay, the build a Anaconda");
    expect(saveBtn().disabled).toBe(true);
    expect(shipBuild(7)).toBeNull();
    m.unmount();
    m = mount();
    localStorage.setItem(LEGACY_KEY, slef("Mandalay"));
    m.render(<PlanFromEdsy data={data} ship={ship} canSave onAddMany={() => {}} onShowList={() => {}} />);
    await wait();
    m.render(<PlanFromEdsy data={data} ship={ship} canSave onAddMany={() => {}} onShowList={() => {}} />);
    // Read, not saved until Save.
    expect(shipBuild(7)).toBeNull();
    expect(saveBtn().textContent).toBe("Save as target for Ze Zoom");
    await click(saveBtn());
    expect(shipBuild(7)?.build.ship).toBe("mandalay");
    expect(m.host.textContent).toContain("✓ Target for Ze Zoom");
    // Saved as a target, it is in the library too.
    expect(m.host.textContent).toContain("✓ Saved as “Mandalay (Roamer) - EDSY”");
  });
});
