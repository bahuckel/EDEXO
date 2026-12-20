/**
 * The game's HUD colour written into GraphicsConfigurationOverride.xml (server/gameHudColour.ts, owner 2026-12-20):
 * only the GUIColour block, the commander's own block kept and put back, EDHM first, and the readers told which colour
 * the game shows until its next start.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { effectiveHudMatrix, gameHudColourStatus, setGameHudColour } from "../src/server/gameHudColour";
import { GAME_HUD_PRESETS, matrixForColour } from "../src/shared/gameHudColour";
import { parseHudColourMatrix } from "../src/shared/hudColourMatrix";

let dir: string;
let display: string;
let override: string;
let journals: string;
const savedEnv = process.env.EDEXO_USER_DATA_DIR;

const OWN = [
  '<?xml version="1.0" encoding="UTF-8" ?>',
  "<GraphicsConfig>",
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
].join("\r\n");

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "edexo-gamehud-"));
  process.env.EDEXO_USER_DATA_DIR = path.join(dir, "data");
  display = path.join(dir, "DisplaySettings.xml");
  override = path.join(dir, "GraphicsConfigurationOverride.xml");
  journals = path.join(dir, "journals");
  writeFileSync(display, "<DisplayConfig />");
  mkdirSync(journals);
  writeFileSync(path.join(journals, "Journal.2026-12-20T100000.01.log"), "{}\n");
});
afterEach(() => {
  if (savedEnv === undefined) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = savedEnv;
});

describe("setGameHudColour", () => {
  it("writes the block into an empty file and reports the colour", () => {
    writeFileSync(override, '<?xml version="1.0" encoding="UTF-8" ?>\r\n<GraphicsConfig />\r\n');
    const r = setGameHudColour(display, journals, GAME_HUD_PRESETS.red, Date.now(), null);
    expect(r.ok).toBe(true);
    expect(parseHudColourMatrix(readFileSync(override, "utf8"))).toEqual(matrixForColour(GAME_HUD_PRESETS.red));
    const s = gameHudColourStatus(display, journals, null);
    expect(s.hex).toBe(GAME_HUD_PRESETS.red);
    expect(s.own).toBe(false);
    expect(s.support).toBe("undo");
  });

  it("keeps the commander's own colour and puts it back on Off", () => {
    writeFileSync(override, OWN);
    expect(gameHudColourStatus(display, journals, null).own).toBe(true);
    setGameHudColour(display, journals, GAME_HUD_PRESETS.blue, Date.now(), null);
    setGameHudColour(display, journals, GAME_HUD_PRESETS.yellow, Date.now(), null);
    expect(parseHudColourMatrix(readFileSync(override, "utf8"))).toEqual(matrixForColour(GAME_HUD_PRESETS.yellow));
    // A copy of the whole file as it was.
    expect(readFileSync(path.join(dir, "data", "GraphicsConfigurationOverride.before-edexo.xml"), "utf8")).toBe(OWN);
    setGameHudColour(display, journals, null, Date.now(), null);
    expect(readFileSync(override, "utf8")).toBe(OWN);
    expect(gameHudColourStatus(display, journals, null).hex).toBeNull();
  });

  it("leaves a block the commander changed since alone on Off", () => {
    writeFileSync(override, '<?xml version="1.0" encoding="UTF-8" ?>\r\n<GraphicsConfig />\r\n');
    setGameHudColour(display, journals, GAME_HUD_PRESETS.red, Date.now(), null);
    writeFileSync(override, OWN); // edited by hand meanwhile
    setGameHudColour(display, journals, null, Date.now(), null);
    expect(readFileSync(override, "utf8")).toBe(OWN);
  });

  it("writes nothing with EDHM active, and takes a block of its own out", () => {
    writeFileSync(override, '<?xml version="1.0" encoding="UTF-8" ?>\r\n<GraphicsConfig />\r\n');
    setGameHudColour(display, journals, GAME_HUD_PRESETS.red, Date.now(), null);
    const r = setGameHudColour(display, journals, GAME_HUD_PRESETS.blue, Date.now(), "X:/game");
    expect(r.ok).toBe(false);
    expect(r.edhm).toBe("X:/game");
    expect(r.message).toContain("EDHM is active");
    expect(readFileSync(override, "utf8")).not.toContain("GUIColour");
  });

  it("refuses a colour that is not #RRGGBB", () => {
    expect(setGameHudColour(display, journals, "red", Date.now(), null).ok).toBe(false);
  });
});

describe("effectiveHudMatrix (what the screen readers undo)", () => {
  it("keeps the colour the game started with until its next start, then the file's", () => {
    writeFileSync(override, OWN);
    // Written after the game started: it still shows the commander's own colour.
    setGameHudColour(display, journals, GAME_HUD_PRESETS.red, Date.now() + 60_000, null);
    const fileM = parseHudColourMatrix(readFileSync(override, "utf8"));
    expect(effectiveHudMatrix(display, journals, fileM)).toEqual({ matrix: parseHudColourMatrix(OWN), managed: true });
    // Written before the game's last start: the file's colour is on screen.
    setGameHudColour(display, journals, GAME_HUD_PRESETS.blue, Date.now() - 60_000, null);
    const fileB = parseHudColourMatrix(readFileSync(override, "utf8"));
    expect(effectiveHudMatrix(display, journals, fileB)).toEqual({ matrix: matrixForColour(GAME_HUD_PRESETS.blue), managed: true });
  });

  it("is the file's own matrix when EDEXO never wrote", () => {
    writeFileSync(override, OWN);
    const m = parseHudColourMatrix(OWN);
    expect(effectiveHudMatrix(display, journals, m)).toEqual({ matrix: m, managed: false });
  });
});
