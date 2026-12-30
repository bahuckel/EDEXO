/**
 * edexo_hud.dll into the game folder and out again (plan-1.4.8 item 17, owner 2026-12-17): with EDHM through
 * d3dx.ini's proxy_d3d11, alone as d3d11.dll, never over another mod; a backup before every change.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  HUD_DLL,
  hudDllFolderStatus,
  installHudDll,
  antialiasingFile,
  otherAntialiasing,
  readAntialiasing,
  readTextureFix,
  setAntialiasing,
  setAntialiasingStrength,
  setTextureFix,
  textureFixFile,
  uninstallHudDll,
} from "../src/server/hudDllInstall.js";
import { createHash } from "node:crypto";

let root = "";
let game = "";
let bundled = "";
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex");
const NOW = new Date(2026, 11, 18, 0, 45, 0);

const EDHM_INI = [
  "[Logging]",
  "calls=0",
  "",
  "[System]",
  ";proxy_d3d11 =",
  "load_library_redirect=2",
  "check_foreground_window=1",
  "",
  "[Loader]",
  "module = d3d11.dll",
  "",
].join("\r\n");

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "edexo-huddll-"));
  game = path.join(root, "elite-dangerous-odyssey-64");
  mkdirSync(game);
  writeFileSync(path.join(game, "EliteDangerous64.exe"), "game");
  bundled = path.join(root, HUD_DLL);
  writeFileSync(bundled, "MZ ... edexo_hud.dll build A");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("alone (no other d3d11 mod)", () => {
  it("goes in as d3d11.dll, reads installed, then outdated against a newer build, and comes out whole", () => {
    expect(hudDllFolderStatus(game, sha(bundled))).toMatchObject({ state: "not-installed", way: "alone" });
    const r = installHudDll(game, bundled, NOW);
    expect(r).toMatchObject({ ok: true, backup: null }); // nothing was replaced, nothing to back up
    expect(readFileSync(path.join(game, "d3d11.dll"), "utf8")).toBe("MZ ... edexo_hud.dll build A");
    expect(hudDllFolderStatus(game, sha(bundled)).state).toBe("installed");
    writeFileSync(bundled, "MZ ... edexo_hud.dll build B");
    expect(hudDllFolderStatus(game, sha(bundled)).state).toBe("outdated");
    const up = installHudDll(game, bundled, NOW);
    expect(up.ok).toBe(true);
    expect(up.backup && readFileSync(path.join(up.backup, "d3d11.dll"), "utf8")).toBe("MZ ... edexo_hud.dll build A");
    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect(existsSync(path.join(game, "d3d11.dll"))).toBe(false);
  });

  it("never replaces another mod's d3d11.dll", () => {
    writeFileSync(path.join(game, "d3d11.dll"), "MZ ... ReShade");
    expect(hudDllFolderStatus(game, sha(bundled))).toMatchObject({ state: "blocked" });
    expect(installHudDll(game, bundled, NOW).ok).toBe(false);
    expect(readFileSync(path.join(game, "d3d11.dll"), "utf8")).toBe("MZ ... ReShade");
    uninstallHudDll(game, NOW);
    expect(readFileSync(path.join(game, "d3d11.dll"), "utf8")).toBe("MZ ... ReShade");
  });
});

describe("with EDHM (3DMigoto's d3d11.dll and d3dx.ini)", () => {
  beforeEach(() => {
    writeFileSync(path.join(game, "d3d11.dll"), "MZ ... 3DMigoto");
    writeFileSync(path.join(game, "d3dx.ini"), EDHM_INI);
  });

  it("puts the DLL beside it and chains it in [System], CRLF kept, d3dx.ini backed up; Uninstall gives d3dx.ini back", () => {
    expect(hudDllFolderStatus(game, sha(bundled))).toMatchObject({ state: "not-installed", way: "edhm" });
    const r = installHudDll(game, bundled, NOW);
    expect(r.ok).toBe(true);
    expect(readFileSync(path.join(game, HUD_DLL), "utf8")).toBe("MZ ... edexo_hud.dll build A");
    const ini = readFileSync(path.join(game, "d3dx.ini"), "utf8");
    const lines = ini.split("\r\n");
    const sys = lines.indexOf("[System]");
    expect(lines[sys + 1]).toMatch(/^; >>> EDEXO HUD/);
    expect(lines[sys + 2]).toBe("proxy_d3d11 = edexo_hud.dll");
    expect(lines[sys + 3]).toBe("; <<< EDEXO HUD");
    expect(ini.includes("\n") && !/[^\r]\n/.test(ini)).toBe(true);
    expect(readFileSync(path.join(r.backup!, "d3dx.ini"), "utf8")).toBe(EDHM_INI);
    expect(readFileSync(path.join(game, "d3d11.dll"), "utf8")).toBe("MZ ... 3DMigoto");
    expect(hudDllFolderStatus(game, sha(bundled)).state).toBe("installed");
    // installing again does not add a second block
    installHudDll(game, bundled, NOW);
    expect(readFileSync(path.join(game, "d3dx.ini"), "utf8").split("proxy_d3d11 = edexo_hud.dll")).toHaveLength(2);

    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect(readFileSync(path.join(game, "d3dx.ini"), "utf8")).toBe(EDHM_INI);
    expect(existsSync(path.join(game, HUD_DLL))).toBe(false);
    expect(readFileSync(path.join(game, "d3d11.dll"), "utf8")).toBe("MZ ... 3DMigoto");
    expect(readdirSync(path.join(game, "EDEXO-backup")).length).toBeGreaterThan(0);
  });

  it("reads the owner's hand-made block (a note after the marker) as installed, and takes it out", () => {
    writeFileSync(
      path.join(game, "d3dx.ini"),
      EDHM_INI.replace("[System]\r\n", "[System]\r\n; >>> EDEXO HUD (owner test; delete these three lines)\r\nproxy_d3d11 = edexo_hud.dll\r\n; <<< EDEXO HUD\r\n"),
    );
    writeFileSync(path.join(game, HUD_DLL), "MZ ... edexo_hud.dll build A");
    expect(hudDllFolderStatus(game, sha(bundled)).state).toBe("installed");
    uninstallHudDll(game, NOW);
    expect(readFileSync(path.join(game, "d3dx.ini"), "utf8")).toBe(EDHM_INI);
  });

  it("leaves a d3dx.ini that already chains another proxy alone", () => {
    writeFileSync(path.join(game, "d3dx.ini"), EDHM_INI.replace(";proxy_d3d11 =", "proxy_d3d11 = other.dll"));
    expect(hudDllFolderStatus(game, sha(bundled))).toMatchObject({ state: "blocked", note: expect.stringContaining("other.dll") });
    expect(installHudDll(game, bundled, NOW).ok).toBe(false);
    expect(existsSync(path.join(game, HUD_DLL))).toBe(false);
    expect(readdirSync(game)).not.toContain("EDEXO-backup");
  });
});

describe("the system map fix (texture_fix.ini's fix line)", () => {
  it("is on before the DLL made the file; off writes only the fix line, and the DLL's other lines stay", () => {
    const file = textureFixFile({ LOCALAPPDATA: root })!;
    expect(file).toBe(path.join(root, "ED Exo Compare", "hud-dll", "texture_fix.ini"));
    expect(readTextureFix(file)).toBe(true);
    setTextureFix(file, false);
    expect(readFileSync(file, "utf8")).toBe("fix = 0\r\n");
    expect(readTextureFix(file)).toBe(false);

    const dll = ["; fix: 1 on, 0 leaves the game as it is.", "fix = 1", "mode = clean", "floor = 3", "island = 8", "ps = 855C469156AB997F", ""].join("\r\n");
    writeFileSync(file, dll);
    expect(readTextureFix(file)).toBe(true); // the comment's "fix:" is not the setting
    setTextureFix(file, false);
    expect(readFileSync(file, "utf8")).toBe(dll.replace("fix = 1", "fix = 0"));
    setTextureFix(file, true);
    expect(readFileSync(file, "utf8")).toBe(dll);
  });

  it("has no file without LOCALAPPDATA", () => {
    expect(textureFixFile({})).toBeNull();
  });
});

describe("the DLL's antialiasing (antialiasing.ini's aa line)", () => {
  it("is off until it is switched on, and off again", () => {
    const file = antialiasingFile({ LOCALAPPDATA: root })!;
    expect(file).toBe(path.join(root, "ED Exo Compare", "hud-dll", "antialiasing.ini"));
    expect(readAntialiasing(file)).toEqual({ on: false, strength: "normal" });
    setAntialiasing(file, true);
    expect(readFileSync(file, "utf8")).toBe("aa = 1\r\n");
    expect(readAntialiasing(file).on).toBe(true);
    setAntialiasing(file, false);
    expect(readFileSync(file, "utf8")).toBe("aa = 0\r\n");
    expect(readAntialiasing(file).on).toBe(false);
  });

  it("keeps its strength in a line of its own, normal where that says nothing it knows", () => {
    const file = antialiasingFile({ LOCALAPPDATA: root })!;
    setAntialiasing(file, true);
    setAntialiasingStrength(file, "strong");
    expect(readFileSync(file, "utf8")).toBe("aa = 1\r\nstrength = 3\r\n");
    setAntialiasing(file, false);
    expect(readAntialiasing(file)).toEqual({ on: false, strength: "strong" });
    setAntialiasingStrength(file, "light");
    expect(readFileSync(file, "utf8")).toBe("aa = 0\r\nstrength = 1\r\n");
    for (const odd of ["0", "4", "much", ""]) {
      writeFileSync(file, `aa = 1\r\nstrength = ${odd}\r\n`);
      expect(readAntialiasing(file)).toEqual({ on: true, strength: "normal" });
    }
  });

  it("is left to a mod in the game folder that has its own", () => {
    expect(otherAntialiasing([game])).toBeNull();
    writeFileSync(path.join(game, "EDAA.addon64"), "x");
    expect(otherAntialiasing([game])).toBe("EDAA");
  });
});

describe("review 2026-12-18: backups pruned, a stray DLL can be taken out", () => {
  it("keeps the first backup and the newest four", async () => {
    const { pruneBackups } = await import("../src/server/hudDllInstall.js");
    const b = path.join(game, "EDEXO-backup");
    const names = ["2026-12-01_010000", "2026-12-02_010000", "2026-12-03_010000", "2026-12-04_010000", "2026-12-05_010000", "2026-12-06_010000", "2026-12-07_010000"];
    for (const n of names) mkdirSync(path.join(b, n), { recursive: true });
    mkdirSync(path.join(b, "his own folder"));
    expect(pruneBackups(game)).toEqual(["2026-12-02_010000", "2026-12-03_010000"]);
    expect(readdirSync(b).sort()).toEqual(["2026-12-01_010000", "2026-12-04_010000", "2026-12-05_010000", "2026-12-06_010000", "2026-12-07_010000", "his own folder"]);
  });

  it("tells an edexo_hud.dll that d3dx.ini does not load from an older build, and takes it out", () => {
    writeFileSync(path.join(game, "d3d11.dll"), "MZ ... 3DMigoto");
    writeFileSync(path.join(game, "d3dx.ini"), EDHM_INI);
    writeFileSync(path.join(game, HUD_DLL), "MZ ... edexo_hud.dll build A");
    expect(hudDllFolderStatus(game, sha(bundled))).toMatchObject({ state: "not-loaded", way: "edhm" });
    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect(existsSync(path.join(game, HUD_DLL))).toBe(false);
    expect(readFileSync(path.join(game, "d3dx.ini"), "utf8")).toBe(EDHM_INI);
    expect(readFileSync(path.join(game, "d3d11.dll"), "utf8")).toBe("MZ ... 3DMigoto");
  });
});
