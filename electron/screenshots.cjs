// @ts-check
"use strict";

/*
  Screenshots (plan-1.4.8 item 14, owner 2026-12-17: "Same as the F10 function, but a custom button, should feature
  format, quality ... to either take lossless or already compressed photos directly to a custom quality and format").

  The "Take a screenshot" bind (keybinds.cjs) presses the game's own screenshot key for the commander (F10, Alt+F10 for
  high resolution) through edexo-sendkey.exe (native/src/sendkey.rs), so the picture is the game's own BMP: the same
  pixels F10 gives. The game's screenshot folder is watched; the BMP written after the press (its write time after it,
  its size steady) goes to the launcher, which converts it to the chosen format (launcher/screenshots.js) and, if asked,
  sends the BMP to the Recycle Bin here. With "convert F10 shots too" every new BMP there goes the same way.

  The game re-uses screenshot numbers after deletes (Screenshot_0001.bmp again): a shot is a file written after the
  press or after the watch began, never a name alone.

  A plant shot is the game's own F10 / Alt+F10 pressed with one more key held (keyHold.cjs tells): the next BMP goes the
  same way, marked as one, and the launcher adds the plant scanned last to its details.
*/

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { HOLD_KEY } = require("./keyHold.cjs");

const KEY_F10 = "44";
const KEY_ALT_F10 = "38+44";
/** Screenshot_0106.bmp (F10) and HighResScreenShot_2022-11-03_21-37-54.bmp (Alt+F10): the game numbers one, dates the other. */
const SHOT = /^(?:HighRes)?Screenshot_[\d_-]+\.bmp$/i;
const IMAGE = /\.(bmp|png|jpe?g|webp)$/i;
/** A high-resolution shot takes the game a few seconds to write. */
const WAIT_MS = 30_000;
const STEADY_MS = 500;
/** How long a file that stopped growing before its own header's size is waited for. */
const TORN_MS = 30_000;

/**
 * Is the whole BMP there? Its header says how long it will be. A high-resolution one is hundreds of MB, and the game may
 * pause while it writes it; while it holds the file, it cannot be opened at all.
 * @param {typeof fs} fsx @param {string} file @param {number} size
 */
function isWhole(fsx, file, size) {
  let fd = -1;
  try {
    fd = fsx.openSync(file, "r");
    const head = Buffer.alloc(6);
    if (fsx.readSync(fd, head, 0, 6, 0) < 6) return false;
    return head.toString("latin1", 0, 2) === "BM" && head.readUInt32LE(2) <= size;
  } catch {
    return false;
  } finally {
    if (fd >= 0) fsx.closeSync(fd);
  }
}

/** @param {string | undefined} resourcesPath */
function sendkeyPath(resourcesPath) {
  const tries = [
    resourcesPath ? path.join(resourcesPath, "edexo", "edexo-sendkey.exe") : null,
    path.join(__dirname, "..", "build", "native", "edexo-sendkey.exe"),
    path.join(__dirname, "..", "native", "target", "release", "edexo-sendkey.exe"),
  ];
  return tries.find((p) => p && fs.existsSync(p)) ?? null;
}

/** @param {string} picturesDir  Electron's app.getPath("pictures") */
function defaultGameShotsDir(picturesDir) {
  return path.join(picturesDir, "Frontier Developments", "Elite Dangerous");
}

/**
 * @typedef {{ path: string, name: string, bytes: number, mtimeMs: number, ours: boolean, plant: boolean }} Shot
 * @typedef {{ highRes: boolean, convertF10: boolean, gameDir: string, plantKey: string }} ShotPrefs
 * @typedef {{ since: number, plant: boolean, bind: boolean }} Press  `bind`: EDEXO pressed the game's key
 */

/**
 * @param {{
 *   picturesDir: string,
 *   resourcesPath?: string,
 *   send: (shot: Shot) => void,
 *   note?: (text: string) => void,
 *   log?: (what: string) => void,
 *   hold?: { possible: () => boolean, set: (key: string) => void },
 *   now?: () => number,
 *   fs?: typeof fs,
 *   run?: (exe: string, args: string[], done: (err: Error | null) => void) => void,
 *   platform?: NodeJS.Platform,
 * }} deps
 */
function createScreenshots(deps) {
  const fsx = deps.fs ?? fs;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  /** What went wrong, for the launcher to show (review 2026-12-18: it only reached the console). */
  const note = (/** @type {string} */ text) => {
    log(`screenshots: ${text}`);
    deps.note?.(text);
  };
  /** @type {ReturnType<typeof setTimeout> | null} */
  let retry = null;
  const run = deps.run ?? ((exe, args, done) => void execFile(exe, args, { windowsHide: true, timeout: 5000 }, (e) => done(e)));
  /** @type {ShotPrefs} */
  let prefs = { highRes: false, convertF10: false, gameDir: defaultGameShotsDir(deps.picturesDir), plantKey: "" };
  /** @type {fs.FSWatcher | null} */
  let watcher = null;
  let watchingDir = "";
  /** Since when an F10 shot counts: the watch's start. */
  let watchSince = 0;
  /** The presses whose shot has not shown up yet, the oldest first. @type {Press[]} */
  let presses = [];
  /** name -> write time already sent */
  const sent = new Map();
  /** name -> its press, while the game still writes it. @type {Map<string, Press>} */
  const writing = new Map();
  /** name -> timer of its steady check */
  const checking = new Map();

  function wanted() {
    // With a plant key the watch stays: the game writes the shot the moment the press is heard here.
    return prefs.convertF10 || !!prefs.plantKey || presses.length > 0;
  }

  /** A press waits for its shot; none within the wait: say so, and let the watch go. @param {Press} press */
  function expect(press) {
    presses.push(press);
    ensureWatch();
    const t = setTimeout(() => {
      if (!presses.includes(press)) return;
      presses = presses.filter((p) => p !== press);
      ensureWatch();
      note(`no new screenshot appeared in ${prefs.gameDir} within ${WAIT_MS / 1000} s (is that the game's screenshot folder?)`);
    }, WAIT_MS + STEADY_MS);
    t.unref?.();
  }

  /** The watch again in 30 s (the folder missing, moved, or the watch lost), while one is wanted. */
  function retryWatch() {
    if (retry) return;
    retry = setTimeout(() => {
      retry = null;
      ensureWatch();
    }, 30_000);
    retry.unref?.();
  }

  function stopWatch() {
    try {
      watcher?.close();
    } catch {
      /* already gone */
    }
    watcher = null;
    watchingDir = "";
  }

  function ensureWatch() {
    if (!wanted()) return stopWatch();
    if (watcher && watchingDir === prefs.gameDir) return;
    stopWatch();
    try {
      watcher = fsx.watch(prefs.gameDir, (_ev, name) => {
        if (typeof name === "string" && SHOT.test(name)) look(name);
      });
      watcher.on("error", () => {
        stopWatch();
        retryWatch();
      });
      watchingDir = prefs.gameDir;
      if (!watchSince) watchSince = now();
    } catch (e) {
      note(`cannot watch the game's screenshot folder ${prefs.gameDir}: ${e instanceof Error ? e.message : String(e)}`);
      retryWatch();
    }
  }

  /** @param {string} name */
  function look(name) {
    if (checking.has(name)) return;
    const file = path.join(prefs.gameDir, name);
    let last = -1;
    let torn = 0;
    const step = () => {
      let st;
      try {
        st = fsx.statSync(file);
      } catch {
        checking.delete(name);
        writing.delete(name);
        return;
      }
      // Written after a press, or after "convert F10 shots too" was turned on; a second of clock slack. Once a press has
      // its shot it keeps it, however long the game still writes it, and no other shot is taken for it.
      const done = sent.get(name) === st.mtimeMs;
      let press = writing.get(name);
      if (!press && !done) {
        press = presses.find((p) => st.mtimeMs >= p.since - 1000);
        if (press) {
          writing.set(name, press);
          presses = presses.filter((p) => p !== press);
        }
      }
      const f10 = prefs.convertF10 && st.mtimeMs >= watchSince - 1000;
      if ((!press && !f10) || done) {
        checking.delete(name);
        writing.delete(name);
        return;
      }
      if (st.size !== last || st.size === 0) {
        last = st.size;
        torn = 0;
        checking.set(name, setTimeout(step, STEADY_MS));
        return;
      }
      if (!isWhole(fsx, file, st.size) && torn < TORN_MS) {
        torn += STEADY_MS;
        checking.set(name, setTimeout(step, STEADY_MS));
        return;
      }
      checking.delete(name);
      writing.delete(name);
      sent.set(name, st.mtimeMs);
      deps.send({ path: file, name, bytes: st.size, mtimeMs: st.mtimeMs, ours: !!press?.bind, plant: !!press?.plant });
      ensureWatch();
    };
    checking.set(name, setTimeout(step, STEADY_MS));
  }

  return {
    /** @param {Partial<ShotPrefs>} p */
    setPrefs(p) {
      const next = { ...prefs };
      if (p && typeof p === "object") {
        if (typeof p.highRes === "boolean") next.highRes = p.highRes;
        if (typeof p.convertF10 === "boolean") next.convertF10 = p.convertF10;
        if (typeof p.plantKey === "string") next.plantKey = HOLD_KEY.test(p.plantKey) ? p.plantKey : "";
        if (typeof p.gameDir === "string") next.gameDir = p.gameDir.trim() || defaultGameShotsDir(deps.picturesDir);
      }
      if (next.convertF10 && !prefs.convertF10) watchSince = now();
      prefs = next;
      deps.hold?.set(prefs.plantKey);
      ensureWatch();
      return { ...prefs, plantShots: !!deps.hold?.possible() };
    },
    getPrefs: () => ({ ...prefs, defaultGameDir: defaultGameShotsDir(deps.picturesDir) }),
    /**
     * The bind: the game's key pressed for him (the game is in front: the bind is a game-only one).
     * @param {(r: { ok: boolean, error?: string }) => void} [done]
     */
    take(done = () => {}) {
      if ((deps.platform ?? process.platform) !== "win32") return done({ ok: false, error: "Windows only" });
      const exe = sendkeyPath(deps.resourcesPath);
      if (!exe) return done({ ok: false, error: "edexo-sendkey.exe is missing" });
      // One press at a time: a key held down repeats, and the game writes one shot per press anyway.
      if ([...presses, ...writing.values()].some((p) => p.bind)) return done({ ok: false, error: "a screenshot is still on its way" });
      const mine = { since: now(), plant: false, bind: true };
      expect(mine);
      run(exe, [prefs.highRes ? KEY_ALT_F10 : KEY_F10], (err) => {
        if (err) {
          presses = presses.filter((p) => p !== mine);
          ensureWatch();
          note(`the key press failed: ${err.message}`);
          return done({ ok: false, error: err.message });
        }
        done({ ok: true });
      });
    },
    /** F10 went down in the game with the plant key held: pressed by him, or by take() for his bind. */
    plantHeld() {
      const bind = presses.find((p) => p.bind && !p.plant);
      if (bind) bind.plant = true;
      else expect({ since: now(), plant: true, bind: false });
    },
    dispose() {
      for (const t of checking.values()) clearTimeout(t);
      checking.clear();
      if (retry) clearTimeout(retry);
      retry = null;
      presses = [];
      stopWatch();
    },
  };
}

/**
 * The launcher's side: its settings in, a finished shot out, and the Recycle Bin for a converted BMP.
 * @param {{
 *   ipcMain: import("electron").IpcMain,
 *   shell: { trashItem: (p: string) => Promise<void> },
 *   getMainWindow: () => import("electron").BrowserWindow | null,
 *   screenshots: ReturnType<typeof createScreenshots>,
 * }} deps
 */
function registerScreenshotsIpc({ ipcMain, shell, getMainWindow, screenshots }) {
  /** @param {import("electron").IpcMainInvokeEvent} evt */
  const fromLauncher = (evt) => {
    const win = getMainWindow();
    return !!win && !win.isDestroyed() && evt.sender === win.webContents;
  };
  ipcMain.handle("edexo:screenshots-prefs", (evt, p) =>
    fromLauncher(evt) ? screenshots.setPrefs(p) : screenshots.getPrefs(),
  );
  // Only a picture file, and only for the launcher: what it converted, when he asked for the original to go.
  ipcMain.handle("edexo:trash-file", async (evt, p) => {
    if (!fromLauncher(evt)) return { ok: false, error: "launcher only" };
    const file = typeof p === "string" ? p : "";
    let isFile = false;
    try {
      isFile = path.isAbsolute(file) && IMAGE.test(file) && fs.statSync(file).isFile();
    } catch {
      isFile = false;
    }
    // A file only: a folder named "x.png" must never go to the Recycle Bin whole (review 2026-12-18).
    if (!isFile) return { ok: false, error: "not a picture file" };
    try {
      await shell.trashItem(file);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

/**
 * @param {() => import("electron").BrowserWindow | null} getMainWindow
 * @returns {(shot: Shot) => void}
 */
function sendShotToLauncher(getMainWindow) {
  return (shot) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send("edexo:screenshot-ready", shot);
  };
}

module.exports = { createScreenshots, registerScreenshotsIpc, sendShotToLauncher, defaultGameShotsDir, sendkeyPath, SHOT };
