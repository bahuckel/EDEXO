/**
 * @vitest-environment jsdom
 *
 * The System map's hover line for a gas giant with a green cloud layer: the pink is named only where the game's colour
 * curve makes it (a green on the second layer; 2026-12-21, docs/ggg-class2-looks-shaders-21122026.md §4).
 */
import { describe, expect, it } from "vitest";
import { itemTitle } from "../src/client/SystemMapDrawing";

type Item = Parameters<typeof itemTitle>[0];
type Det = NonNullable<Parameters<typeof itemTitle>[1]>;

function title(bodyName: string, planetClass: string, surfaceTemperature: number, massEM: number, radius: number, giantColours?: Det["giantColours"]): string {
  const it = { kind: "body", node: { bodyName, bioSignals: 0, rings: 0 } } as unknown as Item;
  const det = { bodyName, bodyKey: bodyName, planetClass, surfaceTemperature, massEM, radius, giantColours } as unknown as Det;
  return itemTitle(it, det);
}

describe("System map hover line for a green gas giant", () => {
  const II = "Sudarsky class II gas giant";
  const III = "Sudarsky class III gas giant";

  it("a catalogued class II green on its bottom layer: drawn from 270 K, no pink named", () => {
    const t = title("Braisoo HD-Q d6-11 9", II, 217.840744, 712.92, 3.9e7);
    expect(t).toContain("measured hidden temperature of 270 K: cloud layer 1");
    expect(t).not.toContain("pink");
  });

  it("a catalogued class II green on its second layer: the pink is the curve's overshoot", () => {
    const t = title("Syrive KR-W d1-144 6", II, 238.65065, 712.92, 3.9e7);
    expect(t).toContain("cloud layer 2");
    expect(t).toContain("the pink beside it is the game's colour curve overshooting");
  });

  it("says so when the disc is in the colours read from the game, and which of them is the green one", () => {
    const seven = (green: number) => Array.from({ length: 7 }, (_, i): [number, number, number] => (i === green ? [4, 200, 4] : [90, 70, 60]));
    expect(title("Test 1", III, 670, 1000, 7.5e7, seven(-1))).toContain("drawn in its own cloud colours, read from the game (belt pattern generated)");
    expect(title("Test 1", III, 670, 1000, 7.5e7, seven(4))).toContain("read from the game: cloud layer 5 is the default green (belt");
    expect(title("Test 1", III, 670, 1000, 7.5e7, null)).toContain("drawn as predicted");
  });

  it("predicted greens: pink named on layer 2 only, not on layers 1, 4 or 5", () => {
    const at = (k: number) => title(`Test ${k}`, III, k, 1000, 7.5e7);
    expect(at(670)).toContain("cloud layer 2");
    expect(at(670)).toContain("pink");
    for (const [k, layer] of [[700, 1], [610, 4], [580, 5]] as const) {
      expect(at(k)).toContain(`cloud layer ${layer} sits exactly on a colour border`);
      expect(at(k)).not.toContain("pink");
    }
  });
});
