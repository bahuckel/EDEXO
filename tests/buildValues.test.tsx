// @vitest-environment jsdom
/**
 * Values an export leaves out (buildValues.ts). Coriolis lists what the blueprint changes, not what the experimental
 * alone does (Stripped Down's mass on thrusters and distributors), and nothing at all for some modules: the same build
 * from EDSY and from Coriolis differed by the stock module's mass.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { engineeredModifiers } from "@shared/engineeringMath";
import type { ShipStatsData } from "@shared/shipStats";
import { withValues } from "../src/client/engineering/buildValues";
import { CompareShips } from "../src/client/engineering/CompareShips";
import { compareCombat } from "../src/client/engineering/compareBuilds";
import { parseBuilds, planKey, type PlanBuild, type PlanModule } from "../src/client/engineering/planImport";
import { buildAsShip, resetShipBuildCache, saveBuild, savedBuilds } from "../src/client/engineering/shipBuilds";
import { engData, mount, stubFetch } from "./helpers/engFixture";

const data = engData();
const stats = JSON.parse(readFileSync("data/engineering/shipstats.json", "utf8")) as ShipStatsData;

/** A made-up Mandalay; `lacks`: the values Coriolis does not list. */
const MODULES: { slot: string; item: string; bp?: string; fx?: string; lacks?: string[] }[] = [
  { slot: "MainEngines", item: "int_engine_size5_class5", bp: "Engine_Dirty", fx: "special_engine_lightweight", lacks: ["Mass"] },
  { slot: "PowerDistributor", item: "int_powerdistributor_size5_class5", bp: "PowerDistributor_PriorityEngines", fx: "special_powerdistributor_lightweight", lacks: ["Mass"] },
  { slot: "PowerPlant", item: "int_powerplant_size5_class5", bp: "PowerPlant_Armoured", fx: "special_powerplant_lightweight", lacks: [] },
  { slot: "FrameShiftDrive", item: "int_hyperdrive_size5_class5" },
  { slot: "Slot09_Size1", item: "int_detailedsurfacescanner_tiny", bp: "Sensor_Expanded", lacks: ["DSS_PatchRadius"] },
];

function slef(app: "EDSY" | "Coriolis"): string {
  const Modules = MODULES.map(({ slot, item, bp, fx, lacks }) => {
    const engineering = { blueprint: bp ?? "", level: 3, quality: 1, effect: fx ?? null };
    const values = bp ? engineeredModifiers(stats, data, item, engineering).filter((x) => app === "EDSY" || !lacks!.includes(x.label)) : [];
    const Modifiers = values.map((x) => ({ Label: x.label, Value: x.value, OriginalValue: x.original }));
    return { Slot: slot, Item: item, On: true, Priority: 0, ...(bp ? { Engineering: { BlueprintName: bp, Level: 3, Quality: 1, ...(fx ? { ExperimentalEffect: fx } : {}), ...(Modifiers.length ? { Modifiers } : {}) } } : {}) };
  });
  return JSON.stringify([{ header: { appName: app }, data: { Ship: "mandalay", ShipName: `Made up, ${app}`, Modules } }]);
}
const read = async (app: "EDSY" | "Coriolis"): Promise<PlanBuild> => (await parseBuilds(slef(app))).builds[0]!;
const values = (m: PlanModule) => Object.fromEntries(m.engineering!.modifiers.map((x) => [x.label, x.value]));

describe("a build's missing values", () => {
  it("are really missing in this test, and worked out", async () => {
    const [c, e] = [await read("Coriolis"), await read("EDSY")];
    expect(values(e.modules[0]!).Mass).toBeCloseTo(18);
    expect(values(c.modules[0]!)).not.toHaveProperty("Mass");
    expect(c.modules[4]!.engineering!.modifiers).toEqual([]);
    const whole = withValues(data, stats, c.modules, false);
    for (const [i, m] of e.modules.entries()) if (m.engineering) expect(values(whole[i]!)).toEqual(values(m));
    // The same jump range, mass and speed then, which they were not.
    const totals = (b: PlanBuild) => compareCombat(stats, b, null).map((r) => [r.key, r.build]);
    expect(totals(c)).not.toEqual(totals(e));
    expect(totals({ ...c, modules: whole })).toEqual(totals(e));
  });

  it("keeps what the export says, and a module with nothing missing as it is", async () => {
    const c = await read("Coriolis");
    const own = { ...c.modules[0]!, engineering: { ...c.modules[0]!.engineering!, modifiers: c.modules[0]!.engineering!.modifiers.map((x) => ({ ...x, value: 1 })) } };
    const [first] = withValues(data, stats, [own], false);
    expect(new Set(Object.entries(values(first!)).filter(([k]) => k !== "Mass").map(([, v]) => v))).toEqual(new Set([1]));
    expect(withValues(data, stats, c.modules, false)[2]).toBe(c.modules[2]);
    expect(withValues(data, stats, c.modules, false)[3]).toBe(c.modules[3]);
  });

  it("leaves the game's own Loadout alone, but for a module without any", async () => {
    const c = await read("Coriolis");
    const same = withValues(data, stats, c.modules, true);
    expect(same[0]).toBe(c.modules[0]);
    expect(values(same[4]!)).toHaveProperty("DSS_PatchRadius");
    expect(withValues(data, null, c.modules, false)).toEqual(c.modules); // the base values not there yet
  });
});

describe("the same build from both sites, side by side", () => {
  let m: ReturnType<typeof mount>;
  beforeEach(() => {
    localStorage.clear();
    resetShipBuildCache();
    stubFetch((url) => (url.includes("/api/engineering/shipstats") ? { body: stats } : { status: 404, body: {} }));
    m = mount();
  });
  afterEach(() => m.unmount());

  it.each([
    ["Coriolis", "EDSY"],
    ["EDSY", "Coriolis"],
  ] as const)("%s beside %s: every slot the same", async (left, right) => {
    const ids = new Map<string, string>();
    for (const app of [left, right]) {
      const build = await read(app);
      ids.set(app, saveBuild({ build, source: app, text: slef(app), pick: 0, planKey: planKey(build) }));
    }
    const saved = savedBuilds().find((b) => b.id === ids.get(left))!;
    m.render(<CompareShips data={data} stored={() => null} ships={[]} left={buildAsShip(saved)} leftSaved={saved} />);
    await new Promise((r) => setTimeout(r, 30));
    expect(m.host.textContent).toContain("All 5 slots the same.");
    expect(m.host.textContent).not.toContain("values differ");
  });
});
