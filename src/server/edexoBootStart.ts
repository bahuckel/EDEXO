/*
  The first steps of the app's start (edexoBootstrap.ts startEdexo, 1.4.4 refactor; moved unchanged, same order):
  the checks and the staged restore before anything reads user data, the update services, whose data this run
  shows and the store with the user's settings, and where the server listens.
*/
import path from "node:path";
import { enablePredictionAudit } from "./predictionAuditLog.js";
import { GameStateStore } from "./gameState.js";
import { lanNetworks } from "./lanNetworks.js";
import type { LanLink } from "../shared/lanLinks.js";
import { describeUserDataMigration, migrateLegacyUserData } from "./userDataMigration.js";
import { readListenPort, writeListenPort } from "./launcherPrefs.js";
import { isLoopbackHostName, lanUrlWithKey, loadOrCreateLanKey } from "./lanAuth.js";
import { applyPendingRestore } from "./backup.js";
import { getProjectRoot, resolveLanKeyPath, resolveUserSettingsJsonPath, USER_SETTINGS_FILENAME } from "./paths.js";
import { resolveInitialJournalDir } from "./journalDirPreference.js";
import { startPerfReporter } from "./perf.js";
import { createUpdateChecker, currentReleaseForm } from "./updateCheck.js";
import { createAppUpdater } from "./appUpdater.js";
import { createWhatsNew } from "./whatsNew.js";
import { installLogRing } from "./diagnostics.js";
import { DEFAULT_PORT, choosePort } from "./listenPort.js";
import { assertResourceLayout } from "./startupChecks.js";
import { createJournalSideFiles } from "./journalSideFiles.js";
import {
  applyPersistedUserPrefs as applyUserPrefs,
  persistUserPreferences as writeUserPrefs,
  tryReadUserPrefs,
  type PersistedUserPrefs,
} from "./userPrefsFile.js";
import { pickCommanderForRun } from "./commanderMigration.js";
import { keepHeapTidy } from "./collectGarbage.js";
import type { BootContext } from "./edexoBootContext.js";

/** Before anything else: the logs, the resource check, then the old data folded in and a staged restore applied. */
export function prepareStart(): void {
  // The app's own prediction log (predictionAuditLog.ts); scripts that run the snapshot code never write it.
  enablePredictionAudit();
  // First, so the warnings of the start are in Copy diagnostics too (diagnostics.ts).
  installLogRing();
  assertResourceLayout();
  startPerfReporter();
  keepHeapTidy();

  // Before anything reads user data: fold in whatever the old Electron directory still holds (§47).
  for (const line of describeUserDataMigration(migrateLegacyUserData())) console.log(line);
  // A restore chosen in the launcher is staged, not applied, while the app runs: it lands here, at the
  // next start, before anything below reads the app data (backup.ts).
  try {
    for (const line of applyPendingRestore(path.dirname(resolveUserSettingsJsonPath()))) console.log(line);
  } catch (e) {
    console.error("restore: could not apply the staged restore:", e);
  }
}

export function createUpdateServices(ctx: BootContext): void {
  ctx.projectRoot = getProjectRoot();
  const updateChecker = createUpdateChecker();
  ctx.updateChecker = updateChecker;
  ctx.appUpdater = createAppUpdater({
    newerAsset: () => updateChecker.newerAsset(),
    form: currentReleaseForm(),
  });
  ctx.whatsNew = createWhatsNew({
    check: () => updateChecker.check(false),
    notesBetween: (from, to) => updateChecker.notesBetween(from, to),
    lastError: () => updateChecker.lastError(),
  });
}

/** Whose data this run shows, the store with the radar's memory and the live side files, and the user's settings. */
export async function openStore(ctx: BootContext): Promise<void> {
  const { projectRoot } = ctx;
  ctx.journalDir = resolveInitialJournalDir(projectRoot);
  /*
    Whose data this run shows (per-commander profiles, 1.3.1): picked from every journal before anything below reads
    a journal or a commander's file, and the files from before 1.3.1 moved into that commander's folder once.
  */
  await pickCommanderForRun(ctx.journalDir);

  const store = new GameStateStore();
  ctx.store = store;
  /*
    The radar's memory, before any journal is read.

    The owner's ask: "overlay/radar should read Status.json + latest Journal logs on launch". The
    journal half happens anyway — the replay below picks up Touchdown and puts the ship back — and
    Status.json is polled from the first tick. This is the half neither of those can supply: where
    the plants were, which exists only because a previous run of this app recorded it.

    Loaded first so a journal replay can overwrite it with something newer rather than the other way
    round.
  */
  store.loadSurfaceMarksFromDisk();
  // NavRoute.json and Status.json beside the journals: the live route, the fuel, the per-batch read (journalSideFiles.ts).
  const { applyNavRoute, readLiveNavRouteWaypoints, refreshLiveHudFromJournalDir, liveSideFiles } = createJournalSideFiles({
    store,
    getJournalDir: () => ctx.journalDir,
  });
  ctx.applyNavRoute = applyNavRoute;
  ctx.readLiveNavRouteWaypoints = readLiveNavRouteWaypoints;
  ctx.refreshLiveHudFromJournalDir = refreshLiveHudFromJournalDir;
  ctx.liveSideFiles = liveSideFiles;

  const userSettingsPath = resolveUserSettingsJsonPath();
  ctx.userSettingsPath = userSettingsPath;
  const legacyUserSettingsPath = path.join(projectRoot, USER_SETTINGS_FILENAME);

  // The settings file lives in userPrefsFile.ts; these keep the old names for the wiring below.
  const persistUserPreferences = (): void => writeUserPrefs(store, userSettingsPath);
  ctx.persistUserPreferences = persistUserPreferences;
  const applyPersistedUserPrefs = (j: PersistedUserPrefs): void => applyUserPrefs(store, j);

  {
    const primary = tryReadUserPrefs(userSettingsPath);
    if (primary) {
      applyPersistedUserPrefs(primary);
    } else {
      const legacy = tryReadUserPrefs(legacyUserSettingsPath);
      if (legacy) {
        applyPersistedUserPrefs(legacy);
        persistUserPreferences();
      }
    }
  }
}

/** The port (moved when Windows reserved the default), and the access key for anything wider than this PC. */
export async function chooseListenAddress(ctx: BootContext): Promise<void> {
  const { cli } = ctx;
  const { bindHost } = cli;
  ctx.bindHost = bindHost;
  /*
    7111, or where the app moved when Windows had reserved it (listenPort.ts). Only the default moves: a port from
    `--port`, or one a test or script passes, is used as given.
  */
  const movable = !cli.portExplicit && cli.port === DEFAULT_PORT;
  const { port, movedFrom: portMovedFrom } = await choosePort({
    wanted: movable ? (readListenPort() ?? DEFAULT_PORT) : cli.port,
    explicit: !movable,
    host: bindHost,
  });
  ctx.port = port;
  ctx.portMovedFrom = portMovedFrom;
  if (portMovedFrom != null) {
    console.warn(`[edexo-compare] port ${portMovedFrom} is reserved by Windows; listening on ${port}`);
    try {
      writeListenPort(port);
    } catch {
      /* moved again next start, the same way */
    }
  }

  /**
   * `0.0.0.0` means every device on the network can reach the mutating endpoints, so a bind that
   * wide gets an access key. A loopback bind gets none — there is nothing there a local process
   * could not already do.
   */
  // Any address but this PC's own is the network, and needs the key: `--host 192.0.2.10` or `--host ::`
  // used to run with no key at all because only 0.0.0.0 counted (combined plan 1.4).
  const lanExposed = !isLoopbackHostName(bindHost);
  ctx.lanExposed = lanExposed;
  const lanKey = lanExposed ? loadOrCreateLanKey(resolveLanKeyPath()) : null;
  ctx.lanKey = lanKey;
  /*
    Read for every snapshot and every status poll in LAN mode, and `os.networkInterfaces()` is slow on
    Windows with VPN or Hyper-V adapters; the addresses change rarely, so 30 s old is fresh enough
    (code review D7, 2026-10-14).
  */
  let kept: { at: number; links: LanLink[] } | null = null;
  ctx.lanLinks = (): LanLink[] => {
    const now = Date.now();
    if (!kept || now - kept.at > 30_000) {
      kept = { at: now, links: lanNetworks(port).map((n) => ({ ...n, url: lanUrlWithKey(n.url, lanKey) })) };
    }
    return kept.links;
  };
}
