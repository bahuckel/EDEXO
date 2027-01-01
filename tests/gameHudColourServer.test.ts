/**
 * The game's HUD colour written into GraphicsConfigurationOverride.xml (server/gameHudColour.ts): only the GUIColour
 * block, the commander's own block kept and put back, EDHM first, and the readers told which colour the game shows; and
 * the DLL's file, by which a running game changes it at once.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EDHM_ASIDE } from "../src/server/gameFolderDlls";
import { edhmActiveFolder, effectiveHudMatrix, forgetGameColour, gameColourNow, gameHudColourStatus, previewGameHudColour, setGameHudColour } from "../src/server/gameHudColour";
import { GAME_HUD_PRESETS, matrixForColour } from "../src/shared/gameHudColour";
import { parseHudColourMatrix } from "../src/shared/hudColourMatrix";

let dir: string;
let display: string;
let override: string;
let journals: string;
const savedEnv = process.env.EDEXO_USER_DATA_DIR;
const savedDll = process.env.EDEXO_HUD_DLL_DIR;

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
  process.env.EDEXO_HUD_DLL_DIR = path.join(dir, "dll");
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
  process.env.EDEXO_HUD_DLL_DIR = savedDll;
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

  it("tells a colour an earlier EDEXO worked out another way, and sets it anew", () => {
    writeFileSync(override, OWN);
    setGameHudColour(display, journals, GAME_HUD_PRESETS.red, Date.now(), null);
    expect(gameHudColourStatus(display, journals, null).old).toBe(false);
    const state = path.join(dir, "data", "game-hud-colour.json");
    const before = (s: string) => s.replace(/<MatrixRed>[^<]*</, "<MatrixRed>1.0031, -0.3444, 0.2953<");
    for (const f of [override, state]) writeFileSync(f, before(readFileSync(f, "utf8")));
    expect(gameHudColourStatus(display, journals, null)).toMatchObject({ hex: GAME_HUD_PRESETS.red, old: true, own: false });
    expect(setGameHudColour(display, journals, GAME_HUD_PRESETS.red, Date.now(), null)).toMatchObject({ ok: true, old: false });
    expect(parseHudColourMatrix(readFileSync(override, "utf8"))).toEqual(matrixForColour(GAME_HUD_PRESETS.red));
    setGameHudColour(display, journals, null, Date.now(), null);
    expect(readFileSync(override, "utf8")).toBe(OWN); // still the commander's own underneath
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

describe("gameColourNow (what EDEXO's own colours follow)", () => {
  beforeEach(() => forgetGameColour());
  const empty = '<?xml version="1.0" encoding="UTF-8" ?>\r\n<GraphicsConfig />\r\n';
  const none = () => null;
  /** The channels of "#rrggbb". */
  const rgb = (hex: string | null) => [1, 3, 5].map((i) => parseInt(hex!.slice(i, i + 2), 16));

  it("is null for the game's own oranges, and the colour they are drawn in otherwise", () => {
    writeFileSync(override, empty);
    expect(gameColourNow(display, journals, false, 1_000, none)).toBeNull();
    setGameHudColour(display, journals, GAME_HUD_PRESETS.blue, Date.now(), null);
    forgetGameColour();
    const [r, g, b] = rgb(gameColourNow(display, journals, false, 1_000, none));
    const want = rgb(GAME_HUD_PRESETS.blue);
    const k = b! / want[2]!; // dimmed at most (matrixForColour)
    expect(k).toBeGreaterThan(0.84);
    expect(Math.abs(r! - want[0]! * k) + Math.abs(g! - want[1]! * k)).toBeLessThan(4);
  });

  it("reads a colour of the commander's own too, and none when there is no file at all", () => {
    expect(gameColourNow(display, journals, null, 1_000, none)).toBeNull();
    writeFileSync(override, OWN);
    expect(gameColourNow(display, journals, null, 9_000, none)).toBe("#00c6ff");
  });

  it("waits with a change the running game shows only at its next start", () => {
    writeFileSync(override, empty);
    setGameHudColour(display, journals, GAME_HUD_PRESETS.red, Date.now() + 60_000, null);
    forgetGameColour();
    expect(gameColourNow(display, journals, true, 1_000, none)).toBeNull();
    expect(gameColourNow(display, journals, false, 9_000, none)).not.toBeNull(); // closed: the next start's
  });

  it("is EDHM's theme with EDHM active, and the last colour while a file cannot be read", () => {
    const edhm = path.join(dir, "game");
    mkdirSync(path.join(edhm, "EDHM-ini"), { recursive: true });
    writeFileSync(path.join(edhm, "EDHM-ini", "Startup-Profile.ini"), "z104 = 100\nw206 = 100\nx75 = 100\n");
    writeFileSync(path.join(edhm, "EDHM-ini", "Advanced.ini"), [204, 208, 76].map((n) => `x${n} = 0\ny${n} = 0.5\nz${n} = 1\n`).join(""));
    writeFileSync(override, OWN); // EDHM's comes first
    expect(gameColourNow(display, journals, true, 1_000, () => edhm)).toBe("#00bcff");
    const fails = () => {
      throw new Error("busy");
    };
    expect(gameColourNow(display, journals, true, 9_000, fails)).toBe("#00bcff");
    writeFileSync(override, empty);
    writeFileSync(path.join(edhm, "EDHM-ini", "Startup-Profile.ini"), "w75 = 200\n"); // the game's own orange
    expect(gameColourNow(display, journals, true, 19_000, () => edhm)).toBeNull();
  });

  it("reads the files once for everybody who asks within two seconds", () => {
    writeFileSync(override, empty);
    const edhm = vi.fn(none);
    for (const at of [1_000, 1_500, 2_900]) gameColourNow(display, journals, false, at, edhm);
    expect(edhm).toHaveBeenCalledTimes(1);
    gameColourNow(display, journals, false, 3_100, edhm);
    expect(edhm).toHaveBeenCalledTimes(2);
  });

  it("takes the EDHM that EDHM-UI is set to when two games have one", () => {
    const [a, b] = ["horizons", "odyssey"].map((n) => {
      const d = path.join(dir, n);
      mkdirSync(d);
      writeFileSync(path.join(d, "d3d11.dll"), "3DMigoto");
      writeFileSync(path.join(d, "d3dx.ini"), "[System]\r\n");
      return d;
    }) as [string, string];
    expect(edhmActiveFolder(() => [a, b], b)).toBe(b);
    expect(edhmActiveFolder(() => [a, b], null)).toBe(a);
    expect(edhmActiveFolder(() => [], b)).toBeNull();
    // Set aside in the one the switch is about: EDEXO colours the HUD, whatever lies in the other.
    renameSync(path.join(a, "d3d11.dll"), path.join(a, EDHM_ASIDE));
    expect(edhmActiveFolder(() => [a, b], a)).toBeNull();
    expect(edhmActiveFolder(() => [a, b], null)).toBeNull();
    expect(edhmActiveFolder(() => [a, b], b)).toBe(b);
  });
});

describe("in the running game, through EDEXO's DLL", () => {
  const ini = () => path.join(dir, "dll", "game_colour.ini");
  const seen = () => path.join(dir, "dll", "game_colour.seen");
  /** As the DLL writes it. */
  const tells = (shown: string, found = 1) => writeFileSync(seen(), `; edexo_hud.dll\r\nfound = ${found}\r\ngame = 1 0 0 0 1 0 0 0 1\r\nshown = ${shown}\r\n`);

  it("gives the DLL the file's matrix, and the one from before when it is taken off", () => {
    writeFileSync(override, OWN);
    setGameHudColour(display, journals, null, Date.now(), null);
    expect(existsSync(ini())).toBe(false); // never used: nothing of ours there
    setGameHudColour(display, journals, GAME_HUD_PRESETS.blue, Date.now(), null);
    expect(readFileSync(ini(), "utf8")).toContain(`\r\ncolour = 1\r\nmatrix = ${matrixForColour(GAME_HUD_PRESETS.blue)!.flat().join(" ")}\r\n`);
    setGameHudColour(display, journals, null, Date.now(), null);
    expect(readFileSync(ini(), "utf8")).toContain("\r\ncolour = back\r\nmatrix = 0 0.47 1 0 0.37 0 1 0 0\r\n");
  });

  it("shows a colour being picked without touching the game's file", () => {
    writeFileSync(override, OWN);
    previewGameHudColour("#00ff88", null);
    expect(readFileSync(ini(), "utf8")).toContain("colour = 1");
    expect(readFileSync(override, "utf8")).toBe(OWN);
    previewGameHudColour("#3d9cff", "X:/game");
    expect(readFileSync(ini(), "utf8")).toContain(matrixForColour("#00ff88")!.flat().join(" "));
  });

  it("still waits for the game's next start when the session goes on in a second journal file", async () => {
    const moment = () => new Promise((r) => setTimeout(r, 40));
    writeFileSync(override, OWN);
    await moment();
    expect(setGameHudColour(display, journals, GAME_HUD_PRESETS.red, Date.now(), null).pending).toBe(true);
    const own = parseHudColourMatrix(OWN);
    await moment();
    writeFileSync(path.join(journals, "Journal.2026-12-20T100000.02.log"), "{}\n");
    expect(gameHudColourStatus(display, journals, null).pending).toBe(true);
    expect(effectiveHudMatrix(display, journals, matrixForColour(GAME_HUD_PRESETS.red))).toEqual({ matrix: own, managed: true });
    writeFileSync(path.join(journals, "Journal.2026-12-20T180000.01.log"), "{}\n");
    expect(gameHudColourStatus(display, journals, null).pending).toBe(false);
  });

  it("knows from the DLL what is on the screen, and that nothing waits for the next start", () => {
    writeFileSync(override, '<?xml version="1.0" encoding="UTF-8" ?>\r\n<GraphicsConfig />\r\n');
    const later = Date.now() + 60_000;
    expect(setGameHudColour(display, journals, GAME_HUD_PRESETS.red, later, null)).toMatchObject({ pending: true, live: false, message: expect.stringContaining("next start") });
    const red = matrixForColour(GAME_HUD_PRESETS.red)!;
    tells(red.flat().join(" "));
    expect(gameHudColourStatus(display, journals, null)).toMatchObject({ pending: false, live: true });
    expect(effectiveHudMatrix(display, journals, null)).toEqual({ matrix: red, managed: true });
    expect(setGameHudColour(display, journals, GAME_HUD_PRESETS.blue, later, null).message).toBe("Set.");
    tells("1 0 0 0 1 0 0 0 1");
    expect(effectiveHudMatrix(display, journals, red)).toEqual({ matrix: null, managed: true });
    // found nothing, or left behind by a game that has closed: as without the DLL
    tells("", 0);
    expect(gameHudColourStatus(display, journals, null)).toMatchObject({ pending: true, live: false });
    tells(red.flat().join(" "));
    utimesSync(seen(), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    expect(gameHudColourStatus(display, journals, null).live).toBe(false);
    expect(effectiveHudMatrix(display, journals, red).matrix).toBeNull();
  });
});
