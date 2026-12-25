/**
 * What a system nobody has scanned likely holds (src/server/systemHolds.ts over data/boxel/system-odds.json;
 * src/shared/systemHolds.ts for the wording).
 */
import { describe, expect, it } from "vitest";
import raw from "../data/boxel/system-odds.json";
import { systemHoldsOf } from "../src/server/systemHolds.js";
import { biologyTitle, holdsBand, holdsLeft, holdsPct, worldsTitle } from "../src/shared/systemHolds.js";
import { boxelFrame } from "../src/shared/stellarPlacement.js";

// A mass code d boxel (the catalogue test's): its systems 0-199 cover every path, third and richness.
const frame = boxelFrame(10393455027n)!;
const addresses = Array.from({ length: 200 }, (_, n) => frame.base | (BigInt(n) << frame.shift));
const mean = (of: (a: bigint) => number) => addresses.reduce((t, a) => t + of(a), 0) / addresses.length;
const factor = (f: number) => ({ factor: f, witnesses: 3, from: "eddn" as const });

describe("what a system holds", () => {
  it("holds chances for every mass code, all between none and sure", () => {
    for (const code of "abcdefgh") {
      const h = systemHoldsOf(code, addresses[0]!)!;
      for (const k of ["bio", "landAtm", "valuable", "elw", "ww", "aw", "terra", "gg", "tectonicas"] as const) {
        expect(h[k], `${code} ${k}`).toBeGreaterThanOrEqual(0);
        expect(h[k], `${code} ${k}`).toBeLessThan(1);
        expect(h.average[k], `${code} ${k}`).toBeLessThan(1);
      }
      // The kinds of valuable world, each no likelier than any of them.
      expect(h.average.ww).toBeLessThanOrEqual(h.average.valuable);
    }
    expect(systemHoldsOf("z", 1n)).toBeNull();
  });

  it("comes out at the mass code's average with nothing known", () => {
    // No star, no metallicity: the dice alone, over many systems.
    expect(mean((a) => systemHoldsOf("d", a)!.bio)).toBeCloseTo(systemHoldsOf("d", addresses[0]!)!.average.bio, 1);
  });

  it("goes by the main star, seen or predicted", () => {
    const of = (star: string) => mean((a) => systemHoldsOf("d", a, { star })!.terra);
    // An F or G star far oftener than a T Tauri one.
    expect(of("G")).toBeGreaterThan(3 * of("TTS"));
    // The class as a scan or a route words it is the same star.
    const a = addresses[3]!;
    expect(systemHoldsOf("d", a, { star: "K5 V" })).toEqual(systemHoldsOf("d", a, { star: "K" }));
    expect(systemHoldsOf("d", a, { star: "K" })).toMatchObject({ star: "K" });
    expect(systemHoldsOf("d", a, { star: "K" })!.predicted).toBeUndefined();
    // Predicted for certain: the same chances, said to be a prediction.
    const sure = systemHoldsOf("d", a, { predicted: [{ group: "K", share: 1 }] })!;
    expect(sure.bio).toBe(systemHoldsOf("d", a, { star: "K" })!.bio);
    expect(sure).toMatchObject({ star: "K", predicted: true });
    // Half sure: between that star and any star.
    const [any, half] = [systemHoldsOf("d", a)!.terra, systemHoldsOf("d", a, { predicted: [{ group: "tTauri", share: 0.5 }] })!.terra];
    expect(half).toBeLessThan(any);
    expect(half).toBeGreaterThan(systemHoldsOf("d", a, { star: "TTS" })!.terra);
    // A star it has never seen there is no star known.
    expect(systemHoldsOf("d", a, { star: "nonsense" })).toEqual(systemHoldsOf("d", a));
  });

  it("goes by the boxel's metallicity: a rich one has gas giants far oftener", () => {
    const of = (f: number) => mean((a) => systemHoldsOf("d", a, { star: "K", metal: factor(f) })!.gg);
    expect(of(1.03)).toBeGreaterThan(2 * of(0.96));
    expect(systemHoldsOf("d", addresses[0]!, { metal: factor(1) })!.metal).toBe(true);
    // The helium bands (a, f, g, h) are others than the factor's.
    const helium = systemHoldsOf("f", addresses[0]!, { metal: { factor: 30, witnesses: 1, from: "edastro" } })!;
    expect(helium.gg).not.toBe(systemHoldsOf("f", addresses[0]!)!.gg);
  });

  it("goes by the body count once honked: a lone star holds nothing, a big system most things", () => {
    const of = (bodies: number) => systemHoldsOf("d", addresses[0]!, { star: "K", bodies })!;
    expect(of(1).bio).toBeLessThan(0.01);
    expect(of(1).valuable).toBeLessThan(0.01);
    expect(of(40).bio).toBeGreaterThan(0.6);
    expect(of(40).bodies).toBe(40);
    // No count is not a count of none.
    expect(systemHoldsOf("d", addresses[0]!, { star: "K", bodies: 0 })).toEqual(systemHoldsOf("d", addresses[0]!, { star: "K" }));
  });

  it("goes by the honk's rings and belts too, where they are told", () => {
    const of = (nonBodies?: number) => systemHoldsOf("d", addresses[0]!, { star: "K", bodies: 14, nonBodies })!;
    // Rings go with gas giants: ten of them beside fourteen bodies say far more than none.
    expect(of(10).gg).toBeGreaterThan(of().gg);
    expect(of(0).gg).toBeLessThan(of().gg);
    expect(of(10).nonBodies).toBe(10);
    expect(of(0).nonBodies).toBe(0);
    expect(of().nonBodies).toBeUndefined();
    // Without a body count they say nothing.
    expect(systemHoldsOf("d", addresses[0]!, { star: "K", nonBodies: 10 })).toEqual(systemHoldsOf("d", addresses[0]!, { star: "K" }));
  });

  it("names Stratum Tectonicas where such systems hold it: K stars of mass code c far more than T Tauri ones", () => {
    const of = (code: string, star: string) => systemHoldsOf(code, addresses[0]!, { star })!.tectonicas;
    expect(of("d", "K")).toBeGreaterThan(4 * of("d", "TTS"));
    // Never likelier than biology at all.
    for (const code of "abcdefgh") {
      const h = systemHoldsOf(code, addresses[0]!)!;
      expect(h.average.tectonicas).toBeLessThan(h.average.bio);
    }
  });

  it("reads a file whose bands match its edges", () => {
    expect(raw.counts).toHaveLength(13);
    for (const [code, c] of Object.entries(raw.codes)) {
      expect(Object.values(c.stars as Record<string, number>).reduce((a, b) => a + b, 0), code).toBeCloseTo(1, 1);
      for (const o of Object.values(c.odds)) {
        expect(o.counted.c, code).toHaveLength(raw.counts.length + 1);
        expect(o.non, code).toHaveLength(raw.counts.length + 1);
        for (const row of o.non) expect(row, code).toHaveLength(raw.nonBodies.length + 1);
      }
    }
  });
});

describe("in words", () => {
  const h = systemHoldsOf("d", addresses[0]!, { star: "K", metal: factor(1), bodies: 20 })!;
  it("says what the chances go by, each against the mass code's average", () => {
    expect(worldsTitle(h)).toContain(`Earth-like, water or ammonia world ${holdsPct(h.valuable)} (${holdsPct(h.average.valuable)})`);
    expect(biologyTitle(h)).toContain("Told by its main star (a K star), the boxel's metallicity, its dice, its honk (20 bodies).");
    expect(biologyTitle({ ...h, nonBodies: 6 })).toContain("its honk (20 bodies, 6 rings and belts).");
    expect(biologyTitle(h)).toContain(`Stratum Tectonicas ${holdsPct(h.tectonicas)} (${holdsPct(h.average.tectonicas)})`);
    expect(biologyTitle({ ...h, star: "tTauri", predicted: true })).toContain("(a T Tauri star, predicted)");
  });
  it("while the system is scanned, gives the chance of the bodies left", () => {
    const at = (seen: number, stars = 1) => holdsLeft(h, { seen, stars, found: [] });
    // The arrival star alone tells nothing of the planets.
    expect(at(1)).toBe(h);
    expect(at(10).bio).toBeLessThan(h.bio);
    expect(at(19).bio).toBeLessThan(at(10).bio);
    expect(at(19).bio).toBeGreaterThan(0);
    expect(at(20).bio).toBe(0);
    // Half the planets left: both halves without one is as likely as the whole without one.
    const half = holdsLeft({ ...h, bodies: 21 }, { seen: 11, stars: 1, found: [] });
    expect((1 - half.bio) ** 2).toBeCloseTo(1 - h.bio, 3);
    expect(biologyTitle(at(10))).toContain("10 of 20 bodies scanned.");
    // What is found is said to be.
    expect(worldsTitle(holdsLeft(h, { seen: 10, stars: 1, found: ["valuable", "ww"] }))).toMatch(/ammonia world found: Earth-like .*, water found, ammonia /);
    // Not honked: no count to go by.
    const { bodies: _none, ...open } = h;
    expect(holdsLeft(open, { seen: 10, stars: 1, found: [] })).toBe(open);
  });
  it("rounds small shares to a tenth, and never to nothing", () => {
    expect([0.004, 0.05, 0.32].map(holdsPct)).toEqual(["< 1 %", "5.0 %", "32 %"]);
  });
  it("marks what is well over or under the average", () => {
    const at = (x: number) => holdsBand({ ...h, bio: h.average.bio * x }, "bio");
    expect([1.5, 1, 0.5].map(at)).toEqual(["high", undefined, "low"]);
  });
});
