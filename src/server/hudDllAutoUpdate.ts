/**
 * Keeps the edexo_hud.dll in the game folder up to date by itself, and puts it back when EDHM went in over it.
 *
 * Only where EDEXO's DLL already is and the game loads it, or did until EDHM-UI wrote its files anew (pushedOutByEdhm):
 * a folder without it, another mod's d3d11.dll and a d3dx.ini somebody edited are left to the launcher's buttons. Only a
 * newer build goes in (hudDllUpdate), so two EDEXO versions on one PC never swap it to and fro. The game holds the file
 * while it runs, so an update waits and looks again every few seconds: it goes in as soon as the game is closed, before
 * its next start. While the game is closed the times of the folder's files are looked at, so an EDHM installed then is
 * noticed before the game starts. The replaced files are backed up as with the launcher's Update.
 *
 * On in the packaged Windows app only: a developer tree or a test never touches the game folder.
 */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "./atomicWrite.js";
import { resolveUserSettingsJsonPath } from "./paths.js";
import {
  HUD_DLL,
  hudDllGameFolders,
  hudDllInUse,
  hudDllUpdate,
  installHudDll,
  loadedHudDll,
  packagedHudDll,
  pushedOutByEdhm,
  type HudDllAutoDTO,
  type HudDllFolderDTO,
} from "./hudDllInstall.js";

/** How often a DLL the game holds is looked at again: well under the time the game takes to close and start. */
export const HUD_DLL_RETRY_MS = 3_000;
/** How often the times of the game folder's files are looked at while the game is closed. */
export const HUD_DLL_WATCH_MS = 10_000;

/** The game folders EDEXO's DLL is in, kept over a restart: where EDHM's d3d11.dll takes its place nothing else tells. */
export interface HudDllMemory {
  has(dir: string): boolean;
  put(dir: string, on: boolean): void;
}

export function hudDllMemory(file = path.join(path.dirname(resolveUserSettingsJsonPath()), "hud-dll-folders.json")): HudDllMemory {
  const key = (dir: string) => path.normalize(dir).toLowerCase();
  let dirs: Set<string> | null = null;
  const read = () => {
    if (dirs) return dirs;
    dirs = new Set();
    try {
      const list: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (Array.isArray(list)) for (const d of list) if (typeof d === "string") dirs.add(d);
    } catch {
      /* none yet */
    }
    return dirs;
  };
  return {
    has: (dir) => read().has(key(dir)),
    put(dir, on) {
      const all = read();
      if (all.has(key(dir)) === on) return;
      if (on) all.add(key(dir));
      else all.delete(key(dir));
      try {
        writeFileAtomic(file, JSON.stringify([...all]));
      } catch {
        /* known until EDEXO closes */
      }
    },
  };
}

/** The times and sizes of the files that decide what the game loads; reads none of them. */
const filesMark = (dirs: string[]): string =>
  dirs
    .flatMap((dir) => ["d3d11.dll", "d3dx.ini", HUD_DLL].map((n) => statSync(path.join(dir, n), { throwIfNoEntry: false })))
    .map((s) => (s ? `${s.mtimeMs}/${s.size}` : "-"))
    .join("|");

export interface HudDllAutoUpdate {
  /** Looks at once, then whenever the game has closed. */
  start(onGameRunning: (cb: (running: boolean) => void) => () => void): void;
  /** One look at every game folder; true while an update waits for the game to close. */
  check(): boolean;
  /** What to tell about one folder in the launcher; null when there is nothing to add. */
  of(folder: HudDllFolderDTO): HudDllAutoDTO | null;
  /** The launcher's Uninstall took it out of this folder: it is not put back. */
  uninstalled(dir: string): void;
  /** The app closes: a last look, for a game closed in the same moment. */
  stop(): void;
}

/** Of EDEXO's DLL still lying in the folder and this app's: a newer build or a developer's own there is kept. */
function betterOf(there: string, bundled: string): string {
  if (!statSync(there, { throwIfNoEntry: false })) return bundled;
  return ["older", "no-extra"].includes(hudDllUpdate(there, bundled)) ? there : bundled;
}

export function createHudDllAutoUpdate(
  o: {
    bundled?: string | null;
    folders?: () => string[];
    inUse?: (file: string) => boolean;
    now?: () => Date;
    log?: (line: string) => void;
    memory?: HudDllMemory;
    /** 0: the files are not watched (a test of the rest). */
    watchMs?: number;
  } = {},
): HudDllAutoUpdate {
  const bundled = o.bundled === undefined ? packagedHudDll() : o.bundled;
  const folders = o.folders ?? hudDllGameFolders;
  const inUse = o.inUse ?? hudDllInUse;
  const now = o.now ?? (() => new Date());
  const log = o.log ?? ((line) => console.info(line));
  const memory = o.memory ?? hudDllMemory();
  const watchMs = o.watchMs ?? HUD_DLL_WATCH_MS;

  const updated = new Map<string, { at: Date; back: boolean }>();
  /** Folders where EDHM took EDEXO's place and it is not back yet. */
  const pushedOut = new Set<string>();
  /** Folders where the swap failed, and why: not tried again until the game has run and closed, or the next start. */
  const failed = new Map<string, string>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let watch: ReturnType<typeof setInterval> | null = null;
  /** The files the game holds that an update waits for. */
  let held: string[] = [];
  let dirs: string[] = [];
  let offGame: (() => void) | null = null;

  /** One folder; true while its update waits for the game to close. */
  const look = (dir: string, dll: string): boolean => {
    const file = loadedHudDll(dir);
    if (file) memory.put(dir, true);
    const back = !file && pushedOutByEdhm(dir, memory.has(dir));
    if (back) pushedOut.add(dir);
    else pushedOut.delete(dir);
    if (failed.has(dir) || !(back || (file && hudDllUpdate(file, dll) === "newer"))) return false;
    const holds = file ?? path.join(dir, "d3d11.dll");
    if (inUse(holds)) {
      held.push(holds);
      return true;
    }
    const r = installHudDll(dir, back ? betterOf(path.join(dir, HUD_DLL), dll) : dll, now());
    if (r.ok) {
      updated.set(dir, { at: now(), back });
      pushedOut.delete(dir);
      memory.put(dir, true);
      log(`[hud dll] ${back ? "put back after EDHM's install" : "updated by itself"} in ${dir}${r.backup ? ` (backup: ${r.backup})` : ""}`);
    } else {
      failed.set(dir, r.message);
      log(`[hud dll] not updated in ${dir}: ${r.message}`);
    }
    return false;
  };

  const check = () => {
    if (!bundled) return false;
    let waits = false;
    held = [];
    try {
      dirs = folders();
      for (const dir of dirs) {
        try {
          if (look(dir, bundled)) waits = true;
        } catch (e) {
          failed.set(dir, e instanceof Error ? e.message : String(e));
        }
      }
    } catch {
      /* the folders could not be listed: the next look tries again */
    }
    if (waits && !timer) {
      timer = setInterval(() => void (held.every(inUse) || check()), HUD_DLL_RETRY_MS);
      timer.unref?.();
    } else if (!waits && timer) {
      clearInterval(timer);
      timer = null;
    }
    return waits;
  };

  const stopWatch = () => {
    if (watch) clearInterval(watch);
    watch = null;
  };
  /** Looks at the folders again once a change to their files has stood still for one round (EDHM-UI is done writing). */
  const startWatch = () => {
    if (watch || !watchMs) return;
    let known = filesMark(dirs);
    let last = known;
    watch = setInterval(() => {
      const mark = filesMark(dirs);
      if (mark !== known && mark === last) {
        failed.clear();
        check();
        known = filesMark(dirs);
      }
      last = mark;
    }, watchMs);
    watch.unref?.();
  };

  return {
    start(onGameRunning) {
      if (!bundled) return;
      offGame = onGameRunning((running) => {
        if (running) return stopWatch();
        failed.clear();
        check();
        startWatch();
      });
      check();
      startWatch();
    },
    check,
    of(folder) {
      if (!bundled) return null;
      const done = updated.get(folder.dir);
      if (folder.state === "installed") return done ? { state: done.back ? "restored" : "updated", at: done.at.toISOString(), note: "" } : null;
      const back = pushedOut.has(folder.dir) && (folder.state === "not-loaded" || folder.state === "not-installed");
      const file = folder.state === "outdated" ? loadedHudDll(folder.dir) : null;
      if (!file && !back) return null;
      const why = failed.get(folder.dir);
      if (!file) return why ? { state: "failed", at: null, note: why } : { state: "waiting", at: null, note: "" };
      if (why) return { state: "failed", at: null, note: why };
      const u = hudDllUpdate(file, bundled);
      if (u === "same") return null;
      return { state: u === "newer" ? "waiting" : u === "older" ? "kept-newer" : "kept-extra", at: null, note: "" };
    },
    uninstalled(dir) {
      memory.put(dir, false);
      updated.delete(dir);
      pushedOut.delete(dir);
    },
    stop() {
      stopWatch();
      offGame?.();
      offGame = null;
      if (timer) check();
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
