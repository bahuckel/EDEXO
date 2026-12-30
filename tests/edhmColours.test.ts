/**
 * EDHM's pitch box colours from its own files (owner 2026-11-07: read the ini instead of photographing every theme).
 */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { edhmColour, edhmTargetText, edhmThemeColour, parseEdhmIni, readEdhmColours } from "../src/server/edhmColours.js";

const homes: string[] = [];
afterEach(() => {
  for (const h of homes.splice(0)) rmSync(h, { recursive: true, force: true });
});

/** A home with EDHM-UI pointing at a game folder that has EDHM (d3dx.ini) and an Advanced.ini. */
function home(advanced: string, withD3dx = true, startup?: string): { home: string; ini: string; startup: string } {
  const h = mkdtempSync(join(tmpdir(), "edexo-edhm-"));
  homes.push(h);
  const game = join(h, "game");
  mkdirSync(join(game, "EDHM-ini"), { recursive: true });
  if (withD3dx) writeFileSync(join(game, "d3dx.ini"), "");
  writeFileSync(join(game, "EDHM-ini", "Advanced.ini"), advanced);
  if (startup != null) writeFileSync(join(game, "EDHM-ini", "Startup-Profile.ini"), startup);
  mkdirSync(join(h, "EDHM_UI"));
  writeFileSync(
    join(h, "EDHM_UI", "Settings.json"),
    JSON.stringify({
      ActiveInstance: "Steam (Odyssey (Live))",
      GameInstances: [{ instance: "Steam", games: [{ instance: "Steam (Odyssey (Live))", path: game }] }],
    }),
  );
  return { home: h, ini: join(game, "EDHM-ini", "Advanced.ini"), startup: join(game, "EDHM-ini", "Startup-Profile.ini") };
}

const ORANGE_RETICLE = "; Main\nx209 = 1\ny209 = 0.3763\nz209 = 0\nw209 = 1\n; Text in reticle boxes\nx95 = 1\ny95 = 1\nz95 = 1\nw95 = 1\n";

const ini = (...lines: string[]) => `${lines.join("\n")}\n`;

describe("EDHM's ini colours", () => {
  it("are linear channels shown through the sRGB curve (EDHM-UI's 165 orange is stored as 0.3763)", () => {
    expect(edhmColour(parseEdhmIni(ORANGE_RETICLE), 209)).toEqual([255, 165, 0]);
    expect(edhmColour(parseEdhmIni(ORANGE_RETICLE), 95)).toEqual([255, 255, 255]);
    expect(edhmColour(parseEdhmIni("x95 = 1\ny95 = 1\n"), 95)).toBeNull();
  });

  it("are read from the game EDHM-UI names, and again when the file changes (F11 in game)", () => {
    const { home: h, ini } = home(ORANGE_RETICLE);
    expect(readEdhmColours(h)).toEqual({ pitchText: [255, 255, 255], pitchFrame: [255, 165, 0], targetText: null });
    writeFileSync(ini, ORANGE_RETICLE.replace("y209 = 0.3763", "y209 = 1").replace("z209 = 0", "z209 = 1"));
    const later = new Date(Date.now() + 5000);
    utimesSync(ini, later, later);
    expect(readEdhmColours(h)?.pitchFrame).toEqual([255, 255, 255]);
  });

  it("give the main text colour by Startup-Profile's w75: custom x77, the XML matrix over the game's orange, or none", () => {
    const advanced = parseEdhmIni(ini("x77 = 0", "y77 = 0.5", "z77 = 1"));
    // His Interstellar Ultra Blue's matrix: the game's orange comes out cyan (the distance reader learned 4, 249, 250).
    const xml = parseEdhmIni(
      ini("x150 = 0.03", "y150 = 0.41", "z150 = 1.32", "x151 = 0", "y151 = 0.75", "z151 = -0.91", "x152 = 1.2", "y152 = -0.15", "z152 = -0.16"),
    );
    expect(edhmTargetText(parseEdhmIni("w75 = 100"), advanced, xml)).toEqual([0, 188, 255]);
    expect(edhmTargetText(parseEdhmIni("w75 = 199"), advanced, xml)).toEqual([48, 217, 252]);
    expect(edhmTargetText(parseEdhmIni("w75 = 199"), advanced, new Map())).toBeNull();
    expect(edhmTargetText(parseEdhmIni("w75 = 200"), advanced, xml)).toBeNull();
    expect(edhmTargetText(new Map(), advanced, xml)).toBeNull();
  });

  it("name a theme by what most of its lines, bars and icons share, not by its white text", () => {
    const GREEN = [0.2961, 1, 0.2232];
    const WHITE = [0.8, 0.8, 0.8];
    const VIOLET = [0.2, 0.1, 1];
    const colours = (c: Record<number, number[]>) => parseEdhmIni(Object.entries(c).flatMap(([n, v]) => v.map((x, i) => `${"xyz"[i]}${n} = ${x}`)).join("\n"));
    const modes = (n: number) => parseEdhmIni(["w75", "z104", "w206", "x75", "y106", "x136", "x141", "z75"].map((k) => `${k} = ${n}`).join("\n"));
    const theme = (c: Record<number, number[]>, startup = modes(100), xml = new Map<string, number>()) => edhmThemeColour(startup, colours(c), xml);
    const all = (v: number[]) => ({ 77: WHITE, 204: v, 208: v, 76: v, 237: v, 221: v, 55: v, 53: v });

    expect(theme({ ...all(GREEN), 53: VIOLET, 221: VIOLET })).toEqual([148, 255, 130]);
    expect(theme({ ...all(WHITE), 77: [1, 0, 0] })).toEqual([255, 0, 0]); // hardly a colour: the text's
    expect(theme({ ...all(WHITE), 221: GREEN })).toEqual([231, 231, 231]); // one bar does not make it a green theme
    expect(theme({ ...all(WHITE), 221: GREEN, 237: GREEN })).toEqual([148, 255, 130]);
    expect(theme(all([0.01, 0.01, 0]))).toEqual([231, 231, 231]); // too dark to have a colour
    // The game's own orange, whatever Advanced holds for the day the parts are switched on.
    expect(theme(all(GREEN), modes(200))).toBeNull();
    // Its orange through the XML matrix.
    const xml = parseEdhmIni("x150 = 0\ny150 = 1\nz150 = 0\nx151 = 0\ny151 = 0\nz151 = 0\nx152 = 0\ny152 = 0\nz152 = 0");
    expect(theme(all(VIOLET), modes(199), xml)).toEqual([0, 255, 0]);
    // The matrix tints what has no colour of its own, so it counts beside the one coloured bar.
    expect(theme({ ...all(WHITE), 221: GREEN }, modes(100), xml)).toEqual([148, 255, 130]);
  });

  it("re-read the main text colour when Startup-Profile changes", () => {
    const { home: h, startup } = home(ORANGE_RETICLE + ini("x77 = 1", "y77 = 1", "z77 = 1"), true, "w75 = 200");
    expect(readEdhmColours(h)?.targetText).toBeNull();
    writeFileSync(startup, "w75 = 100");
    const later = new Date(Date.now() + 5000);
    utimesSync(startup, later, later);
    expect(readEdhmColours(h)?.targetText).toEqual([255, 255, 255]);
  });

  it("are none without EDHM in the game folder, or without EDHM-UI", () => {
    expect(readEdhmColours(home(ORANGE_RETICLE, false).home)).toBeNull();
    const bare = mkdtempSync(join(tmpdir(), "edexo-edhm-"));
    homes.push(bare);
    expect(readEdhmColours(bare)).toBeNull();
  });
});
