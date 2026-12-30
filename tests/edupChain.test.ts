/**
 * EDEXO's DLL behind ED-UP (edupChain.ts, hudDllInstall.ts): installed, updated and taken out where
 * ED-UP is the game's d3d11.dll, by ED-UP's own rules for its settings files and the one other mod it loads.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dllExportNames, edupSettings, iniValue, isEdup, withIniValue } from "../src/server/edupChain.js";
import { edhmActiveFolder } from "../src/server/gameHudColour.js";
import { createHudDllAutoUpdate } from "../src/server/hudDllAutoUpdate.js";
import { HUD_DLL, HUD_DLL_EDUP, hudDllFolderStatus, hudDllSha, installHudDll, loadedHudDll, uninstallHudDll } from "../src/server/hudDllInstall.js";

/** The smallest DLL with these exports: one section at RVA 0x1000, its bytes from 0x200 on. */
function dll(exports: string[], text = "", linked = 1000): Buffer {
  const b = Buffer.alloc(0x200 + 0x800);
  b.write("MZ", 0, "latin1");
  b.writeUInt32LE(0x80, 0x3c);
  b.write("PE\0\0", 0x80, "latin1");
  b.writeUInt16LE(1, 0x86); // sections
  b.writeUInt32LE(linked, 0x88);
  b.writeUInt16LE(0xf0, 0x94); // the optional header's size
  b.writeUInt16LE(0x20b, 0x98); // 64-bit
  b.writeUInt32LE(0x1000, 0x98 + 112); // the export directory
  const section = 0x98 + 0xf0;
  b.writeUInt32LE(0x1000, section + 12);
  b.writeUInt32LE(0x800, section + 16);
  b.writeUInt32LE(0x200, section + 20);
  b.writeUInt32LE(exports.length, 0x200 + 24);
  b.writeUInt32LE(0x1040, 0x200 + 32);
  let at = 0x100;
  exports.forEach((n, i) => {
    b.writeUInt32LE(0x1000 + at, 0x200 + 0x40 + i * 4);
    at += b.write(`${n}\0`, 0x200 + at, "latin1");
  });
  return Buffer.concat([b, Buffer.from(text, "latin1")]);
}
const EDUP = dll(["D3D11CreateDevice", "edvrAcquireNativeFrame"]);
const EDHM = dll(["D3D11CreateDevice"], [..."3Dmigoto"].join("\0"));
const OURS = dll(["D3D11CreateDevice"], "edexo_hud.dll");
const NEWER = dll(["D3D11CreateDevice"], "edexo_hud.dll B", 2000);
const EDUP_INI = "\u00ef\u00bb\u00bf# ED-UP \u00e9\r\n[fix]\r\nreal_dll = not this one\r\n\r\n[advanced]\r\n# the other mod\r\nreal_dll =\r\nhook = auto\r\n";
const BLOCK = "[System]\r\n; >>> EDEXO HUD\r\nproxy_d3d11 = edexo_hud.dll\r\n; <<< EDEXO HUD\r\n";
const NOW = new Date(2026, 11, 27, 13, 0, 0);

let root = "";
let game = "";
let local = "";
let bundled = "";
const inGame = (n: string) => path.join(game, n);
const put = (n: string, data: string | Buffer) => {
  mkdirSync(path.dirname(path.resolve(game, n)), { recursive: true });
  writeFileSync(path.resolve(game, n), data, "latin1");
};
const read = (f: string) => readFileSync(f, "latin1");
const status = () => hudDllFolderStatus(game, hudDllSha(bundled));

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "edexo-edup-"));
  game = path.join(root, "steamapps", "elite-dangerous-odyssey-64");
  local = path.join(root, "local");
  mkdirSync(game, { recursive: true });
  mkdirSync(local);
  vi.stubEnv("LOCALAPPDATA", local);
  bundled = path.join(root, HUD_DLL);
  writeFileSync(bundled, OURS);
  put("EliteDangerous64.exe", "game");
  put("d3d11.dll", EDUP);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("telling ED-UP's DLL", () => {
  it("goes by its exports, not by a name inside another mod's file", () => {
    expect(dllExportNames(EDUP)).toEqual(["D3D11CreateDevice", "edvrAcquireNativeFrame"]);
    expect(isEdup(inGame("d3d11.dll"))).toBe(true);
    put("d3d11.dll", dll(["D3D11CreateDevice"], "\0edvrAcquireNativeFrame\0"));
    expect(isEdup(inGame("d3d11.dll"))).toBe(false);
  });

  it("takes a damaged or missing file for none of its own", () => {
    for (const cut of [0, 1, 0x40, 0x90, 0x190, 0x210, 0x245]) expect(dllExportNames(EDUP.subarray(0, cut))).toEqual([]);
    expect(isEdup(inGame("nothing.dll"))).toBe(false);
  });
});

describe("its settings text", () => {
  it("reads a value as ED-UP does: section, any case, the last one, no comment", () => {
    expect(iniValue(EDUP_INI, "advanced", "real_dll")).toBe("");
    expect(iniValue("[Advanced]\nREAL_DLL = a.dll ; note\n#real_dll = c.dll\n", "advanced", "real_dll")).toBe("a.dll");
    expect(iniValue("[advanced]\nreal_dll = a.dll\nreal_dll = b#1.dll\n", "advanced", "real_dll")).toBe("b#1.dll");
    expect(iniValue("advanced.real_dll = a.dll\n", "advanced", "real_dll")).toBe("a.dll");
  });

  it("changes only that line, and adds the line or the section where there is none", () => {
    const set = withIniValue(EDUP_INI, "advanced", "real_dll", "x.dll");
    expect(set).toBe(EDUP_INI.replace("real_dll =\r\n", "real_dll = x.dll\r\n"));
    expect(withIniValue(set, "advanced", "real_dll", "")).toBe(EDUP_INI);
    expect(withIniValue("[advanced]\nhook = auto\n", "advanced", "real_dll", "x.dll")).toBe("[advanced]\nreal_dll = x.dll\nhook = auto\n");
    expect(withIniValue("[fix]\na = 1\n", "advanced", "real_dll", "x.dll")).toBe("[fix]\na = 1\n\n[advanced]\nreal_dll = x.dll\n");
    expect(withIniValue("", "advanced", "real_dll", "x.dll")).toBe("[advanced]\r\nreal_dll = x.dll\r\n");
  });
});

describe("where its settings are", () => {
  const leaf = "elite-dangerous-odyssey-64";
  const own = (n: string) => path.join(local, "EDUP", n);

  it("its own folder first, then the game folder, the old names last", () => {
    expect(edupSettings(game)).toEqual({ shared: inGame("edup.ini"), flat: null });
    put(path.join(local, "EDVR", `${leaf}-steam`, "edvr.ini"), "");
    expect(edupSettings(game).shared).toBe(path.join(local, "EDVR", `${leaf}-steam`, "edvr.ini"));
    put("edvr.ini", "");
    put("edvr-flat.ini", "");
    expect(edupSettings(game)).toEqual({ shared: inGame("edvr.ini"), flat: inGame("edvr-flat.ini") });
    put("edup.ini", "");
    expect(edupSettings(game).shared).toBe(inGame("edup.ini"));
    put(path.join(own(`${leaf}-steam`), "edup.ini"), "");
    put(path.join(own(`${leaf}-steam`), "edup-flat.ini"), "");
    expect(edupSettings(game)).toEqual({ shared: path.join(own(`${leaf}-steam`), "edup.ini"), flat: path.join(own(`${leaf}-steam`), "edup-flat.ini") });
  });

  it("the folder of the store its launcher recorded, never another store's", () => {
    put(path.join(own(`${leaf}-epic`), "edup.ini"), "");
    put(path.join(own(`${leaf}-epic`), "state.ini"), "[edvr]\r\nstore_source = Epic\r\n");
    expect(edupSettings(game).shared).toBe(inGame("edup.ini")); // this one is Steam's
    put(path.join(own(`${leaf}-folder-you-chose`), "edup.ini"), "");
    put("edup_install/state.ini", "[edvr]\r\nstore_source=Folder you chose\r\n");
    expect(edupSettings(game).shared).toBe(path.join(own(`${leaf}-folder-you-chose`), "edup.ini"));
    put("edup_install/state.ini", "[edvr]\r\nstore_source=Epic\r\n");
    expect(edupSettings(game).shared).toBe(path.join(own(`${leaf}-epic`), "edup.ini"));
  });
});

describe("ED-UP alone", () => {
  it("goes in as d3d11_edexo.dll, named in its settings; Uninstall gives everything back", () => {
    put("edup.ini", EDUP_INI);
    expect(status()).toMatchObject({ state: "not-installed", way: "edup" });
    const r = installHudDll(game, bundled, NOW);
    expect(r.ok).toBe(true);
    expect(read(path.join(r.backup!, "edup.ini"))).toBe(EDUP_INI);
    expect(read(inGame("edup.ini"))).toBe(EDUP_INI.replace("real_dll =\r\n", `real_dll = ${HUD_DLL_EDUP}\r\n`));
    expect(readFileSync(inGame("d3d11.dll")).equals(EDUP)).toBe(true);
    expect(status()).toMatchObject({ state: "installed", way: "edup" });
    expect(loadedHudDll(game)).toBe(inGame(HUD_DLL_EDUP));

    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect(read(inGame("edup.ini"))).toBe(EDUP_INI);
    expect(existsSync(inGame(HUD_DLL_EDUP))).toBe(false);
    expect(readFileSync(inGame("d3d11.dll")).equals(EDUP)).toBe(true);
    expect(status().state).toBe("not-installed");
  });

  it("is not taken for EDHM by a d3dx.ini EDHM left behind", () => {
    put("d3dx.ini", BLOCK);
    put(HUD_DLL, OURS);
    expect(status()).toMatchObject({ state: "not-installed", way: "edup" });
    expect(loadedHudDll(game)).toBeNull();
    expect(edhmActiveFolder(() => [game])).toBeNull();
    installHudDll(game, bundled, NOW);
    expect(loadedHudDll(game)).toBe(inGame(HUD_DLL_EDUP));
    expect(read(inGame("d3dx.ini"))).toBe(BLOCK);
  });

  it("writes the flat settings where those are the only ones, and clears a dead name in them otherwise", () => {
    put("edup-flat.ini", "[advanced]\r\nreal_dll = gone.dll\r\n");
    installHudDll(game, bundled, NOW);
    expect(read(inGame("edup-flat.ini"))).toBe(`[advanced]\r\nreal_dll = ${HUD_DLL_EDUP}\r\n`);
    expect(existsSync(inGame("edup.ini"))).toBe(false);
    put("edup.ini", "[advanced]\r\nreal_dll =\r\n");
    put("edup-flat.ini", "[advanced]\r\nreal_dll = gone.dll\r\n");
    expect(status()).toMatchObject({ state: "not-loaded", note: expect.stringContaining("no longer load") }); // ours is there, unnamed
    installHudDll(game, bundled, NOW);
    expect(read(inGame("edup.ini"))).toBe(`[advanced]\r\nreal_dll = ${HUD_DLL_EDUP}\r\n`);
    expect(read(inGame("edup-flat.ini"))).toBe("[advanced]\r\nreal_dll =\r\n");
  });

  it("leaves a chain to another mod, and one turned off, alone", () => {
    put("d3d11_reshade.dll", dll(["D3D11CreateDevice"], "ReShade"));
    put("edup.ini", "[advanced]\nreal_dll = d3d11_reshade.dll\n");
    expect(status()).toMatchObject({ state: "blocked", note: expect.stringContaining("d3d11_reshade.dll") });
    expect(installHudDll(game, bundled, NOW).ok).toBe(false);
    put("edup.ini", "[advanced]\nreal_dll = None\n");
    expect(status()).toMatchObject({ state: "blocked", note: expect.stringContaining("edup.ini") });
    expect(installHudDll(game, bundled, NOW).ok).toBe(false);
    expect(readdirSync(game)).not.toContain("EDEXO-backup");
    expect(read(inGame("edup.ini"))).toBe("[advanced]\nreal_dll = None\n");
  });
});

describe("EDEXO's DLL that ED-UP's launcher moved aside", () => {
  const moved = () => {
    put("d3d11_other.dll", OURS);
    put("edup.ini", "[advanced]\r\nreal_dll = d3d11_other.dll\r\n");
  };

  it("reads installed under its new name, is updated there by itself, and comes out", () => {
    moved();
    expect(status()).toMatchObject({ state: "installed", way: "edup", note: expect.stringContaining("d3d11_other.dll") });
    writeFileSync(bundled, NEWER);
    expect(status().state).toBe("outdated");
    createHudDllAutoUpdate({ bundled, folders: () => [game], inUse: () => false, now: () => NOW, log: () => undefined }).check();
    expect(readFileSync(inGame("d3d11_other.dll")).equals(NEWER)).toBe(true);
    expect(existsSync(inGame(HUD_DLL_EDUP))).toBe(false);
    expect(read(inGame("edup.ini"))).toBe("[advanced]\r\nreal_dll = d3d11_other.dll\r\n");
    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect(existsSync(inGame("d3d11_other.dll"))).toBe(false);
    expect(read(inGame("edup.ini"))).toBe("[advanced]\r\nreal_dll =\r\n");
  });

  it("says so when the flat settings turn it off", () => {
    moved();
    put("edup-flat.ini", "[advanced]\r\nreal_dll = none\r\n");
    expect(status()).toMatchObject({ state: "installed", note: expect.stringContaining("edup-flat.ini") });
  });
});

describe("EDEXO's DLL named by hand in ED-UP's settings", () => {
  const clear = "[advanced]\r\nreal_dll =\r\n";
  /** A copy outside the game folder, as in EDEXO's own program folder, and the settings that name it. */
  const outside = (data: Buffer) => {
    const file = path.join(root, "EDEXO", HUD_DLL);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, data);
    put("edup.ini", `[advanced]\r\nreal_dll = ${file}\r\n`);
    return file;
  };

  it("outside the game folder: Uninstall takes the name out and leaves the file", () => {
    const file = outside(OURS);
    expect(status()).toMatchObject({ state: "installed", way: "edup" });
    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect(readFileSync(file).equals(OURS)).toBe(true);
    expect(read(inGame("edup.ini"))).toBe(clear);
    expect(status().state).toBe("not-installed");
  });

  it("outside the game folder: a newer one goes into the game folder, not over that file", () => {
    const file = outside(OURS);
    writeFileSync(bundled, NEWER);
    expect(status().state).toBe("outdated");
    createHudDllAutoUpdate({ bundled, folders: () => [game], inUse: () => false, now: () => NOW, log: () => undefined }).check();
    expect(readFileSync(file).equals(OURS)).toBe(true);
    expect(readFileSync(inGame(HUD_DLL_EDUP)).equals(NEWER)).toBe(true);
    expect(read(inGame("edup.ini"))).toBe(`[advanced]\r\nreal_dll = ${HUD_DLL_EDUP}\r\n`);
    expect(status().state).toBe("installed");
  });

  it("in a folder of its own inside the game folder: that is not the game's file either", () => {
    put(`EDEXO/${HUD_DLL}`, OURS);
    put("edup.ini", `[advanced]\r\nreal_dll = ${inGame(`EDEXO\\${HUD_DLL}`)}\r\n`);
    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect(existsSync(inGame(`EDEXO/${HUD_DLL}`))).toBe(true);
    expect(read(inGame("edup.ini"))).toBe(clear);
  });

  it("under its own name in the game folder: comes out with its name", () => {
    put(HUD_DLL, OURS);
    put("edup.ini", `[advanced]\r\nreal_dll = ${HUD_DLL}\r\n`);
    expect(uninstallHudDll(game, NOW)).toMatchObject({ ok: true });
    expect(existsSync(inGame(HUD_DLL))).toBe(false);
    expect(read(inGame("edup.ini"))).toBe(clear);
  });

  it("one for each profile: both come out", () => {
    put("d3d11_other.dll", OURS);
    put(HUD_DLL_EDUP, OURS);
    put("edup.ini", "[advanced]\r\nreal_dll = d3d11_other.dll\r\n");
    put("edup-flat.ini", `[advanced]\r\nreal_dll = ${HUD_DLL_EDUP}\r\n`);
    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect(readdirSync(game).filter((n) => /^d3d11_/.test(n))).toEqual([]);
    expect([read(inGame("edup.ini")), read(inGame("edup-flat.ini"))]).toEqual([clear, clear]);
  });
});

describe("ED-UP with EDHM behind it", () => {
  beforeEach(() => {
    put("d3d11_parked.dll", EDHM);
    put("d3dx.ini", "[System]\r\n;proxy_d3d11 =\r\n");
    put("edup.ini", "[advanced]\r\nreal_dll = d3d11_parked.dll\r\n");
  });

  it("goes in through EDHM, and leaves ED-UP's settings alone both ways", () => {
    expect(status()).toMatchObject({ state: "not-installed", way: "edhm" });
    expect(edhmActiveFolder(() => [game])).toBe(game);
    expect(installHudDll(game, bundled, NOW).ok).toBe(true);
    expect(read(inGame("d3dx.ini"))).toContain("proxy_d3d11 = edexo_hud.dll");
    expect(loadedHudDll(game)).toBe(inGame(HUD_DLL));
    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect(read(inGame("d3dx.ini"))).toBe("[System]\r\n;proxy_d3d11 =\r\n");
    expect(read(inGame("edup.ini"))).toBe("[advanced]\r\nreal_dll = d3d11_parked.dll\r\n");
    expect(existsSync(inGame("d3d11_parked.dll"))).toBe(true);
  });
});
