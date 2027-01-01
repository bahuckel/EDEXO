/**
 * Installs edexo_hud.dll (the cockpit HUD, native/edexo-hud) into the game folder, and takes it out again. Where it
 * cannot, the launcher shows the steps to do it by hand.
 *
 * Three ways the game loads it (proxy.cpp):
 * - with EDHM (3DMigoto's d3d11.dll and d3dx.ini in the game folder): edexo_hud.dll beside it, and in d3dx.ini's
 *   [System] section the block `; >>> EDEXO HUD` / `proxy_d3d11 = edexo_hud.dll` / `; <<< EDEXO HUD`;
 * - alone: edexo_hud.dll copied in as the game's d3d11.dll (it passes every call on to Windows' own d3d11.dll);
 * - behind ED-UP (its d3d11.dll in the game folder, edupChain.ts): as d3d11_edexo.dll, or under the name ED-UP's launcher
 *   gave the one it found there, named in ED-UP's settings. ED-UP loads one other mod: where that is EDHM, the first way
 *   counts (ED-UP, EDHM, EDEXO).
 * A d3d11.dll that is neither 3DMigoto, ED-UP nor ours (another mod), a d3dx.ini that already chains another proxy, or an
 * ED-UP that loads another mod or is told to load none, is left alone: the launcher shows the steps by hand instead. So
 * do a folder this process cannot write (a Frontier install under Program Files) and a game that holds the DLL (running).
 *
 * Every change first copies what it replaces into `<game folder>/EDEXO-backup/<time>/`; Uninstall takes out only what
 * is ours (the d3dx.ini block, our DLL, its name in ED-UP's settings), so EDHM's own later changes to d3dx.ini are
 * kept. Only files in the game folder itself are written or deleted: ED-UP's settings can name one of ours elsewhere,
 * EDEXO's own copy even; that one stays, and only its name is taken out. Once in, a newer build replaces it by itself
 * while the game is closed (hudDllAutoUpdate.ts).
 */
import { createHash } from "node:crypto";
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { renameWithRetry, writeFileAtomic } from "./atomicWrite.js";
import { edhmGameFolder } from "./edhmColours.js";
import { edupChain, edupChainEdits, isEdup, writeEdupEdits } from "./edupChain.js";
import { EDHM_ASIDE, edhmIsAside, isEdhm, isOurs } from "./gameFolderDlls.js";
import { findGameProductDirs } from "./netlogPosition.js";

export const HUD_DLL = "edexo_hud.dll";
/** Our DLL's name behind ED-UP, whose launcher looks after files named d3d11_*.dll only (its Uninstall puts it back). */
export const HUD_DLL_EDUP = "d3d11_edexo.dll";
const BLOCK_START = "; >>> EDEXO HUD";
const BLOCK_END = "; <<< EDEXO HUD";
/** What a build with a developer's extra part carries as well (native/edexo-hud/src/ext.h). */
const EXTRA_MARK = Buffer.from("edexo_hud.dll+ext", "latin1");

export type HudDllWay = "edhm" | "alone" | "edup";
/** not-loaded: EDEXO's DLL is in the folder, but nothing there makes the game load it. */
export type HudDllState = "installed" | "outdated" | "not-loaded" | "not-installed" | "blocked";

export interface HudDllFolderDTO {
  /** The game's product folder (holds EliteDangerous64.exe). */
  dir: string;
  state: HudDllState;
  /** How the game loads (or would load) it; null when blocked before that is known. */
  way: HudDllWay | null;
  /** Why it is blocked, or a note on what Install will do. */
  note: string;
  /** What the update by itself (hudDllAutoUpdate.ts) did or waits for; null when there is nothing to tell. */
  auto?: HudDllAutoDTO | null;
}

export interface HudDllAutoDTO {
  /**
   * waiting: a newer build goes in once the game is closed, or EDEXO's DLL goes back in (a folder that is not-loaded or
   * not-installed); updated, restored: done in this run; failed: not possible (`note`);
   * kept-newer: the one in the game is newer than this app's; kept-extra: it has a developer's extra part, this app's not.
   */
  state: "waiting" | "updated" | "restored" | "failed" | "kept-newer" | "kept-extra";
  /** When it was updated or put back (ISO). */
  at: string | null;
  note: string;
}

/** How much the DLL's antialiasing smooths (aa.cpp's kStrengths, `strength = 1 / 2 / 3`). */
export const AA_STRENGTHS = ["light", "normal", "strong"] as const;
export type AaStrength = (typeof AA_STRENGTHS)[number];

export interface HudDllStatusDTO {
  ok: true;
  /** The system map fix (texfix.cpp) on: texture_fix.ini's `fix` is not 0 (on when the file is not there yet). */
  textureFix: boolean;
  /** Its antialiasing (aa.cpp), off by default; `other`: the mod in a game folder that has its own, so this one stays off. */
  antialiasing: { on: boolean; strength: AaStrength; other: "ED-UP" | "EDAA" | null };
  /** The DLL this app carries; null in a build without it (not Windows, or a developer tree never built). */
  bundled: { file: string; bytes: number; sha256: string } | null;
  folders: HudDllFolderDTO[];
}

export const hudDllSha = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** The DLL inside an installed app's own resources; null in a developer tree. */
export function packagedHudDll(resourcesPath: string | undefined = process.resourcesPath): string | null {
  const file = resourcesPath ? path.join(resourcesPath, "edexo", HUD_DLL) : null;
  return file && existsSync(file) ? file : null;
}

/** The DLL this app carries: beside app.cjs in an installed app, build/native/edexo-hud in a developer tree. */
export function bundledHudDll(root: string, resourcesPath: string | undefined = process.resourcesPath): string | null {
  const built = path.join(root, "build", "native", "edexo-hud", HUD_DLL);
  return packagedHudDll(resourcesPath) ?? (existsSync(built) ? built : null);
}

/**
 * Every game folder this PC has: the launchers' (netlogPosition.ts) and the one EDHM-UI is set to.
 * `EDEXO_HUD_GAME_DIR` names the only one instead (a test of the packaged app never touches the real game).
 */
export function hudDllGameFolders(only: string | undefined = process.env.EDEXO_HUD_GAME_DIR): string[] {
  if (only) return existsSync(path.join(only, "EliteDangerous64.exe")) ? [path.normalize(only)] : [];
  const dirs = new Set(findGameProductDirs().map((d) => path.normalize(d)));
  const edhm = edhmGameFolder();
  if (edhm && existsSync(path.join(edhm, "EliteDangerous64.exe"))) dirs.add(path.normalize(edhm));
  return [...dirs];
}

/** d3dx.ini's [System] section: where it starts and ends (line indexes), or null without one. */
function systemSection(lines: string[]): { start: number; end: number } | null {
  const start = lines.findIndex((l) => /^\s*\[System\]\s*$/i.test(l));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !/^\s*\[[^\]]+\]\s*$/.test(lines[end]!)) end++;
  return { start, end };
}

/** The proxy d3dx.ini's [System] chains now, outside our block (uncommented); null when none. */
function otherProxy(lines: string[]): string | null {
  const sec = systemSection(lines);
  if (!sec) return null;
  let inBlock = false;
  for (let i = sec.start + 1; i < sec.end; i++) {
    const l = lines[i]!;
    if (l.trim().startsWith(BLOCK_START)) inBlock = true;
    else if (l.trim() === BLOCK_END) inBlock = false;
    else if (!inBlock) {
      const m = /^\s*proxy_d3d11\s*=\s*(.*?)\s*$/i.exec(l);
      if (m && m[1]) return m[1];
    }
  }
  return null;
}

/** Our block's first line (it may carry a note after the marker, as the owner's hand-made one does). */
const hasBlock = (lines: string[]) => lines.some((l) => l.trim().startsWith(BLOCK_START));

/** Our DLL in a folder where ED-UP is the d3d11.dll; null without ED-UP, and where ED-UP loads EDHM (d3dx.ini counts). */
interface BehindEdup {
  /** The one ED-UP loads. */
  loaded: string | null;
  /** The one in the game folder itself: that, or one its settings no longer name. */
  file: string | null;
  /** Every one of ours its settings name, wherever it is (one for each profile at most). */
  named: string[];
  /** Why ours cannot go in. */
  blocked: string | null;
  /** The settings file that turns the other mod off for a profile. */
  offIn: string | null;
}

const isIn = (dir: string, file: string): boolean => path.dirname(path.resolve(file)).toLowerCase() === path.resolve(dir).toLowerCase();

function behindEdup(dir: string): BehindEdup | null {
  const chain = edupChain(dir);
  if (!chain) return null;
  const named = chain.loads.filter(isOurs);
  const loaded = named[0] ?? null;
  const others = chain.loads.filter((f) => !isOurs(f));
  if (!loaded && others.length && others.every(isEdhm)) return null;
  const stray = () => readdirSync(dir).filter((n) => /^d3d11_.*\.dll$/i.test(n)).map((n) => path.join(dir, n)).find(isOurs) ?? null;
  const blocked = others.length
    ? `ED-UP already loads ${path.basename(others[0]!)}, and it can load only one other mod`
    : chain.offIn && !loaded
      ? `ED-UP is set to load no other mod (real_dll = none in ${chain.offIn})`
      : null;
  return { loaded, file: loaded && isIn(dir, loaded) ? loaded : stray(), named, blocked: loaded ? null : blocked, offIn: chain.offIn };
}

/** EDEXO's DLL as the game in this folder loads it: its file, or null when it does not (hudDllFolderStatus). */
export function loadedHudDll(dir: string): string | null {
  const d3d11 = path.join(dir, "d3d11.dll");
  if (!existsSync(d3d11)) return null;
  if (isOurs(d3d11)) return d3d11;
  const edup = behindEdup(dir);
  if (edup) return edup.loaded;
  const ini = path.join(dir, "d3dx.ini");
  const ours = path.join(dir, HUD_DLL);
  if (!existsSync(ini) || !existsSync(ours)) return null;
  const lines = readFileSync(ini, "utf8").split(/\r?\n/);
  return hasBlock(lines) && !otherProxy(lines) ? ours : null;
}

/** When a DLL was linked (its header's time stamp, in seconds since 1970); 0 for a file that is not a whole DLL. */
export function dllLinkTime(dll: Buffer): number {
  if (dll.length < 0x40 || dll.toString("latin1", 0, 2) !== "MZ") return 0;
  const pe = dll.readUInt32LE(0x3c);
  return pe + 12 <= dll.length && dll.toString("latin1", pe, pe + 4) === "PE\0\0" ? dll.readUInt32LE(pe + 8) : 0;
}

/**
 * What the DLL this app carries is to the one in the game folder: a newer build (by link time, which every build has),
 * the same file, an older one, or one without the extra part the other has (a developer's own; never lost by itself).
 */
export function hudDllUpdate(installed: string, bundled: string): "newer" | "same" | "older" | "no-extra" {
  const [a, b] = [readFileSync(installed), readFileSync(bundled)];
  if (a.equals(b)) return "same";
  if (a.includes(EXTRA_MARK) && !b.includes(EXTRA_MARK)) return "no-extra";
  return dllLinkTime(b) > dllLinkTime(a) ? "newer" : "older";
}

/** Of EDEXO's DLL still lying in a folder and the one this app carries: a newer build or a developer's own there is kept. */
export function betterHudDll(there: string, bundled: string): string {
  if (!existsSync(there)) return bundled;
  return ["older", "no-extra"].includes(hudDllUpdate(there, bundled)) ? there : bundled;
}

/** Whether a running program (the game) holds the DLL: Windows then lets nobody open it for writing. */
export function hudDllInUse(file: string): boolean {
  try {
    closeSync(openSync(file, "r+"));
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === "EBUSY";
  }
}

/** One folder as it stands, against the DLL this app carries (its hash; null: none carried). */
export function hudDllFolderStatus(dir: string, bundledSha: string | null): HudDllFolderDTO {
  const d3d11 = path.join(dir, "d3d11.dll");
  const ini = path.join(dir, "d3dx.ini");
  const ours = path.join(dir, HUD_DLL);
  const current = (file: string) => (bundledSha != null && existsSync(file) && hudDllSha(file) === bundledSha ? "installed" : "outdated");
  const edup = behindEdup(dir);
  if (edup) {
    if (edup.blocked) return { dir, state: "blocked", way: null, note: edup.blocked };
    if (edup.loaded) {
      const off = edup.offIn ? `, but not with the settings in ${edup.offIn} (real_dll = none)` : "";
      return { dir, state: current(edup.loaded), way: "edup", note: `Loaded through ED-UP as ${path.basename(edup.loaded)}${off}` };
    }
    if (edup.file)
      return { dir, state: "not-loaded", way: "edup", note: `${path.basename(edup.file)} is here but ED-UP's settings no longer load it` };
    return { dir, state: "not-installed", way: "edup", note: `ED-UP found: goes in as ${HUD_DLL_EDUP}, named in ED-UP's settings (real_dll)` };
  }
  if (existsSync(ini) && existsSync(d3d11) && !isOurs(d3d11)) {
    const lines = readFileSync(ini, "utf8").split(/\r?\n/);
    const other = otherProxy(lines);
    if (other) return { dir, state: "blocked", way: "edhm", note: `EDHM's d3dx.ini already chains ${other}` };
    if (hasBlock(lines) && existsSync(ours))
      return { dir, state: current(ours), way: "edhm", note: "Loaded through EDHM (d3dx.ini's proxy_d3d11)" };
    // Our DLL left without its d3dx.ini lines (EDHM-UI wrote the file anew, or an Uninstall cut short): Install puts the
    // lines back, Uninstall takes the DLL out.
    if (existsSync(ours))
      return { dir, state: "not-loaded", way: "edhm", note: "edexo_hud.dll is here but EDHM's d3dx.ini does not load it: EDHM-UI writes that file anew when it installs or updates EDHM" };
    return { dir, state: "not-installed", way: "edhm", note: "EDHM found: edexo_hud.dll goes beside it, chained in d3dx.ini" };
  }
  if (existsSync(d3d11)) {
    const inPlace = edhmIsAside(dir) ? ", in the place of EDHM's, which is set aside" : "";
    if (isOurs(d3d11)) return { dir, state: current(d3d11), way: "alone", note: `Loaded as the game's d3d11.dll${inPlace}` };
    return { dir, state: "blocked", way: null, note: "Another mod's d3d11.dll is in the game folder (not EDHM's 3DMigoto)" };
  }
  return { dir, state: "not-installed", way: "alone", note: "No other d3d11 mod: edexo_hud.dll goes in as d3d11.dll" };
}

/** EDHM's two files are written in one go: further apart than this, somebody has changed d3dx.ini since. */
const UNPACKED_MS = 2 * 60_000;

/**
 * EDHM went in over EDEXO's DLL: EDHM-UI writes its d3d11.dll and a d3dx.ini of its own when it installs or updates EDHM,
 * and EDEXO's d3d11.dll or its lines in the old d3dx.ini are gone with that. `had`: EDEXO's was in this folder before;
 * without it only its DLL still lying there tells (an Uninstall takes that along). A d3dx.ini changed later by itself is
 * somebody's edit and is left as it is.
 */
export function pushedOutByEdhm(dir: string, had: boolean): boolean {
  const st = hudDllFolderStatus(dir, null);
  if (st.way !== "edhm" || !(st.state === "not-loaded" || (st.state === "not-installed" && had))) return false;
  const d3d11 = path.join(dir, "d3d11.dll");
  return isEdhm(d3d11) && Math.abs(statSync(d3d11).mtimeMs - statSync(path.join(dir, "d3dx.ini")).mtimeMs) <= UNPACKED_MS;
}

/** `auto`: what the update by itself has to tell about a folder (hudDllAutoUpdate.ts). */
export function hudDllStatus(root: string, auto: (f: HudDllFolderDTO) => HudDllAutoDTO | null = () => null): HudDllStatusDTO {
  const file = bundledHudDll(root);
  const bundled = file ? { file, bytes: statSync(file).size, sha256: hudDllSha(file) } : null;
  const tf = textureFixFile();
  const aa = antialiasingFile();
  const dirs = hudDllGameFolders();
  return {
    ok: true,
    textureFix: tf ? readTextureFix(tf) : true,
    antialiasing: { ...(aa ? readAntialiasing(aa) : AA_DEFAULT), other: otherAntialiasing(dirs) },
    bundled,
    folders: dirs.map((d) => {
      const f = hudDllFolderStatus(d, bundled?.sha256 ?? null);
      return { ...f, auto: auto(f) };
    }),
  };
}

/*
  What the DLL does beside the HUD is switched by a line `<key> = 1 / 0` in a file of its own folder (log.cpp), read
  within a second of a change: the system map fix (texfix.cpp) and the antialiasing (aa.cpp; with its strength in a
  second one). The game's HUD colour has a file there too (gameHudColour.ts). Only that line is written:
  the DLL makes the fix's file with its defaults when it is not there, and one with only this line keeps the defaults for
  the rest.
*/
export function dllSettingsFile(name: string, env: NodeJS.ProcessEnv = process.env): string | null {
  // Another folder than the game's DLL has, for tests and trials: a running game follows these files at once.
  if (env.EDEXO_HUD_DLL_DIR) return path.join(env.EDEXO_HUD_DLL_DIR, name);
  return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "ED Exo Compare", "hud-dll", name) : null;
}

export const textureFixFile = (env: NodeJS.ProcessEnv = process.env) => dllSettingsFile("texture_fix.ini", env);
export const antialiasingFile = (env: NodeJS.ProcessEnv = process.env) => dllSettingsFile("antialiasing.ini", env);

const FIX_LINE = /^\s*fix\s*=\s*(\S*)/;
const AA_LINE = /^\s*aa\s*=\s*(\S*)/;
const AA_STRENGTH_LINE = /^\s*strength\s*=\s*(\S*)/;
const AA_DEFAULT: { on: boolean; strength: AaStrength } = { on: false, strength: "normal" };

/** The line's value; null when it or the file is not there yet: the DLL's default. */
function readSwitch(file: string, key: RegExp): string | null {
  try {
    for (const l of readFileSync(file, "utf8").split(/\r?\n/)) {
      const m = key.exec(l.replace(/[;#].*$/, ""));
      if (m) return m[1]!;
    }
  } catch {
    /* not there yet */
  }
  return null;
}

export const readTextureFix = (file: string): boolean => readSwitch(file, FIX_LINE) !== "0";
export const readAntialiasing = (file: string): typeof AA_DEFAULT => ({
  on: readSwitch(file, AA_LINE) === "1",
  strength: AA_STRENGTHS[Number(readSwitch(file, AA_STRENGTH_LINE)) - 1] ?? AA_DEFAULT.strength,
});

/** The mod in one of the game folders that smooths the game itself: with it in the game, the DLL leaves it to that. */
export function otherAntialiasing(dirs: string[]): "ED-UP" | "EDAA" | null {
  if (dirs.some((d) => existsSync(path.join(d, "EDAA.addon64")))) return "EDAA";
  return dirs.some((d) => isEdup(path.join(d, "d3d11.dll"))) ? "ED-UP" : null;
}

function writeSwitch(file: string, key: RegExp, line: string): void {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    mkdirSync(path.dirname(file), { recursive: true });
  }
  const nl = text.includes("\r\n") || !text ? "\r\n" : "\n";
  const lines = text ? text.split(/\r?\n/) : [];
  const at = lines.findIndex((l) => key.test(l.replace(/[;#].*$/, "")));
  if (at >= 0) lines[at] = line;
  else {
    if (lines.at(-1) === "") lines.pop();
    lines.push(line, "");
  }
  writeFileAtomic(file, lines.join(nl));
}

export const setTextureFix = (file: string, on: boolean): void => writeSwitch(file, FIX_LINE, `fix = ${on ? 1 : 0}`);
export const setAntialiasing = (file: string, on: boolean): void => writeSwitch(file, AA_LINE, `aa = ${on ? 1 : 0}`);
export const setAntialiasingStrength = (file: string, strength: AaStrength): void =>
  writeSwitch(file, AA_STRENGTH_LINE, `strength = ${AA_STRENGTHS.indexOf(strength) + 1}`);

/** `<dir>/EDEXO-backup/2026-12-18_0045/`, made on first use. */
function backupDir(dir: string, now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const b = path.join(dir, "EDEXO-backup", stamp);
  mkdirSync(b, { recursive: true });
  return b;
}

export function backup(files: string[], dir: string, now: Date): string | null {
  const present = files.filter((f) => existsSync(f));
  if (!present.length) return null;
  const b = backupDir(dir, now);
  for (const f of present) copyFileSync(f, path.join(b, path.basename(f)));
  pruneBackups(dir);
  return b;
}

/** Backups kept: the first (the folder as it was before EDEXO ever touched it) and the newest few. */
export const HUD_DLL_BACKUPS_KEPT = 5;

/**
 * Every Install, Update and Uninstall made a backup and none was ever removed (review 2026-12-18; owner 2026-12-18
 * "prune old installs - yes"): the oldest stays (what was there before EDEXO), then the newest HUD_DLL_BACKUPS_KEPT - 1.
 * Only EDEXO's own stamped folders (`2026-12-18_004512`) are touched; a failure leaves the folder for the next time.
 */
export function pruneBackups(dir: string): string[] {
  const root = path.join(dir, "EDEXO-backup");
  let names: string[];
  try {
    names = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d{4}-\d{2}-\d{2}_\d{4,6}$/.test(d.name))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const n of names.slice(1, Math.max(1, names.length - (HUD_DLL_BACKUPS_KEPT - 1))))
    try {
      rmSync(path.join(root, n), { recursive: true, force: true });
      removed.push(n);
    } catch {
      /* held open: the next backup tries again */
    }
  return removed;
}

/**
 * The DLL put in place whole: copied beside it as `.part`, then renamed over it (review 2026-12-18: a copy cut short, a
 * full disk or antivirus mid-write, left a broken d3d11.dll the game would load at its next start), and only when the
 * copy reads back the same. A write-protected DLL, or one the app was unpacked with, stays replaceable.
 */
export function placeDll(bundled: string, target: string): void {
  const part = `${target}.part`;
  try {
    copyFileSync(bundled, part);
    chmodSync(part, 0o666);
    if (hudDllSha(part) !== hudDllSha(bundled)) throw new Error("The copy of edexo_hud.dll did not come out whole; the one there was left alone.");
    if (existsSync(target)) chmodSync(target, 0o666);
    renameWithRetry(part, target);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}

export const IN_USE = "The game is using the file: close Elite Dangerous and try again.";

/** A file the game holds (running) or a folder Windows will not let us write, said in words. */
export function failText(e: unknown): string {
  const code = (e as NodeJS.ErrnoException)?.code;
  if (code === "EBUSY") return IN_USE;
  if (code === "EPERM" || code === "EACCES")
    return "Windows did not let EDEXO write to the game folder (close the game; a folder under Program Files needs the steps by hand).";
  return e instanceof Error ? e.message : String(e);
}

export interface HudDllResult {
  ok: boolean;
  /** What was done, or why not. */
  message: string;
  backup: string | null;
}

/** Our lines in d3dx.ini's [System], unless they are there. */
export function chainInD3dx(ini: string): void {
  const text = readFileSync(ini, "utf8");
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  if (hasBlock(lines)) return;
  const sec = systemSection(lines);
  const block = [BLOCK_START + " (EDEXO's cockpit HUD; EDEXO's Uninstall takes these three lines out)", "proxy_d3d11 = " + HUD_DLL, BLOCK_END];
  if (sec) lines.splice(sec.start + 1, 0, ...block);
  else lines.push("[System]", ...block);
  writeFileAtomic(ini, lines.join(nl));
}

/** Install (or update) into one game folder. */
export function installHudDll(dir: string, bundled: string, now = new Date()): HudDllResult {
  const st = hudDllFolderStatus(dir, hudDllSha(bundled));
  if (st.state === "blocked") return { ok: false, message: `${st.note}: install it by hand (the steps below).`, backup: null };
  const ini = path.join(dir, "d3dx.ini");
  const front = path.join(dir, "d3d11.dll");
  const target = st.way === "edhm" ? path.join(dir, HUD_DLL) : st.way === "edup" ? (behindEdup(dir)?.file ?? path.join(dir, HUD_DLL_EDUP)) : front;
  // ED-UP writes its settings while the game runs, so its own DLL has to be free as well.
  if (hudDllInUse(target) || (st.way === "edup" && hudDllInUse(front))) return { ok: false, message: IN_USE, backup: null };
  let saved: string | null = null;
  try {
    if (st.way === "edup") {
      const edits = behindEdup(dir)?.loaded === target ? [] : edupChainEdits(dir, path.basename(target));
      saved = backup([target, ...edits.map((e) => e.file)], dir, now);
      placeDll(bundled, target);
      writeEdupEdits(edits);
      return { ok: true, message: `Installed with ED-UP as ${path.basename(target)} in ${dir}`, backup: saved };
    }
    if (st.way === "edhm") {
      saved = backup([ini, target], dir, now);
      placeDll(bundled, target);
      chainInD3dx(ini);
      return { ok: true, message: `Installed with EDHM in ${dir}`, backup: saved };
    }
    saved = backup([target], dir, now);
    placeDll(bundled, target);
    return { ok: true, message: `Installed as d3d11.dll in ${dir}`, backup: saved };
  } catch (e) {
    return { ok: false, message: failText(e), backup: saved };
  }
}

/**
 * Take out only what is ours: d3dx.ini's block and our DLL, our d3d11.dll, or the one behind ED-UP and its name there. An
 * EDHM that EDEXO has set aside is back in its place then; where another mod (ED-UP) has that place, it stays as it is.
 */
export function uninstallHudDll(dir: string, now = new Date()): HudDllResult {
  const ini = path.join(dir, "d3dx.ini");
  const d3d11 = path.join(dir, "d3d11.dll");
  const ours = path.join(dir, HUD_DLL);
  const behind = behindEdup(dir);
  const chained = behind ? [...behind.named, ...(behind.file ? [behind.file] : [])] : [];
  if (hudDllInUse(ours) || chained.some(hudDllInUse) || ((chained.length || isOurs(d3d11)) && hudDllInUse(d3d11))) return { ok: false, message: IN_USE, backup: null };
  let saved: string | null = null;
  try {
    let did = false;
    const block = existsSync(ini) && hasBlock(readFileSync(ini, "utf8").split(/\r?\n/));
    // The DLL first: one the game still holds stops the Uninstall before d3dx.ini changes, so nothing is left half done
    // (review 2026-12-18: the block went, the DLL stayed, and the launcher showed no Uninstall for it).
    if (existsSync(ours)) {
      saved = backup(block ? [ini, ours] : [ours], dir, now);
      rmSync(ours);
      did = true;
    }
    if (block) {
      saved ??= backup([ini], dir, now);
      const text = readFileSync(ini, "utf8");
      const nl = text.includes("\r\n") ? "\r\n" : "\n";
      const out: string[] = [];
      let inBlock = false;
      for (const l of text.split(/\r?\n/)) {
        if (l.trim().startsWith(BLOCK_START)) inBlock = true;
        else if (inBlock && l.trim() === BLOCK_END) inBlock = false;
        else if (!inBlock) out.push(l);
      }
      writeFileAtomic(ini, out.join(nl));
      did = true;
    }
    if (existsSync(d3d11) && isOurs(d3d11)) {
      saved ??= backup([d3d11], dir, now);
      rmSync(d3d11);
      did = true;
    }
    const aside = path.join(dir, EDHM_ASIDE);
    let kept = "";
    if (edhmIsAside(dir)) {
      renameWithRetry(aside, d3d11);
      did = true;
    } else if (!existsSync(ini) || isEdhm(d3d11)) rmSync(aside, { force: true }); // an old one: EDHM was put in anew or taken out since
    else if (existsSync(aside)) kept = `. EDHM's own DLL is still there as ${EDHM_ASIDE}, as another mod is d3d11.dll now`;
    if (chained.length) {
      const edits = edupChainEdits(dir, null, chained.map((f) => path.basename(f)));
      const here = chained.filter((f) => isIn(dir, f));
      const b = backup([...here, ...edits.map((e) => e.file)], dir, now);
      saved ??= b;
      for (const f of here) rmSync(f, { force: true }); // gone already where it had the name taken out above
      writeEdupEdits(edits);
      did = true;
    }
    return { ok: true, message: `${did ? "Removed from" : "Nothing of EDEXO's in"} ${dir}${kept}`, backup: saved };
  } catch (e) {
    return { ok: false, message: failText(e), backup: saved };
  }
}
