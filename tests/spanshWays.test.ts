/**
 * How a Spansh route is flown, stop by stop (shared/spanshWays.ts): Spansh's own list of every jump, and the jumps past
 * a stop left out, counted anew.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createNeutronLive, parseLiveHops } from "../src/server/neutronLive.js";
import { parseSpanshResult, spanshRouteHops } from "../src/server/spanshRoute.js";
import type { SpanshRouteDTO, SpanshRouteStopDTO } from "../src/shared/dto/spanshRoute.js";
import { spanshDrive, spanshWays } from "../src/shared/spanshWays.js";

type Result = { job: string; parameters: Record<string, unknown>; result: { system_jumps: Record<string, unknown>[]; every_jump: Record<string, unknown>[] } };
const answer = (): Result => JSON.parse(readFileSync("tests/fixtures/spansh-route/neutron-jumps.json", "utf8")) as Result;
const read = (a: Result) => parseSpanshResult(a.job, a)!;

const stop = (name: string, x: number, o: Partial<SpanshRouteStopDTO> = {}): SpanshRouteStopDTO => ({ name, id64: null, x, y: 0, z: 0, jumps: 1, neutron: false, refuel: false, inject: false, valueCr: 0, bodies: [], ...o });
const route = (stops: SpanshRouteStopDTO[], o: Partial<SpanshRouteDTO> = {}): SpanshRouteDTO => ({ job: "J", kind: "neutron", from: null, to: null, rangeLy: 60, stops, totalJumps: 0, totalValueCr: 0, url: "", ...o });
const short = (r: SpanshRouteDTO, out: number[] = []) => spanshWays(r, (i) => !out.includes(i)).map((w) => w && [w.from, w.jumps, w.boosted]);

describe("Spansh's list of every jump", () => {
  it("gives each stop the stars on the way to it, none of them further than the ship jumps", () => {
    const r = read(answer());
    expect([r.rangeLy, r.boost]).toEqual([70, 6]);
    expect(r.stops.map((s) => [s.name, s.jumps, s.way?.length])).toEqual([
      ["Sol", 0, undefined],
      ["Joseph's Lighthouse", 11, 10],
      ["Col 359 Sector ZL-L d8-16", 1, undefined],
      ["Pru Euq EW-E d11-61", 2, 1],
    ]);
    expect(r.stops[1]!.way![0]).toEqual({ name: "LFT 1277", x: -28.75, y: 40.3125, z: 40.71875, ly: 64.11 });
    // From the star before it, not from the stop.
    expect(r.stops[1]!.way![1]!.ly).toBeCloseTo(65.26, 2);
    expect(Math.max(...r.stops[1]!.way!.map((p) => p.ly))).toBeLessThan(70);
    expect(r.stops[3]!.way).toEqual([{ name: "Pru Euq QF-S b45-3", x: -651.96875, y: 39.25, z: 1200.75, ly: 419.78 }]);
  });

  it("is left out where it does not agree with the stops", () => {
    const wrongCount = answer();
    wrongCount.result.system_jumps[1]!.jumps = 9;
    expect(read(wrongCount).stops.map((s) => s.way?.length)).toEqual([undefined, undefined, undefined, 1]);
    const noStop = answer();
    noStop.result.every_jump = noStop.result.every_jump.filter((e) => e.system !== "Joseph's Lighthouse");
    expect(read(noStop).stops.some((s) => s.way)).toBe(false);
    const elsewhere = answer();
    elsewhere.result.every_jump.shift();
    expect(read(elsewhere).stops.some((s) => s.way)).toBe(false);
    const noPlace = answer();
    delete noPlace.result.every_jump[4]!.x;
    expect(read(noPlace).stops.map((s) => s.way?.length)).toEqual([undefined, undefined, undefined, 1]);
    for (const none of [undefined, null, "x", {}, [null, 3]]) {
      const a = answer();
      (a.result as { every_jump: unknown }).every_jump = none;
      expect(read(a).stops.map((s) => [s.jumps, s.way])).toEqual([[0, undefined], [11, undefined], [1, undefined], [2, undefined]]);
    }
  });

  it("is flown with the route and still there after a restart, not past a stop left out", () => {
    const r = read(answer());
    const hops = spanshRouteHops(r)!;
    expect(hops.map((h) => [h.jumps, h.boosted, h.way?.length, h.rangeLy])).toEqual([
      [0, 0, undefined, 70],
      [11, 0, 10, 70],
      [1, 1, undefined, 70],
      [2, 1, 1, 70],
    ]);
    const live = createNeutronLive({ filePath: null, deliver: () => undefined });
    live.start(hops, { name: null, pos: null }, null, "ship");
    expect(live.hops()?.[1]?.way?.[0]?.name).toBe("LFT 1277");
    expect(parseLiveHops(JSON.parse(JSON.stringify(hops)))!.map((h) => h.way)).toEqual(hops.map((h) => h.way));
    const past = spanshRouteHops(r, new Set([1, 3]))!;
    expect(past.map((h) => [h.name, h.way?.length])).toEqual([["Sol", undefined], ["Joseph's Lighthouse", 10], ["Pru Euq EW-E d11-61", undefined]]);
  });

  it("is read back whole or not at all", () => {
    const hops = spanshRouteHops(read(answer()))!;
    const way = (w: unknown) => parseLiveHops([hops[0], { ...hops[3], way: w }])![1]!.way;
    const good = hops[3]!.way![0]!;
    expect(way([good])).toEqual([good]);
    for (const bad of [[good, good], [], "x", [null], [{ ...good, name: " " }], [{ ...good, x: "1" }], [{ ...good, ly: null }]]) expect(way(bad)).toBeUndefined();
  });
});

describe("a stretch's stars", () => {
  it("are none where they are not as many as its jumps", () => {
    const way = [{ name: "W", x: 50, y: 0, z: 0, ly: 50 }];
    const stars = (jumps: number) => spanshWays(route([stop("A", 0, { jumps: 0 }), stop("B", 100, { jumps, way })]))[1]!.stars;
    expect([stars(1), stars(2), stars(3)]).toEqual([undefined, way, undefined]);
  });
});

describe("a stop left out", () => {
  // Neutron stars 240 ly apart at 60 ly, ×4: every way one supercharged jump.
  const chain = route([stop("A", 0, { jumps: 0, neutron: true }), stop("B", 230, { neutron: true }), stop("C", 460, { neutron: true }), stop("D", 690)]);

  it("the jumps to the next one are counted from the last one flown to, not added up", () => {
    expect(short(chain)).toEqual([null, [0, 1, true], [1, 1, true], [2, 1, true]]);
    // 460 ly from A: one supercharge (235 ly) and four jumps, not "2 jumps".
    expect(short(chain, [1])).toEqual([null, null, [0, 5, true], [2, 1, true]]);
    expect(short(chain, [1, 2])).toEqual([null, null, null, [0, 9, true]]);
    expect(spanshRouteHops(chain, new Set([2, 3]))!.map((h) => [h.name, h.jumps, h.boosted])).toEqual([["A", 0, 0], ["C", 5, 1], ["D", 1, 1]]);
  });

  it("no supercharge from a stop without a neutron star, and fewer jumps where the detour goes", () => {
    const r = route([stop("A", 0, { jumps: 0 }), stop("B", 100, { y: 300, jumps: 6 }), stop("C", 200, { jumps: 6 })], { kind: "exobiology" });
    expect(short(r)).toEqual([null, [0, 6, false], [1, 6, false]]);
    expect(short(r, [1])).toEqual([null, null, [0, 4, false]]);
  });

  it("never more jumps than by way of it, where the range is only what the route's own short jumps say", () => {
    const near = route([stop("A", 0, { jumps: 0 }), stop("B", 5), stop("C", 60, { jumps: 2 }), stop("D", 65), stop("E", 120, { jumps: 2 })], { kind: "riches", rangeLy: null });
    expect(short(near, [1, 2, 3])).toEqual([null, null, null, null, [0, 5, false]]);
    // Three full jumps in a line: counted from star to star it would be four.
    const line = route([stop("A", 0, { jumps: 0 }), stop("B", 60), stop("C", 120), stop("D", 180)]);
    expect(short(line, [1, 2])).toEqual([null, null, null, [0, 3, false]]);
    // The count starts anew after each stop flown to, a supercharge passed by before it included.
    const later = route([stop("A", 0, { jumps: 0 }), stop("B", 50, { neutron: true }), stop("C", 250), stop("D", 310), stop("E", 370)]);
    expect(short(later, [1, 3])).toEqual([null, null, [0, 5, false], null, [2, 2, false]]);
  });

  it("a fleet carrier goes straight on where that is no further than it jumped, and a route without any range is added up", () => {
    const carrier = route([stop("A", 0, { jumps: 0 }), stop("B", 480), stop("C", 960), stop("D", 960, { y: 400 }), stop("E", 1200, { y: 300 })], { kind: "carrier", rangeLy: null });
    expect(short(carrier, [1, 3])).toEqual([null, null, [0, 2, false], null, [2, 1, false]]);
    const injected = route([stop("A", 0, { jumps: 0, inject: true }), stop("B", 100, { inject: true }), stop("C", 200)], { kind: "plotter", rangeLy: null });
    expect(short(injected, [1])).toEqual([null, null, [0, 2, false]]);
  });

  it("always one jump at least, also back where it began", () => {
    const loop = route([stop("A", 0, { jumps: 0 }), stop("B", 50), stop("A", 0)]);
    expect(short(loop, [1])).toEqual([null, null, [0, 1, false]]);
  });
});

describe("the range and the supercharge of a route that does not say", () => {
  it("are the least its own jumps take", () => {
    const r = route([stop("A", 0, { jumps: 0 }), stop("B", 55), stop("C", 250, { jumps: 3, neutron: true }), stop("D", 480), stop("E", 580, { jumps: 2 })], { rangeLy: null });
    // B to C: 195 ly in three jumps, the later two 96 % of the range.
    expect(spanshDrive(r)).toEqual({ rangeLy: 195 / 2.92, boost: 4 });
    expect(spanshDrive({ ...r, rangeLy: 80, boost: 6 })).toEqual({ rangeLy: 80, boost: 6 });
  });

  it("are a ×6 drive's when one supercharge goes past ×4", () => {
    const six = route([stop("A", 0, { jumps: 0 }), stop("B", 60, { neutron: true }), stop("C", 410, { neutron: true }), stop("D", 760)], { rangeLy: null });
    expect(spanshDrive(six)).toEqual({ rangeLy: 60, boost: 6 });
    expect(spanshDrive(route(six.stops.slice(1).map((s, i) => (i ? s : { ...s, jumps: 0 })), { rangeLy: null }))).toEqual({ rangeLy: 350 / 4, boost: 4 });
    expect(spanshDrive(route([stop("A", 0, { jumps: 0, inject: true }), stop("B", 100)], { rangeLy: null }))).toEqual({ rangeLy: null, boost: 4 });
  });
});
