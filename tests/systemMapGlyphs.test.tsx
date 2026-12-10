/**
 * @vitest-environment jsdom
 *
 * The System map's placeholder pictures (owner 2026-12-10): snowflake for icy, a rock for rocky, half of each for rocky
 * ice, six stacked ingots for HMC / metal-rich, leaf / drop / NH3 molecule for Earth-like / water / ammonia worlds.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { BodyGlyph, bodyGlyphOf, clipPolygon, clipSegment, NH3, ROCK, shade } from "../src/client/systemMapGlyphs";
import { bodyColours } from "../src/client/SystemMapDrawing";

function render(el: ReactElement): { container: HTMLElement } {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(el);
  return { container };
}

const pointsOf = (p: Element) => p.getAttribute("points")!.split(" ").map((pt) => pt.split(",").map(Number) as [number, number]);

describe("System map placeholder pictures", () => {
  it("by type: ice, rock, rocky ice, metal, the three special worlds; giants keep their letter", () => {
    expect(["I", "RI", "I*", "R", "R+", "HMC", "MR+", "ELW", "WW", "AW", "GG3", "WG", "?"].map(bodyGlyphOf)).toEqual([
      "ice", "rockIce", "ice", "rock", "rock", "metal", "metal", "life", "water", "ammonia", null, null, null,
    ]);
  });

  it("six ingots, three faces each, inside the body's disc", () => {
    const r = 12;
    const { container } = render(
      <svg>
        <BodyGlyph kind="metal" cx={50} cy={50} r={r} colours={bodyColours("HMC")} />
      </svg>,
    );
    const polys = [...container.querySelectorAll("polygon")];
    expect(polys).toHaveLength(18);
    for (const p of polys) for (const [x, y] of pointsOf(p)) expect(Math.hypot(x - 50, y - 50)).toBeLessThan(r);
  });

  it("a snowflake of six arms in the type's light colour", () => {
    const { container } = render(
      <svg>
        <BodyGlyph kind="ice" cx={0} cy={0} r={10} colours={bodyColours("I")} />
      </svg>,
    );
    const d = container.querySelector("path")!.getAttribute("d")!;
    // Six arms and two pairs of twigs on each: 30 strokes.
    expect(d.match(/M /g)).toHaveLength(30);
    expect(container.querySelector("path")!.getAttribute("stroke")).toBe(bodyColours("I").text);
  });

  it("a rock on a flat bottom, three faces in the rocky colours, inside the disc", () => {
    const r = 12;
    const c = bodyColours("R");
    const { container } = render(
      <svg>
        <BodyGlyph kind="rock" cx={50} cy={50} r={r} colours={c} />
      </svg>,
    );
    const polys = [...container.querySelectorAll("polygon")];
    expect(polys.map((p) => p.getAttribute("fill"))).toEqual([c.text, c.stroke, shade(c.stroke, -0.35)]);
    for (const p of polys) for (const [x, y] of pointsOf(p)) expect(Math.hypot(x - 50, y - 50)).toBeLessThan(r * 0.85);
    // The bottom is flat: the lowest corners of the outline share one height.
    const bottom = Math.max(...[...ROCK.left, ...ROCK.right].map(([, y]) => y));
    expect([...ROCK.left, ...ROCK.right].filter(([, y]) => y === bottom).length).toBeGreaterThanOrEqual(3);
  });

  it("rocky ice: half a snowflake top left, half a rock bottom right, a line across, all in the icy colours", () => {
    const r = 12;
    const ice = bodyColours("RI");
    expect(ice).toEqual(bodyColours("I"));
    const { container } = render(
      <svg>
        <BodyGlyph kind="rockIce" cx={0} cy={0} r={r} colours={ice} />
      </svg>,
    );
    // Every rock corner on or below the cut (x + y >= 0), every snowflake end on or above it.
    for (const p of container.querySelectorAll("polygon")) {
      expect([ice.text, ice.stroke, shade(ice.stroke, -0.35)]).toContain(p.getAttribute("fill"));
      for (const [x, y] of pointsOf(p)) expect(x + y).toBeGreaterThanOrEqual(-0.02);
    }
    const d = container.querySelector("path")!.getAttribute("d")!;
    const nums = d.match(/-?\d+\.\d+/g)!.map(Number);
    for (let i = 0; i < nums.length; i += 2) expect(nums[i]! + nums[i + 1]!).toBeLessThanOrEqual(0.02);
    expect(container.querySelector("path")!.getAttribute("stroke")).toBe(ice.text);
    const line = container.querySelector("line")!;
    expect(Number(line.getAttribute("x1")) + Number(line.getAttribute("y1"))).toBeCloseTo(0, 1);
    expect(line.getAttribute("stroke")).toBe(ice.text);
  });

  it("clips segments and polygons to one side of the cut", () => {
    expect(clipSegment([[-1, -1], [1, 1]], -1)).toEqual([[-1, -1], [0, 0]]);
    expect(clipSegment([[-1, -1], [-0.5, -0.5]], 1)).toBeNull();
    const sq: Array<[number, number]> = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const half = clipPolygon(sq, 1);
    expect(half.every(([x, y]) => x + y >= -1e-9)).toBe(true);
    expect(half).toHaveLength(3);
  });

  it("ammonia: one nitrogen and three hydrogens, bonded, inside the disc", () => {
    const r = 12;
    const { container } = render(
      <svg>
        <BodyGlyph kind="ammonia" cx={0} cy={0} r={r} colours={bodyColours("AW")} />
      </svg>,
    );
    expect(container.querySelectorAll("line")).toHaveLength(3);
    const balls = [...container.querySelectorAll("circle")].filter((c) => c.getAttribute("stroke"));
    expect(balls.map((c) => c.getAttribute("fill"))).toEqual([NH3.hydrogen, NH3.hydrogen, NH3.hydrogen, NH3.nitrogen]);
    for (const c of balls) {
      const reach = Math.hypot(Number(c.getAttribute("cx")), Number(c.getAttribute("cy"))) + Number(c.getAttribute("r"));
      expect(reach).toBeLessThan(r * 0.85);
    }
    // One hydrogen above the nitrogen, two below it either side.
    const [top, left, right] = NH3.h.map((h) => h.at);
    expect(top![1]).toBeLessThan(NH3.n.at[1]);
    expect(left![0]).toBeLessThan(0);
    expect(right![0]).toBeGreaterThan(0);
  });

  it("shade lightens and darkens", () => {
    expect(shade("#808080", 0.5)).toBe("#c0c0c0");
    expect(shade("#808080", -0.5)).toBe("#404040");
  });
});
