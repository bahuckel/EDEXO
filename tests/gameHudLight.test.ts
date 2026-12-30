/** The game's own HUD brightness (electron/gameHudLight.cjs): from the preset in use, its newest file, read again when it changed. */
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const { createGameHudLight } = createRequire(import.meta.url)("../electron/gameHudLight.cjs") as { createGameHudLight: (dir?: string | null) => () => number | null };

describe("the game's HUD brightness", () => {
  let dir = "";
  let at = 1_700_000_000;
  beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), "edexo-light-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  /** A file as the game writes it, each a second after the one before. */
  const put = (name: string, text: string) => {
    writeFileSync(path.join(dir, name), text);
    utimesSync(path.join(dir, name), ++at, at);
  };
  const misc = (v: string) => `<?xml version="1.0" encoding="UTF-8" ?>\r\n<Root PresetName="Custom">\r\n\t<DashboardGUIBrightness Value="${v}" />\r\n</Root>\r\n`;

  it("is the one of the preset in use, from its newest file", () => {
    put("StartPreset.start", "Custom\r\n");
    put("Custom.4.1.misc", misc("0.30000000"));
    put("Custom.4.10.misc", misc("0.69000000"));
    put("Custom.4.9.misc", misc("0.20000000"));
    put("Other.4.11.misc", misc("0.10000000"));
    const light = createGameHudLight(dir);
    expect(light()).toBe(0.69);
    put("Custom.4.10.misc", misc("0.35000000"));
    expect(light()).toBe(0.35);
  });

  it("stays what it was while the file is being written, and is read once it is whole", () => {
    put("StartPreset.start", "Custom");
    put("Custom.4.5.misc", misc("0.50000000"));
    const light = createGameHudLight(dir);
    expect(light()).toBe(0.5);
    put("Custom.4.5.misc", "<?xml");
    expect(light()).toBe(0.5);
    put("Custom.4.5.misc", misc("0.80000000"));
    expect(light()).toBe(0.8);
    rmSync(path.join(dir, "Custom.4.5.misc"));
    expect(light()).toBe(null);
  });

  it("keeps within 0 and 1, and is not known without the game", () => {
    put("StartPreset.start", "Custom");
    put("Custom.4.5.misc", misc("7.0"));
    expect(createGameHudLight(dir)()).toBe(1);
    expect(createGameHudLight(path.join(dir, "gone"))()).toBe(null);
    expect(createGameHudLight(null)()).toBe(null);
  });
});
