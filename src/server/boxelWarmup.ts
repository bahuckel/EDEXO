/*
  The Boxels screen made ready in the background after the journal boot (1.4.4 "Boxels first open", owner 2026-12-03).

  The first Boxels table of a session paid two things nothing else needs: reading the shipped replaced-stars table
  (boxelReplacedMap.ts: 658,383 boxels into a 300 ly grid, ~0.1 s) and, after a new galaxy index, building the index
  kept on disk (boxelIndexCache.ts). Done here a little after the boot instead, while nobody waits, and only for a
  commander with saved boxels: one who never uses the screen keeps the ~25 MB the table holds, and the disk.
*/
import { loadReplacedTable } from "./boxelReplacedMap.js";
import { ensureBoxelIndexCache } from "./boxelIndexSlice.js";
import { bioIndexPath } from "./bioIndex.js";
import { systemTraitsPath } from "./galaxyTraits.js";

/** How long after the journal boot: the first page and the sold archive (journalPipeline.ts) go first. */
export const BOXEL_WARMUP_AFTER_MS = 10_000;

export function warmBoxelsAfterBoot(opts: {
  booted: Promise<void>;
  root: string;
  /** Whether he has saved boxels now (asked when the time comes, not at start). */
  hasSavedBoxels: () => boolean;
  delayMs?: number;
}): void {
  void opts.booted.then(() => {
    setTimeout(() => {
      try {
        if (!opts.hasSavedBoxels()) return;
        loadReplacedTable(opts.root);
        ensureBoxelIndexCache(bioIndexPath(opts.root), systemTraitsPath(opts.root));
      } catch {
        /* a warm-up only: the screen does the same work when it opens */
      }
    }, opts.delayMs ?? BOXEL_WARMUP_AFTER_MS).unref?.();
  });
}
