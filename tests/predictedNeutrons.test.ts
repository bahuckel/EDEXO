/**
 * Predicted neutron stars in the route plotter (owner, 2026-11-29: "Route plotter should include predicted neutron
 * stars, but have a separate option for it and the % of how sure EDEXO is that its a neutron star, if plotted to it
 * and logs show its not a neutron, it should notify in HUD and recalculate the jumps automatically";
 * plan-29112026-predicted-neutrons). The facts table's format, a real wide-window boxel's predictions, the
 * planner's index and its chance-weighted hops, and the flown route's check against the game's star class.
 */
import { mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BoxelFacts,
  boxelNeutrons,
  clearPredictedCache,
  PREDICTED_FROM,
  predictNeutronsAlong,
  withPredicted,
  type BoxelFact,
} from "../src/server/predictedNeutrons.js";
import { planNeutronRoute } from "../src/server/neutronRoute.js";
import type { NeutronStar } from "../src/server/neutronIndex.js";
import { createNeutronLive, parseLiveHops, parseLivePlan, type LiveHop } from "../src/server/neutronLive.js";
import { onPredictedStarLine, flagPredictedStop, notNeutronWhy, predictedVerdict } from "../src/server/neutronPredictedCheck.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";
import { SECTOR_ORIGIN } from "../src/shared/sectorName.js";
import { countsWith } from "../src/server/neutronDensity.js";
import type { ArrivalStarScan } from "../src/shared/stellarClass.js";

const root = path.join(__dirname, "..");
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  clearPredictedCache();
});

/** The facts table's format, written the way docs/perf/ggg-study-23112026/forge_bxf_build.py writes it. */
function encodeFacts(cells: { cell: [number, number, number]; d: [number, number, [number, number][], number[]][]; e?: [number, number, [number, number][], number[]][] }[]): Buffer {
  const varint = (n: number, out: number[]) => {
    do {
      const b = n % 128;
      n = Math.floor(n / 128);
      out.push(n ? b | 0x80 : b);
    } while (n);
  };
  const blocks: Buffer[] = [];
  const table: Buffer[] = [];
  let off = 0;
  for (const c of cells) {
    const out: number[] = [];
    let count = 0;
    for (const recs of [c.d, c.e ?? []]) {
      varint(recs.length, out);
      let prev = 0;
      for (const [place, top, readings, skip] of [...recs].sort((a, b) => a[0] - b[0])) {
        varint(place - prev, out);
        prev = place;
        varint(top, out);
        out.push(readings.length);
        for (const [n, age] of readings) {
          varint(n, out);
          varint(age, out);
        }
        varint(skip.length, out);
        let last = 0;
        for (const n of skip) {
          varint(n - last, out);
          last = n;
        }
        count++;
      }
    }
    const blk = Buffer.from(out);
    const row = Buffer.alloc(18);
    row.writeUInt16LE(c.cell[0], 0);
    row.writeUInt16LE(c.cell[1], 2);
    row.writeUInt16LE(c.cell[2], 4);
    row.writeUInt32LE(off, 6);
    row.writeUInt32LE(blk.length, 10);
    row.writeUInt32LE(count, 14);
    table.push(row);
    blocks.push(blk);
    off += blk.length;
  }
  const meta = Buffer.from(JSON.stringify({ test: true }));
  const head = Buffer.alloc(16);
  head.write("EDEXOBXF", 0, "latin1");
  head.writeUInt32LE(1, 8);
  head.writeUInt32LE(meta.length, 12);
  const n = Buffer.alloc(4);
  n.writeUInt32LE(cells.length, 0);
  return Buffer.concat([head, meta, n, ...table, ...blocks]);
}

/** A boxel's place in its sector cell, and the cell, from its system 0 address. */
function placeOf(base: bigint) {
  const f = boxelFrame(base)!;
  const side = f.code === "d" ? 16 : 8;
  const g = f.origin.map((o, i) => Math.round((o - [SECTOR_ORIGIN.x, SECTOR_ORIGIN.y, SECTOR_ORIGIN.z][i]!) / f.cubeLy));
  const cell = g.map((v) => Math.floor(v / side)) as [number, number, number];
  const [lx, ly, lz] = g.map((v) => v % side) as [number, number, number];
  return { cell, place: lz + side * (ly + side * lx) };
}

// The real wide-window boxel of tests/fixtures/stellar-class-golden.json (y -1,025 ly, base 8,830 My: old).
interface AgedStar { address: string; n: number; after: number; path: string; age: number; real: ArrivalStarScan; realStage: string }
const golden = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "stellar-class-golden.json"), "utf8")) as {
  aged: { boxels: { kind: string; baseAge: number; readings: { upper: number; roll: number }[]; systems: AgedStar[] }[] };
};
const wide = golden.aged.boxels.find((b) => b.kind === "wide")!;
const wideFrame = boxelFrame(BigInt(wide.systems[0]!.address))!;
const wideTop = Math.max(...wide.systems.map((s) => s.n));
const wideReadings = wide.systems.filter((s) => s.path === "a").slice(0, 3).map((s) => ({ n: s.n, age: s.age }));

describe("the boxel facts table", () => {
  it("gives each boxel its address, highest number, EDDN ages and skipped numbers, by sector cell", () => {
    const { cell, place } = placeOf(wideFrame.base);
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-bxf-"));
    dirs.push(dir);
    const file = path.join(dir, "facts.bin");
    writeFileSync(file, encodeFacts([{ cell, d: [[place, wideTop, wideReadings.map((r) => [r.n, r.age]), [3, 7, 40]]] }]));
    const facts = new BoxelFacts(openSync(file, "r"));
    const got = facts.cell(...cell);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ code: "d", base: wideFrame.base, top: wideTop, readings: wideReadings });
    expect([...got[0]!.skip]).toEqual([3, 7, 40]);
    expect(facts.cell(cell[0] + 1, cell[1], cell[2])).toEqual([]);
    facts.close();
    writeFileSync(file, Buffer.from("EDEXONEU00000000"));
    expect(() => new BoxelFacts(openSync(file, "r"))).toThrow(/not a boxel facts file/);
  });
});

describe("one boxel's scanned ages", () => {
  it("are the ones its sector cell lists, whichever boxel is asked, and none for a boxel not in it", () => {
    const { cell, place } = placeOf(wideFrame.base);
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-bxf-"));
    dirs.push(dir);
    const file = path.join(dir, "facts.bin");
    type Row = [number, number, [number, number][], number[]];
    const before: Row[] = [[0, 300, [], [1, 130, 131]], [place - 1, 301, [[201, 642]], []]];
    const after: Row[] = [[place + 2, 302, [[202, 644], [5, 12]], [9]]];
    const e: Row[] = [[0, 9, [[4, 82]], []], [511, 40, [[2, 6], [30, 100]], [2]]];
    const mine: Row = [place, wideTop, wideReadings.map((r) => [r.n, r.age]), [3, 7, 400]];
    writeFileSync(file, encodeFacts([{ cell, d: [...before, mine, ...after], e }]));
    const facts = new BoxelFacts(openSync(file, "r"));
    const listed = facts.cell(...cell);
    expect(listed).toHaveLength(6);
    for (const f of listed) expect(facts.readingsOf(f.base)).toEqual(f.readings);
    expect(facts.readingsOf(wideFrame.base)).toEqual(wideReadings);
    // The boxel next to it, the same place in the next sector, and a mass code the table does not hold.
    expect(facts.readingsOf(wideFrame.base + (1n << 3n))).toEqual([]);
    expect(facts.readingsOf(wideFrame.base + (1n << 7n))).toEqual([]);
    expect(facts.readingsOf((wideFrame.base & ~7n) | 2n)).toEqual([]);
    facts.close();
  });
});

describe("a real wide-window boxel's predicted neutron stars", () => {
  const fact = (o: Partial<BoxelFact> = {}): BoxelFact => ({ code: "d", base: wideFrame.base, top: wideTop, readings: [], skip: new Set(), ...o });
  const numberOf = (address: bigint) => Number((address - wideFrame.base) >> wideFrame.shift);
  const neutrons = wide.systems.filter((s) => s.realStage === "neutron" && s.path !== "young");

  it("calls the boxel's neutron stars from its EDDN ages, nearly sure, where placement puts them", () => {
    const got = boxelNeutrons(fact({ readings: wideReadings }), { minChance: 0.5 });
    const byN = new Map(got.map((p) => [numberOf(p.address), p]));
    for (const s of neutrons) {
      if (wideReadings.some((r) => r.n === s.n)) continue;
      const p = byN.get(s.n);
      expect(p, `-${s.n}`).toBeDefined();
      expect(p!.chance, `-${s.n}`).toBeGreaterThan(0.9);
    }
    // Every call is a heavy, calm system's (path A or old), and none is a system Spansh shows as something else.
    const real = new Map(wide.systems.map((s) => [s.n, s.realStage]));
    for (const [n] of byN) if (real.has(n)) expect(["neutron"], `-${n}`).toContain(real.get(n));
  });

  it("from the height alone, says what such calls measured, and leaves out the logged and the flagged", () => {
    const got = boxelNeutrons(fact(), { minChance: 0.5 });
    expect(got.length).toBeGreaterThan(0);
    for (const p of got) expect([0.57, 0.63, 0.68, 0.69, 0.72]).toContain(p.chance);
    expect(boxelNeutrons(fact(), { minChance: 0.8 })).toEqual([]);
    const first = numberOf(got[0]!.address);
    expect(boxelNeutrons(fact({ skip: new Set([first]) }), { minChance: 0.5 }).some((p) => numberOf(p.address) === first)).toBe(false);
    expect(boxelNeutrons(fact(), { minChance: 0.5, notNeutron: new Set([String(got[0]!.address)]) }).length).toBe(got.length - 1);
    // A boxel that replaces such stars: none left.
    expect(boxelNeutrons(fact(), { minChance: 0.5, replaced: () => 0.95 })).toEqual([]);
  });

  it("finds them along a leg through the boxel, and only within reach of it", async () => {
    const { cell } = placeOf(wideFrame.base);
    const facts = { cell: (x: number, y: number, z: number) => (x === cell[0] && y === cell[1] && z === cell[2] ? [fact({ readings: wideReadings })] : []) };
    const o = wideFrame.origin;
    const a = { x: o[0] - 300, y: o[1] + 40, z: o[2] + 40 };
    const b = { x: o[0] + 400, y: o[1] + 40, z: o[2] + 40 };
    const along = await predictNeutronsAlong(facts, [a, b], { reachLy: 200, minChance: 0.5 });
    expect(along.length).toBeGreaterThan(0);
    const far = await predictNeutronsAlong(facts, [{ ...a, y: a.y + 2000 }, { ...b, y: b.y + 2000 }], { reachLy: 200, minChance: 0.5 });
    expect(far).toEqual([]);
  });
});

describe("the planner's index of known and predicted neutron stars", () => {
  const known = {
    stars: [{ i: 0, x: 100, y: 0, z: 0, scoopLs: null }] as NeutronStar[],
    within(p: { x: number; y: number; z: number }, r: number) {
      return this.stars.filter((s) => Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) <= r);
    },
    nameOf: (i: number) => `Known ${i}`,
    addressOf: () => 42,
  };
  const predicted = [{ x: 300, y: 0, z: 0, address: wideFrame.base | (5n << wideFrame.shift), chance: 0.9 }];

  it("answers for both, the predicted ones from their own record numbers, with their chance and procedural name", async () => {
    const idx = withPredicted(known, async () => predicted, root);
    expect(idx.predicted).toBe(0);
    await idx.addAlong([{ x: 0, y: 0, z: 0 }, { x: 1000, y: 0, z: 0 }]);
    expect(idx.predicted).toBe(1);
    const near = idx.within({ x: 200, y: 0, z: 0 }, 150);
    expect(near.map((s) => s.i).sort()).toEqual([0, PREDICTED_FROM]);
    expect(near.find((s) => s.i === PREDICTED_FROM)).toMatchObject({ chance: 0.9, scoopLs: null });
    expect(idx.nameOf(0)).toBe("Known 0");
    expect(idx.nameOf(PREDICTED_FROM)).toMatch(/ [A-Z]{2}-[A-Z] d(\d+-)?5$/);
    expect(idx.addressOf(PREDICTED_FROM)).toBe(Number(predicted[0]!.address));
    const seen: number[] = [];
    idx.eachToward({ x: 0, y: 0, z: 0 }, 400, { x: 1000, y: 0, z: 0 }, (n) => seen.push(n.i), () => 0);
    expect(seen.sort()).toEqual([0, PREDICTED_FROM]);
  });

  it("counts the predicted ones in with the known, also without a known one", async () => {
    const counted = { ...known, starCounts: async () => countsWith(null, [...known.stars, { x: 400, y: 0, z: 0 }]) };
    const both = withPredicted(counted, async () => predicted, root);
    await both.addAlong([]);
    expect([...(await both.starCounts()).n]).toEqual([3]);
    expect([...(await counted.starCounts()).n]).toEqual([2]);
    const alone = withPredicted(null, async () => predicted, root);
    await alone.addAlong([]);
    expect([...(await alone.starCounts()).n]).toEqual([1]);
  });

  it("takes in the stars of one way after another: the surest two of a small cell, none twice, no number changed", async () => {
    const at = (x: number, n: bigint, chance: number) => ({ x, y: 1, z: 1, address: wideFrame.base | (n << wideFrame.shift), chance });
    const ways = [
      [at(1, 1n, 0.8), at(2, 2n, 0.95), at(3, 3n, 0.9), at(200, 4n, 0.8)],
      // The same cell again by another way, and a new one.
      [at(1, 1n, 0.8), at(2, 2n, 0.95), at(900, 5n, 0.85)],
    ];
    const asked: unknown[] = [];
    const idx = withPredicted(null, async (points) => (asked.push(points), ways[asked.length - 1]!), root);
    const all = () => idx.within({ x: 500, y: 0, z: 0 }, 2000).map((s) => [s.i - PREDICTED_FROM, s.x, s.chance]).sort((a, b) => a[0]! - b[0]!);
    await idx.addAlong([{ x: 0, y: 0, z: 0 }]);
    const first = all();
    expect(first.map(([, x]) => x).sort()).toEqual([2, 200, 3]);
    await idx.addAlong([{ x: 900, y: 0, z: 0 }]);
    expect(all()).toEqual([...first, [3, 900, 0.85]]);
    expect(idx.addressOf(PREDICTED_FROM + 3)).toBe(Number(ways[1]![2]!.address));
    expect(asked).toEqual([[{ x: 0, y: 0, z: 0 }], [{ x: 900, y: 0, z: 0 }]]);
  });

  it("is asked along the way the known stars gave, not along the straight line", async () => {
    // Known stars round a gap: the way bends 300 ly aside, and the predicted ones are looked for there.
    const bend = [[190, 150], [380, 290], [580, 300], [770, 160]].map(([x, y], i) => ({ i, x: x!, y: y!, z: 0, scoopLs: 10 }));
    const along: { x: number; y: number }[][] = [];
    const index = {
      within: (p: { x: number; y: number; z: number }, r: number) => bend.filter((s) => Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) <= r),
      nameOf: (i: number) => `N${i}`,
      addAlong: async (points: readonly { x: number; y: number; z: number }[]) => void along.push([...points]),
    };
    await planNeutronRoute(index, [{ name: "A", x: 0, y: 0, z: 0 }, { name: "B", x: 960, y: 0, z: 0 }], { rangeLy: 62, jumpsPerTank: 8, jumpsNow: 8 });
    expect(along).toHaveLength(1);
    expect(Math.max(...along[0]!.map((p) => p.y))).toBeGreaterThan(200);
  });

  it("takes a surer star over a likelier miss, and says the chance on the hop", async () => {
    // Two stars the same distance off the way to B, one logged, one predicted at 55 %: the plan takes the logged one.
    const line = (stars: (NeutronStar & { chance?: number })[]) => ({
      within: (p: { x: number; y: number; z: number }, r: number) => stars.filter((s) => Math.hypot(s.x - p.x, s.y - p.y, s.z - p.z) <= r),
      nameOf: (i: number) => `N${i}`,
    });
    const ship = { rangeLy: 50, jumpsPerTank: 100, jumpsNow: 100 };
    const A = { name: "A", x: 0, y: 0, z: 0 };
    const B = { name: "B", x: 600, y: 0, z: 0 };
    const both = line([
      { i: 1, x: 40, y: 10, z: 0, scoopLs: null, chance: 0.55 },
      { i: 2, x: 40, y: -10, z: 0, scoopLs: null },
    ]);
    const r = await planNeutronRoute(both, [A, B], ship);
    expect(r.hops.some((h) => h.name === "N2")).toBe(true);
    expect(r.hops.some((h) => h.name === "N1")).toBe(false);
    // Alone, the predicted one is used, and its hop carries its chance.
    const alone = await planNeutronRoute(line([{ i: 1, x: 40, y: 10, z: 0, scoopLs: null, chance: 0.9 }]), [A, B], ship);
    expect(alone.hops.find((h) => h.name === "N1")).toMatchObject({ kind: "neutron", chance: 0.9, refuel: false });
  });
});

describe("a flown route's predicted stop, checked against the game", () => {
  const hop = (name: string, x: number, o: Partial<LiveHop> = {}): LiveHop => ({
    name, x, y: 0, z: 0, kind: "neutron", jumps: 1, boosted: 1, refuel: false, scoopLs: null, scoopOnWay: false, ...o,
  });
  const ROUTE: LiveHop[] = [
    hop("Sol", 0, { kind: "start", jumps: 0, boosted: 0 }),
    hop("Pred AB-C d1-5", 200, { address: 1001, chance: 0.72 }),
    hop("PSR B", 440, { address: 1002 }),
    hop("Colonia", 900, { kind: "waypoint" }),
  ];
  const PLAN = { targets: [{ name: "Colonia", x: 900, y: 0, z: 0 }], rangeLy: 50, predicted: { minChance: 0.6 } };
  const setup = (filePath: string | null = null) => {
    const live = createNeutronLive({ filePath, deliver: () => undefined });
    live.start(ROUTE, { name: "Sol", pos: { x: 0, y: 0, z: 0 } }, PLAN);
    const replan = vi.fn(async () => undefined);
    const log = vi.fn(() => true);
    return { live, deps: { neutronLive: live, replanner: { replan }, log }, replan, log };
  };

  it("keeps the chance and the option through the route's own checks of what a client sends", () => {
    expect(parseLiveHops(ROUTE)![1]).toMatchObject({ chance: 0.72 });
    expect(parseLiveHops([ROUTE[0], { ...ROUTE[1], chance: 7 }, ROUTE[3]])![1]!.chance).toBeUndefined();
    expect(parseLivePlan(PLAN)).toMatchObject({ predicted: { minChance: 0.6 } });
    expect(parseLivePlan({ ...PLAN, predicted: { minChance: 0.2 } })!.predicted).toBeUndefined();
  });

  it("says on the HUD how sure the next stop is, until the game shows it", () => {
    const { live, deps } = setup();
    const here = { name: "Sol", pos: { x: 0, y: 0, z: 0 } };
    expect(live.view(here)).toMatchObject({ next: "Pred AB-C d1-5", nextChance: 0.72 });
    // Targeted in the galaxy map: a neutron star. Logged as right, no re-plot, the chance no longer shown.
    expect(onPredictedStarLine({ event: "FSDTarget", Name: "Pred AB-C d1-5", SystemAddress: 1001, StarClass: "N" }, deps)).toBe(true);
    expect(deps.log).toHaveBeenCalledWith(expect.objectContaining({ system: "Pred AB-C d1-5", neutron: true, starClass: "N", source: "FSDTarget", chance: 0.72 }));
    expect(deps.replanner.replan).not.toHaveBeenCalled();
    expect(live.view(here)!.nextChance).toBeUndefined();
    // Checked once: the countdown to it says nothing new.
    expect(onPredictedStarLine({ event: "StartJump", JumpType: "Hyperspace", StarSystem: "Pred AB-C d1-5", SystemAddress: 1001, StarClass: "N" }, deps)).toBe(false);
  });

  it("not a neutron star: noted on the HUD until the next jump, logged, left out, and planned again", () => {
    const { live, deps, replan } = setup();
    const here = { name: "Sol", pos: { x: 0, y: 0, z: 0 } };
    expect(onPredictedStarLine({ event: "FSDTarget", Name: "Pred AB-C d1-5", SystemAddress: 1001, StarClass: "K" }, deps)).toBe(true);
    expect(deps.log).toHaveBeenCalledWith(expect.objectContaining({ neutron: false, starClass: "K", address: 1001 }));
    expect(replan).toHaveBeenCalledWith({ why: notNeutronWhy("Pred AB-C d1-5", "K"), again: true });
    expect(live.notNeutron()).toEqual(["1001"]);
    expect(live.view(here)!.notNeutron).toEqual({ name: "Pred AB-C d1-5", starClass: "K" });
    live.onJump({ name: "Elsewhere", pos: { x: 50, y: 0, z: 0 } });
    expect(live.view(here)!.notNeutron).toBeUndefined();
    // A logged neutron stop, a supercruise countdown and a line with no star class say nothing.
    expect(onPredictedStarLine({ event: "FSDTarget", Name: "PSR B", SystemAddress: 1002, StarClass: "K" }, deps)).toBe(false);
    expect(onPredictedStarLine({ event: "StartJump", JumpType: "Supercruise", StarSystem: "X" }, deps)).toBe(false);
    expect(replan).toHaveBeenCalledTimes(1);
    // A re-plot in flight keeps the option.
    expect(live.remaining()).toMatchObject({ predicted: { minChance: 0.6 } });
  });

  it("is flagged wrong from the drawer the same way, and the route's file remembers what was found", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "edexo-nlive-"));
    dirs.push(dir);
    const file = path.join(dir, "edexo-neutron-live.json");
    const { deps, replan } = setup(file);
    expect(flagPredictedStop(1002, deps)).toBe(false);
    expect(flagPredictedStop(1001, deps)).toBe(true);
    expect(deps.log).toHaveBeenCalledWith(expect.objectContaining({ neutron: false, starClass: null, source: "flag" }));
    expect(replan).toHaveBeenCalledWith({ why: notNeutronWhy("Pred AB-C d1-5", null), again: true });
    const again = createNeutronLive({ filePath: file, deliver: () => undefined });
    expect(again.notNeutron()).toEqual(["1001"]);
  });
});

describe("Real neutron ✓ ✗ from the drawer", () => {
  const hop = (name: string, x: number, o: Partial<LiveHop> = {}): LiveHop => ({
    name, x, y: 0, z: 0, kind: "neutron", jumps: 1, boosted: 1, refuel: false, scoopLs: null, scoopOnWay: false, ...o,
  });
  const ROUTE: LiveHop[] = [
    hop("Sol", 0, { kind: "start", jumps: 0, boosted: 0 }),
    hop("Pred AB-C d1-5", 200, { address: 1001, chance: 0.72 }),
    hop("Pred CD-E d2-9", 440, { address: 1003, chance: 0.96 }),
    hop("Colonia", 900, { kind: "waypoint" }),
  ];
  const PLAN = { targets: [{ name: "Colonia", x: 900, y: 0, z: 0 }], rangeLy: 50, predicted: { minChance: 0.8 } };
  const deps = (live: ReturnType<typeof createNeutronLive>) => ({
    neutronLive: live,
    replanner: { replan: vi.fn(async () => undefined) },
    log: vi.fn(() => true),
  });

  it("on the route being flown: ✓ marks the stop checked, ✗ leaves it out and plans again", () => {
    const live = createNeutronLive({ filePath: null, deliver: () => undefined });
    live.start(ROUTE, { name: "Sol", pos: { x: 0, y: 0, z: 0 } }, PLAN);
    const d = deps(live);
    expect(predictedVerdict({ address: 1001, system: "Pred AB-C d1-5", chance: 0.72, neutron: true }, d)).toEqual({ flown: true });
    expect(live.checked()).toEqual(["1001"]);
    expect(live.view({ name: "Sol", pos: { x: 0, y: 0, z: 0 } })!.nextChance).toBeUndefined();
    expect(d.log).toHaveBeenCalledWith(expect.objectContaining({ address: 1001, neutron: true, source: "flag" }));
    expect(predictedVerdict({ address: 1003, system: "Pred CD-E d2-9", chance: 0.96, neutron: false }, d)).toEqual({ flown: true });
    expect(live.notNeutron()).toEqual(["1003"]);
    expect(d.replanner.replan).toHaveBeenCalledWith({ why: notNeutronWhy("Pred CD-E d2-9", null), again: true });
  });

  it("on a plan not flown: logged only, the drawer plans again; and a flown route starts without the ✗ ones", () => {
    const live = createNeutronLive({ filePath: null, deliver: () => undefined });
    const d = deps(live);
    expect(predictedVerdict({ address: 1003, system: "Pred CD-E d2-9", chance: 0.96, neutron: false }, d)).toEqual({ flown: false });
    expect(d.log).toHaveBeenCalledWith({ system: "Pred CD-E d2-9", address: 1003, chance: 0.96, neutron: false, starClass: null, source: "flag" });
    expect(d.replanner.replan).not.toHaveBeenCalled();
    const plan = parseLivePlan({ ...PLAN, exclude: ["1003", "x", 5] })!;
    expect(plan.exclude).toEqual(["1003"]);
    live.start(ROUTE, { name: "Sol", pos: { x: 0, y: 0, z: 0 } }, plan);
    expect(live.notNeutron()).toEqual(["1003"]);
  });
});
