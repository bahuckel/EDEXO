// @vitest-environment jsdom
/**
 * "N ready now" with materials two modules share (Fable review 2026-12-15, by the reader; owner 2026-12-15:
 * "engineering included for 1.4.7"): four shield boosters needing the same materials, enough for one, read "4 ready".
 * A module counts as ready only when its next step's materials are still held after the ready ones above it in the
 * list took theirs; the line on top, the "Ready now" filter and every row read the same states (engData shipStates).
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EngModule } from "@shared/engineeringState";
import { shipStates, stateText, type EngData, type EngReply } from "../src/client/engineering/engData";
import { ModulesView } from "../src/client/engineering/ModulesView";
import { click, engData, engModule, engReply, engShip, mount, unlock } from "./helpers/engFixture";

const data = engData();
const BOOSTER = "hpt_shieldbooster_size0_class5";
// Heavy Duty G4 at Didi Vatermann's rank 5 takes 4 rolls: 4 each of these.
const G4 = data.blueprints.ShieldBooster_HeavyDuty!.grades[3]!.mats;
const times = (n: number) => Object.fromEntries(Object.entries(G4).map(([k, v]) => [k, v * 4 * n]));

const booster = (i: number): EngModule => engModule({ engineer: "Didi Vatermann", blueprint: "ShieldBooster_HeavyDuty", level: 3, quality: 1 }, `TinyHardpoint${i}`, BOOSTER);
const boosters = () => [1, 2, 3, 4].map(booster);

function withDidi(mats: Record<string, number>, d: EngData = data): EngReply {
  const r = engReply(mats);
  unlock(d, r, "Didi Vatermann", 5);
  return r;
}

describe("ready now, materials shared (engData shipStates)", () => {
  it("counts four boosters with materials for one as one ready, the rest short after the ones above", () => {
    const st = shipStates(data, withDidi(times(1)), boosters());
    const kinds = [1, 2, 3, 4].map((i) => st.get(`TinyHardpoint${i}`)!.kind);
    expect(kinds).toEqual(["ready", "short", "short", "short"]);
    expect(stateText(st.get("TinyHardpoint1")!)).toBe("G4: ready (Didi Vatermann)");
    expect(stateText(st.get("TinyHardpoint2")!)).toBe("G4: short 3 materials after the ones above");
    // Each alone is covered: the old count, module by module, said ready for all four.
    expect(boosters().map((m) => shipStates(data, withDidi(times(1)), [m]).get(m.slot)!.kind)).toEqual(["ready", "ready", "ready", "ready"]);
  });

  it("counts two ready with materials for two, and all four with plenty", () => {
    const two = shipStates(data, withDidi(times(2)), boosters());
    expect([...two.values()].filter((s) => s.kind === "ready")).toHaveLength(2);
    const plenty = shipStates(data, withDidi(times(10)), boosters());
    expect([...plenty.values()].every((s) => s.kind === "ready")).toBe(true);
    // A material short for every one alone is plain short, not "after the ones above".
    const none = shipStates(data, withDidi({}), boosters());
    expect([...none.values()].map((s) => stateText(s))).toEqual(Array(4).fill("G4: short 3 materials"));
  });

  it("takes the modules in the list's order: core before utility, whatever the Loadout's order", () => {
    // Made-up data: the FSD's G4 and the booster's G4 take the same material, 4 rolls each.
    const d = engData();
    d.blueprints.FSD_LongRange!.grades[3]!.mats = { manganese: 1 };
    d.blueprints.ShieldBooster_HeavyDuty!.grades[3]!.mats = { manganese: 1 };
    const r = withDidi({ manganese: 4 }, d);
    unlock(d, r, "Felicity Farseer", 5);
    const fsd = engModule({ level: 3, quality: 1 });
    // The booster comes first in the Loadout; the list shows the FSD (core) first, so the FSD gets the manganese.
    const st = shipStates(d, r, [booster(1), fsd]);
    expect(st.get("FrameShiftDrive")!.kind).toBe("ready");
    expect(stateText(st.get("TinyHardpoint1")!)).toBe("G4: short 1 material after the ones above");
    // The same answer every time, and with the Loadout the other way round.
    expect(stateText(shipStates(d, r, [fsd, booster(1)]).get("TinyHardpoint1")!)).toBe("G4: short 1 material after the ones above");
  });

  it("lets a module that waits on an engineer take nothing", () => {
    // Nobody unlocked rolls the FSD's G4 here: it is "locked", and the booster below it is ready.
    const d = engData();
    d.blueprints.FSD_LongRange!.grades[3]!.mats = { manganese: 1 };
    d.blueprints.ShieldBooster_HeavyDuty!.grades[3]!.mats = { manganese: 1 };
    const st = shipStates(d, withDidi({ manganese: 5 }, d), [engModule({ level: 3, quality: 1 }), booster(1)]);
    expect(st.get("FrameShiftDrive")!.kind).toBe("locked");
    expect(st.get("TinyHardpoint1")!.kind).toBe("ready");
  });
});

describe("ready now on screen: the line on top, the filter and the rows agree", () => {
  let view: ReturnType<typeof mount>;
  beforeEach(() => {
    view = mount();
  });
  afterEach(() => view.unmount());

  it("reads 1 ready for four boosters with materials for one", async () => {
    const ship = engShip(7, boosters());
    view.render(
      <ModulesView
        data={data}
        reply={withDidi(times(1))}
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
        picked={null}
        onPicked={() => {}}
      />,
    );
    expect(view.host.querySelector(".eng-shiphead__sum")?.textContent).toBe("4 of 4 engineered · 4 below top grade · 1 ready now");
    const chip = [...view.host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Ready now"));
    expect(chip?.textContent).toBe("Ready now (1)");
    const states = () => [...view.host.querySelectorAll(".eng-modrow__state")].map((s) => s.textContent);
    expect(states()).toEqual(["G4: ready (Didi Vatermann)", ...Array(3).fill("G4: short 3 materials after the ones above")]);
    // The shared rows say why on hover.
    expect(view.host.querySelectorAll(".eng-modrow__state")[1]!.getAttribute("title")).toMatch(/Held for this one alone/);
    expect(view.host.querySelectorAll(".eng-modrow__state")[0]!.getAttribute("title")).toBeNull();
    await click(chip);
    expect(states()).toEqual(["G4: ready (Didi Vatermann)"]);
  });

  it("lets a row's state wrap (kept on one line it ran over the blueprint at 420 px; measured headless)", () => {
    const rule = /\.eng-modrow__state \{([^}]*)\}/.exec(readFileSync("src/client/styles/engineering.css", "utf8"))?.[1] ?? "";
    expect(rule).toContain("text-align: right");
    expect(rule).not.toMatch(/white-space:\s*nowrap/);
  });
});
