/**
 * The DLL in the game folder updated by itself (hudDllAutoUpdate.ts, owner 2026-12-23): only a newer build, only where
 * EDEXO's DLL already is and the game loads it, never while the game holds it.
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHudDllAutoUpdate, HUD_DLL_RETRY_MS } from "../src/server/hudDllAutoUpdate.js";
import {
  dllLinkTime,
  HUD_DLL,
  hudDllFolderStatus,
  hudDllGameFolders,
  hudDllSha,
  hudDllUpdate,
  loadedHudDll,
  packagedHudDll,
  uninstallHudDll,
} from "../src/server/hudDllInstall.js";

let root = "";
let game = "";
let bundled = "";
const inGame = () => path.join(game, "d3d11.dll");
const NOW = new Date(2026, 11, 23, 20, 0, 0);

/** The smallest file that reads as a DLL linked at that time; `text` is what it carries. */
function dll(linked: number, text = "edexo_hud.dll"): Buffer {
  const b = Buffer.alloc(0x100);
  b.write("MZ", 0, "latin1");
  b.writeUInt32LE(0x80, 0x3c);
  b.write("PE\0\0", 0x80, "latin1");
  b.writeUInt32LE(linked, 0x88);
  return Buffer.concat([b, Buffer.from(text, "latin1")]);
}
const OLD = dll(1000);
const NEW = dll(2000);
const EDHM_INI = "[System]\r\n;proxy_d3d11 =\r\n";
const BLOCK = "[System]\r\n; >>> EDEXO HUD\r\nproxy_d3d11 = edexo_hud.dll\r\n; <<< EDEXO HUD\r\n";

function setup(o: { held?: () => boolean; folders?: () => string[]; bundled?: string | null } = {}) {
  let tell: (running: boolean) => void = () => undefined;
  const lines: string[] = [];
  const auto = createHudDllAutoUpdate({
    bundled: o.bundled === undefined ? bundled : o.bundled,
    folders: o.folders ?? (() => [game]),
    inUse: o.held ?? (() => false),
    now: () => NOW,
    log: (l) => lines.push(l),
  });
  const off = vi.fn();
  const start = () =>
    auto.start((cb) => {
      tell = cb;
      return off;
    });
  const of = () => auto.of(hudDllFolderStatus(game, hudDllSha(bundled)));
  return { auto, start, of, lines, off, gameRunning: (r: boolean) => tell(r) };
}

beforeEach(() => {
  vi.useFakeTimers();
  root = mkdtempSync(path.join(tmpdir(), "edexo-hudauto-"));
  game = path.join(root, "elite-dangerous-odyssey-64");
  mkdirSync(game);
  writeFileSync(path.join(game, "EliteDangerous64.exe"), "game");
  bundled = path.join(root, HUD_DLL);
  writeFileSync(bundled, NEW);
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

describe("the DLL updates by itself", () => {
  it("with the game closed: at EDEXO's start, the one before backed up, and the launcher told", () => {
    writeFileSync(inGame(), OLD);
    const t = setup();
    expect(t.of()).toEqual({ state: "waiting", at: null, note: "" });
    t.start();
    expect(readFileSync(inGame())).toEqual(NEW);
    expect(readFileSync(path.join(game, "EDEXO-backup", "2026-12-23_200000", "d3d11.dll"))).toEqual(OLD);
    expect(t.of()).toEqual({ state: "updated", at: NOW.toISOString(), note: "" });
    expect(t.lines).toHaveLength(1);
    expect(existsSync(`${inGame()}.part`)).toBe(false);
    expect(vi.getTimerCount()).toBe(0); // nothing left to look for
  });

  it("with the game running: waits without touching anything, and goes in within seconds of its closing", () => {
    writeFileSync(inGame(), OLD);
    let held = true;
    const t = setup({ held: () => held });
    t.start();
    vi.advanceTimersByTime(60 * 60_000);
    expect(readFileSync(inGame())).toEqual(OLD);
    expect(readdirSync(game).sort()).toEqual(["EliteDangerous64.exe", "d3d11.dll"]); // no backup, no half copy
    expect(t.of()?.state).toBe("waiting");
    held = false;
    vi.advanceTimersByTime(HUD_DLL_RETRY_MS);
    expect(readFileSync(inGame())).toEqual(NEW);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("when EDEXO closes in the same moment as the game", () => {
    writeFileSync(inGame(), OLD);
    let held = true;
    const t = setup({ held: () => held });
    t.start();
    held = false;
    t.auto.stop();
    expect(readFileSync(inGame())).toEqual(NEW);
    expect(t.off).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("looks again each time the game has closed (an old DLL copied back by hand)", () => {
    writeFileSync(inGame(), NEW);
    const t = setup();
    t.start();
    expect(t.of()).toBeNull();
    writeFileSync(inGame(), OLD);
    t.gameRunning(true);
    expect(readFileSync(inGame())).toEqual(OLD);
    t.gameRunning(false);
    expect(readFileSync(inGame())).toEqual(NEW);
  });

  it("with EDHM: only edexo_hud.dll, EDHM's own files as they were", () => {
    writeFileSync(inGame(), "MZ 3DMigoto");
    writeFileSync(path.join(game, "d3dx.ini"), BLOCK);
    writeFileSync(path.join(game, HUD_DLL), OLD);
    setup().start();
    expect(readFileSync(path.join(game, HUD_DLL))).toEqual(NEW);
    expect(readFileSync(inGame(), "utf8")).toBe("MZ 3DMigoto");
    expect(readFileSync(path.join(game, "d3dx.ini"), "utf8")).toBe(BLOCK);
  });

  it("every game folder for itself: one held does not stop the other", () => {
    const second = path.join(root, "second");
    mkdirSync(second);
    writeFileSync(inGame(), OLD);
    writeFileSync(path.join(second, "d3d11.dll"), OLD);
    const auto = createHudDllAutoUpdate({ bundled, folders: () => [game, second], inUse: (f) => f.startsWith(game + path.sep), log: () => undefined });
    expect(auto.check()).toBe(true);
    expect(readFileSync(inGame())).toEqual(OLD);
    expect(readFileSync(path.join(second, "d3d11.dll"))).toEqual(NEW);
    auto.stop();
  });

  it("replaces a write-protected DLL, and leaves one that can be written", () => {
    writeFileSync(inGame(), OLD);
    chmodSync(inGame(), 0o444);
    chmodSync(bundled, 0o444);
    setup().start();
    expect(readFileSync(inGame())).toEqual(NEW);
    expect(statSync(inGame()).mode & 0o200).toBe(0o200);
    chmodSync(bundled, 0o666);
  });
});

describe("what it leaves alone", () => {
  const untouched = (files: Record<string, string | Buffer>) => {
    for (const [n, d] of Object.entries(files)) writeFileSync(path.join(game, n), d);
    const before = readdirSync(game).sort();
    const t = setup();
    t.start();
    t.gameRunning(false);
    expect(readdirSync(game).sort()).toEqual(before);
    for (const [n, d] of Object.entries(files)) expect(readFileSync(path.join(game, n))).toEqual(Buffer.from(d));
    expect(vi.getTimerCount()).toBe(0);
    return t;
  };

  it("a folder without EDEXO's DLL: never installed unasked, nor after an Uninstall", () => {
    untouched({});
    writeFileSync(inGame(), OLD);
    let held = true;
    const t = setup({ held: () => held });
    t.start();
    held = false;
    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    vi.advanceTimersByTime(HUD_DLL_RETRY_MS * 3);
    expect(existsSync(inGame())).toBe(false);
  });

  it("another mod's d3d11.dll", () => void untouched({ "d3d11.dll": "MZ ReShade" }));

  it("EDHM's d3dx.ini without EDEXO's lines, or with another proxy: the Update button's business", () => {
    untouched({ "d3d11.dll": "MZ 3DMigoto", "d3dx.ini": EDHM_INI, [HUD_DLL]: OLD });
    untouched({ "d3dx.ini": BLOCK + "proxy_d3d11 = other.dll\r\n" });
  });

  it("a newer build than this EDEXO's, so two versions never swap it to and fro", () => {
    expect(untouched({ "d3d11.dll": dll(3000) }).of()?.state).toBe("kept-newer");
  });

  it("a developer's build with an extra part, unless this EDEXO's has one too", () => {
    const own = dll(1500, "edexo_hud.dll+ext");
    expect(untouched({ "d3d11.dll": own }).of()?.state).toBe("kept-extra");
    writeFileSync(bundled, dll(2000, "edexo_hud.dll+ext"));
    setup().start();
    expect(readFileSync(inGame())).toEqual(readFileSync(bundled));
  });

  it("everything, in an app that carries no DLL of its own (a developer tree, Linux)", () => {
    writeFileSync(inGame(), OLD);
    const t = setup({ bundled: null });
    t.start();
    expect(t.auto.check()).toBe(false);
    expect(t.of()).toBeNull();
    t.auto.stop();
    expect(readFileSync(inGame())).toEqual(OLD);
    expect(packagedHudDll(root)).toBeNull();
    expect(packagedHudDll(undefined)).toBeNull();
  });
});

describe("a swap that fails", () => {
  it("is told, not tried over and over, and tried again after the game has run", () => {
    writeFileSync(inGame(), OLD);
    // A folder where the half copy should go: the swap cannot work.
    mkdirSync(path.join(`${inGame()}.part`, "x"), { recursive: true });
    const t = setup();
    t.start();
    expect(readFileSync(inGame())).toEqual(OLD);
    expect(t.of()).toMatchObject({ state: "failed", note: expect.stringMatching(/./) });
    expect(vi.getTimerCount()).toBe(0);
    expect(t.lines).toHaveLength(1);
    rmSync(`${inGame()}.part`, { recursive: true });
    t.gameRunning(true);
    t.gameRunning(false);
    expect(readFileSync(inGame())).toEqual(NEW);
    expect(t.of()?.state).toBe("updated");
  });

  it("a folder list that cannot be read stops nothing", () => {
    const t = setup({
      folders: () => {
        throw new Error("no");
      },
    });
    expect(() => t.start()).not.toThrow();
  });
});

describe("the pieces", () => {
  it("reads when a DLL was linked, and 0 from anything else", () => {
    expect(dllLinkTime(OLD)).toBe(1000);
    for (const b of [Buffer.alloc(0), Buffer.from("MZ"), Buffer.alloc(200, 1), OLD.subarray(0, 0x84)]) expect(dllLinkTime(b)).toBe(0);
  });

  it("a cut-off DLL of EDEXO's counts as older", () => {
    writeFileSync(inGame(), "MZ edexo_hud.dll");
    expect(hudDllUpdate(inGame(), bundled)).toBe("newer");
    expect(hudDllUpdate(bundled, bundled)).toBe("same");
  });

  it("knows the file the game loads", () => {
    expect(loadedHudDll(game)).toBeNull();
    writeFileSync(inGame(), OLD);
    writeFileSync(path.join(game, HUD_DLL), OLD); // left from another day: not the one loaded
    expect(loadedHudDll(game)).toBe(inGame());
  });

  it("EDEXO_HUD_GAME_DIR names the only game folder", () => {
    expect(hudDllGameFolders(game)).toEqual([game]);
    expect(hudDllGameFolders(root)).toEqual([]);
  });
});
