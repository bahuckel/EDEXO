/*
  The start's HTTP server (edexoBootstrap.ts startEdexo, 1.4.4 refactor): the options it is created with, built one
  concern at a time and spread in the original key order (later keys win, as before), then the server itself. The
  option bodies moved unchanged; what the server returns that an option calls (`broadcastExoLive`) is read from the
  context when the option runs, as the old closure read it then.
*/
import { createHudRead } from "./hudRead.js";
import { existsSync } from "node:fs";
import { achievementDetail, achievementExists, achievementsList } from "./achievements.js";
import { clearSharedExomasteryCache } from "./sharedExomastery.js";
import { openUrlInBrowser, openLocalFile } from "./openUrl.js";
import { createHttpServer, type HttpServerOptions } from "./httpServer.js";
import { appViewUrl } from "./appViews.js";
import { getCachedPrices, getCachedSpeciesDatabase, loadSpeciesDatabase } from "./speciesDb.js";
import { writeExoDataAlertFixFiles } from "./exoDataAlertFix.js";
import { buildDiscoveries } from "./discoveries.js";
import { getProjectRoot, resolveBacklogListPath, resolveExoOutlierLogPath, resolveStarChecksPath } from "./paths.js";
import { searchEdsmSystemsByName } from "./edsmSystemHydration.js";
import { searchSpanshSystemsByName } from "./spanshSystemHydration.js";
import {
  backlogBodyRanges,
  backlogMap,
  firstDiscoveryBacklogSliced,
  firstDiscoveryBacklogWithDistance,
  keepBacklogIn,
} from "./firstDiscoveryBacklog.js";
import { galaxySpeciesCatalogue, galaxyValueSearch } from "./galaxyValueSearch.js";
import { galaxyBodyScan, galaxyRegions } from "./galaxyBodyScan.js";
import { commanderSectorsDto } from "./galaxySectorTiers.js";
import { showEdexoNativeFixInfo } from "./startupChecks.js";
import { predictNamedStar, predictStarKeysMany } from "./procgenChecks.js";
import { loadSystemTraitsAsync, peekSystemTraits } from "./galaxyTraits.js";
import { peekBioIndex } from "./bioIndex.js";
import { STAR_CLASSES } from "../shared/galaxyTraits.js";
import { flagPredictedStop, predictedVerdict } from "./neutronPredictedCheck.js";
import { greenGiantForRecord } from "./greenGiants.js";
import { bodyKey } from "../shared/bodyKey.js";
import { reloadSpeciesDerivedCaches } from "./speciesCacheReload.js";
import { mySystemsOptions } from "./mySystemsOptions.js";
import { noticesOptions } from "./noticesOptions.js";
import { uploadSettingsOptions } from "./uploadSettingsOptions.js";
import { updateDiagnosticsOptions } from "./updateDiagnosticsOptions.js";
import { prefsOptions } from "./prefsOptions.js";
import { speciesInfoOptions } from "./speciesInfoOptions.js";
import type { BootContext } from "./edexoBootContext.js";

/** The listener, the snapshot and status, the commander and the galaxy searches. */
function journalAndGalaxyOptions(ctx: BootContext) {
  const { store } = ctx;
  keepBacklogIn(resolveBacklogListPath(), () => ctx.journal.bootProgress() != null);
  return {
    backup: ctx.backupService,
    port: ctx.port,
    bindHost: ctx.bindHost,
    lanKey: ctx.lanKey,
    getSnapshot: ctx.getSnapshot,
    getJournalDir: () => ctx.journalDir,
    getStatus: ctx.getStatus,
    getCommanders: () => ctx.commanderWatch.state(),
    getCommanderPosition: () => store.commanderPos,
    getFirstDiscoveryBacklog: (have) => firstDiscoveryBacklogWithDistance(store, have),
    getBacklogMap: async () => backlogMap(store, await firstDiscoveryBacklogSliced(store)),
    // Biology priced from the backlog's ranges (GitHub issue 3); the Stars list has none to price.
    getDiscoveries: async (only) =>
      buildDiscoveries(
        store,
        getProjectRoot(),
        ctx.greenExtras,
        only,
        only === "stars" ? undefined : { prices: getCachedPrices(), ranges: await backlogBodyRanges(store) },
      ),
    searchGalaxyByValue: (query, limit) => galaxyValueSearch({ ...query, from: store.commanderPos, limit }),
    getGalaxySpecies: () => galaxySpeciesCatalogue(),
    getGalaxyRegions: () => galaxyRegions(),
    scanGalaxyBodies: (query, limit) => galaxyBodyScan({ ...query, from: store.commanderPos, limit }),
    getCommanderSectors: () => commanderSectorsDto(store),
  } satisfies Partial<HttpServerOptions>;
}

/** The journal store for the routes, the achievements, and the poll rates. */
function achievementOptions(ctx: BootContext) {
  const { store } = ctx;
  return {
    getJournalStore: () => store,
    getCodexMapLogged: () => store.codexMapLogged,
    getAchievements: () => achievementsList(getProjectRoot(), store, getCachedSpeciesDatabase().species),
    getAchievementDetail: (id) =>
      achievementDetail(getProjectRoot(), store, getCachedSpeciesDatabase().species, id),
    trackAchievement: (id) => {
      if (
        id !== null &&
        !achievementExists(getProjectRoot(), store, getCachedSpeciesDatabase().species, id)
      ) {
        return false;
      }
      store.setTrackedAchievement(id);
      ctx.persistUserPreferences();
      return true;
    },
    getCommanderSystem: () => store.currentSystem,
    setPollRates: (statusMs, journalMs) => ctx.applyPollRates(statusMs, journalMs),
  } satisfies Partial<HttpServerOptions>;
}

/** Bookmarks, saved boxels and the neutron route being flown. */
function boxelNeutronOptions(ctx: BootContext) {
  const { neutronLive, neutronReplanner } = ctx;
  return {
    bookmarks: ctx.bookmarks,
    savedBoxels: ctx.savedBoxels,
    neutronLive,
    shipHere: ctx.shipHere,
    onNeutronStopped: ctx.neutronStopped,
    onNeutronFlagWrong: (address) => flagPredictedStop(address, { neutronLive, replanner: neutronReplanner }),
    onNeutronVerdict: (v) => predictedVerdict(v, { neutronLive, replanner: neutronReplanner }),
  } satisfies Partial<HttpServerOptions>;
}

/** The commander's own green gas giants on the map, his marks, the colours read from the game, and where a system is. */
function greenGiantOptions(ctx: BootContext) {
  const { store, greenSources, greenMarks, giantScans, scanOf } = ctx;
  return {
    ownGreenGiants: () => {
      const out: { x: number; y: number; z: number; body: string; system: string }[] = [];
      const src = greenSources();
      const keys = new Set([
        ...store.greenCodexBodies.keys(),
        ...[...greenMarks.all()].filter(([, m]) => m.mark === "yes").map(([k]) => k),
        ...[...giantScans.rows()].filter(([, r]) => r.green).map(([k]) => k),
      ]);
      for (const k of keys) {
        const rec = scanOf(k);
        const pos = rec ? store.systemPositions.get(rec.systemAddress) : undefined;
        if (!rec || !pos) continue;
        const v = greenGiantForRecord(rec, src);
        if (v?.level === "confirmed" && !v.gggNumber)
          out.push({ ...pos, body: rec.bodyName, system: rec.starSystem });
      }
      return out;
    },
    setGreenGiantMark: (systemAddress, bodyId, mark) => {
      const rec = scanOf(bodyKey(systemAddress, bodyId));
      if (!rec) return false;
      greenMarks.set(bodyKey(systemAddress, bodyId), mark, { body: rec.bodyName, system: rec.starSystem });
      return greenGiantForRecord(rec, greenSources());
    },
    giantColours: (key) => giantScans.coloursOf(key),
    scanRoutes: ctx.scanRoutes,
    systemPositionOf: (addr) => store.systemPositions.get(addr) ?? null,
  } satisfies Partial<HttpServerOptions>;
}

/** The EDDN watch's finds and feed, the star predictions and procgen checks, and the radar radius. */
function eddnPredictionOptions(ctx: BootContext) {
  const { store, eddnNotices, eddnFeed, procgenChecks, knownStars } = ctx;
  return {
    getEddnFinds: () => eddnNotices.finds(),
    getEddnFeed: (q) => eddnFeed.query(q, store.commanderPos ?? null),
    eddnCollector: () => ctx.eddnCollector,
    procgenChecksStatus: () => procgenChecks.status(),
    starPredictionsMode: () => store.starPredictions,
    predictFinderStars: (names, budgetMs) => predictStarKeysMany(names, knownStars, budgetMs),
    openProcgenChecks: () => {
      const file = resolveStarChecksPath();
      if (!existsSync(file)) return { ok: false, error: `No check file yet: ${file}` };
      openLocalFile(file);
      return { ok: true };
    },
    predictNamedStar: (name, ordinal) => {
      if (store.starPredictions !== "all") return { mode: store.starPredictions };
      // A dot of the galaxy index: its recorded main star, when the traits file matches the index.
      if (ordinal != null) {
        // Only what is held: a synchronous read + unpack of the traits (~50 MB) on the request's thread stalled the
        // server (review R7). Not held yet: loaded in the background for the next ask, this one is predicted.
        const index = peekBioIndex();
        const traits = index ? peekSystemTraits() : null;
        if (index && !traits) void loadSystemTraitsAsync().catch(() => undefined);
        const main = traits && index && traits.count === index.systemCount ? traits.main[ordinal] : undefined;
        if (main != null && main !== 255) return { mode: "all", predicted: null, shown: null, why: null, known: STAR_CLASSES[main]?.key ?? "?" };
      }
      return { mode: "all", ...predictNamedStar(store, name, knownStars) };
    },
    setRadarRadiusM: (raw) => {
      /*
        Pushed as well as persisted. The radar is drawn from a field on its DTO, so a client that is
        not looking at a live fix right now would otherwise keep the old circle until the next
        sample — and the commander changing this is, by definition, looking at the radar.
      */
      if (store.setMinimapRadiusM(raw)) {
        ctx.persistUserPreferences();
        ctx.statusPoller.noteRan();
        ctx.broadcastExoLive(ctx.buildExoLive());
        ctx.push();
      }
      return store.minimapRadiusM;
    },
  } satisfies Partial<HttpServerOptions>;
}

/** The launcher's actions: views and files to open, the data reloads, the focus, the journal folder and searches. */
function appActionOptions(ctx: BootContext) {
  const { store, port, pushFlush } = ctx;
  return {
    /*
      The launcher's "open in browser" and "phone view". The path is chosen here from the views'
      own table (appViews.ts) rather than taken from the caller, so the route cannot be used to
      launch anything but this app's own views.
    */
    openAppView: (view) => {
      openUrlInBrowser(appViewUrl(port, view));
      return { ok: true };
    },
    openExoMissLog: () => {
      const file = resolveExoOutlierLogPath();
      // The panel that offers this is hidden at zero misses, so a missing file means the log was
      // deleted between the snapshot and the click. Say which file rather than failing blankly —
      // the path is the useful half of the answer either way.
      if (!existsSync(file)) return { ok: false, error: `No miss log yet: ${file}` };
      openLocalFile(file);
      return { ok: true };
    },
    /*
      Everything the app holds in memory from `data/`, dropped together.

      This is the launcher's "Refresh exomastery", and it makes one promise: the files on disk are
      re-read. Three caches added later — the ED-DSN colour tables, the photo credits manifest and
      the region x species table — were never listed here, so editing any of those files and
      pressing the button did nothing at all, silently. The owner asked whether it still worked
      after a session of changes; it did not, for those three.

      Anything that memoises a file under `data/` belongs on this list. There is no mechanism that
      enforces that, which is why it is written down.
    */
    exportExomastery: ctx.exportOwn,
    reloadExomastery: () => {
      clearSharedExomasteryCache();
      ctx.speciesWatch.retarget();
      reloadSpeciesDerivedCaches();
      loadSpeciesDatabase();
      pushFlush();
    },
    writeExoDataAlertFix: (alert) => {
      const out = writeExoDataAlertFixFiles(getCachedSpeciesDatabase(), alert);
      if (out.ok) {
        loadSpeciesDatabase();
        pushFlush();
      }
      return out;
    },
    showFixStubNativeDialog: showEdexoNativeFixInfo,
    clearExomasteryProfileCache: () => {
      reloadSpeciesDerivedCaches();
      // The tree too (review 2026-11-10 §5): entries carry observedTemperatureK / colourVariant from the profiles.
      loadSpeciesDatabase();
    },
    setViewingSystem: (addr) => {
      store.setViewingSystemAddress(addr);
    },
    rememberVisitedSystem: (starSystem, systemAddress) => {
      store.rememberVisitedSystem(starSystem, systemAddress);
    },
    lookupSystem: (systemAddress, starSystem) => {
      void ctx.ensureRemoteSystem(systemAddress, starSystem);
    },
    setUiSelectedBodyKey: (key, auto) => {
      ctx.bodyKeys.answered();
      return store.setUiSelectedBodyKeyFromClient(key, auto);
    },
    focusUiBody: (key) => {
      const sep = key.indexOf(":");
      const systemAddress = Number(key.slice(0, sep));
      const bodyId = Number(key.slice(sep + 1));
      if (sep > 0 && Number.isFinite(systemAddress) && Number.isFinite(bodyId)) store.requestUiAutoSelectBody(systemAddress, bodyId, true);
    },
    setJournalDirectory: ctx.applyNewJournalDirectory,
    setJournalHistoryPreset: async (preset) => {
      if (store.journalHistoryPreset === preset) {
        pushFlush();
        return;
      }
      store.setJournalHistoryPreset(preset);
      ctx.persistUserPreferences();
      await ctx.journal.restart();
      pushFlush();
    },
    searchEdsmSystems: (query) => searchEdsmSystemsByName(query),
    getStatistics: ctx.getStatistics,
    searchSpanshSystems: (query) => searchSpanshSystemsByName(query),
  } satisfies Partial<HttpServerOptions>;
}

/** The HTTP + WebSocket server with every route's callbacks; the snapshot broadcast goes live here. */
export function startHttpServer(ctx: BootContext): void {
  const { store, sessionLog, notices, noticesContext, push, eddnWatch, persistUserPreferences, projectRoot } = ctx;
  const {
    server,
    broadcast: broadcastFn,
    broadcastExoLive,
    hudMarkers,
    toHudMarkers,
    broadcastUiCommand,
    listening,
    closeConnections,
  } = createHttpServer({
    ...journalAndGalaxyOptions(ctx),
    ...mySystemsOptions({ store, sessionLog }),
    ...achievementOptions(ctx),
    ...boxelNeutronOptions(ctx),
    ...greenGiantOptions(ctx),
    ...noticesOptions({ notices, noticesContext, push, eddnWatch }),
    ...eddnPredictionOptions(ctx),
    ...prefsOptions({ store, persistUserPreferences, push, onStarPredictions: () => ctx.procgenChecks.kick() }),
    ...appActionOptions(ctx),
    ...uploadSettingsOptions({ store, persistUserPreferences, uploads: ctx.uploads }),
    scheduleBroadcast: push,
    ...speciesInfoOptions({ store, projectRoot }),
    ...updateDiagnosticsOptions({
      store,
      projectRoot,
      getStatus: ctx.getStatus,
      journal: ctx.journal,
      gamePresence: ctx.gamePresence,
      updateChecker: ctx.updateChecker,
      appUpdater: ctx.appUpdater,
      whatsNew: ctx.whatsNew,
    }),
    startImportDump: ctx.importDump.start,
    getImportDumpStatus: ctx.importDump.statusFor,
    hudDllAuto: (folder) => ctx.hudDllAuto.of(folder),
    hudDllUninstalled: (dir) => ctx.hudDllAuto.uninstalled(dir),
    hudReadNow: () => ctx.hudRead.now(),
    gameSettings: ctx.gameSettings,
  });
  ctx.server = server;
  ctx.broadcastExoLive = broadcastExoLive;
  ctx.hudRead = createHudRead({
    store,
    gameIsAnotherCommander: () => ctx.commanderWatch.gameIsAnotherCommander(),
    markers: hudMarkers,
    toMarkers: toHudMarkers,
    radarMoved: () => broadcastExoLive(ctx.buildExoLive()),
  });
  ctx.broadcastUiCommand = broadcastUiCommand;
  ctx.listening = listening;
  ctx.closeConnections = closeConnections;
  ctx.broadcast = broadcastFn;
}
