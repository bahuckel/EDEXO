/**
 * The game's settings files edited as text (shared/gameTweaks.ts): only our values, everything else to the letter, and
 * the text of before when they are taken out again.
 */
import { describe, expect, it } from "vitest";
import {
  lodText,
  newestCustom,
  overrideValues,
  readLod,
  readOverrideValue,
  readTweaks,
  withLod,
  withOverrideValue,
  type ValuePath,
} from "../src/shared/gameTweaks";
import { parseHudColourMatrix } from "../src/shared/hudColourMatrix";

/** As the game's own GraphicsConfiguration.xml. */
const GAME = [
  '\uFEFF<?xml version="1.0" encoding="UTF-8" ?>',
  "<GraphicsConfig>",
  "\t<Planets>",
  "\t\t<Low>",
  "\t\t\t<TextureSize>512</TextureSize>",
  "\t\t\t<WorkPerFrame>96</WorkPerFrame>",
  "\t\t</Low>",
  "\t\t<Ultra>",
  "\t\t\t<TextureSize>8192</TextureSize>",
  "\t\t\t<WorkPerFrame>328</WorkPerFrame>",
  "\t\t</Ultra>",
  "\t</Planets>",
  "</GraphicsConfig>",
  "",
].join("\r\n");

const MIXED = `<?xml version="1.0" encoding="UTF-8" ?>
<GraphicsConfig>
  <!-- mine <Planets><Ultra><WorkPerFrame>1</WorkPerFrame></Ultra></Planets> -->
  <GUIColour>
    <Default>
      <MatrixRed>0, 0.47, 1</MatrixRed>
      <MatrixGreen>0, 0.37, 0</MatrixGreen>
      <MatrixBlue>1, 0, 0</MatrixBlue>
    </Default>
  </GUIColour>
  <Planets>
    <Ultra>
      <CloudsEnabled>true</CloudsEnabled> <!-- keep -->
    </Ultra>
  </Planets>
</GraphicsConfig>
`;

/** Every value of a choice written, in order. */
const put = (xml: string, values: Map<ValuePath, string>) => [...values].reduce((s, [p, v]) => withOverrideValue(s, p, v), xml);
const take = (xml: string, values: Map<ValuePath, string>) => [...values.keys()].reduce((s, p) => withOverrideValue(s, p, null), xml);

describe("the override file", () => {
  const both = overrideValues({ sky: "most", planets: "sharper" });

  it("holds every value of a choice, on every quality level, and only those", () => {
    expect(overrideValues({ sky: "off", planets: "off" }).size).toBe(0);
    expect(both.size).toBe(3 * 3 + 3 * 4);
    const xml = put("", both);
    for (const [p, v] of both) expect(readOverrideValue(xml, p)).toBe(v);
    expect(readOverrideValue(xml, "Planets/Low/WorkPerFrame")).toBe("512");
    expect(readOverrideValue(xml, "GalaxyMap/High/StarInstanceCount")).toBe("32000");
    expect(xml.match(/<GalaxyMap>/g)).toHaveLength(1);
    expect(xml).toMatch(/^<\?xml [^\r\n]*\r\n<GraphicsConfig>\r\n/);
    expect(xml).toContain("\r\n  <Planets>\r\n    <Low>\r\n      <WorkPerFrame>512</WorkPerFrame>\r\n");
  });

  it.each([
    ["with other settings and comments", MIXED],
    ["as the game made it", '<?xml version="1.0" encoding="UTF-8" ?>\r\n<GraphicsConfig>\r\n</GraphicsConfig>\r\n'],
    ["on one line", "<GraphicsConfig><Bloom><High><GlareScale>0.02</GlareScale></High></Bloom></GraphicsConfig>"],
    ["with tabs, in the game's own form", GAME],
  ])("a file %s: written into, and to the letter as before once taken out", (_name, xml) => {
    const values = new Map([...both].filter(([p]) => readOverrideValue(xml, p) == null));
    const on = put(xml, values);
    for (const [p, v] of values) expect(readOverrideValue(on, p)).toBe(v);
    expect(put(on, values)).toBe(on);
    expect(take(on, values).replace(/\s+/g, "")).toBe(xml.replace(/\s+/g, ""));
    if (xml.includes("\n")) expect(take(on, values)).toBe(xml);
  });

  it("leaves the HUD colour and the comments beside it alone", () => {
    const on = put(MIXED, both);
    expect(parseHudColourMatrix(on)).toEqual(parseHudColourMatrix(MIXED));
    expect(on).toContain("<!-- mine <Planets><Ultra><WorkPerFrame>1</WorkPerFrame></Ultra></Planets> -->");
    expect(on).toContain("<CloudsEnabled>true</CloudsEnabled> <!-- keep -->");
    expect(readOverrideValue(MIXED, "Planets/Ultra/WorkPerFrame")).toBeNull();
  });

  it("opens an element without anything in it", () => {
    for (const xml of [
      "<GraphicsConfig />",
      "<GraphicsConfig><Planets/></GraphicsConfig>",
      "<GraphicsConfig>\n  <Planets>\n    <Ultra />\n  </Planets>\n</GraphicsConfig>",
      "<GraphicsConfig>\n  <Planets>\n    <Ultra>\n      <WorkPerFrame/>\n    </Ultra>\n  </Planets>\n</GraphicsConfig>",
    ])
      expect(readOverrideValue(withOverrideValue(xml, "Planets/Ultra/WorkPerFrame", "512"), "Planets/Ultra/WorkPerFrame")).toBe("512");
  });

  it("leaves out what this version of the game does not have, or has higher itself", () => {
    const v = overrideValues({ sky: "more", planets: "sharper" }, GAME);
    expect([...v.keys()]).toEqual(["Planets/Low/WorkPerFrame", "Planets/Ultra/WorkPerFrame", "Planets/Low/TextureSize"]);
  });
});

describe("the Custom preset", () => {
  const FX = '<Root PresetName="Custom">\r\n\t<LODDistanceScale>1.000000</LODDistanceScale>\r\n\t<HMD>1.0</HMD>\r\n</Root>\r\n';

  it("takes a draw distance as the game writes one, and nothing else changes", () => {
    const on = withLod(FX, lodText(12));
    expect(readLod(on)).toBe("12.000000");
    expect(withLod(on, readLod(FX)!)).toBe(FX);
    expect(readLod("<Root/>")).toBeNull();
  });

  it("is the newest version's", () => {
    expect(newestCustom(["Custom.4.4 - Copy.fxcfg", "Custom.4.9.fxcfg", "Custom.4.10.fxcfg", "Custom.4.5.fxcfg", "Settings.xml"])).toBe("Custom.4.10.fxcfg");
    expect(newestCustom(["Custom.4.4 - Copy.fxcfg"])).toBeNull();
  });
});

it("reads only choices there are", () => {
  expect(readTweaks({ drawDistance: 50, sky: "most", planets: 3 })).toEqual({ drawDistance: null, sky: "most", planets: "off" });
  expect(readTweaks({ planets: "faster" }, { drawDistance: 12, sky: "more", planets: "off" })).toEqual({ drawDistance: 12, sky: "more", planets: "faster" });
  expect(readTweaks(null)).toEqual({ drawDistance: null, sky: "off", planets: "off" });
});
