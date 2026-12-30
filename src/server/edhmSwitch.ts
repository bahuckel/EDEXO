/**
 * Who colours the game's own HUD where EDHM is installed: EDHM, or EDEXO (Settings, Game: gameHudColour.ts).
 *
 * The game loads EDHM as its d3d11.dll, and EDEXO's DLL through it. Switched to EDEXO, EDHM's d3d11.dll gets a name the
 * game does not load (EDHM_ASIDE) and EDEXO's takes its place; everything else of EDHM's (d3dx.ini, its themes, its
 * shaders) stays where it is and does nothing. Switched back, EDHM's d3d11.dll has its name again, with EDEXO's behind it.
 *
 * There is no setting for it: what lies in the game folder says who it is, so an EDHM-UI that puts EDHM in anew or takes
 * it out has the last word. Only while the game is closed, with a backup first, and not where another mod is chained too.
 */
import { copyFileSync, existsSync, rmSync } from "node:fs";
import path from "node:path";
import { renameWithRetry } from "./atomicWrite.js";
import { edhmGameFolder } from "./edhmColours.js";
import { EDHM_ASIDE, edhmIsAside, isEdhm } from "./gameFolderDlls.js";
import {
  backup,
  betterHudDll,
  chainInD3dx,
  failText,
  HUD_DLL,
  hudDllFolderStatus,
  hudDllGameFolders,
  hudDllInUse,
  IN_USE,
  placeDll,
  type HudDllResult,
} from "./hudDllInstall.js";

export type HudColouredBy = "edhm" | "edexo";
export interface EdhmChoice {
  dir: string;
  by: HudColouredBy;
}

/** Who colours the HUD in this game folder; null: there is no EDHM in it, or ED-UP loads it. */
export function hudColouredBy(dir: string): HudColouredBy | null {
  if (edhmIsAside(dir)) return "edexo";
  return existsSync(path.join(dir, "d3dx.ini")) && isEdhm(path.join(dir, "d3d11.dll")) ? "edhm" : null;
}

/** The game folder with EDHM in it, of several the one EDHM-UI is set to; null: none. */
export function edhmChoice(folders: () => string[] = hudDllGameFolders, named: string | null = edhmGameFolder()): EdhmChoice | null {
  const all = folders().flatMap((dir) => {
    const by = hudColouredBy(dir);
    return by ? [{ dir, by }] : [];
  });
  return all.find((c) => named && path.normalize(named) === path.normalize(c.dir)) ?? all[0] ?? null;
}

/** `bundled`: the DLL this app carries; without one, EDEXO's that is in the game folder already. */
export function switchHudColours(dir: string, to: HudColouredBy, bundled: string | null, now = new Date()): HudDllResult {
  const no = (message: string): HudDllResult => ({ ok: false, message, backup: null });
  const by = hudColouredBy(dir);
  if (!by) return no(`EDHM is not in ${dir}.`);
  const front = path.join(dir, "d3d11.dll");
  const beside = path.join(dir, HUD_DLL);
  const aside = path.join(dir, EDHM_ASIDE);
  const ini = path.join(dir, "d3dx.ini");
  if (by === to) return { ok: true, message: "", backup: null };
  if (hudDllInUse(front) || hudDllInUse(beside)) return no(IN_USE);
  const there = to === "edexo" ? beside : front;
  if (!bundled && !existsSync(there)) return no("This build of EDEXO carries no edexo_hud.dll.");
  let saved: string | null = null;
  try {
    const dll = bundled ? betterHudDll(there, bundled) : there;
    if (to === "edexo") {
      const st = hudDllFolderStatus(dir, null);
      if (st.state === "blocked") return no(`${st.note}, which would go out with EDHM: nothing was changed.`);
      saved = backup([front, ini, beside], dir, now);
      copyFileSync(front, aside); // both there until EDEXO's is in: cut short anywhere, the game still has a whole one
      placeDll(dll, front);
      return { ok: true, message: "EDHM is off: EDEXO colours the game's HUD from its next start.", backup: saved };
    }
    saved = backup([front, ini, beside], dir, now);
    if (existsSync(front)) {
      placeDll(dll, beside);
      chainInD3dx(ini);
    }
    renameWithRetry(aside, front);
    return { ok: true, message: "EDHM is on again: it colours the game's HUD from its next start.", backup: saved };
  } catch (e) {
    if (isEdhm(front)) rmSync(aside, { force: true });
    return { ok: false, message: failText(e), backup: saved };
  }
}
