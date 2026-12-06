/*
  What one live journal line does in the running app (split out of edexoBootstrap.ts, plan 2026-11-10 Phase 7.1):
  Colonize and the other followers, the notices, the store, the uploaders, the route followers, the radar, the
  session log. The historical replay never comes here (journalPipeline.ts applies it to the store directly).
*/
import type { JournalLine } from "../shared/types.js";
import type { GameStateStore } from "./gameState.js";
import type { JournalLineAt } from "./journalWatcher.js";
import type { NoticesContext, NoticesService } from "./notices.js";
import type { GggResearch } from "./gggResearch.js";
import type { AchievementWatch } from "./achievementNotices.js";
import type { NeutronLive, Here } from "./neutronLive.js";
import type { NeutronReplanner } from "./neutronReplan.js";
import type { NeutronFuelWatch } from "./neutronFuelWatch.js";
import type { JumpGuard } from "./neutronJumpGuard.js";
import { onPredictedStarLine } from "./neutronPredictedCheck.js";
import type { BoxelRun } from "./boxelRun.js";
import type { SavedBoxelsService } from "./savedBoxels.js";
import type { SessionLog } from "./sessionLog.js";
import type { createJournalSideFiles } from "./journalSideFiles.js";
import { activeCommander } from "./activeCommander.js";
import { isOtherCommandersJournal } from "./journalCommanders.js";
import { emitLiveJournalLine } from "./journalTap.js";
import { achievementNoticeText } from "./achievementNotices.js";
import { journalLineFix } from "./liveFix.js";
import { ingestExoOrganicJournalLine } from "./exoOrganicTracker.js";
import { englishJournalLine, gameEnglishNames } from "./journalEnglish.js";
import { getCachedPrices, getCachedSpeciesDatabase } from "./snapshot.js";

type Offer = { offer(line: JournalLine): void };
type OnEvent = { onJournalLine(event: string | undefined): void };
type SideFiles = ReturnType<typeof createJournalSideFiles>;

export type LiveJournalLineDeps = {
  store: GameStateStore;
  projectRoot: string;
  notices: NoticesService;
  noticesContext: NoticesContext;
  gggResearch: GggResearch;
  achievementWatch: AchievementWatch;
  maybeAutoFetchOnArrival: (line: JournalLine) => void;
  canonnUploader: Offer;
  eddnUploader: Offer;
  /** EDEXO-API, EDEXO's own galaxy service (edexoApiUploader.ts). */
  edexoApiUploader?: Offer;
  liveSideFiles: SideFiles["liveSideFiles"];
  applyNavRoute: SideFiles["applyNavRoute"];
  carrierFollow: { tick(): void };
  neutronLive: NeutronLive;
  neutronReplanner: NeutronReplanner;
  neutronFuelWatch: NeutronFuelWatch;
  neutronJumpGuard: JumpGuard;
  shipHere: () => Here;
  boxelRun: BoxelRun;
  savedBoxels: SavedBoxelsService;
  sessionLog: SessionLog;
  unknownExobio: Offer;
  backupService: OnEvent;
  gamePresence: OnEvent;
  /** The procgen checks (procgenChecks.ts): a system he leaves is checked and written. */
  procgenChecks: { departed(addr: number): void };
  push: () => void;
};

export function createLiveJournalLine(d: LiveJournalLineDeps): (line: JournalLine, at: JournalLineAt) => void {
  const { store, notices, noticesContext, neutronLive } = d;
  return (raw: JournalLine, at: JournalLineAt) => {
    /*
      Another commander's session (1.3.1): the lists leave other commanders' files out, but a file the game has just
      started names nobody until its Commander line, and the tail may be following it then. Nothing from it is
      this run's, not even for Colonize.
    */
    const cmdr = activeCommander();
    if (cmdr && isOtherCommandersJournal(at.path, cmdr.fid)) return;
    // Colonize and any other follower first (journalTap.ts): a failure below must not cost them the line.
    emitLiveJournalLine(raw, at);
    // A game in another language: its plant and codex words in English, by symbol (journalEnglish.ts, plan §4c). The
    // uploads below still get the game's own line.
    const line = englishJournalLine(raw, gameEnglishNames(d.projectRoot));
    try {
      // Before the store applies it: a body the store already has is a re-scan, not a find.
      notices.observe(line, noticesContext);
      d.gggResearch.observe(line);
      // Read before apply() closes the run: the tracker files an Analyse under the run's body too.
      const ownLine = store.ownBodyForAnalyse(line);
      d.achievementWatch.prime();
      const leaving = store.currentSystemAddress;
      store.applyLive(line);
      // Left a system (a jump, his carrier's jump): its procgen check, off the line's path.
      if (
        (line.event === "FSDJump" || line.event === "CarrierJump") &&
        leaving != null &&
        store.currentSystemAddress !== leaving
      )
        setImmediate(() => d.procgenChecks.departed(leaving));
      for (const a of d.achievementWatch.check()) {
        if (
          notices.announceAchievement(
            { id: a.id, step: a.step, ...achievementNoticeText(a) },
            String(line.timestamp ?? new Date().toISOString()),
          )
        )
          d.push();
      }
      // Live lines only. The historical replay calls store.apply directly, which is what keeps a
      // first run from asking EDSM about every system the commander has ever visited.
      d.maybeAutoFetchOnArrival(line);
      d.canonnUploader.offer(raw);
      d.eddnUploader.offer(raw);
      d.edexoApiUploader?.offer(raw);
      const side = d.liveSideFiles();
      d.applyNavRoute(side.route);
      d.carrierFollow.tick();
      if (line.event === "FSDJump" && neutronLive.follows() !== "carrier") {
        // A neutron route being flown owns the clipboard; else the boxel run or the saved boxel's next.
        const flying = neutronLive.active();
        const onStop = neutronLive.onJump(d.shipHere()) != null;
        if (flying && !onStop && neutronLive.offRoute(d.shipHere())) void d.neutronReplanner.replan();
        if (!flying) d.boxelRun.onJump();
        // A run can end on a jump (its last system flown): the HUD line says so.
        if (store.boxelCopied) store.boxelCopied.run = d.savedBoxels.runId() != null;
      }
      // A predicted neutron stop's star class, as the game names it on targeting or at the countdown.
      onPredictedStarLine(line, { neutronLive, replanner: d.neutronReplanner });
      d.neutronFuelWatch.onLine(line);
      // The route held to the ship's range and to the game's own plot (neutronJumpGuard.ts).
      d.neutronJumpGuard.onLine(line);
      const footFix = journalLineFix(store, side.status);
      ingestExoOrganicJournalLine(store, ownLine, footFix, d.projectRoot, getCachedSpeciesDatabase());
      d.sessionLog.record(line, store, getCachedPrices());
      d.unknownExobio.offer(line);
      const event = typeof line.event === "string" ? line.event : undefined;
      d.backupService.onJournalLine(event);
      d.gamePresence.onJournalLine(event);
      d.push();
    } catch (e) {
      console.error("Journal live line failed (skipped line):", e);
    }
  };
}
