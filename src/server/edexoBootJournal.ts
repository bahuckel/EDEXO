/*
  The start's live files, journal pipeline and the services around it (edexoBootstrap.ts startEdexo, 1.4.4 refactor;
  moved unchanged, same order): the radar's frame, the Status.json poller and its rates, the community uploads and
  pollers, the journal replay and tail, the launcher's status, the journal folder switch, the species data watch, the
  exports, the warm-up after the boot, the game's presence and the backups.
*/
import path from "node:path";
import { existsSync, statSync } from "node:fs";
import type { ExoLiveDTO } from "../shared/types.js";
import { journalHistoryCutoffUtcMs } from "../shared/journalHistoryPreset.js";
import {
  buildCodexExport,
  buildExomasteryExport,
  commanderIdHash,
  exportFileName,
  ownCodexBackupKeys,
} from "./sharedExomastery.js";
import { ownFootEntriesWithBackups } from "./footScannedCatalog.js";
import { listJournalFilesChronological, type JournalListFilterOpts } from "./journalWatcher.js";
import { scanJournalsForStatistics } from "./statisticsScan.js";
import { speciesNamesOf, statisticsOf } from "./statistics.js";
import { createBackupService } from "./backupService.js";
import { APP_USER_AGENT, APP_VERSION } from "./appVersion.js";
import { buildEncyclopediaPayload, getCachedSpeciesDatabase, getCachedPrices } from "./speciesDb.js";
import { createGamePresence } from "./gamePresence.js";
import { createHudDllAutoUpdate } from "./hudDllAutoUpdate.js";
import { eliteDisplaySettingsPath } from "./eliteDisplayMode.js";
import { createGameSettings } from "./gameSettings.js";
import { buildFieldGuide } from "./fieldGuide.js";
import { getProjectRoot, resolveUserSettingsJsonPath } from "./paths.js";
import { persistJournalDirPreference } from "./journalDirPreference.js";
import { startAgainForFolder } from "./commanderMigration.js";
import { buildExoMinimapDto, buildExoOrganicOverlayDto } from "./exoOrganicTracker.js";
import { portMovedNote } from "./listenPort.js";
import { communityGoalNoticeText, startCommunityGoalPoller } from "./communityGoals.js";
import { startDataAutoRefresh } from "./dataAutoRefresh.js";
import { createStatusReader } from "./appStatus.js";
import { createCommunityUploads } from "./communityUploads.js";
import { createStatusPoller } from "./statusPoller.js";
import { createJournalPipeline } from "./journalPipeline.js";
import { createSpeciesDataWatcher } from "./speciesDataWatcher.js";
import { createLiveJournalLine } from "./liveJournalLine.js";
import type { BootContext } from "./edexoBootContext.js";
import { startOwnerExtra } from "./ownerExtra.js";
import { greenGiantForRecord } from "./greenGiants.js";

export function createJournalServices(ctx: BootContext): void {
  const { store, projectRoot, notices, push, pushFlush } = ctx;
  /**
   * The radar's frame, for {@link ExoLiveDTO}.
   *
   * Deliberately not `getSnapshot()`. These two builders read the store and the price index and
   * nothing else; the snapshot rebuilds every body, every match and every derived list to arrive at
   * the same two fields, which is why the radar was pinned to the 250 ms coalescing window.
   */
  ctx.buildExoLive = (): ExoLiveDTO => ({
    exoOrganicOverlay: buildExoOrganicOverlayDto(store, getCachedPrices()),
    exoMinimap: buildExoMinimapDto(
      store,
      store.exoOrganicTracker?.bodyKey ?? store.overlayTouchdownBodyKey,
      store.exoOrganicTracker ? Math.max(0, Math.round(store.exoOrganicTracker.minSampleDistanceM)) : 0,
    ),
  });

  // `Status.json`: the game's writes, with an interval as the backstop (statusPoller.ts).
  const statusPoller = createStatusPoller({ store, getJournalDir: () => ctx.journalDir });
  ctx.statusPoller = statusPoller;
  ctx.guiFocusListeners = new Set();
  ctx.rhinoListeners = new Set();

  /**
   * Both live-file poll rates, applied to the running timers at once.
   *
   * The whole point of the setting is that it takes effect now: the commander changes the number in
   * the launcher and the next tick is at the new rate, with no relaunch and no journal-pipeline
   * restart. Persisted only when something actually changed.
   */
  function applyPollRates(
    statusRaw: unknown,
    journalRaw: unknown,
  ): { statusPollMs: number; journalPollMs: number } {
    const changed = store.setPollRates(statusRaw, journalRaw);
    if (changed) {
      statusPoller.arm();
      journal.retimePoll();
      ctx.persistUserPreferences();
    }
    return { statusPollMs: store.statusPollMs, journalPollMs: store.journalPollMs };
  }
  ctx.applyPollRates = applyPollRates;

  function getJournalListFilterOpts(): JournalListFilterOpts {
    return { minFileStartUtcMs: journalHistoryCutoffUtcMs(store.journalHistoryPreset) };
  }
  ctx.getJournalListFilterOpts = getJournalListFilterOpts;

  // EDSM, Canonn and EDDN: hydration on jump, the upload catch-up and live loop, the live-tail senders.
  const uploads = createCommunityUploads({
    store,
    push: () => push(),
    getJournalDir: () => ctx.journalDir,
    getJournalPath: () => journal.path(),
    giants: {
      scans: ctx.giantScans,
      scanOf: ctx.scanOf,
      verdictOf: (rec) => greenGiantForRecord(rec, ctx.greenSources()),
    },
  });
  ctx.uploads = uploads;
  const { canonnUploader, eddnUploader, maybeAutoFetchOnArrival, primeEddnFromNewestJournal } = uploads;
  ctx.canonnUploader = canonnUploader;
  ctx.eddnUploader = eddnUploader;
  ctx.maybeAutoFetchOnArrival = maybeAutoFetchOnArrival;
  ctx.primeEddnFromNewestJournal = primeEddnFromNewestJournal;

  // Community Goals: Frontier's public list, hourly while Notify me → Community goals is on (communityGoals.ts).
  startCommunityGoalPoller({
    enabled: () => notices.prefs().communityGoals,
    userAgent: APP_USER_AGENT,
    onGoals: (goals) => {
      const at = new Date().toISOString();
      let added = false;
      for (const g of goals) {
        if (notices.announceCommunityGoal({ id: g.id, title: g.title, system: g.system, text: communityGoalNoticeText(g) }, at))
          added = true;
      }
      if (added) push();
    },
  });

  // The owner's extra module, his exe only (ownerExtra.ts): nothing anywhere else.
  ctx.stopOwnerExtra = startOwnerExtra({
    projectRoot,
    settingsDir: path.dirname(resolveUserSettingsJsonPath()),
    notices,
    giantScans: ctx.giantScans,
    push,
  });

  // Carriers & Stations refresh themselves once fetched (dataAutoRefresh.ts): 12 h / 24 h unless changed.
  ctx.dataAutoRefresh = startDataAutoRefresh(() => push());

  // What one live line does (liveJournalLine.ts); built when the tail starts, after every service below exists.
  const liveJournalLine = () =>
    createLiveJournalLine({
      store,
      projectRoot,
      notices,
      noticesContext: ctx.noticesContext,
      achievementWatch: ctx.achievementWatch,
      maybeAutoFetchOnArrival,
      canonnUploader,
      eddnUploader,
      edexoApiUploader: uploads.edexoApiUploader,
      inaraUploader: uploads.inaraUploader,
      liveSideFiles: ctx.liveSideFiles,
      applyNavRoute: ctx.applyNavRoute,
      carrierFollow: ctx.carrierFollow,
      neutronLive: ctx.neutronLive,
      neutronReplanner: ctx.neutronReplanner,
      neutronFuelWatch: ctx.neutronFuelWatch,
      neutronJumpGuard: ctx.neutronJumpGuard,
      shipHere: ctx.shipHere,
      boxelRun: ctx.boxelRun,
      savedBoxels: ctx.savedBoxels,
      sessionLog: ctx.sessionLog,
      unknownExobio: ctx.unknownExobio,
      backupService: ctx.backupService,
      gamePresence: ctx.gamePresence,
      procgenChecks: ctx.procgenChecks,
      push,
    });

  // The journal replay, its cache and the live tail (journalPipeline.ts).
  const journal = createJournalPipeline({
    store,
    projectRoot,
    quietConsole: ctx.cli.quietConsole,
    getJournalDir: () => ctx.journalDir,
    getJournalListFilterOpts,
    createLiveJournalLine: liveJournalLine,
    notices,
    unknownExobio: ctx.unknownExobio,
    pushFlush,
    refreshLiveHudFromJournalDir: ctx.refreshLiveHudFromJournalDir,
    primeEddnFromNewestJournal,
    onHistoryExchanged: () => ctx.achievementWatch.retake(),
  });
  ctx.journal = journal;

  // The launcher's status (appStatus.ts).
  ctx.getStatus = createStatusReader({
    store,
    journal,
    commanderWatch: ctx.commanderWatch,
    getJournalDir: () => ctx.journalDir,
    bindHost: ctx.bindHost,
    port: ctx.port,
    lanExposed: ctx.lanExposed,
    lanKeyRequired: ctx.lanKey != null,
    lanToggle: ctx.cli.lanToggle === true,
    portNote: portMovedNote(ctx.portMovedFrom, ctx.port),
    lanLinks: ctx.lanLinks,
  });

  async function applyNewJournalDirectory(nextRaw: string): Promise<{ ok: boolean; error?: string; commander?: { fid: string; name: string } }> {
    const next = path.normalize(nextRaw.trim());
    if (!next || !existsSync(next)) {
      return { ok: false, error: "Path does not exist." };
    }
    let st: ReturnType<typeof statSync>;
    try {
      st = statSync(next);
    } catch {
      return { ok: false, error: "Cannot read path." };
    }
    if (!st.isDirectory()) {
      return { ok: false, error: "Journal path must be a folder." };
    }

    const again = await startAgainForFolder(next);
    if (again) return again;

    ctx.journalDir = next;
    persistJournalDirPreference(next);
    process.env.ED_JOURNAL_DIR = next;

    await journal.restart();
    // The Status.json watch is bound to the old folder; without this the HUD would keep waiting for
    // writes that now happen somewhere else, and fall back to the interval without saying so.
    statusPoller.watch();
    pushFlush();
    return { ok: true };
  }
  ctx.applyNewJournalDirectory = applyNewJournalDirectory;
}

export function createAppServices(ctx: BootContext): void {
  const { store, projectRoot, push } = ctx;
  // The species tree and price list on disk: a change reloads the database (speciesDataWatcher.ts).
  ctx.speciesWatch = createSpeciesDataWatcher({ projectRoot, push: () => push() });

  /** The launcher's Exomastery downloads; the backups put the same two files in every zip. */
  const exportOwn = (kind: "exomastery" | "codex") => {
    const commander = { name: store.commanderName, fid: commanderIdHash(store.commanderFid) };
    if (kind === "codex") {
      const keys = new Set([...store.codexRegionLogged, ...ownCodexBackupKeys()]);
      return { fileName: exportFileName("codex", commander.name), body: buildCodexExport(keys, commander) };
    }
    return {
      fileName: exportFileName("exomastery", commander.name),
      body: buildExomasteryExport(ownFootEntriesWithBackups(getProjectRoot()), commander),
    };
  };
  ctx.exportOwn = exportOwn;

  const getStatisticsScan = async () =>
    scanJournalsForStatistics(await listJournalFilesChronological(ctx.journalDir, ctx.getJournalListFilterOpts()));
  ctx.getStatistics = async () =>
    statisticsOf(await getStatisticsScan(), speciesNamesOf(projectRoot), store.journalHistoryPreset, Date.now(), (body) => store.firstFootfallBodies.has(body));

  /*
    Prepared in the background a while after start (UI review P7, 2026-09-29), so the first open of
    Statistics and the Encyclopedia is instant instead of "Reading your journals…" for seconds: the
    statistics parts for every journal but the one being written to, and the Encyclopedia's rows.
    Late enough not to compete with the journal boot and the first pushes.
  */
  const WARM_UP_AFTER_BOOT_MS = 20_000;
  ctx.warmUpTimer = null;
  ctx.scheduleWarmUp = () => {
    if (ctx.warmUpTimer != null) clearTimeout(ctx.warmUpTimer);
    const timer = setTimeout(() => {
      ctx.warmUpTimer = null;
      try {
        buildEncyclopediaPayload();
        buildFieldGuide(projectRoot, getCachedSpeciesDatabase());
      } catch {
        /* the Encyclopedia builds on open instead */
      }
      void getStatisticsScan().catch(() => {
        /* Statistics scans on open instead */
      });
    }, WARM_UP_AFTER_BOOT_MS);
    ctx.warmUpTimer = timer;
    timer.unref?.();
  };

  // The process check only matters to the desktop app's overlays; a plain server does not poll.
  const gamePresence = createGamePresence({ autoStart: process.env.EDEXO_ELECTRON === "1" });
  ctx.gamePresence = gamePresence;
  // The fuel's "live" only while the game runs: a closed game leaves its last Status.json behind (neutronShip.ts).
  gamePresence.onChange((running) => {
    store.gameRunning = running;
  });
  // The cockpit HUD's DLL in the game folder, kept up to date while the game is closed (started in edexoBootRun.ts).
  ctx.hudDllAuto = createHudDllAutoUpdate();
  // The game's settings files: the commander's choices in them, and copies (started in edexoBootRun.ts too).
  ctx.gameSettings = createGameSettings({
    displaySettingsFile: () => eliteDisplaySettingsPath(ctx.journalDir),
    journalDir: () => ctx.journalDir,
    dataDir: path.dirname(ctx.userSettingsPath),
  });

  ctx.backupService = createBackupService({
    appDataDir: path.dirname(ctx.userSettingsPath),
    getJournalDir: () => ctx.journalDir,
    getCommander: () => store.commanderName,
    appVersion: APP_VERSION,
    exports: () => [exportOwn("exomastery"), exportOwn("codex")],
  });
}
