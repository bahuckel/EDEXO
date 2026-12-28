// @ts-check
"use strict";

/**
 * The server in a utility process of its own (owner, 2026-10-09: "I don't want to see the app in an
 * unresponsive state"). See src/server/serverChild.ts for the why and the message list.
 *
 * This side starts it and hands main.cjs a runtime with the same method names the in-process one had:
 * the answers main needs at once (the address, whether Elite runs, whether a backup is being written)
 * are kept here as the server reports them; everything else is a message and a reply. However long
 * the server works, this process — the one every window needs — only ever waits for a message.
 */

const os = require("node:os");
const path = require("node:path");

const SHUTDOWN_WAIT_MS = 8000;
/** How long main waits for the server's answer to a call. */
const CALL_TIMEOUT_MS = 60_000;
/** "Wait, then close": how long the backup may take before the app closes anyway. */
const BACKUP_WAIT_MS = 10 * 60_000;

/**
 * @param {object} o
 * @param {typeof import("electron").utilityProcess} o.utilityProcess
 * @param {string} o.bundle  the server bundle (app.cjs)
 * @param {"server"|"client"} o.mode
 * @param {string[]} o.argv
 * @param {(method: string, arg: unknown) => unknown} o.onHud  a HUD bridge call for main's windows
 * @param {(title: string, message: string) => void} o.onDialog
 * @param {(code: number) => void} o.onUnexpectedExit  the server process ended while the app runs
 * @returns the runtime (ServerRuntime), once the server listens
 */
function startServerChild(o) {
  const child = o.utilityProcess.fork(o.bundle, [], {
    serviceName: "EDEXO server",
    /*
      NODE_COMPILE_CACHE: V8 keeps the bundle's compiled code between starts (item 20, measured 2026-10-25 on a
      windowless probe of this fork: "started" 416 → 389 ms median, the journal boot after it unchanged). Node checks
      each entry against the file's contents, so a new version compiles afresh; the folder is a cache, safe to delete.
      A value already set (a test) is kept.
    */
    env: {
      NODE_COMPILE_CACHE: path.join(os.tmpdir(), "edexo-v8-cache"),
      ...process.env,
      EDEXO_SERVER_CHILD: "1",
    },
    stdio: "inherit",
  });

  let seq = 0;
  /** @type {Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>} */
  const waiting = new Map();
  /** @type {{ boxelNext: Set<(name: string) => void>; gameRunning: Set<(running: boolean | null) => void>; guiFocus: Set<(focus: number) => void>; rhino: Set<(inside: boolean) => void> }} */
  const listeners = { boxelNext: new Set(), gameRunning: new Set(), guiFocus: new Set(), rhino: new Set() };
  /**
   * What the server reported in "started" and in its events (src/server/serverChild.ts).
   * @type {{ baseUrl: string | null; portMovedFrom: number | null; layoutPath: string | null; gameRunning: boolean | null;
   *   guiFocus: number; rhino: boolean; backupRunning: boolean; linuxTrayHost: unknown; webRoot: string | null; csp: string | null; exited: boolean }}
   */
  const state = {
    baseUrl: null,
    portMovedFrom: null,
    layoutPath: null,
    gameRunning: null,
    guiFocus: 0,
    rhino: false,
    backupRunning: false,
    linuxTrayHost: null,
    webRoot: null,
    csp: null,
    exited: false,
  };
  /** @type {(value?: unknown) => void} */
  let resolveReady;
  /** @type {(e: Error) => void} */
  let rejectReady;
  const ready = new Promise((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });
  /** @type {(value?: unknown) => void} */
  let resolveBooted;
  // Resolved on exit too: nothing waiting on it should wait forever.
  const booted = new Promise((res) => {
    resolveBooted = res;
  });
  let stopping = false;

  /*
    Every call gives up after a while (review 2026-10-10 A12): a server that is alive but stuck never replies and
    never exits, and "Wait, then close" or a boxel key would wait on it for the rest of the run.
  */
  /**
   * @param {number} ms
   * @param {string} method
   * @param {...unknown} args
   * @returns {Promise<unknown>}
   */
  const callWithin = (ms, method, ...args) =>
    new Promise((resolve, reject) => {
      if (state.exited) return reject(new Error("The server is not running."));
      const id = ++seq;
      const timer = setTimeout(() => {
        if (!waiting.delete(id)) return;
        reject(new Error(`The server did not answer "${method}" within ${Math.round(ms / 1000)} s.`));
      }, ms);
      /** @type {<T>(fn: (v: T) => void) => (v: T) => void} */
      const done = (fn) => (v) => {
        clearTimeout(timer);
        fn(v);
      };
      waiting.set(id, { resolve: done(resolve), reject: done(reject) });
      child.postMessage({ type: "call", id, method, args });
    });
  /** @param {string} method @param {...unknown} args */
  const call = (method, ...args) => callWithin(CALL_TIMEOUT_MS, method, ...args);

  const runtime = {
    ready,
    booted,
    getLocalBaseUrl: () => state.baseUrl,
    /** The port the server wanted when Windows had reserved it and it moved (src/server/listenPort.ts); else null. */
    portMovedFrom: () => state.portMovedFrom,
    /** The folder and the CSP the server serves its pages with (electron/staticShell.cjs); null from an older server. */
    webRoot: () => state.webRoot,
    contentSecurityPolicy: () => state.csp,
    layoutPath: () => state.layoutPath,
    linuxTrayHost: () => state.linuxTrayHost,
    gameRunning: () => state.gameRunning,
    backupRunning: () => state.backupRunning,
    /** @param {(running: boolean | null) => void} cb */
    onGameRunning: (cb) => {
      listeners.gameRunning.add(cb);
      return () => listeners.gameRunning.delete(cb);
    },
    /** Status.json's `GuiFocus`, now and on every change: 0 the view ahead. @param {(focus: number) => void} cb */
    onGuiFocus: (cb) => {
      cb(state.guiFocus);
      listeners.guiFocus.add(cb);
      return () => listeners.guiFocus.delete(cb);
    },
    /** Whether the commander drives a Rhino, now and on every change. @param {(inside: boolean) => void} cb */
    onRhino: (cb) => {
      cb(state.rhino);
      listeners.rhino.add(cb);
      return () => listeners.rhino.delete(cb);
    },
    /** @param {(name: string) => void} cb */
    onBoxelNext: (cb) => {
      listeners.boxelNext.add(cb);
      return () => listeners.boxelNext.delete(cb);
    },
    // Fire and forget, as before (main never used their answers except to log).
    /** @param {unknown} cmd  a UiCommand (src/shared/dto/hud.ts), passed through as is */
    uiCommand: (cmd) => void call("uiCommand", cmd).catch(() => {}),
    clearNotices: () => call("clearNotices"),
    clearPlanetMarks: () => call("clearPlanetMarks"),
    boxelCopyNext: () => call("boxelCopyNext"),
    /** @param {-1 | 1} dir */
    boxelStep: (dir) => call("boxelStep", dir),
    boxelRunToggle: () => call("boxelRunToggle"),
    openMainAppInBrowser: () => void call("openMainAppInBrowser").catch(() => {}),
    /** The update downloaded and waiting (src/server), as quitFlow.cjs reads it. */
    stagedUpdate: () => /** @type {Promise<import("./quitFlow.cjs").StagedUpdate | null>} */ (call("stagedUpdate")),
    // A backup takes seconds; this is only there so a stuck server cannot hold the quit for ever.
    whenBackupDone: () => callWithin(BACKUP_WAIT_MS, "whenBackupDone"),
    /*
      Windows logoff: there is no time to wait for an answer, so this only asks. The server writes
      the buffered foot catalog when the message lands, which is the same best effort as before.
    */
    flushNow: () => void call("flushNow").catch(() => {}),
    /**
     * Ask the server to stop, and end its process if it has not within a few seconds.
     * @returns {Promise<void>}
     */
    shutdown: () =>
      new Promise((resolve) => {
        if (state.exited) return resolve();
        stopping = true;
        const t = setTimeout(() => {
          try {
            child.kill();
          } catch {
            /* already gone */
          }
          resolve();
        }, SHUTDOWN_WAIT_MS);
        child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
        child.postMessage({ type: "shutdown" });
      }),
  };

  /** @type {Promise<typeof runtime>} */
  const startedRuntime = new Promise((resolveStart, rejectStart) => {
    let started = false;
    child.on("message", async (m) => {
      if (!m || typeof m !== "object") return;
      if (m.type === "started") {
        started = true;
        Object.assign(state, {
          baseUrl: m.baseUrl,
          portMovedFrom: typeof m.portMovedFrom === "number" ? m.portMovedFrom : null,
          layoutPath: m.layoutPath,
          gameRunning: m.gameRunning,
          backupRunning: !!m.backupRunning,
          linuxTrayHost: m.linuxTrayHost ?? null,
          webRoot: typeof m.webRoot === "string" ? m.webRoot : null,
          csp: typeof m.csp === "string" ? m.csp : null,
        });
        resolveStart(runtime);
      } else if (m.type === "failed") {
        // The failed child goes too (review 2026-11-10 D2: it stayed alive, holding the port and the profile).
        try {
          child.kill();
        } catch {
          /* already gone */
        }
        rejectStart(new Error(String(m.message)));
      } else if (m.type === "ready") {
        resolveReady();
      } else if (m.type === "booted") {
        resolveBooted();
      } else if (m.type === "reply") {
        const w = waiting.get(m.id);
        if (!w) return;
        waiting.delete(m.id);
        if (typeof m.error === "string") w.reject(new Error(m.error));
        else w.resolve(m.result);
      } else if (m.type === "event") {
        if (m.name === "backupRunning") state.backupRunning = !!m.value;
        if (m.name === "gameRunning") {
          state.gameRunning = m.value;
          for (const cb of listeners.gameRunning) cb(m.value);
        }
        if (m.name === "guiFocus") {
          state.guiFocus = Number(m.value) || 0;
          for (const cb of listeners.guiFocus) cb(state.guiFocus);
        }
        if (m.name === "rhino") {
          state.rhino = m.value === true;
          for (const cb of listeners.rhino) cb(state.rhino);
        }
        if (m.name === "boxelNext") for (const cb of listeners.boxelNext) cb(m.value);
      } else if (m.type === "hud") {
        try {
          const result = await o.onHud(m.method, m.arg);
          child.postMessage({ type: "hudReply", id: m.id, result: result === undefined ? null : result });
        } catch (e) {
          child.postMessage({ type: "hudReply", id: m.id, error: e instanceof Error ? e.message : String(e) });
        }
      } else if (m.type === "dialog") {
        o.onDialog(String(m.title), String(m.message));
      }
    });
    child.on("exit", (code) => {
      state.exited = true;
      resolveBooted();
      for (const w of waiting.values()) w.reject(new Error("The server stopped."));
      waiting.clear();
      if (!started) rejectStart(new Error(`The server process ended before it started (exit ${code}).`));
      rejectReady(new Error("The server stopped."));
      if (started && !stopping) o.onUnexpectedExit(code);
    });
    ready.catch(() => {});
    child.postMessage({ type: "start", mode: o.mode, argv: o.argv });
  });
  return startedRuntime;
}

/** What main.cjs drives the server with. @typedef {Awaited<ReturnType<typeof startServerChild>>} ServerRuntime */

module.exports = { startServerChild };
