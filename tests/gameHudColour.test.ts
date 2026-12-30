/**
 * The game's HUD colour from a palette: the matrix that draws the cockpit's oranges in the colour picked, keeps white and
 * stays readable for the screen readers, and the GUIColour block written into the game's override file.
 */
import { describe, expect, it } from "vitest";
import { applyHudMatrix, parseHudColourMatrix } from "../src/shared/hudColourMatrix";
import { GAME_HUD_PRESETS, HUD_ORANGE, colourSupport, guiColourBlock, hexToRgb, hueApart, hueOf, matrixForColour, readGuiColourBlock, withGuiColour } from "../src/shared/gameHudColour";

const near = (a: readonly number[], b: readonly number[], tol = 1.5) => a.every((v, i) => Math.abs(v - b[i]!) <= tol);

describe("matrixForColour", () => {
  /** As the screen shows it. */
  const shown = (m: Parameters<typeof applyHudMatrix>[0], c: readonly [number, number, number]) =>
    applyHudMatrix(m, ...c).map((v) => Math.min(255, Math.max(0, v))) as [number, number, number];
  /** The panels' orange, and the lighter ones of the cockpit's own text, lines and bars. */
  const ORANGES = [HUD_ORANGE, [255, 139, 0], [255, 150, 0], [255, 162, 0]] as const;

  it.each([...Object.values(GAME_HUD_PRESETS), "#ff0000", "#ff2e2e", "#ff9a9a", "#00ff66", "#ffff00", "#7a3cff", "#ff00ff"])(
    "draws every orange of the cockpit in the hue of %s, dimmed 15 percent at most, and keeps white",
    (hex) => {
      const m = matrixForColour(hex)!;
      const want = hexToRgb(hex)!;
      for (const orange of ORANGES) {
        const got = shown(m, orange);
        expect(hueApart(hueOf(got)!, hueOf(want)!), `${orange}: ${got.map(Math.round)}`).toBeLessThan(11);
        const k = Math.max(...got) / Math.max(...want);
        expect(k).toBeGreaterThanOrEqual(0.84);
        expect(k).toBeLessThanOrEqual(1.01);
      }
      expect(near(applyHudMatrix(m, 255, 255, 255), [255, 255, 255])).toBe(true);
    },
  );

  it.each(["#b00000", "#800000", "#803000", "#500000", "#0000ff", "#000080", "#008000", "#008080"])(
    "keeps white white, and the readers reading, with a dark one too: %s",
    (hex) => {
      const m = matrixForColour(hex)!;
      const text = shown(m, [255, 137, 0]);
      expect(near(applyHudMatrix(m, 255, 255, 255), [255, 255, 255])).toBe(true);
      expect(hueApart(hueOf(text)!, hueOf(hexToRgb(hex)!)!)).toBeLessThan(8);
      expect(near([Math.max(...text)], [Math.max(...hexToRgb(hex)!)], 12)).toBe(true);
      expect(colourSupport(hex)).toBe("undo");
    },
  );

  it("keeps white white even where the readers have to give up", () => {
    const m = matrixForColour("#400000")!;
    expect(colourSupport("#400000")).toBe("unsupported");
    expect(near(applyHudMatrix(m, 255, 255, 255), [255, 255, 255])).toBe(true);
  });

  it("dims a full colour a little where the readers could not follow it otherwise", () => {
    const m = matrixForColour("#00ff00")!;
    expect(colourSupport("#00ff00")).toBe("undo");
    expect(Math.max(...applyHudMatrix(m, ...HUD_ORANGE))).toBeGreaterThan(0.84 * 255);
  });

  it("lets little green through a darker one, so it does not outshine the text", () => {
    const green = shown(matrixForColour("#c80000")!, [0, 255, 0]);
    expect(Math.max(...green)).toBeLessThan(115);
  });

  it("has the middle one of them right on a red that is picked", () => {
    const [r, g, b] = shown(matrixForColour("#ff2e2e")!, [255, 137, 0]);
    expect(near([r, g, b], [255, 46, 46], 3)).toBe(true);
  });

  it("leaves a green green, and tells it from the text", () => {
    for (const hex of ["#ff0000", "#3d9cff", "#ffff00"]) {
      const green = shown(matrixForColour(hex)!, [0, 255, 0]);
      expect(hueOf(green), hex).toBeCloseTo(120, 0);
      expect(green[1], hex).toBeGreaterThan(110);
    }
  });

  it("goes over to the game's own look for a colour near its orange", () => {
    const green = (hex: string) => matrixForColour(hex)![1][1];
    expect(green("#ff0000")).toBeCloseTo(0.2, 2);
    expect(green("#ff5a00")).toBeGreaterThan(0.6);
    expect(green("#ff6400")).toBeGreaterThan(green("#ff5a00"));
    expect(green("#ff8a1f")).toBeGreaterThan(0.6);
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
