/**
 * The game's settings files as EDEXO changes them (server/gameSettings.ts): the Custom preset only while the game is
 * closed and put in again when the game set it back, the override at once, the commander's own values left alone, and
 * dated copies that can be put back a folder at a time.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gameHudColourStatus, setGameHudColour } from "../src/server/gameHudColour";
import { createGameSettings, type GameSettings } from "../src/server/gameSettings";
import { COPIES_KEPT, copyGameSettings, gameSettingsCopies } from "../src/server/gameSettingsCopies";
import { readLod, readOverrideValue, withOverrideValue } from "../src/shared/gameTweaks";
import { GAME_HUD_PRESETS } from "../src/shared/gameHudColour";

let dir: string;
let options: string;
let running: boolean | null;
let clock: number;
let settings: GameSettings;
let tellGame: (running: boolean) => void;
const savedData = process.env.EDEXO_USER_DATA_DIR;

const at = (...p: string[]) => path.join(options, ...p);
const text = (...p: string[]) => readFileSync(at(...p), "utf8");
const put = (body: string, ...p: string[]) => {
  mkdirSync(path.dirname(at(...p)), { recursive: true });
  writeFileSync(at(...p), body);
};
const preset = (lod: string) => `<Root PresetName="Custom">\r\n\t<AAMode>0</AAMode>\r\n\t<LODDistanceScale>${lod}</LODDistanceScale>\r\n</Root>\r\n`;
const PLAIN = '<?xml version="1.0" encoding="UTF-8" ?>\r\n<GraphicsConfig />\r\n';
const drawn = () => readLod(text("Graphics", "Custom.4.5.fxcfg"));
const override = () => text("Graphics", "GraphicsConfigurationOverride.xml");

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "edexo-gameset-"));
  process.env.EDEXO_USER_DATA_DIR = path.join(dir, "data");
  mkdirSync(path.join(dir, "data"));
  mkdirSync(path.join(dir, "journals"));
  options = path.join(dir, "Options");
  put("<DisplayConfig />", "Graphics", "DisplaySettings.xml");
  put("<GraphicsOptions><PresetName>Custom</PresetName></GraphicsOptions>", "Graphics", "Settings.xml");
  put(preset("0.900000"), "Graphics", "Custom.4.4.fxcfg");
  put(preset("1.000000"), "Graphics", "Custom.4.5.fxcfg");
  put(PLAIN, "Graphics", "GraphicsConfigurationOverride.xml");
  put("<Root><Jump>Key_J</Jump></Root>", "Bindings", "Custom.4.2.binds");
  put("options", "Player", "Custom.4.5.misc");
  running = false;
  clock = Date.now();
  settings = createGameSettings({
    displaySettingsFile: () => at("Graphics", "DisplaySettings.xml"),
    journalDir: () => path.join(dir, "journals"),
    dataDir: path.join(dir, "data"),
    isGameRunning: () => Promise.resolve(running),
    gameGraphics: () => null,
    now: () => new Date((clock += 1000)),
    log: () => undefined,
  });
});
afterEach(() => {
  settings.stop();
  vi.useRealTimers();
  if (savedData === undefined) delete process.env.EDEXO_USER_DATA_DIR;
  else process.env.EDEXO_USER_DATA_DIR = savedData;
  rmSync(dir, { recursive: true, force: true });
});
const start = async () => {
  settings.start((cb) => {
    tellGame = cb;
    return () => undefined;
  });
  await vi.waitFor(() => expect(true).toBe(true));
};

describe("an override file that cannot be used", () => {
  const damaged = "<GraphicsConfig>\r\n  <Bloom><High><GlareScale>0.02</GlareScale></High></Bloom>\r\n";

  it("is left as it is when it is damaged, by the sky and by the HUD colour", async () => {
    put(damaged, "Graphics", "GraphicsConfigurationOverride.xml");
    const r = await settings.set({ sky: "more" });
    expect([r.ok, r.tweaks.sky]).toEqual([false, "off"]);
    expect(r.message).toContain("is damaged");
    const c = setGameHudColour(at("Graphics", "DisplaySettings.xml"), path.join(dir, "journals"), "#3b9bff", undefined, null);
    expect([c.ok, c.hex]).toEqual([false, null]);
    expect(c.message).toContain("is damaged");
    expect(override()).toBe(damaged);
    // The draw distance is in another file.
    expect((await settings.set({ drawDistance: 8 })).ok).toBe(true);
    expect(Number(drawn())).toBe(8);
  });

  it("is not taken for an empty one when it cannot be read", async () => {
    const file = at("Graphics", "GraphicsConfigurationOverride.xml");
    rmSync(file);
    mkdirSync(file); // reading it fails, though it is there
    const r = await settings.set({ planets: "faster" });
    expect([r.ok, r.tweaks.planets]).toEqual([false, "off"]);
    expect(r.message).toContain("cannot be read");
  });

  it("is made when there is none, or an empty one", async () => {
    for (const empty of [null, "", '<?xml version="1.0" encoding="UTF-8" ?>\r\n']) {
      if (empty === null) rmSync(at("Graphics", "GraphicsConfigurationOverride.xml"));
      else put(empty, "Graphics", "GraphicsConfigurationOverride.xml");
      expect((await settings.set({ sky: "more" })).ok).toBe(true);
      expect(readOverrideValue(override(), "GalaxyMap/High/NebulasCount")).toBe("64");
      await settings.set({ sky: "off" });
    }
  });
});

describe("the draw distance", () => {
  it("goes into the newest version's preset, and back to what was there", async () => {
    const r = await settings.set({ drawDistance: 12 });
    expect(r).toMatchObject({ ok: true, draw: "in", preset: "Custom", running: false });
    expect(drawn()).toBe("12.000000");
    expect(text("Graphics", "Custom.4.5.fxcfg")).toBe(preset("12.000000"));
    expect(text("Graphics", "Custom.4.4.fxcfg")).toBe(preset("0.900000"));
    await settings.set({ drawDistance: 4 });
    expect(drawn()).toBe("4.000000");
    expect((await settings.set({ drawDistance: null })).draw).toBe("off");
    expect(text("Graphics", "Custom.4.5.fxcfg")).toBe(preset("1.000000"));
  });

  it("waits while the game runs, and goes in once its process is gone", async () => {
    vi.useFakeTimers();
    running = true;
    await start();
    expect((await settings.set({ drawDistance: 8 })).draw).toBe("waiting");
    expect(drawn()).toBe("1.000000");
    tellGame(false); // the journal says so; the process still closes
    await vi.advanceTimersByTimeAsync(3_500);
    expect(drawn()).toBe("1.000000");
    running = false;
    await vi.advanceTimersByTimeAsync(3_500);
    expect(drawn()).toBe("8.000000");
    expect((await settings.status()).draw).toBe("in");
  });

  it("goes in too when once nobody could tell whether the game still ran", async () => {
    vi.useFakeTimers();
    running = true;
    await start();
    await settings.set({ drawDistance: 8 });
    running = null;
    tellGame(false);
    await vi.advanceTimersByTimeAsync(3_500);
    expect(drawn()).toBe("1.000000");
    running = false;
    await vi.advanceTimersByTimeAsync(3_500);
    expect(drawn()).toBe("8.000000");
  });

  it("is put in again when the game set it back or began a new version's file", async () => {
    await start();
    await settings.set({ drawDistance: 12 });
    put(preset("1.500000"), "Graphics", "Custom.4.5.fxcfg"); // its graphics menu
    tellGame(false);
    await vi.waitFor(() => expect(drawn()).toBe("12.000000"));
    put(preset("1.000000"), "Graphics", "Custom.4.6.fxcfg");
    tellGame(false);
    await vi.waitFor(() => expect(readLod(text("Graphics", "Custom.4.6.fxcfg"))).toBe("12.000000"));
    await settings.set({ drawDistance: null });
    expect(readLod(text("Graphics", "Custom.4.6.fxcfg"))).toBe("1.000000");
  });

  it("leaves a value set since by the game or by hand when it is switched off", async () => {
    await settings.set({ drawDistance: 12 });
    put(preset("2.000000"), "Graphics", "Custom.4.5.fxcfg");
    await settings.set({ drawDistance: null });
    expect(drawn()).toBe("2.000000");
    expect((await settings.status()).draw).toBe("off");
  });

  it("writes nothing when nobody can tell whether the game runs, and says when there is no preset", async () => {
    running = null;
    expect((await settings.set({ drawDistance: 12 })).draw).toBe("waiting");
    expect(drawn()).toBe("1.000000");
    for (const f of ["Custom.4.4.fxcfg", "Custom.4.5.fxcfg"]) rmSync(at("Graphics", f));
    expect((await settings.status()).draw).toBe("missing");
  });
});

describe("the size of a high-resolution screenshot", () => {
  const xml = (n: string) => `<GraphicsOptions>\r\n\t<PresetName>Custom</PresetName>\r\n\t<HighResScreenCapScale>${n}</HighResScreenCapScale>\r\n</GraphicsOptions>\r\n`;
  const now = () => text("Graphics", "Settings.xml");

  it("goes into the game's Settings.xml while it is closed, beside the draw distance, and back to what was there", async () => {
    put(xml("5"), "Graphics", "Settings.xml");
    running = true;
    expect(await settings.set({ shotScale: 2, drawDistance: 8 })).toMatchObject({ ok: true, shots: "waiting", draw: "waiting", shotsProblem: null });
    expect(now()).toBe(xml("5"));
    running = false;
    await start();
    await vi.waitFor(() => expect(now()).toBe(xml("2")));
    expect(Number(drawn())).toBe(8);
    expect((await settings.status()).shots).toBe("in");
    // The graphics menu applied: the game writes its own again, and EDEXO its value once the game has closed.
    put(xml("4"), "Graphics", "Settings.xml");
    expect((await settings.status()).shots).toBe("waiting");
    tellGame(false);
    await vi.waitFor(() => expect(now()).toBe(xml("2")));
    expect(await settings.set({ shotScale: 3 })).toMatchObject({ shots: "in", draw: "in" });
    expect(now()).toBe(xml("3"));
    expect((await settings.set({ shotScale: null })).shots).toBe("off");
    expect(now()).toBe(xml("4"));
    expect(Number(drawn())).toBe(8); // the other one is left in
  });

  it("goes back with a copy of the graphics, and says so when the file has no such line", async () => {
    expect((await settings.set({ shotScale: 2 })).shots).toBe("missing");
    put(xml("4"), "Graphics", "Settings.xml");
    await settings.set({});
    expect(now()).toBe(xml("2"));
    await settings.copyNow();
    const id = (await settings.status()).copies[0]!.id;
    await settings.set({ shotScale: null });
    expect(now()).toBe(xml("4"));
    expect((await settings.putBack(id, "Graphics")).ok).toBe(true);
    expect(now()).toBe(xml("4")); // today's choice: the game's own, not the 2 of the copy
  });

  it.runIf(process.platform === "win32")("one file that cannot be written does not keep the other from it", async () => {
    put(xml("4"), "Graphics", "Settings.xml");
    chmodSync(at("Graphics", "Custom.4.5.fxcfg"), 0o444);
    const r = await settings.set({ shotScale: 2, drawDistance: 8 });
    expect(r).toMatchObject({ ok: false, shots: "in", shotsProblem: null, draw: "waiting" });
    expect(r.drawProblem).toContain("read-only");
    expect(now()).toBe(xml("2"));
    chmodSync(at("Graphics", "Custom.4.5.fxcfg"), 0o666);
  });
});

describe("a run cut short", () => {
  const state = () => path.join(dir, "data", "game-settings.json");
  const cut = (change: (s: Record<string, unknown>) => void) => {
    const s = JSON.parse(readFileSync(state(), "utf8")) as Record<string, unknown>;
    change(s);
    writeFileSync(state(), JSON.stringify(s));
  };

  it("before the draw distance was written, or after, still knows its own value", async () => {
    await settings.set({ drawDistance: 12 });
    cut((s) => Object.assign(s, { tweaks: { ...(s.tweaks as object), drawDistance: 4 }, lod: "4.000000", lodWas: "12.000000" }));
    await settings.set({ drawDistance: null });
    expect(drawn()).toBe("1.000000");
    await settings.set({ drawDistance: 12 });
    cut((s) => Object.assign(s, { lodWas: "4.000000" }));
    await settings.set({ drawDistance: null });
    expect(drawn()).toBe("1.000000");
  });

  it("before the sky was written, or after, still knows its own values", async () => {
    await settings.set({ sky: "more" });
    const more = override();
    await settings.set({ sky: "most" });
    cut((s) => Object.assign(s, { was: { ...(s.written as Record<string, string>), "GalaxyMap/High/StarInstanceCount": "12000", "GalaxyMap/High/NebulasCount": "64" } }));
    await settings.set({ sky: "more" }); // the file held the newer ones
    expect(override()).toBe(more);
    expect(JSON.parse(readFileSync(state(), "utf8"))).not.toHaveProperty("was");
    await settings.set({ sky: "off" });
    expect(readOverrideValue(override(), "GalaxyMap/High/StarInstanceCount")).toBeNull();
  });
});

describe("a file that cannot be written", () => {
  it.runIf(process.platform === "win32")("is named with the reason, and what EDEXO knows stays true", async () => {
    chmodSync(at("Graphics", "Custom.4.5.fxcfg"), 0o444);
    const r = await settings.set({ drawDistance: 12 });
    expect(r).toMatchObject({ ok: false, draw: "waiting", running: false });
    expect(r.message).toContain("Custom.4.5.fxcfg cannot be written: it is read-only");
    expect([r.drawProblem, r.message.includes(dir)]).toEqual([r.message, false]);
    chmodSync(at("Graphics", "Custom.4.5.fxcfg"), 0o666);
    expect(await settings.set({})).toMatchObject({ ok: true, draw: "in", drawProblem: null });
    chmodSync(at("Graphics", "GraphicsConfigurationOverride.xml"), 0o444);
    const sky = await settings.set({ sky: "more" });
    expect([sky.ok, sky.tweaks.sky, sky.nextStart]).toEqual([false, "off", false]);
    const c = setGameHudColour(at("Graphics", "DisplaySettings.xml"), null, GAME_HUD_PRESETS.red, clock, null);
    expect([c.ok, c.hex]).toEqual([false, null]);
    expect(c.message).toContain("read-only");
    chmodSync(at("Graphics", "GraphicsConfigurationOverride.xml"), 0o666);
  });
});

describe("the sky and the planets", () => {
  it("leave every other byte of a file from an old editor as it was", async () => {
    const file = at("Graphics", "GraphicsConfigurationOverride.xml");
    const old = Buffer.from("<GraphicsConfig>\r\n  <!-- f\xfcr mich -->\r\n</GraphicsConfig>\r\n", "latin1");
    writeFileSync(file, old);
    await settings.set({ sky: "more" });
    setGameHudColour(at("Graphics", "DisplaySettings.xml"), null, GAME_HUD_PRESETS.red, clock, null);
    expect(readFileSync(file).includes(Buffer.from([0x66, 0xfc, 0x72]))).toBe(true);
    await settings.set({ sky: "off" });
    setGameHudColour(at("Graphics", "DisplaySettings.xml"), null, null, clock, null);
    expect(readFileSync(file).equals(old)).toBe(true);
  });

  it("go into the override at once, beside the HUD colour, and out again to the letter", async () => {
    running = true;
    setGameHudColour(at("Graphics", "DisplaySettings.xml"), null, GAME_HUD_PRESETS.blue, clock, null);
    const before = override();
    await settings.set({ sky: "more" });
    const r = await settings.set({ planets: "faster" });
    expect(r.kept).toEqual([]);
    expect(readOverrideValue(override(), "GalaxyMap/High/StarInstanceCount")).toBe("12000");
    expect(readOverrideValue(override(), "Planets/Ultra/WorkPerFrame")).toBe("512");
    expect(gameHudColourStatus(at("Graphics", "DisplaySettings.xml"), null, null).hex).toBe(GAME_HUD_PRESETS.blue);
    await settings.set({ sky: "most" });
    expect(readOverrideValue(override(), "GalaxyMap/High/StarInstanceCount")).toBe("32000");
    await settings.set({ sky: "off", planets: "off" });
    expect(override()).toBe(before);
  });

  it("so do less glare, no flares and no streaks, each on its own", async () => {
    const at = (p: Parameters<typeof readOverrideValue>[1]) => readOverrideValue(override(), p);
    await settings.set({ lessGlare: true, noStreaks: true });
    expect([at("Bloom/Ultra/GlareScale"), at("Trails/High/EnableStarTrails"), at("LensFlares/High/Enabled")]).toEqual(["0.01", "0", null]);
    const r = await settings.set({ noFlares: true, lessGlare: false });
    expect([at("Bloom/Ultra/GlareScale"), at("Trails/High/EnableStarTrails"), at("LensFlares/High/Enabled")]).toEqual([null, "0", "false"]);
    expect(r.tweaks).toMatchObject({ lessGlare: false, noFlares: true, noStreaks: true });
    await settings.set({ noFlares: false, noStreaks: false });
    expect(override()).not.toMatch(/Bloom|LensFlares|Trails/);
  });

  it("leave a value of the commander's own alone, on and off, and name it", async () => {
    const own = '<GraphicsConfig>\r\n  <Planets>\r\n    <Ultra>\r\n      <WorkPerFrame>400</WorkPerFrame>\r\n    </Ultra>\r\n  </Planets>\r\n</GraphicsConfig>\r\n';
    put(own, "Graphics", "GraphicsConfigurationOverride.xml");
    const r = await settings.set({ planets: "faster" });
    expect(r.kept).toEqual(["Planets/Ultra/WorkPerFrame"]);
    expect(readOverrideValue(override(), "Planets/Ultra/WorkPerFrame")).toBe("400");
    expect(readOverrideValue(override(), "Planets/High/WorkPerFrame")).toBe("512");
    await settings.set({ planets: "off" });
    expect(override()).toBe(own);
  });

  it("show from the next start of a game that was running already", async () => {
    writeFileSync(path.join(dir, "journals", "Journal.2026-12-20T100000.01.log"), "{}\n");
    running = true;
    clock = Date.now() + 5_000;
    expect((await settings.set({ sky: "more" })).nextStart).toBe(true);
    running = false;
    expect((await settings.status()).nextStart).toBe(false);
  });

  it("are put in anew at the start when this EDEXO has another value than the one that set them", async () => {
    await settings.set({ lessGlare: true, noFlares: true });
    settings.stop();
    // As an EDEXO before this one left them; the flares on High are the commander's since.
    const state = path.join(dir, "data", readdirSync(path.join(dir, "data")).find((f) => /game-settings.*\.json$/.test(f))!);
    writeFileSync(state, readFileSync(state, "utf8").replaceAll('"0.01"', '"0.0225"'));
    const file = at("Graphics", "GraphicsConfigurationOverride.xml");
    writeFileSync(file, withOverrideValue(override().replaceAll(">0.01<", ">0.0225<"), "LensFlares/High/Enabled", "true"));
    await start();
    expect(readOverrideValue(override(), "Bloom/Medium/GlareScale")).toBe("0.01");
    expect(readOverrideValue(override(), "LensFlares/High/Enabled")).toBe("true");
    // Nothing to renew: the file is left alone.
    const kept = override();
    settings.stop();
    await start();
    expect(override()).toBe(kept);
  });

  it("are not touched before anything is switched on", async () => {
    await start();
    await settings.set({});
    expect(override()).toBe(PLAIN);
    expect(text("Graphics", "Custom.4.5.fxcfg")).toBe(preset("1.000000"));
  });

  it("say so when the game has never run on this PC", async () => {
    rmSync(options, { recursive: true });
    const r = await settings.set({ sky: "more" });
    expect(r).toMatchObject({ ok: false, found: false });
    expect(existsSync(options)).toBe(false);
  });
});

describe("the copies", () => {
  it("are made before EDEXO changes anything, and after the game changed something", async () => {
    await settings.set({ drawDistance: 12, sky: "more" });
    let s = await settings.status();
    expect(s.copies.length).toBeGreaterThan(0);
    expect(s.copies.at(-1)!.differs).toEqual(["Graphics"]);
    const n = s.copies.length;
    await start();
    await vi.waitFor(async () => expect((await settings.status()).copies.length).toBe(n + 1));
    put("moved", "Player", "Custom.4.5.misc"); // the game writes these two all the time
    put("<DisplayConfig>1</DisplayConfig>", "Graphics", "DisplaySettings.xml");
    tellGame(false);
    await new Promise((r) => setTimeout(r, 50));
    expect((await settings.status()).copies.length).toBe(n + 1);
    put("<Root/>", "Bindings", "Custom.4.2.binds"); // an update that reset them
    tellGame(false);
    await vi.waitFor(async () => expect((await settings.status()).copies.length).toBe(n + 2));
    s = await settings.status();
    expect(s.copies[1]!.differs).toContain("Bindings");
    expect(s.copies[0]!.differs).toEqual([]);
  });

  it("are made when asked for as soon as any file is another one", async () => {
    expect((await settings.copyNow()).message).toBe("Copied.");
    expect((await settings.copyNow()).message).toContain("same already");
    put("moved", "Player", "Custom.4.5.misc");
    expect((await settings.copyNow()).message).toBe("Copied.");
    expect((await settings.status()).copies[0]!.differs).toEqual([]);
  });

  it("hold what a put back replaces, also where only a file the game writes all the time is another", async () => {
    await settings.copyNow();
    const id = (await settings.status()).copies[0]!.id;
    put("the options since", "Player", "Custom.4.5.misc");
    expect((await settings.putBack(id, "Player")).ok).toBe(true);
    expect(text("Player", "Custom.4.5.misc")).toBe("options");
    const since = (await settings.status()).copies[0]!.id;
    expect((await settings.putBack(since, "Player")).ok).toBe(true);
    expect(text("Player", "Custom.4.5.misc")).toBe("the options since");
  });

  it("put back a copy that making room for a new one takes away", async () => {
    for (let i = 0; i < COPIES_KEPT; i++) {
      put(`<Root>${i}</Root>`, "Bindings", "Custom.4.2.binds");
      await settings.copyNow();
    }
    const second = (await settings.status()).copies.at(-2)!.id;
    put("<Root>now</Root>", "Bindings", "Custom.4.2.binds");
    expect((await settings.putBack(second, "Bindings")).ok).toBe(true);
    expect(text("Bindings", "Custom.4.2.binds")).toBe("<Root>1</Root>");
  });

  it("put nothing back when how it is now cannot be copied, or a file cannot be written", async () => {
    await settings.copyNow();
    const id = (await settings.status()).copies[0]!.id;
    put("<Root/>", "Bindings", "Custom.4.2.binds");
    put("own", "Bindings", "Custom.5.0.binds");
    await settings.copyNow();
    const later = (await settings.status()).copies[0]!.id;
    put("<Root>2</Root>", "Bindings", "Custom.4.2.binds");
    put("own 2", "Bindings", "Custom.5.0.binds");
    // The second of two files is read-only: the first goes back to how it was.
    chmodSync(at("Bindings", "Custom.5.0.binds"), 0o444);
    const r = await settings.putBack(later, "Bindings");
    chmodSync(at("Bindings", "Custom.5.0.binds"), 0o666);
    if (process.platform === "win32") {
      expect(r.ok).toBe(false);
      expect(r.message).toContain("Custom.5.0.binds cannot be written: it is read-only");
      expect(r.message).not.toContain(dir);
      expect(text("Bindings", "Custom.4.2.binds")).toBe("<Root>2</Root>");
      expect(text("Bindings", "Custom.5.0.binds")).toBe("own 2");
    }
    // The folder of the copies cannot be written to: a file in its place.
    put("<Root>3</Root>", "Bindings", "Custom.4.2.binds");
    const copies = settings.copiesDir;
    const real = vi.spyOn(Date.prototype, "getFullYear").mockImplementation(() => {
      throw new Error("no copy today");
    });
    const none = await settings.putBack(id, "Bindings").finally(() => real.mockRestore());
    expect(none.ok).toBe(false);
    expect(none.message).toContain("no copy today");
    expect(existsSync(copies)).toBe(true);
    expect(text("Bindings", "Custom.4.2.binds")).toBe("<Root>3</Root>");
  });

  it("put back without a file EDEXO writes: what it knows of the one that stays is kept", async () => {
    const display = at("Graphics", "DisplaySettings.xml");
    rmSync(at("Graphics", "GraphicsConfigurationOverride.xml"));
    rmSync(at("Graphics", "Custom.4.5.fxcfg"));
    await settings.copyNow(); // from before the update that brought the 4.5 one, and before any colour
    const id = (await settings.status()).copies[0]!.id;
    put(preset("1.000000"), "Graphics", "Custom.4.5.fxcfg");
    await settings.set({ drawDistance: 12, sky: "most" });
    setGameHudColour(display, null, GAME_HUD_PRESETS.red, clock, null);
    put("<DisplayConfig>since</DisplayConfig>", "Graphics", "DisplaySettings.xml");
    const r = await settings.putBack(id, "Graphics");
    expect(r).toMatchObject({ ok: true, kept: [], draw: "in" });
    expect(text("Graphics", "DisplaySettings.xml")).toBe("<DisplayConfig />");
    expect(gameHudColourStatus(display, null, null)).toMatchObject({ hex: GAME_HUD_PRESETS.red, own: false });
    await settings.set({ drawDistance: null, sky: "off" });
    setGameHudColour(display, null, null, clock, null);
    expect(drawn()).toBe("1.000000");
    expect(override().replace(/\s/g, "")).toBe(PLAIN.replace(/\s/g, "").replace("<GraphicsConfig/>", "<GraphicsConfig></GraphicsConfig>"));
  });

  it("put back one folder, only with the game closed, and what was there is in a copy too", async () => {
    await settings.copyNow();
    const id = (await settings.status()).copies[0]!.id;
    put("<Root/>", "Bindings", "Custom.4.2.binds");
    put("new", "Bindings", "Custom.5.0.binds");
    put(preset("1.700000"), "Graphics", "Custom.4.5.fxcfg");
    running = true;
    expect(await settings.putBack(id, "Bindings")).toMatchObject({ ok: false, message: expect.stringContaining("Close the game") });
    running = null;
    expect((await settings.putBack(id, "Bindings")).ok).toBe(false);
    expect(text("Bindings", "Custom.4.2.binds")).toBe("<Root/>");
    running = false;
    const r = await settings.putBack(id, "Bindings");
    expect(r.ok).toBe(true);
    expect(text("Bindings", "Custom.4.2.binds")).toBe("<Root><Jump>Key_J</Jump></Root>");
    expect(text("Bindings", "Custom.5.0.binds")).toBe("new");
    expect(drawn()).toBe("1.700000");
    expect(r.copies).toHaveLength(2);
    expect(r.copies[0]!.differs).toEqual(["Bindings"]);
    expect((await settings.putBack("../../x", "Bindings")).ok).toBe(false);
    expect((await settings.putBack("2020-01-01_000000", "Bindings")).ok).toBe(false);
  });

  it("put back the graphics with today's choices in them, and off still takes only ours out", async () => {
    const display = at("Graphics", "DisplaySettings.xml");
    setGameHudColour(display, null, GAME_HUD_PRESETS.red, clock, null);
    await settings.set({ drawDistance: 12, sky: "most" });
    await settings.copyNow(); // with all of them in it
    const id = (await settings.status()).copies[0]!.id;
    await settings.set({ drawDistance: null, sky: "off", planets: "faster" });
    setGameHudColour(display, null, GAME_HUD_PRESETS.yellow, clock, null);
    expect((await settings.putBack(id, "Graphics")).ok).toBe(true);
    expect(drawn()).toBe("1.000000");
    expect(readOverrideValue(override(), "GalaxyMap/High/StarInstanceCount")).toBeNull();
    expect(readOverrideValue(override(), "Planets/High/WorkPerFrame")).toBe("512");
    expect(gameHudColourStatus(display, null, null)).toMatchObject({ hex: GAME_HUD_PRESETS.yellow, own: false });
    await settings.set({ planets: "off" });
    setGameHudColour(display, null, null, clock, null);
    expect(override().replace(/\s/g, "")).toBe(PLAIN.replace(/\s/g, "").replace("<GraphicsConfig/>", "<GraphicsConfig></GraphicsConfig>"));
  });

  it("keep the first one and the newest", () => {
    const root = path.join(dir, "copies");
    for (let i = 0; i < COPIES_KEPT + 5; i++) {
      put(`<Root>${i}</Root>`, "Bindings", "Custom.4.2.binds");
      copyGameSettings(options, root, new Date(2026, 0, 1, 0, 0, i));
    }
    const list = gameSettingsCopies(options, root);
    expect(list).toHaveLength(COPIES_KEPT);
    expect(list.at(-1)!.id).toBe("2026-01-01_000000");
    expect(list[0]!.id).toBe("2026-01-01_000019");
    // two in one second, and half a copy that is never one
    put("<Root>x</Root>", "Bindings", "Custom.4.2.binds");
    expect(copyGameSettings(options, root, new Date(2026, 0, 1, 0, 0, 19))).toBe("2026-01-01_000019-2");
    mkdirSync(path.join(root, "2026-02-01_000000"));
    expect(gameSettingsCopies(options, root)[0]!.id).toBe("2026-01-01_000019-2");
    expect(readdirSync(root).filter((n) => n.endsWith(".part"))).toEqual([]);
  });
});
