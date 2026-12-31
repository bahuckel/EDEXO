/*
  The start's snapshot and push wiring (edexoBootstrap.ts startEdexo, 1.4.4 refactor; moved unchanged, same order):
  bookmarks and green gas giant marks, the snapshot builder, the Spansh lookups, the broadcast and its coalescing push,
  the Colonize HUD hook and the commander watch.
*/
import path from "node:path";
import { createBodyKeys, settleBodyFocus, stepBodyFocus } from "./bodyFocus.js";
import { createBodyOrder } from "./bodyOrder.js";
import { createBookmarksService } from "./bookmarks.js";
import { createGreenGiantMarks } from "./greenGiants.js";
import { giantScanFile } from "./giantScanFile.js";
import { createGiantScans } from "./giantScans.js";
import { createNoticesWiring } from "./noticesWiring.js";
import { buildSnapshot } from "./snapshot.js";
import { onFirstFootfallAnswer } from "./snapshotSystemInfo.js";
import { perfTime } from "./perf.js";
import { createScanRoutes } from "./scanRoutePlan.js";
import { addSnapshotExtras } from "./snapshotExtras.js";
import { createImportDumpJob } from "./importDumpJob.js";
import { createRemoteSystemView } from "./remoteSystemView.js";
import { createCodexFirstAnnounce } from "./codexFirstAnnounce.js";
import { guarded } from "./guarded.js";
import { createPushScheduler } from "./pushScheduler.js";
import { onColonizeHudChange } from "./colonize/hudSummary";
import { createCommanderWatch } from "./commanderWatch.js";
import { getHudBridge } from "./hudBridge.js";
import { resolveCommanderDataDir, resolveUserSettingsJsonPath } from "./paths.js";
import { ownerToolsOn } from "./ownerTools.js";
import { watchOwnerLocalEdexoApi, watchPublicEdexoApi } from "./edexoApiLocal.js";
import { sharedEdexoApi } from "./edexoApiClient.js";
import type { BootContext } from "./edexoBootContext.js";

/** The journal lines that put the commander in a system. */
export function createSnapshotAndPush(ctx: BootContext): void {
  const { store, notices, neutronLive, shipHere, sessionLog, bindHost, port, lanExposed, lanLinks } = ctx;
  const bookmarks = createBookmarksService({ filePath: path.join(resolveCommanderDataDir(), "edexo-bookmarks.json") });
  ctx.bookmarks = bookmarks;
  /* Green gas giants (owner, 2026-09-30): the commander's own calls, and what the verdict reads. */
  const greenMarks = createGreenGiantMarks({
    filePath: path.join(path.dirname(resolveUserSettingsJsonPath()), "edexo-ggg-marks.json"),
  });
  ctx.greenMarks = greenMarks;
  /* What the game's own pictures of the gas giants showed (edexo_hud.dll's scanner, giantScans.ts). */
  const giantScans = createGiantScans({
    drawnFile: giantScanFile(),
    keepFile: path.join(path.dirname(resolveUserSettingsJsonPath()), "edexo-giant-scans.json"),
    booted: () => ctx.journal.bootProgress() == null,
    here: () => store.currentSystemAddress ?? null,
    scansInSystem: (addr) => [...store.liveScansInSystem(addr), ...store.soldScansInSystem(addr)],
    allScans: function* () {
      yield* store.explorationScans.values();
      yield* store.soldExplorationScans.values();
    },
    onGreen: (g) => notices.announceGreenPicture(g),
    onChange: () => ctx.push(),
  });
  ctx.giantScans = giantScans;
  // The green gas giants' sources, the Notable card's options and the notices' view of the store (noticesWiring.ts).
  const { greenExtras, greenSources, scanOf, mainStarTypeOf, noticesContext } = createNoticesWiring({
    store,
    notices,
    greenMarks,
    giantPictures: giantScans,
  });
  ctx.greenExtras = greenExtras;
  ctx.greenSources = greenSources;
  ctx.scanOf = scanOf;
  ctx.mainStarTypeOf = mainStarTypeOf;
  ctx.noticesContext = noticesContext;
  // The Scan route's planner, for its screen and for the bodies' order.
  const scanRoutes = createScanRoutes({
    getJournalStore: () => store,
    getJournalDir: () => ctx.journalDir,
    giantColours: (key) => giantScans.coloursOf(key),
  });
  ctx.scanRoutes = scanRoutes;
  const bodyOrder = createBodyOrder({
    sort: () => store.bodySort,
    route: () => store.bodyRoute,
    plan: async (addr, name, { skips, ...route }) =>
      (await scanRoutes.plan({ addr, name, ...route, skip: new Set(skips.find(([a]) => a === String(addr))?.[1]) }))?.route.order ?? [],
    moved: () => ctx.push(),
  });
  const getSnapshot = () =>
    perfTime("buildSnapshot", () => {
      const snap = buildSnapshot(
        store,
        ctx.journal.path(),
        ctx.journalDir,
        bindHost,
        port,
        lanExposed ? lanLinks() : [],
        ctx.journal.filesMerged(),
        ctx.journal.bootProgress(),
        sessionLog.toDto(),
      );
      if (ctx.journal.rebuilding()) snap.journalRebuilding = true;
      perfTime("snap.bodyOrder", () => bodyOrder.apply(snap));
      settleBodyFocus(store, snap);
      // What the journal store does not hold: notices, the NSP card, the neutron route, the FSD, bookmarks (snapshotExtras.ts).
      addSnapshotExtras(snap, { store, notices, neutronLive, shipHere, bookmarks, commanderWatch, mainStarTypeOf });
      // The system on show, filled in from Spansh where his own scans lack bodies (owner 2026-12-05; remoteSystemView.ts:
      // cached 30 days, not again for 10 minutes after a failure, nothing while it is in flight).
      const focus = store.viewingSystemAddress ?? store.currentSystemAddress;
      const focusName = snap.viewingSystemName ?? (focus === store.currentSystemAddress ? store.currentSystem : null);
      if (focus != null && focus > 0 && focusName && snap.journalBoot == null) void ctx.ensureRemoteSystem?.(focus, focusName);
      return snap;
    });
  ctx.getSnapshot = getSnapshot;
  ctx.bodyKeys = createBodyKeys((dir) => {
    if (stepBodyFocus(store, getSnapshot(), dir)) ctx.pushFlush();
  });

  // "Import Spansh export" from the launcher (importDumpJob.ts).
  ctx.importDump = createImportDumpJob();

  // A system the journals do not know, from Spansh (remoteSystemView.ts).
  const { ensureRemoteSystem } = createRemoteSystemView({ store, push: () => push() });
  ctx.ensureRemoteSystem = ensureRemoteSystem;

  ctx.broadcast = () => {};

  const announceCodexFirstIn = createCodexFirstAnnounce({ store, notices });

  /**
   * Broadcast, then consume the one-shot UI auto-select key.
   *
   * The consume used to live inside buildSnapshot, which /api/state and the launcher poll also
   * called — whichever poller arrived first swallowed the key, so "focus the body you just
   * scanned" silently failed and, with two clients, at most one ever saw it.
   */
  // Guarded: it runs on timers too, and a throw there would end the server process (guarded.ts).
  const broadcastSnapshot = guarded("snapshot push", () => {
    const snap = getSnapshot();
    announceCodexFirstIn(snap);
    ctx.broadcast(snap);
    store.clearPendingUiAutoSelectBodyKey();
  });

  // Journal-driven pushes coalesced to one a window (pushScheduler.ts).
  const { push, pushFlush } = createPushScheduler(broadcastSnapshot);
  ctx.push = push;
  ctx.pushFlush = pushFlush;

  // "Would I be first?" for the route ahead: shown when it is answered, not at the next thing the game writes.
  onFirstFootfallAnswer(push);

  // The HUD's Colonize section follows the Colonize store and its saved plan, not the journal store.
  ctx.offColonizeHud = onColonizeHudChange(push);
  // Who the game is playing and every commander the journals name.
  const commanderWatch = createCommanderWatch({
    getJournalDir: () => ctx.journalDir,
    onChange: () => push(),
    // The server starts again as theirs: a run for nobody would keep two accounts' data in one place.
    onFirstCommander: (c) => void getHudBridge()?.switchCommander?.({ fid: c.fid }),
  });
  ctx.commanderWatch = commanderWatch;
  // The owner's EDEXO-API on this PC, his exe only (edexoApiLocal.ts): on while it answers; Options follows.
  if (ownerToolsOn(ctx.projectRoot)) {
    watchOwnerLocalEdexoApi({
      onChange: () => {
        sharedEdexoApi().resetBreaker();
        push();
      },
    });
  }
  // The public service: online only while it answers and has a front on.
  if (!process.env.EDEXO_API_URL?.trim()) {
    watchPublicEdexoApi({
      onChange: () => {
        sharedEdexoApi().resetBreaker();
        push();
      },
    });
  }
}
