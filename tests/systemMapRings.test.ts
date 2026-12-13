/** The System map's ring bands (1.4.7): placed by real radius, coloured by class, dense by mass per area. */
import { describe, expect, it } from "vitest";
import { RING_COLOUR, ringBands, ringWords } from "../src/client/systemMapRings";
import type { MapRingDTO } from "@shared/dto/systemMap";

const R = 30_000_000; // a gas giant's radius, m
const ring = (cls: MapRingDTO["cls"], inner: number, outer: number, massMt: number): MapRingDTO => ({ cls, massMt, innerRadM: inner * R, outerRadM: outer * R });

describe("ring bands", () => {
  it("keeps the rings in order outward from the planet's edge, the widest set inside the span", () => {
    const b = ringBands([ring("icy", 1.6, 2.4, 1e12), ring("rocky", 2.5, 3.3, 1e12)], R, 16);
    expect(b).toHaveLength(2);
    expect(b[0]!.rx).toBeLessThan(b[1]!.rx);
    expect(b[0]!.rx - b[0]!.width / 2).toBeGreaterThan(16);
    expect(b[1]!.rx + b[1]!.width / 2).toBeLessThanOrEqual(16 + 1.5 + 16 * 0.7 + 1e-9);
    expect(b[0]!.colour).toBe(RING_COLOUR.icy);
    expect(b[1]!.colour).toBe(RING_COLOUR.rocky);
  });

  it("draws a thin ring fainter than a dense one", () => {
    const [thin, dense] = ringBands([ring("icy", 1.6, 2.4, 10), ring("icy", 2.5, 3.3, 1e13)], R, 16);
    expect(thin!.opacity).toBeLessThan(dense!.opacity);
    expect(thin!.opacity).toBeGreaterThanOrEqual(0.3);
    expect(dense!.opacity).toBeLessThanOrEqual(0.85 + 1e-9);
  });

  it("gives nothing it can't place (the old single ring is drawn instead)", () => {
    expect(ringBands(undefined, R, 16)).toEqual([]);
    expect(ringBands([ring("icy", 1.6, 2.4, 1e12)], undefined, 16)).toEqual([]);
    expect(ringBands([ring("icy", 0.5, 0.9, 1e12)], R, 16)).toEqual([]);
  });

  it("words the rings for the hover text", () => {
    expect(ringWords([ring("icy", 1.6, 2.4, 1), ring("metalrich", 2.5, 3, 1)], 2)).toBe("2 rings: icy, metal-rich");
    expect(ringWords(undefined, 1)).toBe("1 ring");
  });
});
