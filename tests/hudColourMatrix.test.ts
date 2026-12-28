/**
 * Elite's custom HUD colour (shared/hudColourMatrix.ts, owner 2026-11-06): the GUIColour matrix read from
 * GraphicsConfigurationOverride.xml, applied as the game does, and undone before the screen readers look.
 */
import { describe, expect, it } from "vitest";
import {
  applyHudMatrix,
  hudColourSupport,
  invertHudMatrix,
  isIdentityHudMatrix,
  parseHudColourMatrix,
  recolourRgba,
  undoRecolour,
  type HudColourMatrix,
} from "../src/shared/hudColourMatrix.js";

const XML = `<?xml version="1.0" encoding="UTF-8" ?>
<GraphicsConfig>
  <GUIColour>
    <Default>
      <LocalisationName>Standard</LocalisationName>
      <MatrixRed> 0, 0.3, 1 </MatrixRed>
      <MatrixGreen> 0, 1, 0 </MatrixGreen>
      <MatrixBlue> 1, 0, 0 </MatrixBlue>
    </Default>
  </GUIColour>
</GraphicsConfig>`;

describe("the HUD colour matrix", () => {
  it("reads the three rows, and nothing from the default file", () => {
    expect(parseHudColourMatrix(XML)).toEqual([
      [0, 0.3, 1],
      [0, 1, 0],
      [1, 0, 0],
    ]);
    expect(parseHudColourMatrix(`<?xml version="1.0" encoding="UTF-8" ?>\n<GraphicsConfig />`)).toBeNull();
    expect(parseHudColourMatrix(XML.replace("0, 1, 0", "0, x, 0"))).toBeNull();
  });

  it("recolours the HUD's orange as the game does, and the inverse brings it back", () => {
    const m = parseHudColourMatrix(XML)!;
    // Default orange: red goes to blue (and a little green), green stays, blue goes to red.
    const [r, g, b] = applyHudMatrix(m, 250, 150, 0);
    expect([r, Math.round(g), Math.round(b)]).toEqual([0, 202, 250]);
    const px = new Uint8Array([250, 150, 0, 255]);
    recolourRgba(px, m);
    undoRecolour(px, invertHudMatrix(m)!);
    expect([...px]).toEqual([250, 150, 0, 255]);
  });

  it("works in linear light, as measured on the game's own HUD", () => {
    // The numbers a red once had, and the game's orange at the brightness of the text on that picture: it showed
    // 232-240 / 0 / 120-128, a pink. On screen colours the same numbers give 236 / 54 / 44.
    const m: HudColourMatrix = [[1.0031, -0.3444, 0.2953], [-0.0031, 1.3444, -0.2953], [0, 0, 1]];
    const [r, g, b] = applyHudMatrix(m, 236, 102, 0);
    expect(Math.abs(r - 236)).toBeLessThan(2);
    expect(g).toBeLessThan(0);
    expect(b).toBeGreaterThan(118);
    expect(b).toBeLessThan(130);
  });

  it("recolours a whole picture as it does a pixel, to the step", () => {
    const m: HudColourMatrix = [[0, 0.47, 1], [0, 0.37, 0], [1, 0, 0]];
    for (let v = 0; v < 256; v += 5) {
      const px = new Uint8Array([v, 255 - v, (v * 7) % 256, 9]);
      const want = applyHudMatrix(m, px[0]!, px[1]!, px[2]!).map((x) => Math.min(255, Math.max(0, x)));
      recolourRgba(px, m);
      want.forEach((x, i) => expect(Math.abs(px[i]! - x)).toBeLessThanOrEqual(1));
      expect(px[3]).toBe(9);
    }
  });

  it("reads only the colours it can undo", () => {
    expect(hudColourSupport(null)).toBe("default");
    expect(hudColourSupport([[1, 0, 0], [0, 1, 0], [0, 0, 1]])).toBe("default");
    // Channel swaps and a common blue HUD: undone.
    expect(hudColourSupport([[0, 0, 1], [0, 1, 0], [1, 0, 0]])).toBe("undo");
    expect(hudColourSupport([[0, 0.47, 1], [0, 0.37, 0], [1, 0, 0]])).toBe("undo");
    // Purple pushes the yellow text to 265, cyan and white past 255 too: the clamp cut it, left unread.
    expect(hudColourSupport([[0.6, 0, 1], [0, 0.3, 0], [0, 0, 1]])).toBe("unsupported");
    expect(hudColourSupport([[0, 0.7, 1], [0.2, 0.6, 0], [0, 0, 1]])).toBe("unsupported");
    expect(hudColourSupport([[1, 1, 1], [0, 1, 0], [0, 0, 1]])).toBe("unsupported");
    expect(hudColourSupport([[1, 1, 1], [1, 1, 1], [0, 0, 1]])).toBe("unsupported");
  });

  it("has no inverse when the matrix drops a colour, and knows the default", () => {
    const flat: HudColourMatrix = [
      [1, 1, 1],
      [1, 1, 1],
      [0, 0, 1],
    ];
    expect(invertHudMatrix(flat)).toBeNull();
    expect(isIdentityHudMatrix([[1, 0, 0], [0, 1, 0], [0, 0, 1]])).toBe(true);
    expect(isIdentityHudMatrix(parseHudColourMatrix(XML)!)).toBe(false);
  });
});
