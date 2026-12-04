/**
 * The route being flown shows the FSD's health as the drive is now (owner 2026-12-04: the galaxy map still showed 66 %
 * for a route planned before the Mk II's wear was known, the game 98 %): server/neutronLive.ts hopsWithFsdHealth.
 */
import { describe, expect, it } from "vitest";
import { hopsWithFsdHealth, type LiveHop } from "../src/server/neutronLive";
import { fsdPercent } from "../src/shared/fsdWear";

const hop = (name: string, boosted: number, fsdHealth: number): LiveHop => ({
  name,
  x: 0,
  y: 0,
  z: 0,
  kind: boosted ? "neutron" : "waypoint",
  jumps: 1,
  boosted,
  refuel: false,
  scoopLs: null,
  scoopOnWay: false,
  fsdHealth,
});

describe("the FSD's health along the route being flown", () => {
  const planned = [hop("A", 0, 0.9), hop("B", 1, 0.892), hop("C", 1, 0.884), hop("D", 0, 0.884), hop("E", 1, 0.876)];

  it("works it out again from the stop reached, with the drive's health and wear now", () => {
    const out = hopsWithFsdHealth(planned, 1, 0.98, 0.0005);
    const want = [0.9, 0.98, 0.9795, 0.9795, 0.979];
    out.forEach((h, i) => expect(h.fsdHealth).toBeCloseTo(want[i]!, 9));
    // The plan itself is left as it was.
    expect(planned[2]!.fsdHealth).toBe(0.884);
  });

  it("leaves the plan's figures when the health or the wear is not known", () => {
    expect(hopsWithFsdHealth(planned, 0, null, 0.0005)).toBe(planned);
    expect(hopsWithFsdHealth(planned, 0, 0.98, null)).toBe(planned);
  });
});

describe("the FSD's health in per cent", () => {
  it("is cut off like the game's module panel, not rounded (97.9 % reads 97, owner 2026-12-04)", () => {
    expect(fsdPercent(0.97887)).toBe(97);
    expect(fsdPercent(0.980744)).toBe(98);
    expect(fsdPercent(0.98)).toBe(98);
    expect(fsdPercent(1)).toBe(100);
    expect(fsdPercent(0.799)).toBe(79);
  });
});
