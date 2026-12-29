/**
 * The game's HUD colour from a palette (owner 2026-12-20): the matrix that draws the HUD's orange in the colour picked,
 * keeps white, stays readable for the screen readers, and the GUIColour block written into the game's override file.
 */
import { describe, expect, it } from "vitest";
import { applyHudMatrix, parseHudColourMatrix } from "../src/shared/hudColourMatrix";
import { GAME_HUD_PRESETS, HUD_ORANGE, colourSupport, guiColourBlock, hexToRgb, matrixForColour, readGuiColourBlock, withGuiColour } from "../src/shared/gameHudColour";

const near = (a: readonly number[], b: readonly number[], tol = 1.5) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

describe("matrixForColour", () => {
  it.each([...Object.values(GAME_HUD_PRESETS), "#00ff66", "#ffff00", "#7a3cff", "#ff8a1f"])("draws the orange as %s (dimmed 15 %% at most) and keeps white", (hex) => {
    const m = matrixForColour(hex)!;
    expect(m).not.toBeNull();
    const got = applyHudMatrix(m, ...HUD_ORANGE);
    const want = hexToRgb(hex)!;
    const k = Math.max(...got) / Math.max(...want);
    expect(k).toBeGreaterThanOrEqual(0.84);
    expect(k).toBeLessThanOrEqual(1.01);
    expect(near(got, want.map((v) => v * k))).toBe(true);
    expect(near(applyHudMatrix(m, 255, 255, 255), [255, 255, 255])).toBe(true);
  });

  it("turns the HUD grey for a white or grey pick (no matrix keeps white apart from it)", () => {
    const m = matrixForColour("#ffffff")!;
    const [r, g, b] = applyHudMatrix(m, ...HUD_ORANGE);
    expect(Math.abs(r - g) < 1 && Math.abs(g - b) < 1).toBe(true);
    expect(r).toBeCloseTo(255, 0);
  });

  it("keeps the screen readers working for the palette", () => {
    for (const hex of Object.values(GAME_HUD_PRESETS)) expect(colourSupport(hex), hex).toBe("undo");
  });

  it("leaves the default look alone for the game's own orange", () => {
    const m = matrixForColour("#ff6f00")!;
    m.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(i === j ? 1 : 0, 3)));
  });

  it("refuses what is not a #RRGGBB colour", () => {
    expect(matrixForColour("red")).toBeNull();
    expect(matrixForColour("#12345")).toBeNull();
  });
});

describe("the GUIColour block in GraphicsConfigurationOverride.xml", () => {
  const block = guiColourBlock(matrixForColour(GAME_HUD_PRESETS.red)!);

  it("opens an empty <GraphicsConfig /> and reads back as the same matrix", () => {
    const xml = withGuiColour('<?xml version="1.0" encoding="UTF-8" ?>\r\n<GraphicsConfig />\r\n', block);
    expect(xml).toContain("<GraphicsConfig>\r\n  <GUIColour>");
    expect(xml).toContain("</GUIColour>\r\n</GraphicsConfig>");
    expect(parseHudColourMatrix(xml)).toEqual(matrixForColour(GAME_HUD_PRESETS.red));
    expect(readGuiColourBlock(xml)).toBe(block);
  });

  it("replaces a block of the commander's own and keeps the rest of the file", () => {
    const own = [
      "<?xml version='1.0' encoding='UTF-8' ?>",
      "<GraphicsConfig>",
      "  <Bloom><Ultra><GlareScale>0.04</GlareScale></Ultra></Bloom>",
      "  <GUIColour>",
      "    <Default>",
      "      <LocalisationName>Standard</LocalisationName>",
      "      <MatrixRed>0, 0.47, 1</MatrixRed>",
      "      <MatrixGreen>0, 0.37, 0</MatrixGreen>",
      "      <MatrixBlue>1, 0, 0</MatrixBlue>",
      "    </Default>",
      "  </GUIColour>",
      "</GraphicsConfig>",
      "",
    ].join("\n");
    const xml = withGuiColour(own, block);
    expect(xml).toContain("<GlareScale>0.04</GlareScale>");
    expect(xml.match(/<GUIColour>/g)).toHaveLength(1);
    expect(parseHudColourMatrix(xml)).toEqual(matrixForColour(GAME_HUD_PRESETS.red));
    // Taken out again: the rest stays, no block.
    const back = withGuiColour(xml, null);
    expect(back).toContain("<Bloom>");
    expect(back).not.toContain("GUIColour");
    // Put back as it was.
    expect(withGuiColour(xml, readGuiColourBlock(own))).toBe(own);
  });

  it("leaves a block in a comment alone: the game reads the other one", () => {
    const old = "<!-- <GUIColour><Default><MatrixRed>9, 0, 0</MatrixRed></Default></GUIColour> -->";
    const live = "  <GUIColour><Default><MatrixRed>1, 0, 0</MatrixRed></Default></GUIColour>";
    const file = `<GraphicsConfig>\n${old}\n${live}\n</GraphicsConfig>\n`;
    expect(readGuiColourBlock(file)).toBe(live);
    const ours = guiColourBlock(matrixForColour(GAME_HUD_PRESETS.blue)!, "\n");
    const next = withGuiColour(file, ours);
    expect(next).toContain(old);
    expect(readGuiColourBlock(next)).toBe(ours);
    expect(withGuiColour(next, live)).toBe(file);
    expect(readGuiColourBlock(`<GraphicsConfig>\n${old}\n</GraphicsConfig>\n`)).toBeNull();
  });

  it("makes a whole file when there is none", () => {
    const xml = withGuiColour("", block);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8" ?>')).toBe(true);
    expect(parseHudColourMatrix(xml)).toEqual(matrixForColour(GAME_HUD_PRESETS.red));
  });
});
