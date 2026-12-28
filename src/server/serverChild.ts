/**
 * The server in a process of its own (owner, 2026-10-09: "I don't want to see the app in an
 * unresponsive state").
 *
 * The desktop app ran the server inside Electron's main process, the one that keeps every window
 * alive, so any pass of the server longer than half a second — the journal at start, the Boxels
 * table, the galaxy index, the first-discovery backlog — froze every window and Windows called the
 * app "Not Responding". Slicing each pass (sliced.ts) fixed them one at a time; the next heavy screen
 * hit the same wall. Here the server runs in an Electron utility process instead, started by
 * electron/serverChild.cjs: however long the server works, the windows keep drawing and wait for
 * their data like any web page.
 *
 * The windows already reach the server only over HTTP and its socket, so they do not change. What
 * crosses between the two processes is the dozen calls the main process made on the runtime, a few
 * events it listened for, and the HUD bridge (the server's HTTP routes opening overlay windows),
 * each as a plain message:
 *
 *   main -> child   { type: "start", mode, argv }       start the server
 *                   { type: "call", id, method, args }  a runtime method; replied to with "reply"
 *                   { type: "hudReply", id, result | error }
 *   child -> main   { type: "started", baseUrl, portMovedFrom, layoutPath, gameRunning, backupRunning, linuxTrayHost, webRoot, csp }
 *                   { type: "failed", message }         the server could not start
 *                   { type: "ready" }                   the server listens and the journal boot begins (runtime.ready)
 *                   { type: "booted" }                  the journal boot is over (runtime.booted)
 *                   { type: "reply", id, result | error }
 *                   { type: "event", name, value }      boxelNext, gameRunning, backupRunning
 *                   { type: "hud", id, method, arg }    a HUD bridge call for main's windows
 *                   { type: "dialog", title, message }  a message box only main can show
 */
import { setHudBridge, type HudBridge } from "./hudBridge.js";
import { getProjectRoot, getWebRoot, resolveHudLayoutPath, reapplySpeciesDataDirDiscoveryFromDisk } from "./paths.js";
import { CONTENT_SECURITY_POLICY } from "./csp.js";
import { startEdexoFromElectronMode, type EdexoRuntime } from "./edexoBootstrap.js";
import { linuxProbes } from "./linuxProbes.js";
import { errorText } from "./errorText.js";

type Msg = Record<string, unknown> & { type: string };

interface ParentPort {
  on(event: "message", cb: (e: { data: unknown }) => void): void;
  postMessage(msg: unknown): void;
}

/** The port to the main process: Electron's utility-process port, or stdin/stdout for another shell. */
function parentPort(): ParentPort | null {
  if (process.env.EDEXO_SERVER_CHILD === "stdio") return stdioPort();
  return (process as unknown as { parentPort?: ParentPort }).parentPort ?? null;
}

/** Marks the lines on stdout that are messages; anything else a library prints there is not one. */
export const STDIO_MESSAGE_PREFIX = "@edexo ";

/**
 * The same messages over stdin and stdout, one JSON object per line (Tauri test shell, plan-25102026-tauri-1.4.0
 * phase 0). The server's own console output goes to stderr in this mode, so stdout carries only messages; a line read
 * that is not JSON is ignored. stdin closing means the shell has gone: the server stops as on "shutdown".
 */
export function stdioPort(
  input: NodeJS.ReadableStream = process.stdin,
  write: (line: string) => void = (line) => void process.stdout.write(line),
): ParentPort {
  if (input === process.stdin) {
    for (const k of ["log", "info", "debug"] as const) console[k] = console.error;
  }
  const listeners: ((e: { data: unknown }) => void)[] = [];
  let buf = "";
  const deliver = (data: unknown) => {
    for (const cb of listeners) cb({ data });
  };
  input.setEncoding?.("utf8");
  input.on("data", (chunk: string | Buffer) => {
    buf += String(chunk);
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        deliver(JSON.parse(line));
      } catch {
        /* not a message */
      }
    }
  });
  input.on("end", () => deliver({ type: "shutdown" }));
  return {
    on: (_event, cb) => void listeners.push(cb),
    postMessage: (msg) => write(STDIO_MESSAGE_PREFIX + JSON.stringify(msg) + "\n"),
  };
}

/**
 * Calls `onGone` once the process `ppid` no longer exists: a shell that started the server over stdio and was killed
 * (the owner ended the Tauri test shell in Task Manager and its server stayed, 2026-10-26). stdin closing and the
 * shell's Job object should already end it; this does not depend on either.
 */
export function watchParent(onGone: () => void, ppid: number = process.ppid, everyMs = 2000): NodeJS.Timeout {
  const t = setInterval(() => {
    try {
      process.kill(ppid, 0);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") return;
      clearInterval(t);
      onGone();
    }
  }, everyMs);
  t.unref();
  return t;
}

/** True in the utility process electron/serverChild.cjs starts, or under a shell that talks over stdio. */
export function isServerChild(): boolean {
  return process.env.EDEXO_SERVER_CHILD === "1" || process.env.EDEXO_SERVER_CHILD === "stdio";
}

/** The runtime methods main may call. Anything else is refused, not looked up by name. */
const CALLS = new Set([
  "uiCommand",
  "clearNotices",
  "clearPlanetMarks",
  "boxelCopyNext",
  "boxelStep",
  "boxelRunToggle",
  "stagedUpdate",
  "flushNow",
  "whenBackupDone",
  "openMainAppInBrowser",
]);


export function runServerChild(): void {
  const port = parentPort();
  if (!port) {
    console.error("[edexo-compare] EDEXO_SERVER_CHILD is set, but this is not an Electron utility process (set it to \"stdio\" for another shell).");
    process.exit(1);
  }
  const post = (m: Msg) => port.postMessage(m);
  let runtime: EdexoRuntime | null = null;
  let shuttingDown = false;
  // Started over stdio: stop when that shell is gone, and do not wait more than 10 s for a clean stop then.
  if (process.env.EDEXO_SERVER_CHILD === "stdio") {
    watchParent(() => {
      setTimeout(() => process.exit(0), 10_000);
      void shutdown();
    });
  }

  // HUD bridge calls go to main's windows and come back as hudReply.
  let hudSeq = 0;
  const hudWaiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const hudCall =
    (method: keyof HudBridge) =>
    (arg?: unknown): Promise<never> =>
      new Promise((resolve, reject) => {
        const id = ++hudSeq;
        hudWaiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
        post({ type: "hud", id, method, arg: arg ?? null });
      });
  const bridge: HudBridge = {
    state: hudCall("state"),
    open: hudCall("open"),
    toggle: hudCall("toggle"),
    set: hudCall("set"),
    close: hudCall("close"),
    getLayout: hudCall("getLayout"),
    setLayout: hudCall("setLayout"),
    toggleVisibility: hudCall("toggleVisibility"),
    switchCommander: hudCall("switchCommander"),
  };

  async function start(mode: "server" | "client", argv: string[]): Promise<void> {
    try {
      // Before the server starts: it works by setting EDEXO_SPECIES_DATA_DIR (see main.cjs's note).
      reapplySpeciesDataDirDiscoveryFromDisk();
      runtime = await startEdexoFromElectronMode(mode, argv);
    } catch (e) {
      post({ type: "failed", message: errorText(e) });
      return;
    }
    setHudBridge(bridge);
    let trayHost: unknown = null;
    if (process.platform === "linux") {
      try {
        trayHost = linuxProbes.trayHost();
      } catch {
        trayHost = null;
      }
    }
    post({
      type: "started",
      baseUrl: runtime.getLocalBaseUrl(),
      portMovedFrom: runtime.portMovedFrom(),
      layoutPath: resolveHudLayoutPath(),
      gameRunning: runtime.gameRunning(),
      backupRunning: runtime.backupRunning(),
      linuxTrayHost: trayHost,
      // For main's static shell (electron/staticShell.cjs): the folder and the policy this server serves pages with.
      webRoot: getWebRoot(getProjectRoot()),
      csp: CONTENT_SECURITY_POLICY,
    });
    void runtime.ready.then(
      () => post({ type: "ready" }),
      () => {},
    );
    void runtime.booted.then(() => post({ type: "booted" }));
    runtime.onBoxelNext((name) => post({ type: "event", name: "boxelNext", value: name }));
    runtime.onGameRunning((running) => post({ type: "event", name: "gameRunning", value: running }));
    runtime.onGuiFocus((focus) => post({ type: "event", name: "guiFocus", value: focus }));
    runtime.onRhino((inside) => post({ type: "event", name: "rhino", value: inside }));
    // Main asks "is a backup running?" inside its quit handlers and cannot wait for an answer there,
    // so the answer is sent ahead whenever it changes.
    let backup = runtime.backupRunning();
    setInterval(() => {
      const now = runtime?.backupRunning() ?? false;
      if (now !== backup) {
        backup = now;
        post({ type: "event", name: "backupRunning", value: now });
      }
    }, 250).unref();
  }

  async function call(id: number, method: string, args: unknown[]): Promise<void> {
    try {
      if (!runtime) throw new Error("Server not started.");
      if (!CALLS.has(method)) throw new Error(`Unknown call: ${method}`);
      const fn = (runtime as unknown as Record<string, (...a: unknown[]) => unknown>)[method]!;
      const result = await fn(...args);
      post({ type: "reply", id, result: result === undefined ? null : result });
    } catch (e) {
      post({ type: "reply", id, error: errorText(e) });
    }
  }

  async function shutdown(): Promise<void> {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await runtime?.shutdown();
    } catch {
      /* exiting either way */
    }
    process.exit(0);
  }

  port.on("message", (e) => {
    const m = (e?.data ?? {}) as Msg;
    if (m.type === "start") void start(m.mode === "client" ? "client" : "server", Array.isArray(m.argv) ? (m.argv as string[]) : []);
    else if (m.type === "call") void call(Number(m.id), String(m.method), Array.isArray(m.args) ? (m.args as unknown[]) : []);
    else if (m.type === "hudReply") {
      const w = hudWaiting.get(Number(m.id));
      if (!w) return;
      hudWaiting.delete(Number(m.id));
      if (typeof m.error === "string") w.reject(new Error(m.error));
      else w.resolve(m.result);
    } else if (m.type === "shutdown") void shutdown();
  });
}
