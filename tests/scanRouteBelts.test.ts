// @vitest-environment jsdom
/** The Scan route's star sizes and asteroid belts, as far as they go without a graphics card. */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { ScanRouteBeltDTO, ScanRouteBodyDTO } from "../src/shared/dto/routeSystem";
import { drawBelt } from "../src/client/scanRoute/scanRouteBelts";
import { bodyPx, bodySize, starRadiusLs } from "../src/client/scanRoute/scanRouteSceneParts";

const star = (cls: string, suns: number) => ({ kind: "star", cls, radiusKm: suns * 695_700 }) as ScanRouteBodyDTO;

describe("star sizes in the scan view", () => {
  it("are to each other as on the System map", () => {
    expect(bodySize(star("G", 1))).toBeCloseTo(1.4, 6);
    expect(bodySize(star("B", 354))).toBeGreaterThan(2.5 * bodySize(star("G", 1)));
    expect(bodySize(star("DA", 0.01))).toBeLessThan(bodySize(star("G", 1)));
  });

  it("let a giant grow where there is room, and keep it off its neighbour where there is not", () => {
    const giant = bodySize(star("B", 354));
    expect(bodyPx(giant, 2_000)).toBeCloseTo(giant * 32, 6);
    expect(bodyPx(giant, 200)).toBeLessThanOrEqual(90);
    // Crowded: still larger than a sun-like star, but by less.
    expect(bodyPx(giant, 1)).toBeGreaterThan(bodyPx(1.4, 1) * 1.4);
    expect(bodyPx(giant, 1)).toBeLessThan(bodyPx(1.4, 1) * 2);
  });

  it("know a star's true radius, for the true scale", () => {
    expect(starRadiusLs(star("G", 1))).toBeCloseTo(2.32, 2);
    expect(starRadiusLs(star("B", 354))).toBeGreaterThan(800);
    expect(starRadiusLs({ kind: "planet", cls: "Icy body", radiusKm: 6_000 } as ScanRouteBodyDTO)).toBe(0);
  });
});

describe("a belt in the scan view", () => {
  const belt: ScanRouteBeltDTO = { name: "A Belt", clusters: 3, cls: "metallic", massMt: 1e14, innerRadM: 3e10, outerRadM: 4.2e10, ls: [100, 140], view: [20.5, 22.2] };
  const dots = (g: THREE.Group) => g.children.find((x): x is THREE.Points => x instanceof THREE.Points)!;

  it("lies between its edges, the same every time", () => {
    const a = dots(drawBelt(belt, belt.ls, "42:0", 1).group).geometry.getAttribute("position");
    const b = dots(drawBelt(belt, belt.ls, "42:0", 1).group).geometry.getAttribute("position");
    expect(a.array).toEqual(b.array);
    for (let i = 0; i < a.count; i++) {
      const r = Math.hypot(a.getX(i), a.getY(i));
      expect(r).toBeGreaterThanOrEqual(99.99);
      expect(r).toBeLessThanOrEqual(140.01);
    }
  });

  it("goes when it is smaller than its star's picture, and shows more dots the more of the screen it covers", () => {
    const d = drawBelt(belt, belt.ls, "42:0", 1);
    d.zoom(20, true);
    expect(d.group.visible).toBe(false);
    d.zoom(2, true);
    expect(d.group.visible).toBe(true);
    const far = dots(d.group).geometry.drawRange.count;
    d.zoom(0.5, true);
    expect(dots(d.group).geometry.drawRange.count).toBeGreaterThan(far);
  });

  it("carries its name and class, which go with the other names", () => {
    const d = drawBelt(belt, belt.ls, "42:0", 1);
    const name = d.group.children.at(-1)!;
    expect((name as unknown as { element: HTMLElement }).element.textContent).toBe("A Belt · metallic");
    d.zoom(0.5, true);
    expect(name.visible).toBe(true);
    d.zoom(0.5, false);
    expect(name.visible).toBe(false);
  });
});
