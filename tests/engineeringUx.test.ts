/**
 * The Engineering tab as the 2026-12-13 review laid it out (E2, E5, E9; §3.4): each fitted module's state in words, the
 * ship line's "what is left" items, the engineer to fly to, and the words in the ship picture's marks.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { newEngineering, type EngModule } from "@shared/engineeringState";
import { blueprintRolls, moduleState, nextEngineer, pickEngineer, stateText, type EngData, type EngReply, type EngineerOffer } from "../src/client/engineering/engData";
import { leftItem } from "../src/client/engineering/ModulesView";
import { markShort } from "../src/client/engineering/EngShipOutline";

const data = JSON.parse(readFileSync("data/engineering/engineering.json", "utf8")) as EngData;
const reply = (mats: Record<string, number> = {}): EngReply => ({ rev: 1, position: null, state: newEngineering(), materials: { raw: mats, mats, at: null } });
const FSD = "int_hyperdrive_size5_class5";
const mod = (eng: Partial<NonNullable<EngModule["engineering"]>> | null, item = FSD): EngModule => ({
  slot: "FrameShiftDrive",
  item,
  on: true,
  priority: 0,
  health: 1,
  value: null,
  engineering: eng
    ? { engineer: "Felicity Farseer", engineerId: 300100, blueprintId: null, blueprint: "FSD_LongRange", level: 3, quality: 1, effect: null, effectName: null, modifiers: [], ...eng }
    : null,
});

describe("a fitted module's state in words", () => {
  it("names modules that take no engineering, are not engineered, bought engineered or at the top", () => {
    expect(stateText(moduleState(data, reply(), mod(null, "int_dockingcomputer_standard")))).toBe("cannot be engineered");
    expect(stateText(moduleState(data, reply(), mod(null)))).toBe("not engineered");
    expect(stateText(moduleState(data, reply(), mod({ engineer: null, engineerId: 399999 })))).toBe("pre-engineered");
    expect(stateText(moduleState(data, reply(), mod({ level: 5, quality: 1 })))).toBe("top grade");
  });

  it("says whether the next step can be done now, waits on an engineer, or is short", () => {
    const short = moduleState(data, reply(), mod({ level: 3, quality: 1 }));
    expect(short.kind).toBe("short");
    expect(stateText(short)).toMatch(/^G4: short \d+ materials?$/);
    const all = Object.fromEntries(Object.keys(data.materials).map((k) => [k, 300]));
    // Materials in hand, nobody unlocked: not "ready".
    expect(stateText(moduleState(data, reply(all), mod({ level: 3, quality: 1 })))).toBe("G4: materials in hand, no engineer for it yet");
    const withFarseer = reply(all);
    withFarseer.state.engineers["300100"] = { id: 300100, name: "Felicity Farseer", progress: "Unlocked", rank: 5 } as never;
    expect(stateText(moduleState(data, withFarseer, mod({ level: 3, quality: 1 })))).toBe("G4: ready (Felicity Farseer)");
    // A grade not done comes first: the rest of it.
    expect(stateText(moduleState(data, withFarseer, mod({ level: 5, quality: 0.4 })))).toBe("rest of G5: ready (Felicity Farseer)");
  });

  it("puts what is left on the list from where the module is to its blueprint's top", () => {
    const st = moduleState(data, reply(), mod({ level: 3, quality: 0.6 }));
    expect(leftItem(data, mod({ level: 3, quality: 0.6 }), st)).toMatchObject({ kind: "blueprint", ref: "FSD_LongRange", from: 3, to: 5, quality: 0.6 });
    expect(leftItem(data, mod({ level: 5, quality: 1 }), moduleState(data, reply(), mod({ level: 5, quality: 1 })))).toBeNull();
  });
});

describe("one engineer for the rolls and the ★ (Fable review 2026-12-15 G2)", () => {
  // Farseer rank 5 and far, Martuuk rank 3 and near; both roll Increased Range to G5. The FSD is at G2.
  const placed = (): EngData => {
    const d = JSON.parse(JSON.stringify(data)) as EngData;
    d.engineers["Felicity Farseer"]!.coords = { x: 1000, y: 0, z: 0 };
    d.engineers["Elvira Martuuk"]!.coords = { x: 10, y: 0, z: 0 };
    return d;
  };
  const withBoth = (d: EngData, mats: Record<string, number>) => {
    const r = reply(mats);
    r.position = { x: 0, y: 0, z: 0 };
    r.state.engineers["300100"] = { id: 300100, name: "Felicity Farseer", progress: "Unlocked", rank: 5, rankProgress: 0 };
    const m = d.engineers["Elvira Martuuk"]!.id;
    r.state.engineers[String(m)] = { id: m, name: "Elvira Martuuk", progress: "Unlocked", rank: 3, rankProgress: 0 };
    return r;
  };

  it("counts the rolls at the rank of the nearest, the one the ★ and the row name", () => {
    const d = placed();
    const [mt] = Object.entries(d.moduleTypes).find(([, x]) => x.engineers.FSD_LongRange)!;
    const plan = blueprintRolls(d, withBoth(d, {}), mt, "FSD_LongRange", 2, 3);
    expect(plan.engineer?.name).toBe("Elvira Martuuk");
    // G3 at rank 3 takes 5 rolls (at Farseer's rank 5 it would be 3).
    expect(plan.rolls).toEqual([{ grade: 3, rolls: 5, known: true, engineer: "Elvira Martuuk" }]);
  });

  it("says ready only when the materials cover the rolls at that engineer", () => {
    const d = placed();
    const g3 = d.blueprints.FSD_LongRange!.grades[2]!.mats;
    const times = (n: number) => Object.fromEntries(Object.entries(g3).map(([k, v]) => [k, v * n]));
    // Enough for 3 rolls (Farseer's count), not the 5 Martuuk takes: short, not "ready (Elvira Martuuk)".
    expect(moduleState(d, withBoth(d, times(3)), mod({ level: 2, quality: 1 })).kind).toBe("short");
    expect(stateText(moduleState(d, withBoth(d, times(5)), mod({ level: 2, quality: 1 })))).toBe("G3: ready (Elvira Martuuk)");
  });
});

describe("the engineer to fly to", () => {
  const o = (name: string, progress: string | null, maxGrade: number, distance: number | null, rank: number | null = 5): EngineerOffer => ({ name, progress, maxGrade, distance, rank, system: "S", base: "B" });
  const offers = [o("Far", "Unlocked", 5, 900), o("Near", "Unlocked", 5, 20), o("Low", "Unlocked", 3, 5), o("Locked", "Invited", 5, 1, null), o("Rank1", "Unlocked", 5, 2, 1)];
  it("is the nearest one unlocked who rolls the grade at the commander's rank", () => {
    expect(pickEngineer(offers, 5)?.name).toBe("Near");
    expect(pickEngineer(offers, 3)?.name).toBe("Low");
    expect(pickEngineer(offers, 1)?.name).toBe("Rank1");
    expect(pickEngineer([o("Locked", "Invited", 5, 1)], 5)).toBeNull();
  });
  it("is otherwise the one closest to unlocking, for the list", () => {
    expect(nextEngineer([o("Known", "Known", 5, 1), o("Inv", "Invited", 5, 50)], 5)?.name).toBe("Inv");
  });
});

describe("the ship picture's marks", () => {
  it("say which core module, weapon size or optional slot size they are", () => {
    expect(markShort("FrameShiftDrive", "core")).toBe("FSD");
    expect(markShort("PowerPlant", "core")).toBe("PP");
    expect(markShort("MediumHardpoint2", "hardpoint")).toBe("M");
    expect(markShort("Slot03_Size6", "optional")).toBe("6");
    expect(markShort("TinyHardpoint1", "utility")).toBe("");
  });
});
