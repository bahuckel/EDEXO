/*
  What the start of the app shares between its steps (edexoBootstrap.ts startEdexo, 1.4.4 refactor): the services and
  callbacks each step creates, on one object the steps fill in order. These were the locals of one long function; a
  closure that ran later read a local defined further down, so the same closures read `ctx.<name>` when they run,
  never earlier. `journalDir`, `broadcast` and `warmUpTimer` are the ones that change after they are set.
*/
import type { BodyKeys } from "./bodyFocus.js";
import type { LanLink } from "../shared/lanLinks.js";
import type { AppSnapshot, ExoLiveDTO } from "../shared/types.js";
import type { CliOptions } from "./cliOptions.js";
import type { GameStateStore } from "./gameState.js";
import type { JournalListFilterOpts } from "./journalWatcher.js";
import type { SessionLog } from "./sessionLog.js";
import type { WatchFeed } from "./eddn/watchFeed.js";
import type { createUpdateChecker } from "./updateCheck.js";
import type { createAppUpdater } from "./appUpdater.js";
import type { createWhatsNew } from "./whatsNew.js";
import type { createJournalSideFiles } from "./journalSideFiles.js";
import type { loadOrCreateLanKey } from "./lanAuth.js";
import type { createUnknownExobioLog } from "./exobioUnknown.js";
import type { createAchievementWatch } from "./achievementNotices.js";
import type { createNoticesService } from "./notices.js";
import type { createEddnWatchNotices } from "./eddn/eddnWatchNotices.js";
import type { createEddnWatch } from "./eddn/eddnWatch.js";
import type { EddnCollector } from "./eddn/collector.js";
import type { createProcgenChecks, knownStarsIndex } from "./procgenChecks.js";
import type { createSavedBoxels } from "./savedBoxels.js";
import type { createBoxelRun } from "./boxelRun.js";
import type { createNeutronLive } from "./neutronLive.js";
import type { createNeutronReplanner } from "./neutronReplan.js";
import type { createCarrierRouteFollow } from "./carrierRouteFollow.js";
import type { createNeutronFuelWatch } from "./neutronFuelWatch.js";
import type { createJumpGuard } from "./neutronJumpGuard.js";
import type { createBookmarksService } from "./bookmarks.js";
import type { createGreenGiantMarks } from "./greenGiants.js";
import type { GiantScans } from "./giantScans.js";
import type { ScanRoutes } from "./scanRoutePlan.js";
import type { createNoticesWiring } from "./noticesWiring.js";
import type { createImportDumpJob } from "./importDumpJob.js";
import type { createRemoteSystemView } from "./remoteSystemView.js";
import type { createCommanderWatch } from "./commanderWatch.js";
import type { createStatusPoller } from "./statusPoller.js";
import type { createCommunityUploads } from "./communityUploads.js";
import type { startDataAutoRefresh } from "./dataAutoRefresh.js";
import type { createJournalPipeline } from "./journalPipeline.js";
import type { createStatusReader } from "./appStatus.js";
import type { createSpeciesDataWatcher } from "./speciesDataWatcher.js";
import type { createGamePresence } from "./gamePresence.js";
import type { HudDllAutoUpdate } from "./hudDllAutoUpdate.js";
import type { HudRead } from "./hudRead.js";
import type { GameSettings } from "./gameSettings.js";
import type { createBackupService } from "./backupService.js";
import type { createHttpServer } from "./httpServer.js";
import type { StatisticsDTO } from "../shared/statisticsWindows.js";
import type { buildCodexExport, buildExomasteryExport } from "./sharedExomastery.js";

type SideFiles = ReturnType<typeof createJournalSideFiles>;
type NoticesWiring = ReturnType<typeof createNoticesWiring>;
type RemoteSystemView = ReturnType<typeof createRemoteSystemView>;
type Uploads = ReturnType<typeof createCommunityUploads>;
type HttpServerHandle = ReturnType<typeof createHttpServer>;

export type BootContext = {
  cli: CliOptions;

  // The start (edexoBootStart.ts).
  projectRoot: string;
  updateChecker: ReturnType<typeof createUpdateChecker>;
  appUpdater: ReturnType<typeof createAppUpdater>;
  whatsNew: ReturnType<typeof createWhatsNew>;
  /** The journal folder: the launcher can change it while the app runs (edexoBootJournal.ts). */
  journalDir: string;
  store: GameStateStore;
  applyNavRoute: SideFiles["applyNavRoute"];
  readLiveNavRouteWaypoints: SideFiles["readLiveNavRouteWaypoints"];
  refreshLiveHudFromJournalDir: SideFiles["refreshLiveHudFromJournalDir"];
  liveSideFiles: SideFiles["liveSideFiles"];
  userSettingsPath: string;
  persistUserPreferences: () => void;
  bindHost: string;
  port: number;
  portMovedFrom: number | null;
  lanExposed: boolean;
  lanKey: ReturnType<typeof loadOrCreateLanKey> | null;
  /** This PC's networks with their links, the access key in them (lanNetworks.ts). */
  lanLinks: () => LanLink[];

  // Notices, the EDDN watch and the procgen checks (edexoBootNotices.ts).
  sessionLog: SessionLog;
  unknownExobio: ReturnType<typeof createUnknownExobioLog>;
  achievementWatch: ReturnType<typeof createAchievementWatch>;
  notices: ReturnType<typeof createNoticesService>;
  eddnNotices: ReturnType<typeof createEddnWatchNotices>;
  eddnFeed: WatchFeed;
  knownStars: ReturnType<typeof knownStarsIndex>;
  procgenChecks: ReturnType<typeof createProcgenChecks>;
  eddnWatch: ReturnType<typeof createEddnWatch>;
  eddnTick: ReturnType<typeof setInterval>;
  eddnCollector: EddnCollector;
  /** Stops the owner's extra module (ownerExtra.ts), where there is one. */
  stopOwnerExtra: Promise<() => void>;

  // Boxels and the neutron route (edexoBootBoxels.ts).
  savedBoxels: ReturnType<typeof createSavedBoxels>;
  boxelNextListeners: Set<(name: string) => void>;
  guiFocusListeners: Set<(focus: number) => void>;
  rhinoListeners: Set<(inside: boolean) => void>;
  boxelRun: ReturnType<typeof createBoxelRun>;
  neutronLive: ReturnType<typeof createNeutronLive>;
  shipHere: () => { name: string | null; pos: { x: number; y: number; z: number } | null };
  neutronStopped: () => void;
  neutronReplanner: ReturnType<typeof createNeutronReplanner>;
  carrierFollow: ReturnType<typeof createCarrierRouteFollow>;
  neutronFuelWatch: ReturnType<typeof createNeutronFuelWatch>;
  neutronJumpGuard: ReturnType<typeof createJumpGuard>;

  // The snapshot and its push (edexoBootSnapshot.ts).
  bookmarks: ReturnType<typeof createBookmarksService>;
  greenMarks: ReturnType<typeof createGreenGiantMarks>;
  giantScans: GiantScans;
  scanRoutes: ScanRoutes;
  greenExtras: NoticesWiring["greenExtras"];
  greenSources: NoticesWiring["greenSources"];
  scanOf: NoticesWiring["scanOf"];
  mainStarTypeOf: NoticesWiring["mainStarTypeOf"];
  noticesContext: NoticesWiring["noticesContext"];
  getSnapshot: () => AppSnapshot;
  bodyKeys: BodyKeys;
  importDump: ReturnType<typeof createImportDumpJob>;
  ensureRemoteSystem: RemoteSystemView["ensureRemoteSystem"];
  /** A no-op until the HTTP server exists (edexoBootServer.ts). */
  broadcast: (s: AppSnapshot) => void;
  push: () => void;
  pushFlush: () => void;
  offColonizeHud: () => void;
  commanderWatch: ReturnType<typeof createCommanderWatch>;

  // The live files, the journal pipeline and the services around it (edexoBootJournal.ts).
  buildExoLive: () => ExoLiveDTO;
  statusPoller: ReturnType<typeof createStatusPoller>;
  applyPollRates: (statusRaw: unknown, journalRaw: unknown) => { statusPollMs: number; journalPollMs: number };
  getJournalListFilterOpts: () => JournalListFilterOpts;
  uploads: Uploads;
  canonnUploader: Uploads["canonnUploader"];
  eddnUploader: Uploads["eddnUploader"];
  maybeAutoFetchOnArrival: Uploads["maybeAutoFetchOnArrival"];
  primeEddnFromNewestJournal: Uploads["primeEddnFromNewestJournal"];
  dataAutoRefresh: ReturnType<typeof startDataAutoRefresh>;
  journal: ReturnType<typeof createJournalPipeline>;
  getStatus: ReturnType<typeof createStatusReader>;
  applyNewJournalDirectory: (nextRaw: string) => Promise<{ ok: boolean; error?: string; commander?: { fid: string; name: string } }>;
  speciesWatch: ReturnType<typeof createSpeciesDataWatcher>;
  exportOwn: (kind: "exomastery" | "codex") => {
    fileName: string;
    body: ReturnType<typeof buildCodexExport> | ReturnType<typeof buildExomasteryExport>;
  };
  getStatistics: () => Promise<StatisticsDTO>;
  warmUpTimer: ReturnType<typeof setTimeout> | null;
  scheduleWarmUp: () => void;
  gamePresence: ReturnType<typeof createGamePresence>;
  hudDllAuto: HudDllAutoUpdate;
  gameSettings: GameSettings;
  backupService: ReturnType<typeof createBackupService>;

  // The HTTP server (edexoBootServer.ts).
  server: HttpServerHandle["server"];
  broadcastExoLive: HttpServerHandle["broadcastExoLive"];
  broadcastUiCommand: HttpServerHandle["broadcastUiCommand"];
  listening: HttpServerHandle["listening"];
  closeConnections: HttpServerHandle["closeConnections"];
  /** The game's HUD read through EDEXO's DLL, while the launcher's option is on. */
  hudRead: HudRead;
};
