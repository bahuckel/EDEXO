/**
 * Who colours the game's HUD where EDHM is installed (server/edhmSwitch.ts): EDHM's d3d11.dll set aside and EDEXO's in
 * its place, and back; what EDHM-UI and the Uninstall do in between.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edhmChoice, hudColouredBy, switchHudColours } from "../src/server/edhmSwitch.js";
import { readEdhmColours } from "../src/server/edhmColours.js";
import { EDHM_ASIDE } from "../src/server/gameFolderDlls.js";
import { edhmActiveFolder } from "../src/server/gameHudColour.js";
import { HUD_DLL, hudDllFolderStatus, installHudDll, pushedOutByEdhm, uninstallHudDll } from "../src/server/hudDllInstall.js";

/** Files the running game has loaded: Windows lets nobody open them for writing. */
const held = vi.hoisted(() => new Set<string>());
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  const openSync = (file: string, flags: string) => {
    if (flags === "r+" && held.has(file)) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    return fs.openSync(file, flags);
  };
  return { ...fs, openSync, default: { ...fs, openSync } };
});

const EDHM = "MZ ... 3DMigoto";
const INI = ["[System]", "load_library_redirect=2", "", "[Loader]", "module = d3d11.dll", ""].join("\r\n");
const NOW = new Date(2026, 11, 30, 8, 0, 0);

let root = "";
let game = "";
let bundled = "";
const at = (name: string) => path.join(game, name);
const text = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : null);
const go = (to: "edhm" | "edexo", dll: string | null = bundled) => switchHudColours(game, to, dll, NOW);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "edexo-edhm-"));
  game = path.join(root, "elite-dangerous-odyssey-64");
  mkdirSync(game);
  writeFileSync(at("EliteDangerous64.exe"), "game");
  writeFileSync(at("d3d11.dll"), EDHM);
  writeFileSync(at("d3dx.ini"), INI);
  bundled = path.join(root, HUD_DLL);
  writeFileSync(bundled, "MZ ... edexo_hud.dll build A");
});
afterEach(() => {
  held.clear();
  rmSync(root, { recursive: true, force: true });
});

describe("EDHM or EDEXO colours the game's HUD", () => {
  it("to EDEXO: its DLL is the game's, EDHM's lies beside it; back to EDHM: as it was, with EDEXO's behind it", () => {
    installHudDll(game, bundled, NOW);
    const chained = text("d3dx.ini");
    expect(hudColouredBy(game)).toBe("edhm");
    expect(edhmActiveFolder(() => [game], null)).toBe(game);

    const r = go("edexo");
    expect(r).toMatchObject({ ok: true, message: expect.stringContaining("EDHM is off") });
    expect(readFileSync(path.join(r.backup!, "d3d11.dll"), "utf8")).toBe(EDHM);
    expect([text("d3d11.dll"), text(EDHM_ASIDE), text("d3dx.ini")]).toEqual(["MZ ... edexo_hud.dll build A", EDHM, chained]);
    expect(hudColouredBy(game)).toBe("edexo");
    expect(edhmActiveFolder(() => [game], null)).toBeNull(); // the palette is on, and the DLL follows it
    expect(hudDllFolderStatus(game, null)).toMatchObject({ way: "alone", note: expect.stringContaining("set aside") });
    expect(go("edexo")).toEqual({ ok: true, message: "", backup: null }); // is so already

    writeFileSync(bundled, "MZ ... edexo_hud.dll build B"); // an EDEXO update went in meanwhile
    installHudDll(game, bundled, NOW);
    expect(go("edhm")).toMatchObject({ ok: true, message: expect.stringContaining("EDHM is on again") });
    expect([text("d3d11.dll"), text(EDHM_ASIDE), text(HUD_DLL), text("d3dx.ini")]).toEqual([EDHM, null, "MZ ... edexo_hud.dll build B", chained]);
    expect(hudDllFolderStatus(game, null)).toMatchObject({ way: "edhm" });
    expect(hudColouredBy(game)).toBe("edhm");
  });

  it("works where EDEXO's DLL was not in the game yet, and without one in this build says so", () => {
    expect(go("edexo", null)).toMatchObject({ ok: false, message: expect.stringContaining("carries no edexo_hud.dll") });
    expect(text("d3d11.dll")).toBe(EDHM);
    expect(go("edexo").ok).toBe(true);
    expect(text("d3d11.dll")).toContain("build A");
    expect(go("edhm").ok).toBe(true);
    expect(text("d3dx.ini")).toContain("proxy_d3d11 = edexo_hud.dll");
  });

  it("the Uninstall puts EDHM's back; one of an EDHM that is new or gone since is taken away", () => {
    installHudDll(game, bundled, NOW);
    go("edexo");
    expect(uninstallHudDll(game, NOW).ok).toBe(true);
    expect([text("d3d11.dll"), text(EDHM_ASIDE), text(HUD_DLL), text("d3dx.ini")]).toEqual([EDHM, null, null, INI]);

    // EDEXO's DLL taken out by hand: EDHM's is the only one left, and goes back too.
    go("edexo");
    rmSync(at("d3d11.dll"));
    expect(hudColouredBy(game)).toBe("edexo");
    uninstallHudDll(game, NOW);
    expect([text("d3d11.dll"), text(EDHM_ASIDE)]).toEqual([EDHM, null]);

    // EDHM-UI took EDHM out: nothing to go back to.
    go("edexo");
    rmSync(at("d3dx.ini"));
    expect(hudColouredBy(game)).toBeNull();
    uninstallHudDll(game, NOW);
    expect([text("d3d11.dll"), text(EDHM_ASIDE)]).toEqual([null, null]);
  });

  it("the Uninstall keeps EDHM's, and says where it is, when another mod took its place since", () => {
    installHudDll(game, bundled, NOW);
    go("edexo");
    writeFileSync(at("d3d11.dll"), "MZ ... another mod");
    for (let again = 0; again < 2; again++) {
      expect(uninstallHudDll(game, NOW)).toMatchObject({ ok: true, message: expect.stringContaining(EDHM_ASIDE) });
      expect([text("d3d11.dll"), text(EDHM_ASIDE), text(HUD_DLL)]).toEqual(["MZ ... another mod", EDHM, null]);
    }
    // That mod is out again: EDHM's goes back.
    rmSync(at("d3d11.dll"));
    expect(uninstallHudDll(game, NOW).message).not.toContain(EDHM_ASIDE);
    expect([text("d3d11.dll"), text(EDHM_ASIDE)]).toEqual([EDHM, null]);
  });

  it("an EDHM-UI that installs EDHM anew has the last word, and EDEXO's DLL goes behind it", () => {
    installHudDll(game, bundled, NOW);
    go("edexo");
    writeFileSync(at("d3d11.dll"), `${EDHM} 1.4`);
    writeFileSync(at("d3dx.ini"), INI);
    expect(hudColouredBy(game)).toBe("edhm");
    expect(pushedOutByEdhm(game, true)).toBe(true);
    installHudDll(game, bundled, NOW);
    expect(go("edexo").ok).toBe(true);
    expect(text(EDHM_ASIDE)).toBe(`${EDHM} 1.4`); // the new one, not the one from before
    go("edhm");
    expect(text("d3d11.dll")).toBe(`${EDHM} 1.4`);
  });

  it("changes nothing while the game runs, whichever of the two DLLs it holds", () => {
    installHudDll(game, bundled, NOW);
    const as = () => ["d3d11.dll", EDHM_ASIDE, HUD_DLL, "d3dx.ini"].map(text);
    for (const to of ["edexo", "edhm"] as const) {
      const before = as();
      for (const dll of ["d3d11.dll", HUD_DLL]) {
        held.add(at(dll));
        expect(go(to)).toEqual({ ok: false, message: expect.stringContaining("close Elite Dangerous"), backup: null });
        expect(as()).toEqual(before);
        held.clear();
      }
      expect(go(to).ok).toBe(true);
    }
  });

  it("leaves other mods alone: one chained in d3dx.ini, one in EDEXO's place, none at all", () => {
    writeFileSync(at("d3dx.ini"), INI.replace("[System]\r\n", "[System]\r\nproxy_d3d11 = other.dll\r\n"));
    expect(go("edexo")).toMatchObject({ ok: false, message: expect.stringContaining("other.dll") });
    expect([text("d3d11.dll"), text(EDHM_ASIDE)]).toEqual([EDHM, null]);

    writeFileSync(at("d3dx.ini"), INI);
    go("edexo");
    writeFileSync(at("d3d11.dll"), "MZ ... another mod");
    expect(hudColouredBy(game)).toBeNull();
    expect(go("edhm").ok).toBe(false);
    expect(text("d3d11.dll")).toBe("MZ ... another mod");

    rmSync(at("d3d11.dll"));
    rmSync(at("d3dx.ini"));
    expect(edhmChoice(() => [game], null)).toBeNull();
  });

  it("nothing is half done when the DLL cannot be put in", () => {
    expect(go("edexo", path.join(root, "gone.dll")).ok).toBe(false);
    expect([text("d3d11.dll"), text(EDHM_ASIDE)]).toEqual([EDHM, null]);
    expect(hudColouredBy(game)).toBe("edhm");
  });

  it("of several game folders the one EDHM-UI is set to counts; EDHM's colours are not read while it is set aside", () => {
    const other = path.join(root, "other");
    mkdirSync(other);
    writeFileSync(path.join(other, "d3d11.dll"), EDHM);
    writeFileSync(path.join(other, "d3dx.ini"), INI);
    expect(edhmChoice(() => [other, game], game)).toEqual({ dir: game, by: "edhm" });
    expect(edhmChoice(() => [other, game], null)).toEqual({ dir: other, by: "edhm" });

    const home = path.join(root, "home");
    mkdirSync(path.join(home, "EDHM_UI"), { recursive: true });
    writeFileSync(path.join(home, "EDHM_UI", "Settings.json"), JSON.stringify({ ActiveInstance: "a", GameInstances: [{ games: [{ instance: "a", path: game }] }] }));
    mkdirSync(at("EDHM-ini"));
    writeFileSync(at("EDHM-ini/Advanced.ini"), [95, 209].map((n) => `x${n} = 1\ny${n} = 0.5\nz${n} = 0`).join("\n"));
    expect(readEdhmColours(home)).not.toBeNull();
    go("edexo");
    expect(readEdhmColours(home)).toBeNull();
    go("edhm");
    expect(readEdhmColours(home)).not.toBeNull();
  });
});
