/** The chances of a system scanned in part: what the scanned bodies tell of the rest (server/holdsLeft.ts). */
import { describe, expect, it } from "vitest";
import { holdsLeft, scannedFacts, type ScannedBody } from "../src/server/holdsLeft.js";
import type { HoldShares, SystemHolds } from "../src/shared/systemHolds.js";

const average: HoldShares = { bio: 0.2, landAtm: 0.25, valuable: 0.1, elw: 0.02, ww: 0.06, aw: 0.03, terra: 0.15, gg: 0.5, tectonicas: 0.03 };
const h: SystemHolds = { ...average, average, bodies: 12, n: 1000 } as SystemHolds;
const star: ScannedBody = { id: 0, star: true };
const planet = (id: number, planetClass: string, temp: number, ls: number, more: Partial<ScannedBody> = {}): ScannedBody => ({ id, star: false, planetClass, temp, ls, ...more });

describe("what the scanned bodies tell", () => {
  it("counts them by kind and temperature, in the order of their ids", () => {
    const f = scannedFacts(
      [
        planet(9, "Icy body", 80, 4000),
        star,
        planet(2, "High metal content body", 700, 100, { landable: true }),
        planet(3, "Rocky body", 280, 400, { landable: true, landAtm: true, terra: true, bio: true }),
        planet(5, "Sudarsky class II gas giant", 120, 2000),
      ],
      12,
    );
    expect(f).toMatchObject({ seen: 5, star: 1, nleft: 7, land: 2, landAtm: 1, bio: 1, terra: 1, gg: 1, hmc: 1, rock: 1, icy: 1 });
    expect(f).toMatchObject({ tmin: 80, tmax: 700, tlast: 80, lsmax: 4000, zone: 1, cool: 1 });
    expect(f.left).toBeCloseTo(7 / 11, 6);
    // Ids 1, 4 and 6 to 8 are not seen: beside the star, between 280 and 120 K, between 120 and 80 K.
    expect(f).toMatchObject({ gap: 5, head: 1, cross: 1, tail: 2, g0: 0, g1: 3, g2: 1, g3: 0, g4: 1 });
    // At 280 K a body would be about 384 ls out: the nearest scanned ones are at 100 and 400.
    expect(f.hz).toBeCloseTo((400 + 2000 * (120 / 280) ** 2) / 2, 6);
    expect(f.inn).toBeCloseTo(Math.log(100 / f.hz!), 6);
    expect(f.out).toBeCloseTo(Math.log(400 / f.hz!), 6);
  });

  it("says so where nothing is known", () => {
    expect(scannedFacts([star, { id: 1, star: false }], 5)).toMatchObject({ tmin: -1, tmax: -1, tlast: -1, lsmax: -1, hz: -1, inn: -9, out: 9, head: 0 });
    expect(scannedFacts([], 5)).toMatchObject({ left: 1, tlast: -1, gap: 0 });
  });
});

describe("the chance of the bodies left", () => {
  const cold = [star, ...[1, 2, 3, 4, 5].map((i) => planet(i, "Icy body", 40 + i, 3000 + i * 500))];
  const warm = [star, planet(1, "High metal content body", 900, 60), planet(2, "High metal content body", 420, 180, { terra: true }), planet(5, "Icy body", 90, 3000), planet(6, "Icy body", 80, 4000), planet(7, "Icy body", 70, 5000)];

  it("follows what is scanned: more where the ids missing lie in the temperate zone, less behind cold ones", () => {
    const [a, b] = [holdsLeft(h, warm), holdsLeft(h, cold)];
    for (const k of ["terra", "valuable"] as const) expect(a[k], k).toBeGreaterThan(2 * b[k]);
    for (const k of Object.keys(average) as (keyof HoldShares)[]) {
      expect(a[k], k).toBeGreaterThan(0);
      expect(a[k], k).toBeLessThan(1);
    }
    expect([a.seen, a.average]).toEqual([6, average]);
  });

  it("is none once all are scanned, and the honk's while only stars are", () => {
    const all = Array.from({ length: 11 }, (_, i) => planet(i + 1, "Icy body", 60, 5000 + i));
    const done = holdsLeft(h, [star, ...all]);
    for (const k of Object.keys(average) as (keyof HoldShares)[]) expect(done[k], k).toBe(0);
    expect(holdsLeft(h, [star])).toBe(h);
    expect(holdsLeft(h, [])).toBe(h);
    const { bodies: _none, ...open } = h;
    expect(holdsLeft(open, warm)).toBe(open);
  });

  it("never says an Earth-like, water or ammonia world likelier than any of the three", () => {
    for (const scanned of [warm, cold, warm.slice(0, 3), cold.slice(0, 2)]) {
      const s = holdsLeft({ ...h, elw: 0.099 }, scanned);
      expect(s.valuable).toBeGreaterThanOrEqual(Math.max(s.elw, s.ww, s.aw));
    }
  });
});
