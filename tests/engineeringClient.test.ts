/**
 * The Engineering tab's arithmetic (1.4.7): what is held, how often a recipe is covered, a blueprint's grades added
 * up, the shopping list's totals, broker items matched to the modules a TechnologyBroker line names, and the list
 * the server keeps (cleanList).
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { newEngineering } from "@shared/engineeringState";
import { KNOWN_SHIPS } from "@shared/fsdWear";
import { SHIP_NAMES, SHIP_PADS, shipTypeName } from "@shared/shipNames";
import { blueprintRolls, brokerModules, coverage, heldOf, isPreEngineered, rollsAbout, tradeCost, tradeable, type EngData, type EngReply } from "../src/client/engineering/engData";
import { needOf, tradesFor, type Line } from "../src/client/engineering/ShoppingListView";
import { mergeItems, sameItem, type ListItem } from "../src/client/engineering/useEngineering";
import { cleanList, liveFilesAreAnotherCommanders, readCargoFile, readLockerFile, withLockerFile } from "../src/server/routes/engineeringRoutes";
import { commodityMergeBucket } from "@shared/colonize/commodityKey";

const data = JSON.parse(readFileSync("data/engineering/engineering.json", "utf8")) as EngData;

function reply(raw: Record<string, number>, mats: Record<string, number> = {}): EngReply {
  return { rev: 1, position: null, state: newEngineering(), materials: { raw, mats, at: null } };
}

describe("engineering tab arithmetic", () => {
  it("counts held materials, on-foot items and never commodities", () => {
    const r = reply({ carbon: 12 }, { heatvanes: 3 });
    r.state.locker = { items: { suitschematic: 2 }, components: {}, consumables: {}, data: {} };
    expect(heldOf(r, "carbon")).toBe(12);
    expect(heldOf(r, "heatvanes")).toBe(3);
    expect(heldOf(r, "suitschematic")).toBe(2);
    expect(heldOf(r, "@Gold")).toBe(0);
    expect(heldOf(null, "carbon")).toBe(0);
  });

  it("covers a recipe a whole number of times and lists what is short", () => {
    const r = reply({ carbon: 7, vanadium: 2 });
    expect(coverage(r, { carbon: 3, vanadium: 1 })).toEqual({ times: 2, short: {} });
    expect(coverage(r, { carbon: 1, germanium: 2 })).toEqual({ times: 0, short: { germanium: 2 } });
    // A commodity is never claimed on hand.
    expect(coverage(r, { carbon: 1, "@Gold": 1 }).times).toBe(0);
    expect(coverage(r, {}).times).toBe(0);
  });

  it("adds a blueprint's grades from the one after `from` to `to`", () => {
    const bp = Object.keys(data.blueprints).find((k) => data.blueprints[k]!.grades.length === 5)!;
    const g = data.blueprints[bp]!.grades;
    const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
    // Nobody unlocked: every grade at five rolls.
    const need = (from: number, to: number, key = bp) => blueprintRolls(data, null, "", key, from, to).need;
    expect(sum(need(0, 5))).toBe(5 * g.reduce((a, x) => a + sum(x.mats), 0));
    expect(need(4, 5)).toEqual(Object.fromEntries(Object.entries(g[4]!.mats).map(([k, n]) => [k, 5 * n])));
    expect(need(5, 5)).toEqual({});
    expect(need(0, 5, "no such blueprint")).toEqual({});
  });

  it("estimates rolls only where the engineer's rank reaches the grade", () => {
    expect(rollsAbout(5, 5)).toBe(5);
    expect(rollsAbout(3, 5)).toBe(3);
    expect(rollsAbout(1, 5)).toBe(1);
    expect(rollsAbout(5, 3)).toBeNull();
    expect(rollsAbout(2, null)).toBeNull();
  });

  it("totals every kind of list item", () => {
    const fsd = data.synthesis.find((s) => s.type === "FSD Injection" && s.grade === "Basic")!;
    expect(needOf(data, { kind: "synthesis", ref: "FSD Injection|Basic", qty: 2, label: "" })).toEqual(
      Object.fromEntries(Object.entries(fsd.ingredients).map(([k, n]) => [k, n * 2])),
    );
    const fx = Object.keys(data.effects)[0]!;
    expect(needOf(data, { kind: "effect", ref: fx, qty: 1, label: "" })).toEqual(data.effects[fx]!.mats);
    const broker = data.broker[0]!;
    expect(needOf(data, { kind: "broker", ref: broker.item, qty: 1, label: "" })).toEqual(broker.ingredients);
    const suit = data.onFoot.find((o) => o.kind === "suit" && o.grade === 3)!;
    expect(needOf(data, { kind: "onfoot", ref: `suit|${suit.mod}|3`, qty: 1, label: "" })).toEqual(suit.ingredients);
    const mod = data.onFoot.find((o) => o.grade == null)!;
    expect(needOf(data, { kind: "onfoot", ref: `${mod.kind}|${mod.mod}|mod`, qty: 1, label: "" })).toEqual(mod.ingredients);
    expect(needOf(data, { kind: "nonsense" as "effect", ref: "x", qty: 1, label: "" })).toEqual({});
  });
});

describe("broker items to modules", () => {
  const modulesOf = (item: string) => brokerModules(data, data.broker.find((b) => b.item === item)!);

  it("matches by size and mount, not by name alone", () => {
    const small = modulesOf("Guardian Gauss Cannon (Fixed, Small)");
    expect(small).toEqual(["hpt_guardian_gausscannon_fixed_small"]);
    expect(modulesOf("Guardian Gauss Cannon (Fixed, Medium)")).toEqual(["hpt_guardian_gausscannon_fixed_medium"]);
  });

  it("knows the broker names that differ from the modules' (his journals: the 4E corrosion rack)", () => {
    const racks = modulesOf("Corrosion Resistant Cargo Rack (4E)");
    expect(racks).toContain("int_corrosionproofcargorack_size4_class1");
    expect(racks.every((fd) => data.modules[fd]!.class === 4)).toBe(true);
    expect(modulesOf("Guardian FSD Booster").length).toBeGreaterThan(0);
  });

  it("matches pre-engineered items by the plain module the journal writes (his SCO FSD 5A)", () => {
    expect(modulesOf("Engineered FSD V1")).toEqual(["int_hyperdrive_size5_class5"]);
    expect(modulesOf("Engineered FSD (SCO) V1 (5A)")).toEqual(["int_hyperdrive_overcharge_size5_class5"]);
    expect(data.broker.find((b) => b.item === "Engineered FSD (SCO) V1 (5A)")?.perPurchase).toBe(true);
    expect(modulesOf("Trident (Fighter)")).toEqual([]);
  });
});

describe("the saved shopping list", () => {
  it("keeps known kinds, clamps numbers and drops the rest", () => {
    const out = cleanList([
      { kind: "blueprint", ref: "Increased Range", mtype: "cfsd", from: -2, to: 9, qty: 5000, label: "FSD" },
      { kind: "evil", ref: "x", qty: 1, label: "" },
      { kind: "effect", ref: "", qty: 1, label: "" },
      null,
      "text",
    ]);
    expect(out).toEqual([{ kind: "blueprint", ref: "Increased Range", mtype: "cfsd", from: 0, to: 5, qty: 999, label: "FSD" }]);
    // A half-done grade's progress is kept (0 ≤ q < 1); anything else is dropped.
    const q = cleanList([
      { kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 3, to: 5, quality: 0.4, qty: 1, label: "a" },
      { kind: "blueprint", ref: "FSD_LongRange", mtype: "cfsd", from: 3, to: 5, quality: 1.5, qty: 1, label: "b" },
    ])!;
    expect(q.map((x) => x.quality)).toEqual([0.4, undefined]);
    expect(cleanList("no")).toBeNull();
    expect(cleanList(Array.from({ length: 301 }, () => ({})))).toBeNull();
  });
});

describe("ship names", () => {
  it("names known types and words unknown ones", () => {
    expect(shipTypeName("federation_dropship_mkii")).toBe("Federal Assault Ship");
    expect(shipTypeName("Explorer_NX")).toBe("Caspian Explorer");
    expect(shipTypeName("new_ship_mk2")).toBe("New Ship Mk2");
    expect(shipTypeName(null)).toBe("");
  });

  // A saved Kestrel build read "Smallcombat01 Nx", and the Trader planned large pads for it (owner 2026-12-24).
  it("has the game's name and the pad of every ship the build data knows", () => {
    const { ships } = JSON.parse(readFileSync("data/engineering/shipstats.json", "utf8")) as { ships: Record<string, { name: string }> };
    const types = [...new Set([...Object.keys(ships), ...KNOWN_SHIPS])];
    expect(types.filter((t) => !SHIP_NAMES[t])).toEqual([]);
    expect(types.filter((t) => !SHIP_PADS[t])).toEqual([]);
    expect(["smallcombat01_nx", "mediumtransport01", "mediumsmuggler01", "anacondamkii"].map((t) => `${shipTypeName(t)} ${SHIP_PADS[t]}`)).toEqual([
      "Kestrel Mk II S", "Lynx Highliner M", "Copperhead M", "Anaconda Mk II L",
    ]);
  });
});

describe("material trader rates (his 10 trades, 2026-12-13)", () => {
  const trade = (r: EngReply, line: Line) => tradesFor(data, r, [line], {})[line.sym];

  // paid material, paid count, received material, received count — from his MaterialTrade lines.
  const trades: [string, number, string, number][] = [
    ["encryptionarchives", 72, "dataminedwake", 2],
    ["hyperspacetrajectories", 6, "dataminedwake", 1],
    ["highdensitycomposites", 36, "fedproprietarycomposites", 6],
    ["adaptiveencryptors", 42, "dataminedwake", 7],
    ["decodedemissiondata", 10, "wakesolutions", 5],
    ["biotechconductors", 10, "fedproprietarycomposites", 5],
    ["hybridcapacitors", 5, "gridresistors", 15],
    ["industrialfirmware", 2, "legacyfirmware", 18],
    ["encryptionarchives", 10, "disruptedwakeechoes", 45],
  ];
  it.each(trades)("%s %i -> %s %i", (from, paid, to, got) => {
    expect(tradeCost(data, from, to, got)).toBe(paid);
  });

  it("never trades across kinds or untradeable materials", () => {
    expect(tradeCost(data, "carbon", "gridresistors", 1)).toBeNull();
    const g = Object.keys(data.materials).find((k) => data.materials[k]!.family === 0)!;
    expect(tradeable(data, g)).toBe(false);
    expect(tradeCost(data, g, "dataminedwake", 1)).toBeNull();
    // Obelisk data and the Thargoid "unknown…" materials are untradeable too (a name pattern missed 12 of them).
    expect(tradeable(data, "ancientbiologicaldata")).toBe(false);
    expect(tradeable(data, "unknowncarapace")).toBe(false);
    expect(tradeable(data, "carbon")).toBe(true);
  });

  it("suggests the trade that uses the least of the surplus", () => {
    const r = reply({}, { gridresistors: 0, hybridcapacitors: 30, heatconductionwiring: 300 });
    const line = { sym: "gridresistors", need: 6, have: 0, short: 6, kind: "manufactured" as const, grade: 1 };
    // Hybrid Capacitors (same row, G2): 2 for 6. Another row costs 6x more.
    expect(trade(r, line)).toBe("trade 2 Hybrid Capacitors");
  });

  it("trades across families going down in pairs (Fable review 2026-12-15 G3)", () => {
    // G5 to G1 of another family: two give 27. Short 163 takes 14 (13 gave nothing for the 13th), 162 takes 12.
    expect(tradeCost(data, "adaptiveencryptors", "disruptedwakeechoes", 163)).toBe(14);
    expect(tradeCost(data, "adaptiveencryptors", "disruptedwakeechoes", 162)).toBe(12);
    expect(tradeCost(data, "adaptiveencryptors", "disruptedwakeechoes", 1)).toBe(2);
    // One grade down: two for one, as before; the same family: one at a time, as before.
    expect(tradeCost(data, "decodedemissiondata", "wakesolutions", 3)).toBe(6);
    expect(tradeCost(data, "dataminedwake", "disruptedwakeechoes", 163)).toBe(3);
    // The surplus must cover the real cost: 13 spare cannot buy 163, 14 can.
    const line = { sym: "disruptedwakeechoes", need: 163, have: 0, short: 163, kind: "encoded" as const, grade: 1 };
    expect(trade(reply({}, { adaptiveencryptors: 13 }), line)).toBeUndefined();
    expect(trade(reply({}, { adaptiveencryptors: 14 }), line)).toBe("trade 14 Adaptive Encryptors Capture");
  });

  it("never offers one surplus twice: a trade above uses it for the lines below (Fable review K6)", () => {
    // 19 spare Hybrid Capacitors (G2): Grid Resistors (G1) short 6 take 2, Electrochemical Arrays (G3) short 3 take 18.
    // Each alone fits; both do not.
    const r = reply({}, { gridresistors: 0, electrochemicalarrays: 0, hybridcapacitors: 19 });
    const a = { sym: "gridresistors", need: 6, have: 0, short: 6, kind: "manufactured" as const, grade: 1 };
    const b = { sym: "electrochemicalarrays", need: 3, have: 0, short: 3, kind: "manufactured" as const, grade: 3 };
    expect(trade(r, a)).toBe("trade 2 Hybrid Capacitors");
    expect(trade(r, b)).toBe("trade 18 Hybrid Capacitors");
    expect(tradesFor(data, r, [a, b], {})).toEqual({ gridresistors: "trade 2 Hybrid Capacitors" });
  });
});

describe("the hold, the locker file, pre-engineered modules", () => {
  it("counts commodities from the hold when it is known", () => {
    const r = reply({ carbon: 5 });
    expect(heldOf(r, "@Gold")).toBe(0);
    expect(coverage(r, { "@Gold": 1 }).times).toBe(0);
    r.cargo = { items: { [commodityMergeBucket("gold")]: 3 }, at: null };
    expect(heldOf(r, "@Gold")).toBe(3);
    expect(coverage(r, { "@Gold": 1, carbon: 2 }).times).toBe(2);
  });

  it("reads Cargo.json and ShipLocker.json, newer file only", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-eng-files-"));
    try {
      writeFileSync(
        path.join(dir, "Cargo.json"),
        JSON.stringify({ timestamp: "2026-12-13T01:00:00Z", event: "Cargo", Vessel: "Ship", Count: 5, Inventory: [{ Name: "gold", Count: 3 }, { Name: "painite", Name_Localised: "Painite", Count: 2 }] }),
      );
      writeFileSync(
        path.join(dir, "ShipLocker.json"),
        JSON.stringify({ timestamp: "2026-12-13T02:00:00Z", event: "ShipLocker", Items: [{ Name: "SuitSchematic", Count: 4 }], Components: [], Consumables: [], Data: [] }),
      );
      const cargo = await readCargoFile(dir);
      expect(cargo?.items[commodityMergeBucket("Gold")]).toBe(3);
      expect(cargo?.items[commodityMergeBucket("Painite")]).toBe(2);
      const f = await readLockerFile(dir);
      expect(f?.locker.items).toEqual({ suitschematic: 4 });
      const st = newEngineering();
      st.lockerAt = "2026-12-13T01:30:00Z";
      expect(withLockerFile(st, f).locker?.items).toEqual({ suitschematic: 4 });
      st.lockerAt = "2026-12-13T03:00:00Z";
      expect(withLockerFile(st, f)).toBe(st);
      expect(await readCargoFile(path.join(dir, "nope"))).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("marks modules bought engineered", () => {
    const pre = (item: string, blueprint: string, engineer: string | null, engineerId: number | null) =>
      isPreEngineered(data, { item, engineering: { engineer, engineerId, blueprintId: null, blueprint, level: 5, quality: 1, effect: null, effectName: null, modifiers: [] } });
    const fsd = "int_hyperdrive_size5_class5";
    expect(pre(fsd, "FSD_LongRange", null, 399999)).toBe(true);
    expect(pre(fsd, "FSD_LongRange", "Felicity Farseer", 300100)).toBe(false);
    // An export names no engineer: that alone says nothing, a blueprint no engineer applies does.
    expect(pre(fsd, "FSD_LongRange", null, null)).toBe(false);
    expect(pre("int_cargorack_size5_class1", "CargoRack_IncreasedCapacity", null, null)).toBe(true);
    expect(isPreEngineered(data, { item: fsd, engineering: null })).toBe(false);
  });
});

describe("rolls per grade since Update 18.08", () => {
  const withEngineer = (name: string, rank: number) => {
    const r = reply({});
    const id = data.engineers[name]!.id;
    r.state.engineers[String(id)] = { id, name, progress: "Unlocked", rank, rankProgress: 0 } as never;
    return r;
  };
  it("counts each grade's materials once per roll at the unlocked engineer's rank", () => {
    const [mt, t] = Object.entries(data.moduleTypes).find(([, x]) => x.engineers.FSD_LongRange)!;
    const eng = Object.entries(t.engineers.FSD_LongRange!).find(([, g]) => g === 5)![0];
    const r = withEngineer(eng, 5);
    const plan = blueprintRolls(data, r, mt, "FSD_LongRange", 0, 5);
    expect(plan.rolls.map((x) => x.rolls)).toEqual([1, 2, 3, 4, 5]);
    expect(plan.rolls.every((x) => x.known)).toBe(true);
    const g = data.blueprints.FSD_LongRange!.grades;
    const k = Object.keys(g[4]!.mats)[0]!;
    // G5's materials five times, plus any lower grade that shares the material.
    expect(plan.need[k]).toBeGreaterThanOrEqual(5 * g[4]!.mats[k]!);
  });

  it("counts the rest of a grade half done, and 5 where no unlocked engineer can roll", () => {
    const [mt] = Object.entries(data.moduleTypes).find(([, x]) => x.engineers.FSD_LongRange)!;
    const none = blueprintRolls(data, reply({}), mt, "FSD_LongRange", 2, 3);
    expect(none.rolls).toEqual([{ grade: 3, rolls: 5, known: false, engineer: null }]);
    const half = blueprintRolls(data, reply({}), mt, "FSD_LongRange", 3, 3, 0.4);
    expect(half.rolls).toEqual([{ grade: 3, rolls: 3, known: false, engineer: null }]);
    // The shopping list counts the same rest of the grade when the item carries it.
    const item = { kind: "blueprint" as const, ref: "FSD_LongRange", mtype: mt, from: 3, to: 4, quality: 0.4, qty: 1, label: "x" };
    const g = data.blueprints.FSD_LongRange!.grades;
    const k = Object.keys(g[2]!.mats).find((m) => !(m in g[3]!.mats))!;
    if (k) expect(needOf(data, item, reply({}))[k]).toBe(3 * g[2]!.mats[k]!);
    expect(rollsAbout(3, 5)).toBe(3);
  });

  it("counts a grade a third done as two rolls left, not three (the journal's quality is rounded)", () => {
    const [mt] = Object.entries(data.moduleTypes).find(([, x]) => x.engineers.FSD_LongRange)!;
    // No engineer unlocked: 5 rolls a grade; 0.6 done leaves 2, 0.8 leaves 1, 0.999 still 1.
    expect(blueprintRolls(data, reply({}), mt, "FSD_LongRange", 3, 3, 0.6).rolls[0]!.rolls).toBe(2);
    expect(blueprintRolls(data, reply({}), mt, "FSD_LongRange", 3, 3, 0.8).rolls[0]!.rolls).toBe(1);
    expect(blueprintRolls(data, reply({}), mt, "FSD_LongRange", 3, 3, 0.999).rolls[0]!.rolls).toBe(1);
    expect(blueprintRolls(data, reply({}), mt, "FSD_LongRange", 3, 3, 0.4).rolls[0]!.rolls).toBe(3);
  });

  it("counts two thirds written 0.66 as one roll left at 3 rolls a grade (Fable review R2, 2026-12-15 G8)", () => {
    const [mt, t] = Object.entries(data.moduleTypes).find(([, x]) => x.engineers.FSD_LongRange)!;
    const eng = Object.entries(t.engineers.FSD_LongRange!).find(([, g]) => g === 5)![0];
    // Rank 5 rolls G3 in 3: a third a roll. His journals write two thirds as 0.6657, 0.666 and 0.66.
    const r = withEngineer(eng, 5);
    const left = (q: number) => blueprintRolls(data, r, mt, "FSD_LongRange", 3, 3, q).rolls[0]!.rolls;
    expect(left(0.66)).toBe(1);
    expect(left(0.666)).toBe(1);
    expect(left(0.6657)).toBe(1);
    // A third done: two left; a true 0.65 (1.05 rolls) still two.
    expect(left(0.33)).toBe(2);
    expect(left(0.3329)).toBe(2);
    expect(left(0.65)).toBe(2);
  });

  it("files every Manticore Oppressor grade under the journal's name (Fable review K7)", () => {
    const grades = data.onFoot.filter((o) => o.mod === "Manticore Oppressor").map((o) => o.grade);
    expect(grades.sort()).toEqual([2, 3, 4, 5]);
    expect(JSON.stringify(data.onFoot)).not.toContain("Opressor");
  });

  it("keeps items that start from different grades apart, and a build read again replaces its items (Fable review K4)", () => {
    const bp = (from: number, extra: Partial<ListItem> = {}): ListItem => ({ kind: "blueprint", ref: "ShieldBooster_HeavyDuty", mtype: "usb", from, to: 5, qty: 1, label: "x", ...extra });
    expect(sameItem(bp(3), bp(0))).toBe(false);
    expect(sameItem(bp(3, { quality: 0.4 }), bp(3, { quality: 0.4004 }))).toBe(true);
    const two = mergeItems([], [bp(3), bp(0)]);
    expect(two).toHaveLength(2);
    expect(mergeItems(two, [bp(3)]).find((x) => x.from === 3)!.qty).toBe(2);
    // A plan: its items replace its earlier ones, others stay.
    const planned = mergeItems(two, [bp(3, { plan: "p" }), bp(3, { plan: "p" })], "p");
    expect(planned.filter((x) => x.plan === "p")).toEqual([{ ...bp(3, { plan: "p" }), qty: 2 }]);
    const again = mergeItems(planned, [bp(4, { plan: "p" })], "p");
    expect(again.filter((x) => x.plan === "p").map((x) => [x.from, x.qty])).toEqual([[4, 1]]);
    expect(again.filter((x) => !x.plan)).toHaveLength(2);
    expect(cleanList([bp(3, { plan: "p" })])![0]!.plan).toBe("p");
  });

  it("sends the blueprint notes along (Merc, pre-engineered, Ram Tah)", () => {
    expect(data.moduleTypes.hmtl!.notes?.Weapon_FarReaching?.kind).toBe("merc");
    expect(data.moduleTypes.icr!.notes?.CargoRack_IncreasedCapacity?.kind).toBe("pre");
    expect(data.moduleTypes.ifsdb!.engineers.GuardianModule_Sturdy).toEqual({ "Ram Tah": 1 });
    const missing = Object.entries(data.moduleTypes).flatMap(([mt, x]) => x.blueprints.filter((bp) => !x.engineers[bp] && !x.notes?.[bp]).map((bp) => `${mt} ${bp}`));
    expect(missing).toEqual([]);
  });

  it("has the on-foot upgrades as since 18.08 (no Power Regulators)", () => {
    const m3 = data.onFoot.find((o) => o.mod === "Maverick" && o.grade === 3)!;
    expect(m3.ingredients).toEqual({ suitschematic: 2, healthmonitor: 2, manufacturinginstructions: 2, graphene: 5, carbonfibreplating: 5 });
    expect(m3.credits).toBe(2_250_000);
    expect(data.onFoot.some((o) => o.grade != null && o.ingredients.largecapacitypowerregulator)).toBe(false);
  });
});

describe("the live hold and locker files", () => {
  const me = { fid: "F1", name: "A" };
  const other = { fid: "F2", name: "B" };
  type Ref = typeof me;
  /** `last`: the journals' commanders, the one who played last first. */
  const c = (active: Ref | null, game: Ref | null, last: Ref[] = []) => ({ getCommanders: () => ({ active, game, list: last.map((x) => ({ ...x, files: 1 })), canSwitch: true }) });

  it("are not read while the game plays another commander (review 2026-12-13)", () => {
    expect(liveFilesAreAnotherCommanders(c(me, other, [other, me]))).toBe(true);
    expect(liveFilesAreAnotherCommanders(c(me, me, [me, other]))).toBe(false);
    expect(liveFilesAreAnotherCommanders({})).toBe(false);
    expect(liveFilesAreAnotherCommanders(c(null, other, [other]))).toBe(false);
  });

  it("are not read once the game is closed when another commander played last (Fable review 2026-12-15 G5)", () => {
    // Closed (or at the main menu): the files are still those of whoever played last.
    expect(liveFilesAreAnotherCommanders(c(me, null, [other, me]))).toBe(true);
    expect(liveFilesAreAnotherCommanders(c(me, null, [me, other]))).toBe(false);
    // No journal names anyone: nothing says they are someone else's.
    expect(liveFilesAreAnotherCommanders(c(me, null))).toBe(false);
  });
});
