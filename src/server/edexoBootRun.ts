/*
  The end of the app's start (edexoBootstrap.ts startEdexo, 1.4.4 refactor; moved unchanged, same order): the ready
  and booted promises, what waits for the boot, the boot itself once the server listens (journal replay, Status.json
  poller, a sample already in progress, the warm-up), and the runtime handed to the caller with its shutdown.
*/
import type { JournalLine } from "../shared/types.js";
import { flushNavRouteLog } from "./navRouteLog.js";
import { flushPredictionAudit } from "./predictionAuditLog.js";
import { flushSurfaceMarks } from "./surfaceMarksFile.js";
import { startEddnLedgerWatch } from "./eddnLedger.js";
import { openUrlInBrowser, openLauncherShell } from "./openUrl.js";
import { readJournalFull } from "./journalWatcher.js";
import { englishJournalLine, gameEnglishNames } from "./journalEnglish.js";
import { stopColonizeService } from "./colonize/colonizeService";
import { getCachedSpeciesDatabase } from "./speciesDb.js";
import { flushFootScannedCatalog } from "./footScannedCatalog.js";
import { getProjectRoot, resolveLanKeyPath } from "./paths.js";
import { pressClearMarksHere, restoreOrganicSessionFromJournal } from "./exoOrganicTracker.js";
import { flushPendingOrganicSampleSession } from "./organicSampleSessionFile.js";
import { resolveUpdateDir } from "./appUpdater.js";
import { logFatal } from "./startupChecks.js";
import { warmBoxelsAfterBoot } from "./boxelWarmup.js";
import { warmPlayAfterBoot } from "./playWarmup.js";
import { checkDataAtLaunch } from "./dataDownloads.js";
import { createStatusTick } from "./statusTick.js";
import { errorText } from "./errorText.js";
import { releaseReplayWrites } from "./replayWrites.js";
import type { BootContext } from "./edexoBootContext.js";
import type { EdexoRuntime } from "./edexoBootstrap.js";

/** The launch check of the optional downloads waits this long after boot (the journals and the first screens first). */
const DATA_CHECK_AFTER_BOOT_MS = 20_000;

/** Starts the boot that runs once the server listens; `ready` settles with the listener, `booted` after the boot. */
export function startBootRun(ctx: BootContext): { ready: Promise<void>; booted: Promise<void> } {
  const { store, journal, statusPoller, commanderWatch, procgenChecks, savedBoxels, projectRoot, pushFlush, push } = ctx;
  const { bindHost, port, lanExposed, lanLinks } = ctx;
  const { shouldOpenMainUI, quietConsole, useShellLauncher } = ctx.cli;

  let readyResolve!: () => void;
  let readyReject!: (e: unknown) => void;
  let listeningSettled = false;
  const ready = new Promise<void>((res, rej) => {
    readyResolve = res;
    readyReject = rej;
  });
  let bootedResolve!: () => void;
  const booted = new Promise<void>((res) => {
    bootedResolve = res;
  });
  // The EDDN collector's codex ledger, when one runs on this machine: fresher [CODEX FIRST] (eddnLedger.ts). After
  // the journal boot: its first answer is the whole export (43 MB on the owner's PC).
  startEddnLedgerWatch(getProjectRoot(), booted);
  // The Boxels screen's replaced-stars table and disk index, readied after the boot for a commander with saved boxels.
  const { notices, noticesContext, achievementWatch } = ctx;
  warmPlayAfterBoot({ booted, store, root: getProjectRoot(), notices, noticesContext, achievementWatch, beingRead: () => ctx.journal.bootProgress() != null });
  warmBoxelsAfterBoot({ booted, root: getProjectRoot(), hasSavedBoxels: () => savedBoxels.list([]).length > 0 });

  /** Must await `listening` immediately — if it rejects before a consumer attaches, devEntry's
   * `unhandledRejection` handler exits the process and Electron shows nothing. */
  void (async () => {
    try {
      await ctx.listening;
      listeningSettled = true;
      pushFlush();

      const url = `http://${bindHost === "0.0.0.0" ? "127.0.0.1" : bindHost}:${port}`;
      if (!quietConsole) {
        console.info(`ED Exo Compare — journal dir: ${ctx.journalDir}`);
        console.info(`HTTP + WS: ${url}`);
        if (lanExposed) {
          const lan = lanLinks();
          if (lan.length) {
            console.info("On your phone (same Wi‑Fi):", lan.map((n) => `${n.name} ${n.url}`).join("  "));
            console.info(
              "Other devices need the ?k= access key in that link; this PC never does. " +
                `Key file: ${resolveLanKeyPath()}`,
            );
          }
        }
      }

      const launcherUrl = `${url}/launcher.html`;
      if (useShellLauncher) {
        openLauncherShell(launcherUrl);
      }

      if (shouldOpenMainUI) openUrlInBrowser(url);

      readyResolve();
      ctx.hudDllAuto.start((cb) => ctx.gamePresence.onChange(cb));
      ctx.gameSettings.start((cb) => ctx.gamePresence.onChange(cb));

      await journal.restart();

      statusPoller.setTick(
        createStatusTick({
          store,
          getJournalDir: () => ctx.journalDir,
          gameIsAnotherCommander: () => commanderWatch.gameIsAnotherCommander(),
          applyNavRoute: ctx.applyNavRoute,
          readLiveNavRouteWaypoints: ctx.readLiveNavRouteWaypoints,
          broadcastExoLive: ctx.broadcastExoLive,
          buildExoLive: ctx.buildExoLive,
          push,
          onGuiFocus: (focus) => {
            for (const cb of ctx.guiFocusListeners) cb(focus);
          },
          onRhino: (inside) => {
            for (const cb of ctx.rhinoListeners) cb(inside);
          },
        }),
      );
      statusPoller.arm(true);
      statusPoller.watch();

      /*
        A sample already in progress when the app started.

        `ingestExoOrganicJournalLine` runs on live lines only — replaying four years of scans would
        fire a celebration for each — so a plant half-sampled while the app was closed was invisible
        and the overlay said zero scans. The owner scanned one and was told none.

        Only the newest log, and only back to the last landing: a sample happens in one visit to one
        surface. Count only — the positions are not in the journal and must not be guessed.
      */
      const journalPath = journal.path();
      if (journalPath) {
        try {
          const tail: JournalLine[] = [];
          const english = gameEnglishNames(projectRoot);
          await readJournalFull(journalPath, (l) => tail.push(englishJournalLine(l, english)));
          if (restoreOrganicSessionFromJournal(store, tail, getCachedSpeciesDatabase())) {
            pushFlush();
          }
        } catch {
          /* An unreadable log costs a restored count, never the boot. */
        }
      }

      pushFlush();

      if (!quietConsole) {
        console.info(`Merged ${journal.filesMerged()} journal log file(s) (oldest → newest), tailing latest.`);
      }
      ctx.scheduleWarmUp();
      // Every download's source asked once per run (plan-1.4.8 item 16): the header's data icon shows what is due.
      // After the boot's own work; nothing is downloaded.
      setTimeout(() => void checkDataAtLaunch(), DATA_CHECK_AFTER_BOOT_MS).unref?.();
      bootedResolve();
      // The journals are in: the procgen checks' pass over them (in the background, unless predictions are off).
      procgenChecks.kick();
    } catch (e) {
      bootedResolve();
      if (!listeningSettled) {
        readyReject(e);
      } else {
        console.error(e);
        journal.endBootProgress();
        pushFlush();
      }
      if (process.env.EDEXO_ELECTRON === "1") {
        return;
      }
      if (!listeningSettled) {
        const msg = errorText(e);
        logFatal(["ED Exo Compare — startup failed:", msg]);
      }
    }
  })();

  return { ready, booted };
}

/** What the caller gets: the promises, the shutdown, and the key binds' and the desktop app's hooks. */
export function edexoRuntime(ctx: BootContext, ready: Promise<void>, booted: Promise<void>): EdexoRuntime {
  const { store, backupService, eddnWatch, eddnTick, procgenChecks, gamePresence, dataAutoRefresh } = ctx;
  const { statusPoller, commanderWatch, speciesWatch, journal, server, port, appUpdater } = ctx;
  const { notices, neutronLive, boxelRun, boxelNextListeners, push } = ctx;

  const shutdown = async () => {
    if (ctx.warmUpTimer != null) clearTimeout(ctx.warmUpTimer);
    // Beside the rest: the desktop app ends this process after a few seconds.
    const lastSent = Promise.all([ctx.uploads?.inaraUploader.close(), ctx.uploads?.eddnUploader.close(), ctx.uploads?.edexoApiUploader.close()]);
    // Closed while the journals were being read: what waited for the end of it first, the newer states below after it.
    releaseReplayWrites();
    // The foot catalog writes at most once a second; closing must not drop the last second. Nor the other
    // debounced savers (code review 2026-10-10, A4): their timers die with the process.
    flushFootScannedCatalog();
    flushPredictionAudit();
    flushSurfaceMarks();
    flushPendingOrganicSampleSession();
    flushNavRouteLog();
    backupService.dispose();
    eddnWatch.setOn(false);
    clearInterval(eddnTick);
    ctx.eddnCollector.flush();
    procgenChecks.stop();
    ctx.hudDllAuto.stop();
    ctx.hudRead.stop();
    ctx.gameSettings.stop();
    gamePresence.dispose();
    dataAutoRefresh.stop();
    (await ctx.stopOwnerExtra)();
    ctx.giantScans.stop();
    statusPoller.stop();
    commanderWatch.stop();
    speciesWatch.stop();
    await journal.close();
    // Colonize, if a window started it: its depot state and buy index are saved on a debounce.
    ctx.offColonizeHud();
    await stopColonizeService().catch((e) => console.error("[colonize] stop failed:", e));
    // Open sockets (a phone, a browser tab) would otherwise hold the close until the app ends the process.
    ctx.closeConnections();
    await new Promise<void>((res) => {
      server.close(() => res());
    });
    await lastSent;
  };

  return {
    ready,
    booted,
    shutdown,
    getLocalBaseUrl: () => `http://127.0.0.1:${port}`,
    portMovedFrom: () => ctx.portMovedFrom,
    openMainAppInBrowser: () => openUrlInBrowser(`http://127.0.0.1:${port}/`),
    backupRunning: () => backupService.isRunning(),
    whenBackupDone: () => backupService.whenIdle(),
    onGameRunning: (cb) => gamePresence.onChange(cb),
    gameRunning: () => gamePresence.running(),
    onGuiFocus: (cb) => {
      ctx.guiFocusListeners.add(cb);
      return () => ctx.guiFocusListeners.delete(cb);
    },
    onRhino: (cb) => {
      ctx.rhinoListeners.add(cb);
      return () => ctx.rhinoListeners.delete(cb);
    },
    flushNow: () => {
      flushFootScannedCatalog();
      ctx.uploads?.edexoApiUploader.keep();
    },
    uiCommand: (cmd) => {
      const pages = ctx.broadcastUiCommand(cmd);
      if (cmd.cmd === "bodyTab") ctx.bodyKeys.pressed(cmd.dir, pages);
    },
    clearNotices: () => {
      const n = notices.markRead("all") + notices.clearRead();
      if (n) push();
      return n;
    },
    clearPlanetMarks: () =>
      pressClearMarksHere(store, store.exoOrganicTracker?.bodyKey ?? store.overlayTouchdownBodyKey, Date.now(), push),
    // F6: the neutron route's next stop while one is flown, else the boxel's next system.
    boxelCopyNext: () => (neutronLive.active() ? neutronLive.copyNext() : boxelRun.copyNext()),
    boxelStep: (dir) => boxelRun.step(dir),
    boxelRunToggle: () => {
      const r = boxelRun.toggle();
      if (r && store.boxelCopied) store.boxelCopied.run = r.running;
      if (r) {
        store.boxelsRevision++;
        push();
      }
      return r;
    },
    onBoxelNext: (cb) => {
      boxelNextListeners.add(cb);
      return () => boxelNextListeners.delete(cb);
    },
    stagedUpdate: () => {
      const st = appUpdater.staged();
      // The hash too: Electron checks the file against it again on the way out (review 2026-11-10 D1).
      return st ? { version: st.version, form: st.form, file: st.file, sha256: st.sha256, dir: resolveUpdateDir() } : null;
    },
  };
}
