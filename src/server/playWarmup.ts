/**
 * What the first scan and the first jump after a start ask of his whole history (the records for the notices, the steps
 * his achievements stand at, his own systems by metallicity), worked out while nobody waits: in slices, one after the
 * other. Each is worked out on the spot instead when it is asked for sooner. Nothing is taken from the store while the
 * journals are being read into it: every achievement would be news after that.
 */
import type { AchievementWatch } from "./achievementNotices.js";
import type { GameStateStore } from "./gameState.js";
import { onJournalReread } from "./journalTap.js";
import type { NoticesContext, NoticesService } from "./noticesTypes.js";
import { ownMetalReady } from "./ownMetal.js";

/** How long after the journals were read: the pages that open with the app go first. */
export const PLAY_WARMUP_AFTER_MS = 4_000;

export function warmPlayAfterBoot(d: {
  booted: Promise<void>;
  store: GameStateStore;
  root: string;
  notices: Pick<NoticesService, "prepare">;
  noticesContext: NoticesContext;
  achievementWatch: Pick<AchievementWatch, "prime">;
  /** The journals are being read: the store is empty, or half full. */
  beingRead: () => boolean;
  delayMs?: number;
}): void {
  const warm = async () => {
    try {
      if (d.beingRead()) return; // the end of that sets it going again
      await d.notices.prepare(d.noticesContext);
      if (d.beingRead()) return;
      d.achievementWatch.prime();
      await ownMetalReady(d.store, d.root);
    } catch {
      /* a warm-up only */
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void warm(), d.delayMs ?? PLAY_WARMUP_AFTER_MS);
    timer.unref?.();
  };
  void d.booted.then(() => {
    soon();
    // The game starting a new log has them all read again (journalPipeline.ts), and that forgets the records.
    onJournalReread(soon);
  });
}
