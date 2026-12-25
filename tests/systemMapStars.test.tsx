// @vitest-environment jsdom
/** The System map's star looks, asteroid belts and the message before anything is known. */
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { starLookOf, renderStarAround, renderStarSurface, STAR_COLOURS, STAR_TEXTURE_H, STAR_TEXTURE_W } from "../src/client/starLook";
import { computeSystemMapLayout } from "../src/client/systemMapLayout";
import { starRadius, starSizeOf, type StarClassKey } from "../src/client/systemMapModel";
import { Belt, BeltDetail, beltTitle } from "../src/client/systemMapBelts";
import type { MapBeltDTO } from "../src/shared/dto/systemMap";
import type { SystemMapBodyDetailDTO, SystemMapNodeDTO } from "../src/shared/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
function show(what: ReactElement): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  act(() => createRoot(host).render(what));
  return host;
}

const KEYS = Object.keys(STAR_COLOURS) as StarClassKey[];
const mean = (t: Uint8ClampedArray, c: number) => {
  let s = 0;
  for (let i = c; i < t.length; i += 4) s += t[i]!;
  return s / (t.length / 4);
};

describe("star looks", () => {
  it("draws every class: the same star the same way, opaque and without a seam", () => {
    for (const k of KEYS) {
      const t = renderStarSurface(starLookOf(k, false, 7), 48);
      if (k === "H") {
        expect(t).toBeNull();
        continue;
      }
      expect(t).toEqual(renderStarSurface(starLookOf(k, false, 7), 48));
      for (let i = 3; i < t!.length; i += 4) expect(t![i]).toBe(255);
    }
    const t = renderStarSurface(starLookOf("K", false, 11))!;
    const W = STAR_TEXTURE_W;
    let seam = 0;
    let inside = 0;
    for (let y = 0; y < STAR_TEXTURE_H; y++) {
      const at = (x: number) => t[(y * W + x) * 4]!;
      seam += Math.abs(at(0) - at(W - 1));
      inside += Math.abs(at(60) - at(61));
    }
    expect(seam).toBeLessThan(inside * 2 + STAR_TEXTURE_H);
  });

  it("gives another star another face, and a cooler one of its class a redder one", () => {
    expect(renderStarSurface(starLookOf("G", false, 1), 48)).not.toEqual(renderStarSurface(starLookOf("G", false, 2), 48));
    const hot = renderStarSurface(starLookOf("G", false, 1, { tempK: 5_990 }), 48)!;
    const cool = renderStarSurface(starLookOf("G", false, 1, { tempK: 5_210 }), 48)!;
    expect(mean(cool, 2) / mean(cool, 0)).toBeLessThan(mean(hot, 2) / mean(hot, 0));
  });

  it("spots a young star more than an old one, and turns by its own rotation", () => {
    expect(starLookOf("M", false, 1, { ageMy: 5 }).spots).toBeGreaterThan(starLookOf("M", false, 1, { ageMy: 12_000 }).spots);
    const fast = starLookOf("N", false, 1, { rotationS: 0.7 });
    const slow = starLookOf("K", false, 1, { rotationS: -4_000_000 });
    expect(fast.turnS).toBeLessThan(slow.turnS);
    expect([fast.backwards, slow.backwards]).toEqual([false, true]);
  });

  it("leaves the star itself and the picture's rim clear in what surrounds it", () => {
    for (const k of KEYS) {
      const px = 64;
      const t = renderStarAround(starLookOf(k, false, 3), px);
      expect(t[((px / 2) * px + px / 2) * 4 + 3]).toBe(0);
      for (let i = 0; i < px; i++) expect(t[i * 4 + 3]).toBe(0);
      expect(t.some((v, i) => i % 4 === 3 && v > 60)).toBe(true);
    }
  });
});

const node = (bodyId: number, bodyName: string, over: Partial<SystemMapNodeDTO> = {}): SystemMapNodeDTO => ({
  bodyId, bodyName, label: "I", mapLabel: "I", isStar: false, hasExobiology: false, valuePlus: false, maxExoHeuristicCredits: 0, exoValueTier: 0, namePlus: false, starVisual: "default", orbitPrimaryKey: "", children: [], ...over,
});
const belt = (name: string, inner: number, outer: number): MapBeltDTO => ({ name, clusters: 2, cls: "rocky", massMt: 1e14, innerRadM: inner, outerRadM: outer });
const xOf = (l: ReturnType<typeof computeSystemMapLayout>, id: number) => l.items.find((it) => it.id === id)!.cx;

describe("a star's size on the map", () => {
  const SUN = 695_700_000;
  const r = (type: string, suns?: number) => {
    const s = starSizeOf(type, suns == null ? undefined : suns * SUN);
    return starRadius(s.key, s.giant, s.suns);
  };

  it("grows with a giant's real size, not with its type's name", () => {
    // The largest of the journals: a plain "B" of 354 suns, three giants, and the half-sun "red giants" they are full of.
    expect(r("B", 354)).toBeGreaterThan(r("M_RedGiant", 101));
    expect(r("M_RedGiant", 101)).toBeGreaterThan(r("K_OrangeGiant", 37));
    expect(r("K_OrangeGiant", 37)).toBeGreaterThan(r("O", 7) + 5);
    expect(r("M_RedGiant", 0.5)).toBeLessThan(r("O", 7));
    expect(r("B", 354)).toBeGreaterThan(2.5 * r("G", 1));
    expect(r("M_RedSuperGiant", 2000)).toBeLessThanOrEqual(80);
    expect(starSizeOf("B", 354 * SUN).giant).toBe(true);
    expect(starSizeOf("SupermassiveBlackHole", 15.5 * SUN)).toMatchObject({ key: "H", giant: false });
  });

  it("leaves ordinary stars alone, and takes the name's word where nothing was measured", () => {
    for (const [type, suns] of [["G", 1], ["M", 0.4], ["B", 2.6], ["DA", 0.01], ["N", 0]] as const) expect(r(type, suns)).toBe(r(type));
    expect(r("M_RedSuperGiant")).toBeGreaterThan(r("M_RedGiant"));
    expect(r("M_RedGiant")).toBeGreaterThan(r("M") + 6);
  });

  it("makes room for it: every row starts its planets clear of the largest star", () => {
    const giant = node(1, "A", { isStar: true, children: [node(2, "A 1", { semiMajorAxis: 1e12 })] });
    const l = computeSystemMapLayout([giant, node(3, "B", { isStar: true, children: [node(4, "B 1", { semiMajorAxis: 1e11 })] })], "", {
      "1": { starType: "B", radius: 354 * SUN } as SystemMapBodyDetailDTO,
      "3": { starType: "K", radius: 0.7 * SUN } as SystemMapBodyDetailDTO,
    });
    const at = (id: number) => l.items.find((it) => it.id === id)!;
    expect(at(1).r).toBeGreaterThan(2.5 * at(3).r);
    expect(at(2).cx - at(2).r).toBeGreaterThan(at(1).cx + at(1).r);
    expect(at(4).cx).toBe(at(2).cx);
    expect(at(3).cy - at(3).r).toBeGreaterThan(at(1).cy + at(1).r);
  });
});

describe("asteroid belts on the map", () => {
  const belts = [belt("A Belt", 1e9, 2e9), belt("B Belt", 3e10, 4e10), belt("C Belt", 9e11, 9.5e11)];

  it("stand between the planets where they really lie", () => {
    const l = computeSystemMapLayout(
      [node(1, "A", { isStar: true, belts, children: [node(2, "A 1", { semiMajorAxis: 1e10 }), node(3, "A 2", { semiMajorAxis: 1e11 })] })],
      "",
    );
    const [a, b, c] = l.belts.map((x) => x.cx);
    expect(l.belts.map((x) => x.belt.name)).toEqual(["A Belt", "B Belt", "C Belt"]);
    expect([xOf(l, 1), a!, xOf(l, 2), b!, xOf(l, 3), c!]).toEqual([xOf(l, 1), a!, xOf(l, 2), b!, xOf(l, 3), c!].sort((x, y) => x - y));
    expect(new Set([...l.belts.map((x) => x.id), ...l.items.map((x) => x.id)]).size).toBe(6);
  });

  it("never part a pair that shares a barycentre", () => {
    // The pair's own small orbits lie inside the belt; the barycentre they share, outside it.
    const pair = node(-9, "", { isBarycentre: true, children: [node(2, "A 1", { semiMajorAxis: 1e6 }), node(3, "A 2", { semiMajorAxis: 1e6 })] });
    const l = computeSystemMapLayout([node(1, "A", { isStar: true, belts: [belts[1]!], children: [pair] })], "", {
      "-9": { semiMajorAxis: 1e11 } as SystemMapBodyDetailDTO,
    });
    expect(l.belts[0]!.cx).toBeLessThan(Math.min(xOf(l, 2), xOf(l, 3)));
  });

  it("known only by its clusters stands right after its star", () => {
    const l = computeSystemMapLayout([node(1, "A", { isStar: true, belts: [{ name: "A Belt", clusters: 4 }], children: [node(2, "A 1", { semiMajorAxis: 1e10 })] })], "");
    expect(l.belts[0]!.cx).toBeLessThan(xOf(l, 2));
    expect(beltTitle(l.belts[0]!.belt)).toBe("A Belt: asteroid belt — 4 clusters found");
  });

  it("is picked with a click and says what it is", () => {
    const onSelect = vi.fn();
    const container = show(
      <svg>
        <Belt b={{ id: -5, belt: belts[0]!, starName: "A", cx: 0, cy: 0, w: 36 }} selected={false} onSelect={onSelect} />
      </svg>,
    );
    act(() => void container.querySelector(".system-map-belt")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onSelect).toHaveBeenCalledWith(-5);
    expect(container.querySelector("title")!.textContent).toBe("A Belt: rocky asteroid belt — 3.3–6.7 ls from its star — 2 clusters found");
    const words = show(<BeltDetail belt={belts[0]!} starName="A" />).textContent;
    expect(words).toContain("Rocky");
    expect(words).toContain("1.36 Moon masses");
  });
});
