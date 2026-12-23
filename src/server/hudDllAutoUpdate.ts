/**
 * Keeps the edexo_hud.dll in the game folder up to date by itself (owner 2026-12-23: "make it so its updated
 * automatically with newer versions on game restart or while edexo is running but the game is not").
 *
 * Only where EDEXO's DLL already is and the game loads it: a folder without it, another mod's d3d11.dll and an EDHM
 * d3dx.ini without EDEXO's lines are left to the launcher's buttons. Only a newer build goes in (hudDllUpdate), so two
 * EDEXO versions on one PC never swap it to and fro. The game holds the file while it runs, so an update waits and
 * looks again every few seconds: it goes in as soon as the game is closed, before its next start. The replaced DLL is
 * backed up as with the launcher's Update.
 *
 * On in the packaged Windows app only: a developer tree or a test never touches the game folder.
 */
import {
  hudDllGameFolders,
  hudDllInUse,
  hudDllUpdate,
  installHudDll,
  loadedHudDll,
  packagedHudDll,
  type HudDllAutoDTO,
  type HudDllFolderDTO,
} from "./hudDllInstall.js";

/** How often a DLL the game holds is looked at again: well under the time the game takes to close and start. */
export const HUD_DLL_RETRY_MS = 3_000;

export interface HudDllAutoUpdate {
  /** Looks at once, then whenever the game has closed. */
  start(onGameRunning: (cb: (running: boolean) => void) => () => void): void;
  /** One look at every game folder; true while an update waits for the game to close. */
  check(): boolean;
  /** What to tell about one folder in the launcher; null when there is nothing to add. */
  of(folder: HudDllFolderDTO): HudDllAutoDTO | null;
  /** The app closes: a last look, for a game closed in the same moment. */
  stop(): void;
}

export function createHudDllAutoUpdate(
  o: {
    bundled?: string | null;
    folders?: () => string[];
    inUse?: (file: string) => boolean;
    now?: () => Date;
    log?: (line: string) => void;
  } = {},
): HudDllAutoUpdate {
  const bundled = o.bundled === undefined ? packagedHudDll() : o.bundled;
  const folders = o.folders ?? hudDllGameFolders;
  const inUse = o.inUse ?? hudDllInUse;
  const now = o.now ?? (() => new Date());
  const log = o.log ?? ((line) => console.info(line));

  const updated = new Map<string, Date>();
  /** Folders where the swap failed, and why: not tried again until the game has run and closed, or the next start. */
  const failed = new Map<string, string>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let offGame: (() => void) | null = null;

  /** One folder; true while its update waits for the game to close. */
  const look = (dir: string, dll: string): boolean => {
    const file = loadedHudDll(dir);
    if (!file || failed.has(dir) || hudDllUpdate(file, dll) !== "newer") return false;
    if (inUse(file)) return true;
    const r = installHudDll(dir, dll, now());
    if (r.ok) {
      updated.set(dir, now());
      log(`[hud dll] updated by itself in ${dir}${r.backup ? ` (backup: ${r.backup})` : ""}`);
    } else {
      failed.set(dir, r.message);
      log(`[hud dll] not updated in ${dir}: ${r.message}`);
    }
    return false;
  };

  const check = () => {
    if (!bundled) return false;
    let waits = false;
    try {
      for (const dir of folders()) {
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
      timer = setInterval(check, HUD_DLL_RETRY_MS);
      timer.unref?.();
    } else if (!waits && timer) {
      clearInterval(timer);
      timer = null;
    }
    return waits;
  };

  return {
    start(onGameRunning) {
      if (!bundled) return;
      offGame = onGameRunning((running) => {
        if (running) return;
        failed.clear();
        check();
      });
      check();
    },
    check,
    of(folder) {
      if (!bundled) return null;
      const at = updated.get(folder.dir);
      if (folder.state === "installed") return at ? { state: "updated", at: at.toISOString(), note: "" } : null;
      const file = folder.state === "outdated" ? loadedHudDll(folder.dir) : null;
      if (!file) return null;
      const why = failed.get(folder.dir);
      if (why) return { state: "failed", at: null, note: why };
      const u = hudDllUpdate(file, bundled);
      if (u === "same") return null;
      return { state: u === "newer" ? "waiting" : u === "older" ? "kept-newer" : "kept-extra", at: null, note: "" };
    },
    stop() {
      offGame?.();
      offGame = null;
      if (timer) check();
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
