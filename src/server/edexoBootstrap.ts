/*
  The app's start (startEdexo) and the desktop app's launch options. The start runs as named steps in files of their
  own (1.4.4 refactor), in the order the one long function ran them, sharing one context object (edexoBootContext.ts):
  edexoBootStart.ts, edexoBootNotices.ts, edexoBootBoxels.ts, edexoBootSnapshot.ts, edexoBootJournal.ts,
  edexoBootServer.ts and edexoBootRun.ts.
*/
import { resolveLanAccess } from "./launcherPrefs.js";
import { parseHost, parsePort } from "./cliOptions.js";
import type { CliOptions } from "./cliOptions.js";
import type { BootContext } from "./edexoBootContext.js";
import { chooseListenAddress, createUpdateServices, openStore, prepareStart } from "./edexoBootStart.js";
import { createNoticeServices } from "./edexoBootNotices.js";
import { createBoxelAndNeutron } from "./edexoBootBoxels.js";
import { createSnapshotAndPush } from "./edexoBootSnapshot.js";
import { createAppServices, createJournalServices } from "./edexoBootJournal.js";
import { startHttpServer } from "./edexoBootServer.js";
import { installApiActivity } from "./apiActivity.js";
import { edexoRuntime, startBootRun } from "./edexoBootRun.js";
import type { UiCommand } from "../shared/types.js";
export { backfillCommanderPosition } from "./commanderPositionBackfill.js";
export { logFatal, assertResourceLayout } from "./startupChecks.js";
export { parseHost, parsePort, parseCli } from "./cliOptions.js";
export type { CliOptions } from "./cliOptions.js";

export type EdexoRuntime = {
  ready: Promise<void>;
  /**
   * The journal boot is over (cache read or replay, the first push), or failed: the server's thread is free
   * again. The desktop app serves its pages from disk until then (electron/staticShell.cjs).
   */
  booted: Promise<void>;
  shutdown: () => Promise<void>;
  /** A backup is being written: Electron asks before an exit throws it away (backupService.ts). */
  backupRunning: () => boolean;
  whenBackupDone: () => Promise<void>;
  /**
   * Whether Elite is running, for the HUD overlays (hidden while it is not; gamePresence.ts).
   * The callback runs on every change; returns an unsubscribe.
   */
  onGameRunning: (cb: (running: boolean) => void) => () => void;
  gameRunning: () => boolean | null;
  /** Status.json's `GuiFocus` on every change (statusTick.ts), for the cockpit HUD: 0 the view ahead. Returns an unsubscribe. */
  onGuiFocus: (cb: (focus: number) => void) => () => void;
  /** The commander gets into a Rhino or out of it (statusTick.ts), for the cockpit HUD's size. Returns an unsubscribe. */
  onRhino: (cb: (inside: boolean) => void) => () => void;
  getLocalBaseUrl: () => string;
  /** The port wanted when Windows had reserved it and the server moved (listenPort.ts); null when it did not. */
  portMovedFrom: () => number | null;
  openMainAppInBrowser: () => void;
  /** Write what is buffered, synchronously: Windows logoff/shutdown gives no time for shutdown(). */
  flushNow: () => void;
  /** Tell the app pages to do something the commander asked for with a key bind. */
  uiCommand: (cmd: UiCommand) => void;
  /** The Clear notices key (owner, 2026-10-05): every notice marked read, then the read ones cleared. */
  clearNotices: () => number;
  /** The clear key (exoOrganicTracker.ts pressClearMarksHere): press twice to clear this planet's marks. */
  clearPlanetMarks: () => { armed: number } | { cleared: number } | null;
  /**
   * Boxel scanning keys (server/boxelRun.ts): copy the next system to fly, step to the previous / next
   * one still to fly, start or finish a run. Each returns the name copied (or the run's state).
   */
  boxelCopyNext: () => string | null;
  boxelStep: (dir: -1 | 1) => string | null;
  boxelRunToggle: () => { running: boolean; boxel: string; copied: string | null } | null;
  /** The clipboard writer: the desktop app subscribes; returns an unsubscribe. */
  onBoxelNext: (cb: (name: string) => void) => () => void;
  /**
   * The downloaded, checked update waiting for a restart, and the folder it sits in; null when there
   * is none (appUpdater.ts). Electron installs it on the way out (electron/updater.cjs).
   */
  stagedUpdate: () => { version: string; form: string; file: string; sha256: string; dir: string } | null;
};

export async function startEdexo(cli: CliOptions): Promise<EdexoRuntime> {
  prepareStart();
  // Count every call to an online service from here on, for the header's APIs light (owner 2026-12-12).
  installApiActivity();
  // Filled in by the steps below, in this order; a closure reads a later step's part only when it runs.
  const ctx = { cli } as BootContext;
  createUpdateServices(ctx);
  await openStore(ctx);
  await chooseListenAddress(ctx);
  createNoticeServices(ctx);
  createBoxelAndNeutron(ctx);
  createSnapshotAndPush(ctx);
  createJournalServices(ctx);
  createAppServices(ctx);
  startHttpServer(ctx);
  const { ready, booted } = startBootRun(ctx);

  ctx.speciesWatch.start();

  await ready;

  return edexoRuntime(ctx, ready, booted);
}

/**
 * Where the desktop app listens, given the launch mode and whatever was typed after the exe.
 *
 * The port used to be hard-coded at 7111 and `--port` was simply dropped — so a second instance
 * could not be started beside a running one, which is the first thing anyone tries, and the flag
 * looked accepted because nothing complained. Same shape as `--local` being ignored by the console
 * wrappers: a flag that is silently discarded is worse than one that is rejected.
 *
 * The **mode** still decides the address, because that is what `--local` and `--client` mean to
 * `electron/main.cjs`. `--host` and `--lan` override it only when actually present: `parseHost`
 * answers `0.0.0.0` for an empty argv, and taking that unconditionally would put a client-mode
 * window on the network.
 */
export function electronRuntimeOptions(
  mode: "server" | "client",
  argv: readonly string[],
  /** The launcher's "LAN access" switch (launcherPrefs.ts); only server mode listens on the network. */
  lanAccess: boolean,
): { bindHost: string; port: number; portExplicit: boolean } {
  const explicitHost = electronHostIsExplicit(argv);
  return {
    bindHost: explicitHost ? parseHost([...argv]) : mode === "server" && lanAccess ? "0.0.0.0" : "127.0.0.1",
    port: parsePort([...argv]),
    portExplicit: argv.includes("--port"),
  };
}

function electronHostIsExplicit(argv: readonly string[]): boolean {
  return argv.includes("--host") || argv.includes("--lan");
}

export async function startEdexoFromElectronMode(
  mode: "server" | "client",
  argv: readonly string[] = process.argv,
): Promise<EdexoRuntime> {
  process.env.EDEXO_ELECTRON = "1";
  // The switch decides only when nothing on the command line already has.
  const lanToggle = mode === "server" && !electronHostIsExplicit(argv);
  return startEdexo({
    ...electronRuntimeOptions(mode, argv, lanToggle ? resolveLanAccess() : false),
    shouldOpenMainUI: false,
    quietConsole: true,
    useShellLauncher: false,
    lanToggle,
  });
}
